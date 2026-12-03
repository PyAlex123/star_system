/* Звонок, время уроков и подписи отметок. */
import { describe, expect, it } from "vitest";
import type { PanelState } from "../data/types";
import { ckHours, codeText, ckStateLabel, monthLabel, shiftMonth, thisMonth } from "../lib/checkin";
import { bellRows, combinedName, entryShownOn, isoWeekday } from "../lib/time";
import { cabinetState, monthWork, rulesText, weeklyNote } from "../me/cabinet";
import { bellMoment, bellSchoolAt, bellView, leftText, leftWords } from "./bell";

const slots = [{ start: "08:30", end: "09:15", n: 1 }, { start: "09:25", end: "10:10", n: 2 }];

describe("звонок", () => {
  it("где мы в ленте уроков", () => {
    expect(bellMoment(slots, 8 * 3600)).toEqual({ kind: "before", i: 0, left: 1800, total: null });
    expect(bellMoment(slots, 8 * 3600 + 40 * 60)).toMatchObject({ kind: "lesson", i: 0, left: 35 * 60, total: 45 * 60 });
    expect(bellMoment(slots, 9 * 3600 + 15 * 60)).toMatchObject({ kind: "break", i: 1, left: 600, total: 600 });
    expect(bellMoment(slots, 11 * 3600)).toMatchObject({ kind: "after", i: 1 });
    expect(bellMoment([], 0)).toEqual({ kind: "none" });
  });
  it("сколько осталось — цифрами и словами", () => {
    expect([59.2, 754, 3600, 3725].map(leftText)).toEqual(["01:00", "12:34", "1 ч 00 мин", "1 ч 03 мин"]);
    expect([30, 120, 3600, 3725].map(leftWords)).toEqual(["1 минута", "2 минуты", "1 час", "1 час 3 минуты"]);
  });
  it("вид звонка: идёт свой урок", () => {
    const state = {
      schools: [{ id: 1, name: "Школа", bells: [{ start: "08:30", end: "09:15" }, { start: "09:25", end: "10:10" }, { start: "10:20", end: "11:05" }] }],
      classes: [{ id: 1, name: "5-А", school_id: 1, room: "12" }], students: [], lessons: [],
      schedule: [{ id: 1, class_id: 1, user_id: 2, weekday: 3, lesson: 3, start: "10:20", end: "11:05", tag: "t3" }],
      me: { id: 2, name: "Учитель", role: "teacher" },
    } as PanelState;
    const view = bellView(state, state.schools[0], new Date("2026-11-25T10:30:00"))!;
    expect(view).toMatchObject({ kind: "lesson", title: "Идёт 3-й урок", cap: "до конца урока", left: 35 * 60 });
    expect(view.meta).toEqual(["10:20–11:05", "у вас 5-А · Робототехника, каб. 12"]);
    expect(bellView(state, state.schools[0], new Date("2026-11-28T10:30:00")), "суббота").toBeNull();
  });
});

describe("время уроков", () => {
  it("второе время уроков и объединённые классы", () => {
    const rows = bellRows({ id: 1, name: "", bells: [{ start: "09:00", end: "09:45" }], bells2: { name: "Сад", bells: [{ start: "09:00", end: "09:30" }] } });
    expect(rows.map((r) => [r.lesson, r.set])).toEqual([[1, ""], [101, "Сад"]]);
    expect(combinedName(["7-А", "7-В", "9-Б", "Кружок"])).toBe("7-АВ + 9-Б + Кружок");
    expect(isoWeekday("2026-11-25")).toBe(3);
    expect(entryShownOn({ id: 1, class_id: 1, weekday: 1, start: "", end: "", valid_to: "2026-11-01", created_at: "2026-12-01" }, "2026-11-25")).toBe(false);
  });
});

describe("отметки в «Моём кабинете»", () => {
  it("месяц, часы, код", () => {
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(monthLabel("2026-11")).toBe("ноябрь 2026");
    expect(thisMonth(new Date(2026, 10, 25))).toBe("2026-11");
    expect([1.5, 2, 0.333, null].map(ckHours)).toEqual(["1,5", "2", "0,33", "0"]);
    expect(codeText("12345678")).toBe("1234 5678");
    expect(ckStateLabel("review")).toBe("на проверке");
  });
  it("подпись урока для себя", () => {
    const l = { date: "", start: "", end: "", state: "late", late_minutes: 7 };
    expect(cabinetState(l, true)).toBe("опоздал на 7 мин");
    expect(cabinetState({ ...l, state: "ok", checkin_at: "08:25" }, true)).toBe("пришёл в 08:25");
    expect(cabinetState({ ...l, state: "now" }, true)).toBe("идёт — отметьтесь");
    expect(cabinetState({ ...l, state: "now" }, false)).toBe("идёт");
    expect(cabinetState({ ...l, state: "ahead" }, true)).toBe("впереди");
  });
  it("неделя, правила, журнал за месяц", () => {
    expect(weeklyNote({ hours: 12, from: "2026-11-23", schools: [{ name: "А", hours: 8 }, { name: "Б", hours: 4.5 }] }, (d) => d))
      .toBe("В неделю — часы в учебную неделю по действующему расписанию (неделя с 2026-11-23): по ним считается зарплата. По школам: А — 8 ч, Б — 4,5 ч.");
    expect(rulesText({ before: 15, grace: 5, merge_gap: 20 })).toMatch(/^Приход засчитывается за 15 мин .* \(перерыв до 20 мин\); в другой школе/);
    const lessons = [
      { id: 1, class_id: 1, user_id: 2, date: "2026-11-02", total_stars: 8, group: 1 },
      { id: 2, class_id: 2, user_id: 2, date: "2026-11-02", total_stars: 0, group: 1 },
      { id: 3, class_id: 1, user_id: 2, date: "2026-11-03", total_stars: 5 },
      { id: 4, class_id: 1, user_id: 9, date: "2026-11-03", total_stars: 5 },
      { id: 5, class_id: 1, user_id: 2, date: "2026-10-30", total_stars: 5 },
    ];
    expect(monthWork(lessons, 2, new Date(2026, 10, 1))).toEqual({ lessons: 2, stars: 13, classes: 2 });
  });
});

it("звонок во «Всех школах»: школа урока, который идёт; иначе следующего; иначе последнего сегодня", () => {
  const E = (user: number, start: string, end: string, cls: number) => ({
    id: 0, class_id: cls, weekday: 3, start, end, lesson: null, room: "", user_id: user, created_at: "2026-09-01", valid_from: null, valid_to: null,
  });
  const schedule = [E(2, "09:00", "09:45", 1), E(2, "13:00", "13:30", 3), E(3, "11:00", "11:45", 1)];
  const classes = [{ id: 1, school_id: 1 }, { id: 3, school_id: 2 }];
  const at = (h: number, m: number, user = 2) => bellSchoolAt(schedule, classes, user, new Date(2026, 11, 2, h, m));
  expect([at(8, 0), at(9, 10), at(10, 0), at(13, 10), at(16, 0)]).toEqual([1, 1, 2, 2, 2]);
  expect(at(9, 10, 5), "своих уроков сегодня нет — звонка нет").toBeNull();
});
