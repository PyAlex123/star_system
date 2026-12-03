/* Неделя сотрудника по всем его школам и неделя учителей. Случаи — из tests/test_frontend.py
   (test_staff_week_by_weekday, test_teachers_week_rows); 02.12.2026 — среда. */
import { describe, expect, it } from "vitest";
import type { ScheduleEntry, School, SchoolClass } from "../data/types";
import { staffWeek, teachersWeek, thisWeekDates, weekDayCount, weekRangeLabel } from "./week";

const E = (x: Partial<ScheduleEntry>): ScheduleEntry => ({
  id: 0, class_id: 1, weekday: 1, start: "09:00", end: "09:45", lesson: null, room: "", user_id: 2, created_at: "2026-09-01",
  valid_from: null, valid_to: null, ...x,
});
const classes = [{ id: 1, school_id: 1, name: "5-А" }, { id: 2, school_id: 1, name: "5-Б" },
                 { id: 3, school_id: 2, name: "Нулевка", room: "7" }] as SchoolClass[];
const schools = [{ id: 1, name: "Бек" }, { id: 2, name: "ForKids" }] as School[];

describe("неделя сотрудника", () => {
  const schedule = [
    E({ weekday: 1, class_id: 1, room: "12", tag: "t1", lesson: 2 }), E({ weekday: 1, class_id: 2, lesson: 2 }),
    E({ weekday: 3, start: "11:00", end: "11:45", class_id: 3 }),
    E({ weekday: 2, start: "10:00", end: "10:45", class_id: 1, valid_to: "2026-11-01" }),
    E({ user_id: 3, weekday: 1, start: "12:00", end: "12:45", class_id: 1 }),
  ];
  it("по дням; объединённые классы — одной строкой; закончившееся и чужое — нет", () => {
    const week = staffWeek(schedule, 2, "2026-12-02", classes, schools);
    expect(week.map((d) => [d.weekday, d.date])).toEqual([[1, "2026-11-30"], [3, "2026-12-02"]]);
    expect(week[0].lessons).toEqual([{ start: "09:00", end: "09:45", school: "Бек", school_id: 1, lesson: 2,
                                       classes: ["5-А", "5-Б"], class_ids: [1, 2], room: "12", tag: "t1" }]);
    const other = week[1].lessons[0];
    expect([other.school, other.school_id, other.room], "кабинет — у класса").toEqual(["ForKids", 2, "7"]);
    expect(staffWeek(schedule, 2, "2026-11-30", classes, schools), "любая дата недели — та же неделя").toEqual(week);
    expect(staffWeek(schedule, 2, "2026-12-07", classes, schools).map((d) => d.date)).toEqual(["2026-12-07", "2026-12-09"]);
  });

  it("«Учителя»: строка на учителя по всем его школам; без уроков — не попадает", () => {
    const rows = teachersWeek([
      E({ weekday: 1, class_id: 1 }), E({ weekday: 1, class_id: 2 }), E({ weekday: 2, start: "14:00", end: "14:30", class_id: 3 }),
      E({ user_id: 3, weekday: 4, start: "08:00", end: "08:45", class_id: 1, valid_to: "2026-11-01" }),
      E({ user_id: 4, weekday: 5, start: "10:00", end: "10:45", class_id: 3 }),
    ], [2, 3, 4], "2026-12-02", classes, schools);
    expect(rows.map((r) => [r.user_id, r.lessons]), "у 3-го занятие закончилось").toEqual([[2, 2], [4, 1]]);
    expect(rows[0].days.flatMap((d) => d.lessons.map((l) => l.school)), "обе школы — в одной строке").toEqual(["Бек", "ForKids"]);
    expect(rows[0].days[0].lessons[0].classes).toEqual(["5-А", "5-Б"]);
  });

  it("даты недели, подпись, сколько колонок", () => {
    const dates = thisWeekDates(0, new Date(2026, 11, 2, 10));
    expect([dates[0], dates[6]]).toEqual(["2026-11-30", "2026-12-06"]);
    expect(thisWeekDates(-1, new Date(2026, 11, 2))[0]).toBe("2026-11-23");
    expect([weekRangeLabel(dates), weekRangeLabel(thisWeekDates(1, new Date(2026, 11, 2)))]).toEqual(["30 ноября – 6 декабря", "7–13 декабря"]);
    const week = staffWeek([E({ weekday: 6 })], 2, "2026-12-02", classes, schools);
    expect([weekDayCount([[]], schools), weekDayCount([week], schools), weekDayCount([[]], [{ id: 1, name: "", days: 6 }])]).toEqual([5, 6, 6]);
  });
});
