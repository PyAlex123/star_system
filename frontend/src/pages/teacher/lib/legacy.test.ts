/* Случаи бывших Node-проверок tests/test_frontend.py (static/js: bell.js, attendance.js, teacher.js), которых ещё не было
   в Vitest: те же входы и ожидания. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { bellSlots } from "../bell/bell";
import type { Lesson, ScheduleEntry, School } from "../data/types";
import { popTopEdge } from "../journal/Rows";
import { averageAttendance, studentAttendance } from "./attendance";
import { lessonLabel, uniqueClasses } from "./schedule";

const GARDEN: School = {
  id: 1, name: "",
  bells: [{ start: "09:00", end: "09:45" }, { start: "09:50", end: "10:35" }, { start: "12:20", end: "13:05" }],
  bells2: { name: "Детский сад", bells: [{ start: "09:30", end: "10:00" }, { start: "10:00", end: "10:30" }] },
};

const entry = (e: Partial<ScheduleEntry>): ScheduleEntry => ({ id: 0, class_id: 0, weekday: 1, start: "", end: "", ...e });

describe("звонок: второе время уроков (test_bell_*)", () => {
  it("у учителя садовские занятия — звонок по ним, наложившиеся школьные уроки не мешают", () => {
    const mine = [entry({ lesson: 101, start: "09:30", end: "10:00" }), entry({ lesson: 102, start: "10:00", end: "10:30" }),
                  entry({ lesson: 3, start: "12:20", end: "13:05" })];
    expect(bellSlots(GARDEN, mine).map((s) => [s.start, s.n, s.set])).toEqual(
      [["09:30", 1, "Детский сад"], ["10:00", 2, "Детский сад"], ["12:20", 3, ""]]);
    expect(bellSlots(GARDEN, []).map((s) => s.start)).toEqual(["09:00", "09:50", "12:20"]);
  });

  it("подпись урока", () => {
    expect([lessonLabel(GARDEN, 2), lessonLabel(GARDEN, 102), lessonLabel(GARDEN, null)])
      .toEqual(["2-й урок", "2-й урок · Детский сад", ""]);
  });

  it("урок вдвоём — два занятия, а класс в клетке один", () => {
    const entries = [entry({ class_id: 1, user_id: 7 }), entry({ class_id: 1, user_id: 8 }), entry({ class_id: 2, user_id: 7 })];
    expect(uniqueClasses(entries).map((e) => e.class_id)).toEqual([1, 2]);
  });
});

describe("посещаемость (test_student_attendance_like_server)", () => {
  const lessons = [
    { class_id: 1, date: "2026-11-02", attendance: { 101: "absent" } },
    { class_id: 1, date: "2026-11-09", attendance: { 101: "late", 102: "excused" } },
    { class_id: 1, date: "2026-11-16", attendance: {} },
    { class_id: 2, date: "2026-11-16", attendance: { 101: "absent" } },
  ] as unknown as Lesson[];

  it("ученик — как на сервере", () => {
    const student = { id: 101, class_id: 1 } as Parameters<typeof studentAttendance>[1];
    expect(studentAttendance(lessons, student)).toEqual({ lessons: 3, absent: 1, late: 1, excused: 0, missed: 1, rate: 67 });
    const within = studentAttendance(lessons, student, "2026-11-09", "2026-11-16");
    expect([within.lessons, within.rate]).toEqual([2, 100]);
    expect(studentAttendance(lessons, student, "2026-12-01").rate).toBeNull();
  });

  it("средняя по урокам: 2 урока в классе из 4 — 8 мест, не было 2 (Н и У), опоздание — был", () => {
    expect(averageAttendance(lessons.slice(0, 2), { 1: 4 })).toBe(75);
    expect(averageAttendance([], { 1: 4 })).toBeNull();
  });
});

describe("окошки строк (test_popups_start_from_top_on_wide_screens)", () => {
  afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ""; });

  it("широкий экран — от верха окна; телефон — под строкой с названием", () => {
    const side = document.createElement("nav");
    side.id = "side";
    side.getBoundingClientRect = () => ({ bottom: 763 }) as DOMRect;
    document.body.append(side);
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: false, media: q }));
    expect(popTopEdge()).toBe(0);
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: true, media: q }));
    expect(popTopEdge()).toBe(763);
  });
});
