/* Журнал: банк дня, лимиты ученика, черновик при смене даты, «давно без звёзд», посещаемость, итог урока, вставка строк. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { queryClient, STATE_KEY } from "../data/api";
import type { PanelState, Student } from "../data/types";
import { countMarks, marksText, studentAttendance, toggleMark } from "../lib/attendance";
import { lessonTileState, todayLessons } from "../lib/schedule";
import { resetNav, useNav } from "../shell/nav";
import {
  classGotOn, clampDraft, finishTitle, gridButtonText, gridNames, idleSet, lessonDateBounds, parallelTitle, parseLines, starsNote, studentGotOn, trimDraft,
} from "./logic";
import { draftSize, fromArg, resetJournal, resetLesson, selectClass, setDraft, setGrade, setLessonDate, setMark, useJournal } from "./store";
import { gradeAverage, gradeText, lessonGrades, toggleGrade } from "../lib/grades";

const kid = (id: number, history: Student["history"] = []): Student => ({ id, name: `Ученик ${id}`, class_id: 1, total_stars: 10, history });

describe("банк дня и лимиты", () => {
  const lessons = [
    { id: 1, class_id: 1, date: "2026-11-25", total_stars: 4 },
    { id: 2, class_id: 2, date: "2026-11-25", total_stars: 3 },
    { id: 3, class_id: 1, date: "2026-11-24", total_stars: 9 },
  ];
  it("уже начислено за дату: класс и общий урок", () => {
    expect(classGotOn(lessons, [1], "2026-11-25")).toBe(4);
    expect(classGotOn(lessons, [1, 2], "2026-11-25")).toBe(7);
  });
  it("ученику — не больше 5 за день, банку — не больше 10", () => {
    const s = kid(1, [{ date: "2026-11-25", delta: 3, reason: "Урок (2026-11-25)" }, { date: "2026-11-25", delta: 2, reason: "Олимпиада" }]);
    expect(studentGotOn(s, "2026-11-25")).toBe(3);
    const base = { student: s, away: false, day: "2026-11-25", given: 0, others: 0, joint: false };
    expect(clampDraft({ ...base, value: 2 })).toEqual({ value: 2, error: "" });
    expect(clampDraft({ ...base, value: 4 })).toEqual({ value: 2, error: "Ученик 1: за этот день можно добавить ещё не больше 2" });
    expect(clampDraft({ ...base, value: 2, given: 7, others: 2 })).toEqual({ value: 1, error: "В банке дня осталось только 1" });
    expect(clampDraft({ ...base, value: 1, given: 10, joint: true }).error).toBe("Банк дня исчерпан: за 25.11.2026 классам урока уже начислено 10 звёзд");
    expect(clampDraft({ ...base, value: 1, away: true }).value).toBe(-1);
    const full = kid(2, [{ date: "2026-11-25", delta: 5, reason: "Урок (2026-11-25)" }]);
    expect(clampDraft({ ...base, student: full, value: 1 }).error).toBe("Ученик 2 уже получил(а) 5 звёзд за этот день");
  });
  it("другая дата: черновик подрезается под её остатки", () => {
    const list = [kid(1, [{ date: "2026-11-24", delta: 4, reason: "Урок (2026-11-24)" }]), kid(2), kid(3)];
    expect(trimDraft({ 1: 3, 2: 5, 3: 4 }, list, "2026-11-24", 3)).toEqual({ 1: 1, 2: 5, 3: 1 });
  });
});

describe("журнал: подсказки", () => {
  it("давно без звёзд — 3 урока подряд", () => {
    const lessons = [1, 2, 3].map((i) => ({ id: i, class_id: 1, date: `2026-11-2${i}`, awards: { 10: 1 } }));
    expect([...idleSet(lessons, [kid(10), kid(11)].map((s) => ({ ...s })), 1)]).toEqual([11]);
    expect(idleSet(lessons.slice(0, 2), [kid(11)], 1).size).toBe(0);
  });
  it("параллели, сетка классов, вставка строк", () => {
    expect([5, 3, null].map(parallelTitle)).toEqual(["5-е классы", "3-и классы", "Другие"]);
    expect(gridNames(["5-А"], " Робототехника; 10-Ф1 ,")).toEqual(["5-А", "Робототехника", "10-Ф1"]);
    expect([0, 1, 3].map((n) => gridButtonText(n, false))).toEqual(["Создать", "Создать 1 класс", "Создать 3 класса"]);
    expect(gridButtonText(5, true)).toBe("Создать 5 групп");
    expect(parseLines("Класс\tФИО\tЗвёзды\n5-Б\tИванов Иван\t12\nПетрова Анна;7\nСидоров", "5-А", 1)).toEqual([
      { school_id: 1, class_name: "5-Б", name: "Иванов Иван", total_stars: 12 },
      { school_id: 1, class_name: "5-А", name: "Петрова Анна", total_stars: 7 },
      { school_id: 1, class_name: "5-А", name: "Сидоров", total_stars: 0 },
    ]);
  });
  it("дата урока — от 30 дней назад до 7 вперёд, как на сервере", () => {
    expect(lessonDateBounds(new Date(2026, 11, 9))).toEqual(["2026-11-09", "2026-12-16"]);
    expect(lessonDateBounds(new Date(2027, 0, 3))).toEqual(["2026-12-04", "2027-01-10"]);
  });
  it("звёзды из таблицы не переносятся — так и говорим", () => {
    expect(starsNote(0)).toBe("");
    expect(starsNote(undefined)).toBe("");
    expect(starsNote(3)).toContain("0\u00a0★");
  });
  it("итог урока одной строкой", () => {
    const counts = { absent: 2, late: 1, excused: 0 };
    expect(finishTitle({ title: "5-А", day: "2026-11-27", withStars: true, sum: 8, givenCount: 5, counts, marked: 3 }))
      .toBe("Урок 5-А за 27.11: звёзды — 8 ★ 5 ученикам; не было — 2; опоздал — 1");
    expect(finishTitle({ title: "Робототехника", day: "2026-11-27", withStars: false, sum: 0, givenCount: 0,
      counts: { absent: 0, late: 0, excused: 0 }, marked: 0 })).toBe("Урок Робототехника за 27.11: все на месте");
  });
});

describe("посещаемость", () => {
  it("Н и У снимают звёзды, повторное нажатие снимает отметку", () => {
    let { draft, marks } = toggleMark({ 1: 3 }, {}, 1, "late");
    expect([draft, marks]).toEqual([{ 1: 3 }, { 1: "late" }]);
    ({ draft, marks } = toggleMark(draft, marks, 1, "absent"));
    expect([draft, marks]).toEqual([{}, { 1: "absent" }]);
    ({ draft, marks } = toggleMark(draft, marks, 1, "absent"));
    expect(marks).toEqual({});
  });
  it("сводка и процент", () => {
    expect(marksText(countMarks({ 1: "absent", 2: "absent", 3: "late", 4: "excused" }, [1, 2, 3]))).toBe("не было 2 · опоздал 1");
    const lessons = [
      { id: 1, class_id: 1, date: "2026-11-01", attendance: { 7: "absent" } },
      { id: 2, class_id: 1, date: "2026-11-02", attendance: { 7: "late" } },
      { id: 3, class_id: 1, date: "2026-11-03" }, { id: 4, class_id: 1, date: "2026-11-04", attendance: { 7: "excused" } },
    ];
    expect(studentAttendance(lessons, { id: 7, class_id: 1 })).toMatchObject({ lessons: 4, missed: 2, late: 1, rate: 50 });
  });
});

describe("плитки уроков", () => {
  it("состояние урока по часам", () => {
    expect(lessonTileState("10:20", "11:05", "2026-11-25", "2026-11-25", 10 * 60 + 30, false)).toBe("now");
    expect(lessonTileState("08:30", "09:15", "2026-11-25", "2026-11-25", 10 * 60, false)).toBe("past");
    expect(lessonTileState("08:30", "09:15", "2026-11-24", "2026-11-25", 0, true)).toBe("done");
    expect(lessonTileState("08:30", "09:15", "2026-11-26", "2026-11-25", 0, false)).toBe("later");
  });
  it("объединённые классы одной клетки — один урок", () => {
    const state = { classes: [{ id: 1, name: "5-А", school_id: 1 }, { id: 2, name: "5-Б", school_id: 1 }] } as PanelState;
    const e = (id: number, class_id: number, lesson: number) => ({ id, class_id, weekday: 1, lesson, start: "08:30", end: "09:15" });
    expect(todayLessons(state, 1, [e(1, 2, 1), e(2, 1, 1), e(3, 1, 3)]).map((g) => g.map((x) => x.class_id))).toEqual([[1, 2], [1]]);
  });
});

function snapshot(): PanelState {
  return {
    schools: [{ id: 1, name: "Школа" }], lessons: [{ id: 1, class_id: 1, date: "2026-11-25", total_stars: 8 }], schedule: [],
    classes: [{ id: 1, name: "5-А", school_id: 1 }, { id: 2, name: "5-Б", school_id: 1 }, { id: 9, name: "Чужой", school_id: 2 }],
    students: [kid(1), kid(2), { ...kid(3), class_id: 2 }], me: { id: 1, name: "У", role: "superadmin" },
  };
}

describe("состояние журнала", () => {
  beforeEach(() => {
    resetNav();
    resetJournal();
    window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
    queryClient.setQueryData(STATE_KEY, snapshot());
    useNav.setState({ school: 1, page: "journal" });
    history.replaceState(null, "", "/teacher#journal");
  });
  afterEach(() => queryClient.clear());

  it("адрес: только классы выбранной школы, один — журнал класса, несколько — общий урок", () => {
    fromArg("2+1+9");
    expect(useJournal.getState()).toMatchObject({ view: "class", joint: [1, 2], classId: 1 });
    fromArg("2");
    expect(useJournal.getState()).toMatchObject({ view: "class", joint: null, classId: 2 });
    fromArg("");
    expect(useJournal.getState().view).toBe("home");
  });

  it("звёзды: банк дня и отметка «не был»", async () => {
    selectClass(1);
    await vi.waitFor(() => expect(useJournal.getState().view).toBe("class"));
    expect(window.location.hash).toBe("#journal/1");
    setLessonDate("2026-11-25");
    const given = () => Object.fromEntries(Object.entries(useJournal.getState().draft).filter(([, v]) => v));
    setDraft(1, 3);
    expect(given()).toEqual({ 1: 2 });       // в банке дня 25.11 осталось 2
    setMark(1, "absent");
    expect(given()).toEqual({});
    setDraft(1, 1);
    expect(given()).toEqual({});
  });

  it("оценки: 1–5, повтор снимает, отсутствующему — нельзя, в черновике урока", async () => {
    selectClass(1);
    await vi.waitFor(() => expect(useJournal.getState().view).toBe("class"));
    setGrade(1, 5);
    setGrade(2, 2);
    expect(useJournal.getState().grades).toEqual({ 1: 5, 2: 2 });
    expect(draftSize().graded).toBe(2);
    setGrade(2, 2);
    expect(useJournal.getState().grades).toEqual({ 1: 5 });
    setMark(1, "absent");
    expect(useJournal.getState().grades).toEqual({});
    setGrade(1, 4);
    expect(useJournal.getState().grades).toEqual({});      // не был — оценки нет
    setMark(1, "absent");
    setGrade(1, 4);
    expect(useJournal.getState().grades).toEqual({ 1: 4 });
    resetLesson();
    expect(useJournal.getState().grades).toEqual({});
  });
});

describe("оценки", () => {
  it("переключение, средняя и подпись", () => {
    expect(toggleGrade({}, 7, 3)).toEqual({ 7: 3 });
    expect(toggleGrade({ 7: 3 }, 7, 3)).toEqual({});
    expect(toggleGrade({ 7: 3 }, 7, 1)).toEqual({ 7: 1 });
    expect(gradeAverage([])).toBeNull();
    expect(gradeAverage([5, 4, 4])).toBe(4.3);
    expect(gradeText(4.3)).toBe("4,3");
    expect(gradeText(5)).toBe("5,0");
    expect(gradeText(null)).toBe("—");
    expect(lessonGrades({ grades: { 1: 5, 2: 2 } })).toEqual({ count: 2, avg: 3.5 });
    expect(lessonGrades({})).toEqual({ count: 0, avg: null });
  });
});
