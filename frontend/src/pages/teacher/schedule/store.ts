/* «Расписание»: открытый вид (таблица, «Моя неделя», «Учителя», план занятий), неделя, фильтры таблицы, окошко ячейки,
   окна. Заменяет переменные и переключатели static/js/schedule.js (scheduleView, scheduleWeek, scheduleTeacher,
   scheduleClass, scheduleTag, cellPick, setScheduleView, openMyWeek, shiftScheduleWeek, pickScheduleClass,
   pickScheduleTag, pickScheduleTeacher, closeCellPop) и plans.js (plansView, plansClass, plansQuery, openPlans). */
import { create } from "zustand";
import { stateNow } from "../data/api";
import { loadPlans, plansKey } from "../data/side";
import { closeMenus, setRoute, switchPage, useNav } from "../shell/nav";
import { allSchools } from "../shell/roles";
import { currentView } from "./logic";

/** "table" — таблица уроков школы; "plan" — план занятий (#schedule/plan); "mine" — моя неделя по всем школам;
 *  "teachers" — неделя учителей (#schedule/teachers). */
export type ScheduleView = "table" | "plan" | "mine" | "teachers";

/** Открытая ячейка таблицы: draft — отмеченные классы (combine — несколько классов вместе), teachers — учителя урока,
 *  tag — метка урока (undefined — у пустой клетки «как у класса»: подставит сервер). date — день открытой недели. */
export interface CellPick {
  school: number; weekday: number; lesson: number; date: string; combine: boolean;
  draft: Set<number>; teachers: Set<number>; tag: string | null | undefined;
}

export type ScheduleModal =
  | { kind: "entry"; id: number | null }
  | { kind: "bells" }
  | { kind: "tags" }
  | { kind: "log" }
  | { kind: "plan"; id: number | null; classId: number | null };

export interface ScheduleState {
  view: ScheduleView;
  /** 0 — эта неделя, −1 — прошлая, 1 — следующая. */
  week: number;
  /** «Учителя»: открытая неделя учителя (id) или null — все учителя. */
  teacher: number | null;
  /** Фильтры таблицы: класс и метка урока (null — все). */
  cls: number | null;
  tag: string | null;
  cell: CellPick | null;
  modal: ScheduleModal | null;
  /** Виды, которые уже рисовались: у старой страницы их разметка остаётся (скрыта стилями), пока вид не нарисуют снова. */
  rendered: ScheduleView[];
  /** Школа, чья таблица нарисована последней: во «Всех школах» таблица школы остаётся в разметке (скрыта стилями). */
  tableSchool: number | null;
  /** «План занятий»: группировка, фильтр класса (id или ""), поиск. */
  plansView: "class" | "teacher";
  plansClass: string;
  plansQuery: string;
}

export const useSchedule = create<ScheduleState>(() => ({
  view: "table", week: 0, teacher: null, cls: null, tag: null, cell: null, modal: null, rendered: [], tableSchool: null,
  plansView: "class", plansClass: "", plansQuery: "",
}));

const set = useSchedule.setState;
const get = useSchedule.getState;

/* ── Открытый вид ── */

/** Открытый вид с учётом режима (во «Всех школах» таблицы нет). */
export function effectiveView(): ScheduleView { return currentView(stateNow(), useNav.getState().school, get().view); }

/** Отметить, что открытый вид нарисован (renderSchedule у старой панели). */
export function markRendered() {
  const view = effectiveView();
  const school = useNav.getState().school;
  const patch: Partial<ScheduleState> = {};
  if (!get().rendered.includes(view)) patch.rendered = [...get().rendered, view];
  if (view === "table" && get().tableSchool !== school) patch.tableSchool = school;
  if (Object.keys(patch).length) set(patch);
}

/** Переключатель видов вверху страницы. */
export function setScheduleView(view: ScheduleView) {
  if (view === effectiveView()) return;
  set({ view, teacher: null });
  closeMenus();
  // Расписание могли поменять — план пересчитать
  if (view === "plan") void loadPlans(currentPlansKey(), true);
  markRendered();
  setRoute();
}

/** Адрес #schedule/… разобран: вид из адреса; другой вид — неделя всех учителей. */
export function viewFromArg(arg: string) {
  const view: ScheduleView = arg === "plan" || arg === "teachers" ? arg : "table";
  if (view !== get().view) set({ teacher: null });
  set({ view });
}

/** «Моя неделя» из кабинета. */
export function openMyWeek() {
  set({ view: "mine", week: 0 });
  switchPage("schedule");
}

/** «Расписание» → «План занятий» (с «Главной»). */
export function openPlans() {
  set({ view: "plan" });
  switchPage("schedule");
}

export function shiftWeek(step: number) {
  set({ week: step === 0 ? 0 : get().week + step });
  closeCellPop();
}

export function pickClass(id: number | null) { set({ cls: id }); }
export function pickTag(id: string | null) { set({ tag: id }); }

export function pickTeacher(id: number | null) {
  set({ teacher: id });
  window.scrollTo(0, 0);
}

/** Ключ планов для выбранной школы (или «Все школы»). */
export function currentPlansKey() {
  const school = useNav.getState().school;
  return plansKey(school, allSchools(stateNow(), school));
}

/* ── Окошко ячейки ── */

export function cellPopOpen(): boolean { return Boolean(get().cell); }

/** Закрыть окошко; фокус был в нём — вернуть на ячейку. */
export function closeCellPop() {
  const cell = get().cell;
  if (!cell) return;
  const anchor = document.querySelector<HTMLElement>(`#weekGrid [data-cell="${cell.weekday}-${cell.lesson}"]`);
  const inside = Boolean((document.activeElement as Element | null)?.closest?.("#cellPop"));
  set({ cell: null });
  if (anchor && inside) anchor.focus({ preventScroll: true });
}

export function openModal(modal: ScheduleModal) {
  closeMenus();
  set({ modal });
}

export function closeModal() { set({ modal: null }); }

export function openLessonTags() { openModal({ kind: "tags" }); }
export function openScheduleLog() { openModal({ kind: "log" }); }

/** Сбросить (тесты). */
export function resetSchedule() {
  set(useSchedule.getInitialState(), true);
}
