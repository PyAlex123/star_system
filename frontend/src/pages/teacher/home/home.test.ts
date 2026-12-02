/* «Главная»: неотмеченные уроки, неделя, серия, сетка «Активность», следующий учебный день.
   Случаи — из tests/test_frontend.py (test_home_*), 23.11.2026 — понедельник, 26.11 — четверг. */
import { describe, expect, it } from "vitest";
import type { Lesson, ScheduleEntry } from "../data/types";
import { activityGrid, homeOccurrences, markStreak, missedLessons, nextSchoolDay, weekProgress } from "./logic";

const E = (id: number, c: number, wd: number, s: string, e: string, x: Partial<ScheduleEntry> = {}): ScheduleEntry => ({
  id, class_id: c, weekday: wd, start: s, end: e, lesson: null, room: "", user_id: 2, created_at: "2026-09-01",
  valid_from: null, valid_to: null, ...x,
});
const L = (id: number, c: number, date: string, x: Partial<Lesson> = {}): Lesson => ({ id, class_id: c, date, user_id: 2, total_stars: 5, ...x });
const occ = (entries: ScheduleEntry[], lessons: Lesson[], to = "2026-11-30") => homeOccurrences(entries, lessons, "2026-10-26", to);

describe("«Не отмечены»", () => {
  it("прошедшие уроки без записи; общий урок — одна строка; внесённое позже — не пропущено раньше", () => {
    const entries = [E(1, 1, 1, "08:00", "08:45", { lesson: 1 }), E(2, 2, 1, "08:00", "08:45", { lesson: 1 }),
      E(3, 3, 3, "10:00", "10:45", { created_at: "2026-11-25" }),
      E(4, 1, 4, "09:00", "09:45"), E(5, 2, 4, "14:00", "14:45")];
    expect(missedLessons(occ(entries, []), "2026-11-26", 12 * 60).map((o) => [o.date, o.start, o.classIds])).toEqual([
      ["2026-11-26", "09:00", [1]],
      ["2026-11-25", "10:00", [3]],
      ["2026-11-23", "08:00", [1, 2]],
      ["2026-11-19", "14:00", [2]],
      ["2026-11-19", "09:00", [1]],
      ["2026-11-16", "08:00", [1, 2]],
    ]);
  });

  it("14 дней, срок «по», общий урок отмечен не всеми классами", () => {
    const entries = [E(1, 1, 2, "11:00", "11:45", { valid_to: "2026-11-20" }), E(2, 2, 4, "09:00", "09:45")];
    expect(missedLessons(occ(entries, []), "2026-11-26", 12 * 60).map((o) => o.date)).toEqual(["2026-11-26", "2026-11-19", "2026-11-17"]);
    const joint = [E(1, 1, 1, "08:00", "08:45", { lesson: 1 }), E(2, 2, 1, "08:00", "08:45", { lesson: 1 })];
    const day = (lessons: Lesson[]) => missedLessons(occ(joint, lessons, "2026-11-23"), "2026-11-23", 600).map((o) => o.date);
    expect(day([L(1, 1, "2026-11-23")])[0]).toBe("2026-11-23");
    expect(day([L(1, 1, "2026-11-23"), L(2, 2, "2026-11-23")])).not.toContain("2026-11-23");
  });
});

describe("счётчики", () => {
  const entries = [E(1, 1, 1, "08:00", "08:45"), E(2, 1, 3, "08:00", "08:45"), E(3, 1, 4, "09:00", "09:45"), E(4, 1, 5, "09:00", "09:45")];
  const lessons = [L(1, 1, "2026-11-23"), L(2, 1, "2026-11-16"), L(3, 1, "2026-11-18")];

  it("неделя: X из Y и разница с прошлой к тому же часу", () => {
    expect(weekProgress(occ(entries, lessons), "2026-11-26", 9 * 60)).toEqual({ done: 1, due: 2, prevDone: 2, prevDue: 2, delta: -1 });
    expect(weekProgress(occ(entries, lessons), "2026-11-26", 10 * 60).due).toBe(3);
  });

  it("дней подряд: выходные не прерывают, сегодня не обрывает", () => {
    const week = [E(1, 1, 1, "08:00", "08:45"), E(2, 1, 3, "08:00", "08:45"), E(3, 1, 5, "08:00", "08:45")];
    const streak = (marked: string[]) => markStreak(occ(week, marked.map((d, i) => L(i + 1, 1, d)), "2026-11-25"), "2026-11-25");
    const done = ["2026-11-23", "2026-11-20", "2026-11-18"];
    expect(streak(done)).toBe(3);
    expect(streak([...done, "2026-11-25"])).toBe(4);
    expect(streak(["2026-11-23", "2026-11-18"])).toBe(1);
    expect(streak([])).toBe(0);
  });
});

it("«Активность»: недели с понедельника, месяцы через год, будущие дни, общий урок — один", () => {
  const lessons = [L(10, 1, "2027-01-05", { group: 10 }), L(11, 2, "2027-01-05", { group: 10 }),
    L(12, 1, "2027-01-05"), L(13, 1, "2026-12-01"), L(14, 1, "2026-11-29"), L(15, 1, "2027-01-08")];
  const g = activityGrid(lessons, "2027-01-06", 6);
  const day = (iso: string) => g.columns.flatMap((c) => c.days).find((d) => d.date === iso)!;
  expect(g.columns.map((c) => c.monday)).toEqual(["2026-11-30", "2026-12-07", "2026-12-14", "2026-12-21", "2026-12-28", "2027-01-04"]);
  expect(g.columns.map((c) => c.month)).toEqual(["2026-12", null, null, null, "2027-01", null]);
  expect(g.columns[5].days.map((d) => d.future)).toEqual([false, false, false, true, true, true, true]);
  expect([day("2027-01-05").count, day("2027-01-05").level]).toEqual([2, 4]);
  expect([day("2026-12-01").count, day("2026-12-01").level]).toEqual([1, 2]);
  expect(day("2027-01-08").count).toBe(0);
  expect([g.total, g.max]).toEqual([3, 2]);
});

it("следующий учебный день: пятидневка и шестидневка", () => {
  expect([nextSchoolDay("2026-11-27", 5), nextSchoolDay("2026-11-27", 6), nextSchoolDay("2026-11-28", 6),
    nextSchoolDay("2026-11-25", 5), nextSchoolDay("2026-11-27", null)])
    .toEqual(["2026-11-30", "2026-11-28", "2026-11-30", "2026-11-26", "2026-11-30"]);
});
