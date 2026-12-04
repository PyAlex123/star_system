/* «Обзор»: табель за месяц — те же входы и ожидания, что в tests/test_frontend.py (строки 596–682). telHref уже
   проверен в shared/lib/lib.test.ts. */
import { describe, expect, it } from "vitest";
import type { Staff } from "../data/types";
import {
  holidayFor, holidayTitle, monthDays, ovCellKind, ovMonthHours, ovNum, timesheet, type Holiday, type ReportLesson,
} from "./logic";

const users: Staff[] = [
  { id: 2, name: "Усмонов Жахонгир", role: "teacher", checkin_tracked: true, posts: { 1: ["teacher"], 2: ["teacher"] } },
  { id: 3, name: "Бобур", role: "teacher", checkin_tracked: false, posts: { 1: ["teacher"] } },
  { id: 4, name: "Директор", role: "school_admin", checkin_tracked: false, posts: { 1: ["director"] } },
  { id: 1, name: "Администратор", role: "superadmin", posts: {} },
];
const schools = [{ id: 1, name: "Hello Kids" }, { id: 2, name: "Mezon School" }];
const L = (date: string, userId: number, schoolId: number, state: string, hours: number, extra: Partial<ReportLesson> = {}): ReportLesson => ({
  date, user_id: userId, school_id: schoolId, state, hours, school: schools.find((s) => s.id === schoolId)!.name, class: "5-А",
  start: "09:00", end: "09:45", duration_minutes: 45, teacher: "", original_teacher: "", ...extra,
});
const sheet = (o: { lessons?: ReportLesson[]; asHour?: boolean } = {}) =>
  timesheet({ users, schools, lessons: [], month: "2026-11", today: "2026-11-18", ...o });
const row = (t: ReturnType<typeof sheet>, id: number) => t.rows.find((r) => r.user_id === id)!;

describe("табель за месяц", () => {
  it("дни месяца", () => {
    const days = monthDays("2026-11");
    expect(days).toHaveLength(30);
    expect(days[0]).toEqual({ iso: "2026-11-01", d: 1, wd: 7 });
    expect(days[1].wd).toBe(1);
    expect(monthDays("2028-02")).toHaveLength(29);
  });

  it("строки — только учителя: директор без уроков и администратор в табель не попадают", () => {
    expect(sheet().rows.map((r) => r.name)).toEqual(["Бобур", "Усмонов Жахонгир"]);
  });

  it("часы из отметок: засчитанный урок, без отметки, впереди, отменённый; после сегодняшнего — пусто", () => {
    const t = sheet({ lessons: [
      L("2026-11-16", 2, 1, "ok", 1), L("2026-11-16", 2, 1, "late", 1), L("2026-11-16", 2, 2, "ok", 1),
      L("2026-11-17", 2, 1, "missing", 0), L("2026-11-17", 2, 1, "cancelled", 0),
      L("2026-11-19", 2, 1, "ahead", 0), L("2026-11-18", 2, 1, "now", 0)] });
    const r = row(t, 2);
    expect([r.cells[15].done, ovCellKind(r.cells[15])]).toEqual([3, "done"]);
    expect([r.cells[16].bad, ovCellKind(r.cells[16])]).toEqual([1, "bad"]);
    expect(ovCellKind(r.cells[17])).toBe("ahead");
    expect([r.cells[18].ahead, ovCellKind(r.cells[18])]).toEqual([0, ""]);
    expect(r.total).toEqual({ done: 3, ahead: 1, bad: 1, soft: 0 });
    expect(r.schools.map((s) => [s.name, s.total.done])).toEqual([["Hello Kids", 2], ["Mezon School", 1]]);
    expect(t.grand.done).toBe(3);
    expect(t.totals[15].done).toBe(3);
  });

  it("замена — своей строкой, не в школе; школа без уроков — строкой с 0", () => {
    const r = row(sheet({ lessons: [
      L("2026-11-16", 2, 1, "ok", 1), L("2026-11-16", 2, 2, "ok", 1, { original_teacher: "Спартак" })] }), 2);
    expect({ total: r.total.done, schools: r.schools.map((s) => [s.name, s.total.done]), subs: r.subs!.total.done })
      .toEqual({ total: 2, schools: [["Hello Kids", 1], ["Mezon School", 0]], subs: 1 });
  });

  it("ручные часы засчитаны; без правила «урок = час» — по длительности", () => {
    const manual = row(sheet({ lessons: [L("2026-11-16", 2, 1, "missing", 1.5)] }), 2).cells[15];
    const byMinutes = row(sheet({ asHour: false, lessons: [L("2026-11-18", 2, 1, "ahead", 0)] }), 2).cells[17];
    expect([manual.done, ovCellKind(manual), byMinutes.ahead]).toEqual([1.5, "done", 0.75]);
  });

  it("уроки по расписанию из отчёта: прошедшие засчитаны, будущие — впереди; ручные 0 ч — пустая клетка", () => {
    const S = (date: string, state: string, hours: number) => L(date, 3, 1, state, hours,
      { id: null, source: "schedule", entry_ids: [1, 2], status_label: "по расписанию" });
    const t = sheet({ lessons: [S("2026-11-02", "ok", 1), S("2026-11-09", "ok", 1), S("2026-11-18", "ahead", 0),
                                S("2026-11-23", "ahead", 0), L("2026-11-16", 2, 1, "ok", 0, { id: 7, hours_override: 0 })] });
    const b = row(t, 3);
    expect([b.total.done, b.total.ahead, ovCellKind(b.cells[1])]).toEqual([2, 1, "done"]);
    const { id, entry_ids, date, source, user_id } = b.cells[1].lessons[0];
    expect({ id, entry_ids, date, source, user_id }).toEqual({ id: null, entry_ids: [1, 2], date: "2026-11-02", source: "schedule", user_id: 3 });
    expect(ovCellKind(row(t, 2).cells[15])).toBe("");
    expect(ovMonthHours(b)).toEqual({ hours: 2, soft: false });
  });

  it("число в клетке", () => {
    expect([ovNum(5), ovNum(3.75), ovNum(0), ovNum(1.5)]).toEqual(["5", "3,75", "0", "1,5"]);
  });
});

describe("каникулы в табеле", () => {
  const holidays: Holiday[] = [
    { id: 1, kind: "holiday", date_from: "2026-11-02", date_to: "2026-11-06", reason: "Каникулы", school: null, school_id: null, scope: "school" },
    { id: 2, kind: "holiday", date_from: "2026-11-04", date_to: "2026-11-04", reason: "Навруз", school: "Hello Kids", school_id: 1, scope: null },
  ];

  it("подпись дня: что и где", () => {
    expect(holidayTitle(holidays, "2026-11-03")).toBe("Каникулы — все школы, школьные классы");
    expect(holidayTitle(holidays, "2026-11-04")).toBe("Каникулы — все школы, школьные классы; Навруз — Hello Kids");
    expect(holidayTitle(holidays, "2026-11-10")).toBe("");
  });

  it("школьные каникулы не про детский сад; праздник школы — только её", () => {
    expect(holidayFor(holidays, "2026-11-03", 2, false)).toBe(true);
    expect(holidayFor(holidays, "2026-11-03", 2, true)).toBe(false);
    expect(holidayFor(holidays, "2026-11-04", 1, true)).toBe(true);
    expect(holidayFor(holidays, "2026-11-10", 1, false)).toBe(false);
  });
});
