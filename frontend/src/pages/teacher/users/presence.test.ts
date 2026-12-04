/* «Сотрудники»: где сотрудник сейчас и отметка за сегодня — те же входы и ожидания, что в tests/test_frontend.py
   (строки 420–464). */
import { describe, expect, it } from "vitest";
import type { PanelState, Staff } from "../data/types";
import {
  groupLessons, marksSummary, presenceOf, staffMark, staffMarks, staffMoment, type PlannedLesson, type PresenceDay,
} from "./presence";

describe("где сотрудник сейчас", () => {
  const lessons = [{ start: "10:00", end: "10:45" }, { start: "08:00", end: "08:45" }];

  it.each([
    [7 * 60, "before", "08:00"],
    [8 * 60 + 10, "lesson", "08:00"],
    [8 * 60 + 50, "break", "10:00"],
    [11 * 60, "done", "10:00"],
  ])("в %i мин — %s (%s)", (minutes, kind, start) => {
    const moment = staffMoment(lessons, minutes);
    expect(moment.kind).toBe(kind);
    expect(moment.lesson!.start).toBe(start);
  });

  it("уроков нет", () => {
    expect(staffMoment([], 600)).toEqual({ kind: "none" });
  });
});

describe("отметка за сегодня", () => {
  it("по урокам из «Отметок»", () => {
    expect(staffMark([])).toBeNull();
    expect(staffMark([{ state: "ok", checkin_at: "08:12" }, { state: "ok", checkin_at: "07:58" }]))
      .toEqual({ cls: "ok", text: "Отметка в 07:58", came: true });
    expect(staffMark([{ state: "ok", checkin_at: "07:58" }, { state: "late", late_minutes: 7 }])!.text).toBe("Опоздание 7 мин");
    expect(staffMark([{ state: "missing" }, { state: "ahead" }])!.cls).toBe("missing");
    expect(staffMark([{ state: "now" }])).toEqual({ cls: "", text: "Ждём отметку", came: false });
    expect(staffMark([{ state: "ahead" }])).toBeNull();
  });

  it("по школам: отметился в первой, во второй — нет; оба значка, пропуск не прячется", () => {
    const lessons: PlannedLesson[] = [
      { state: "missing", start: "13:00", school_id: 2, school: "ForKids" },
      { state: "ok", checkin_at: "08:50", start: "09:00", school_id: 1, school: "Genesis" },
      { state: "ok", checkin_at: "08:50", start: "09:50", school_id: 1, school: "Genesis" },
    ];
    expect(staffMarks(lessons).map((m) => [m.cls, m.text])).toEqual([["ok", "Genesis: Отметка в 08:50"], ["missing", "ForKids: Нет отметки"]]);
    expect(marksSummary(staffMarks(lessons))).toEqual({ cls: "missing", came: true });
    expect(staffMarks([{ state: "ok", checkin_at: "08:50", start: "09:00", school_id: 1, school: "Genesis" }]).map((m) => m.text))
      .toEqual(["Отметка в 08:50"]);
    expect(staffMarks([{ state: "ahead", start: "09:00", school_id: 1 }])).toEqual([]);
  });
});

describe("уроки дня", () => {
  it("занятия одного времени в одной школе — один урок", () => {
    const items = [{ start: "09:00", end: "09:45", school_id: 1, class: "8-Б", room: "" },
                   { start: "08:00", end: "08:45", school_id: 1, class: "5-А", room: "12" },
                   { start: "09:00", end: "09:45", school_id: 1, class: "8-А", room: "3" }];
    expect(groupLessons(items).map((l) => [l.start, l.class, l.room])).toEqual([["08:00", "5-А", "12"], ["09:00", "8-БА", "3"]]);
  });

  it("отмечающийся — по «Отметкам», остальные — по расписанию; «на работе» — урок, перемена или уже отметился", () => {
    const state = {
      schools: [{ id: 1, name: "Genesis" }],
      classes: [{ id: 10, school_id: 1, name: "5-А" }],
      schedule: [{ id: 1, class_id: 10, user_id: 3, weekday: 3, start: "09:00", end: "09:45", room: "7" }],
      students: [], lessons: [], me: { id: 1, name: "Админ", role: "superadmin" },
    } as unknown as PanelState;
    const tracked: Staff = { id: 2, name: "Отмечается", role: "teacher", checkin_tracked: true, posts: { 1: ["teacher"] } };
    const plain: Staff = { id: 3, name: "По расписанию", role: "teacher", posts: { 1: ["teacher"] } };
    const day: PresenceDay = { today: "2026-11-18", at: 0, lessons: [
      { id: 5, user_id: 2, school_id: 1, school: "Genesis", class: "5-А", start: "10:00", end: "10:45", state: "ok",
        checkin: { id: 1, at: "08:40" } } as never,
    ] };
    const early = presenceOf(state, day, tracked, "2026-11-18", 8 * 60 + 45);
    expect([early.moment.kind, early.atWork, early.tracked, early.marks.map((m) => m.text)]).toEqual(["before", true, true, ["Отметка в 08:40"]]);
    const lesson = presenceOf(state, day, plain, "2026-11-18", 9 * 60 + 10);
    expect([lesson.moment.kind, lesson.moment.lesson?.room, lesson.atWork, lesson.tracked]).toEqual(["lesson", "7", true, false]);
  });
});
