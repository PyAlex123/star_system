/* «Расписание» и «План занятий»: чистые правила. Случаи — из tests/test_frontend.py (test_make_bells, test_bells_error,
   test_visible_days, test_combined_name, test_plan_dates_and_state, test_plan_progress_text, test_plan_summary_and_groups):
   те же входы и ожидания; неделя сотрудника и «Учителя» — в lib/week.test.ts. Ещё — виды страницы, адрес
   #schedule/…, срок и автор занятия. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { queryClient, STATE_KEY } from "../data/api";
import type { PanelState, ScheduleEntry, Staff } from "../data/types";
import { planDates, planGroupsByTeacher, planProgressText, planStateLabel, planSummary, type Plan, type PlanStatus } from "../lib/plans";
import { combinedName } from "../lib/time";
import { applyRoute, currentHash, resetNav, setRoute, useNav } from "../shell/nav";
import {
  bellsError, changedAt, classDefaultTag, currentView, dayBefore, entryAuthor, entryBoundsLabel, lessonsInUse, makeBells,
  nextWeekdayDate, scheduleViews, shortDate, visibleDays,
} from "./logic";
import { markRendered, resetSchedule, setScheduleView, useSchedule } from "./store";
import { unwireSchedule, wireSchedule } from "./wiring";

describe("время уроков", () => {
  it("makeBells: по порядку, за полночь не уходим", () => {
    expect(makeBells("08:00", 45, 10, 3)).toEqual([
      { start: "08:00", end: "08:45" }, { start: "08:55", end: "09:40" }, { start: "09:50", end: "10:35" }]);
    expect(makeBells("22:00", 45, 15, 5)).toHaveLength(2);
  });

  it("bellsError", () => {
    expect(bellsError([{ start: "08:00", end: "08:45" }, { start: "08:55", end: "09:40" }])).toBe("");
    expect(bellsError([])).toBe("Нужен хотя бы один урок");
    expect(bellsError([{ start: "08:00", end: "08:45" }, { start: "08:30", end: "09:15" }])).toContain("2-й урок начинается раньше");
    expect(bellsError([{ start: "09:00", end: "08:00" }])).toContain("позже");
    expect(bellsError([{ start: "", end: "08:00" }])).toContain("Заполните");
  });

  it("visibleDays: занятие в субботу видно и без учебной субботы", () => {
    expect(visibleDays(5, [])).toBe(5);
    expect(visibleDays(5, [{ weekday: 6 }])).toBe(6);
    expect(visibleDays(6, [{ weekday: 2 }])).toBe(6);
  });

  it("combinedName: объединённые классы — коротко, как в школьном расписании", () => {
    expect(combinedName(["5-А"])).toBe("5-А");
    expect(combinedName(["8-А", "8-Б", "8-В"])).toBe("8-АБВ");
    expect(combinedName(["7-А", "7-В", "9-Б"])).toBe("7-АВ + 9-Б");
    expect(combinedName(["10А", "Кружок робототехники"])).toBe("10-А + Кружок робототехники");
  });
});

/* ── План занятий ── */

const planOf = (status: Partial<PlanStatus>, dateFrom = "2026-11-02", dateTo = "2026-12-27") =>
  ({ date_from: dateFrom, date_to: dateTo, status: status as PlanStatus });

describe("план занятий", () => {
  it("даты и состояние", () => {
    expect(planDates("2026-09-01", "2026-10-31")).toBe("01.09 – 31.10.2026");
    expect(planDates("2026-12-01", "2027-01-31")).toBe("01.12.2026 – 31.01.2027");
    expect(planStateLabel({ state: "full", diff: 0 })).toEqual({ text: "Полный", cls: "tag-ok" });
    expect(planStateLabel({ state: "short", diff: 3 }).text).toBe("Не хватает 3 в расписании");
    expect(planStateLabel({ state: "over", diff: 2 }).text).toBe("Больше расписания на 2");
  });

  it.each([
    [{ planned: 16, scheduled: 16, held: 9, ahead: 7, on_track: true, behind: 0 }, "2026-11-28",
      "До конца периода ещё 7 уроков — успеваем", false],
    [{ planned: 16, scheduled: 14, held: 9, ahead: 5, on_track: false, behind: 2 }, "2026-11-28",
      "До конца периода ещё 5 уроков — не успеваем на 2", true],
    [{ planned: 16, scheduled: 16, held: 16, ahead: 2, on_track: true, behind: 0 }, "2026-11-28", "План выполнен", false],
    [{ planned: 16, scheduled: 16, held: 0, ahead: 16, on_track: true, behind: 0 }, "2026-10-30",
      "Начнётся 02.11 · по расписанию выйдет 16 уроков", false],
    [{ planned: 16, scheduled: 16, held: 14, ahead: 0, on_track: false, behind: 2 }, "2026-12-28",
      "Период закончился — проведено 14 из 16, на 2 урока меньше плана", true],
    [{ planned: 16, scheduled: 16, held: 16, ahead: 0, on_track: true, behind: 0 }, "2026-12-28",
      "Период закончился — проведено 16 из 16", false],
  ])("строка под полоской: %o на %s", (status, today, text, late) => {
    expect(planProgressText(planOf(status), today)).toEqual({ text, late });
  });

  it("сводка и группы по учителям", () => {
    const plans = [
      { id: 1, class_id: 1, date_from: "2026-11-02", date_to: "2026-12-27", teachers: [7, 8], status: { planned: 16, held: 9, on_track: true } },
      { id: 2, class_id: 2, date_from: "2026-11-02", date_to: "2026-12-27", teachers: [], status: { planned: 10, held: 12, on_track: true } },
      { id: 3, class_id: 3, date_from: "2026-11-02", date_to: "2026-12-27", teachers: [8], status: { planned: 12, held: 2, on_track: false } },
      { id: 4, class_id: 1, date_from: "2026-09-01", date_to: "2026-10-31", teachers: [7], status: { planned: 16, held: 3, on_track: false } },
    ] as unknown as Plan[];
    const s = planSummary(plans, "2026-11-28");
    expect([s.held, s.planned, s.count, s.behind.map((p) => p.id)], "прошедший план — не в сводке; сверх плана не считается")
      .toEqual([9 + 10 + 2, 16 + 10 + 12, 3, [3]]);
    expect(planGroupsByTeacher(plans).map((g) => [g.teacher, g.plans.map((p) => p.id)]), "план — у каждого учителя класса, без учителя — в конце")
      .toEqual([[7, [1, 4]], [8, [1, 3]], [null, [2]]]);
  });
});

/* ── Занятие: срок, автор, метка ── */

const E = (x: Partial<ScheduleEntry>): ScheduleEntry => ({
  id: 0, class_id: 1, weekday: 1, start: "09:00", end: "09:45", lesson: null, room: "", user_id: 2, created_at: "2026-09-01",
  valid_from: null, valid_to: null, ...x,
});
const NOW = new Date(2026, 10, 25, 10, 20);       // среда, 25.11.2026

describe("занятие", () => {
  it("срок на карточке: «до», «с», «с–по»; прошедшее «с» не пишем", () => {
    expect(entryBoundsLabel(E({}), "2026-11-25", NOW)).toBe("");
    expect(entryBoundsLabel(E({ valid_to: "2026-12-31" }), "2026-11-25", NOW)).toBe("до 31.12");
    expect(entryBoundsLabel(E({ valid_from: "2026-12-01" }), "2026-11-25", NOW)).toBe("с 01.12");
    expect(entryBoundsLabel(E({ valid_from: "2026-11-01" }), "2026-11-25", NOW)).toBe("");
    expect(entryBoundsLabel(E({ valid_from: "2026-12-01", valid_to: "2027-01-31" }), "2026-11-25", NOW)).toBe("01.12–31.01.27");
    expect(shortDate("2025-11-24", NOW)).toBe("24.11.25");
  });

  it("новое время с даты: накануне и ближайший такой же день недели", () => {
    expect(dayBefore("2026-12-01")).toBe("2026-11-30");
    expect(dayBefore("2027-01-01")).toBe("2026-12-31");
    expect(nextWeekdayDate(3, NOW), "сегодня среда — следующая среда").toBe("2026-12-02");
    expect(nextWeekdayDate(5, NOW)).toBe("2026-11-27");
    expect(nextWeekdayDate(1, NOW)).toBe("2026-11-30");
  });

  it("кто изменил", () => {
    expect(entryAuthor(E({}), NOW)).toBe("");
    const at = new Date(2026, 10, 25, 14, 5).toISOString();
    expect(entryAuthor({ ...E({}), updated_by_name: "Каримова", updated_by_role: "school_admin", updated_at: at }, NOW))
      .toBe("Изменено: Каримова (администрация школы), сегодня, 14:05");
    expect(changedAt(new Date(2026, 10, 3, 9, 0).toISOString(), NOW)).toBe("03.11, 09:00");
    expect(changedAt("не дата", NOW)).toBe("");
  });

  it("метка нового урока — самая частая у класса; уроки, на которых стоят занятия", () => {
    const state = { schedule: [E({ tag: "t2" }), E({ tag: "t1" }), E({ tag: "t2", lesson: 3 }), E({ tag: "t1", valid_to: "2026-01-01" }),
                               E({ class_id: 2, tag: "t1", lesson: 102 })],
                    classes: [{ id: 1, school_id: 1, name: "5-А" }, { id: 2, school_id: 1, name: "5-Б" }] } as unknown as PanelState;
    expect(classDefaultTag(state, 1, "2026-11-25")).toBe("t2");
    expect(classDefaultTag(state, 3, "2026-11-25")).toBeNull();
    expect([...lessonsInUse(state, 1, "2026-11-25")].sort()).toEqual([102, 3]);
  });
});

/* ── Виды страницы и адрес ── */

const admin: Staff = { id: 1, name: "Админ", role: "superadmin" };
const teacher: Staff = { id: 2, name: "Каримова", role: "teacher", posts: { "1": ["teacher"], "2": ["teacher"] } };
const director: Staff = { id: 3, name: "Директор", role: "school_admin", posts: { "1": ["director"] } };
const panel = (me: Staff, schedule: ScheduleEntry[] = []): PanelState => ({
  schools: [{ id: 1, name: "Школа" }, { id: 2, name: "Звёздочка" }],
  classes: [{ id: 1, school_id: 1, name: "5-А" }, { id: 2, school_id: 2, name: "Нулевка" }] as PanelState["classes"],
  students: [], lessons: [], schedule, me, users: [admin, teacher, director],
});

describe("виды страницы", () => {
  it("в школе — таблица, своя неделя (если есть уроки), план; во «Всех школах» — без таблицы", () => {
    const keys = (state: PanelState, school: number | null) => scheduleViews(state, school).map(([key]) => key);
    expect(keys(panel(teacher), 1)).toEqual(["table", "plan"]);
    expect(keys(panel(teacher, [E({ user_id: 2 })]), 1)).toEqual(["table", "mine", "plan"]);
    expect(keys(panel(teacher), null), "учитель без уроков — своя неделя всё равно").toEqual(["mine", "plan"]);
    expect(keys(panel(admin), null), "администратору — сначала «Учителя»").toEqual(["teachers", "plan"]);
    expect(keys(panel(director), null)).toEqual(["teachers", "plan"]);
    expect(currentView(panel(admin), null, "table"), "#schedule во «Всех школах» — первый вид").toBe("teachers");
    expect(currentView(panel(admin), 1, "teachers"), "в школе «Учителей» нет — таблица").toBe("table");
    expect(currentView(panel(teacher), null, "plan")).toBe("plan");
  });
});

describe("адрес #schedule/…", () => {
  beforeEach(() => {
    window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;     // в jsdom прокрутки нет
  });
  afterEach(() => {
    resetNav();
    resetSchedule();
    unwireSchedule();
    queryClient.clear();
  });

  it("вид из адреса; во «Всех школах» #schedule — «Учителя», выбранный вид — в адресе", () => {
    wireSchedule();
    queryClient.setQueryData(STATE_KEY, panel(admin));
    applyRoute("#schedule/plan");
    expect(useNav.getState().page).toBe("schedule");
    expect(useSchedule.getState().view).toBe("plan");
    expect(currentHash()).toBe("#schedule/plan");
    applyRoute("#schedule");
    expect(useSchedule.getState().view).toBe("table");
    expect(currentHash(), "у администратора во «Всех школах» таблицы нет").toBe("#schedule/teachers");
    setScheduleView("plan");
    expect(window.location.hash).toBe("#schedule/plan");
    useNav.setState({ school: 1 });
    expect(currentHash(), "в школе — таблица").toBe("#schedule/plan");
    setScheduleView("table");
    expect(currentHash()).toBe("#schedule");
    setRoute(true);
    expect(window.location.hash).toBe("#schedule");
  });

  it("смена вида закрывает неделю учителя; нарисованные виды помнятся", () => {
    wireSchedule();
    queryClient.setQueryData(STATE_KEY, panel(admin));
    useNav.setState({ school: 1 });
    markRendered();
    useSchedule.setState({ teacher: 2 });
    setScheduleView("plan");
    expect(useSchedule.getState()).toMatchObject({ view: "plan", teacher: null, rendered: ["table", "plan"], tableSchool: 1 });
    useNav.setState({ school: null });
    expect(useSchedule.getState().rendered, "во «Всех школах» нарисован план").toEqual(["table", "plan"]);
    expect(useSchedule.getState().tableSchool, "таблица — от школы, где была открыта").toBe(1);
  });
});
