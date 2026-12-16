/* Журнал: «Сегодня» (плитки) или журнал класса / общего урока, дата урока, черновик звёзд и посещаемости,
   открытые окошки строк и окна. Заменяет переменные и функции static/js/teacher.js: activeClass, jointClasses,
   journalView, draft, draftMarks, panelId, rowPop, showPasswords, flippedPasswords; selectClass, openJoint,
   goJournalHome, leaveDraftGuard, setLessonDate, onLessonDateChange, setDraft, setMark, togglePop,
   togglePassword(s), openPanel, closePanel (строки 522–595, 786–835, 973–1045, 1280–1400). */
import { create } from "zustand";
import { toast } from "../../../shared/ui/Toast";
import { currentTheme } from "../../../shared/theme/theme";
import { stateNow } from "../data/api";
import type { PanelState, Student } from "../data/types";
import { isAway, toggleMark, type Mark } from "../lib/attendance";
import { toggleGrade } from "../lib/grades";
import { sortedClasses } from "../lib/time";
import { confirmAsk } from "../shell/dialogs";
import { closeMenus, leaveVisit, setArg, setRoute, showPage, useNav, visitSchool } from "../shell/nav";
import {
  classGotOn, clampDraft, localToday, PANEL_THEMES, starWord, trimDraft, usedBank,
} from "./logic";

export type RowPop = { kind: "code" | "more"; id: number } | null;

export type JournalModal =
  | { kind: "classes"; school: number } | { kind: "class" } | { kind: "joint" } | { kind: "finish" } | { kind: "paste" }
  | { kind: "give"; id: number } | { kind: "deduct"; id: number } | { kind: "qr"; id: number }
  | { kind: "activity"; data: ActivityData };

/** Ответ /api/stats/student/<id> для окна «Активность». */
export interface ActivityData {
  student: { name: string; class_name: string; total_stars: number; avatar?: { type?: string; value?: string } | null };
  activity: {
    earned: number; week: number; month: number; streak: number; prizes: number; weeks: Array<{ week: string; stars: number }>;
    lessons_30: number; lessons_30_with_stars: number; last_star?: string | null; idle: boolean; idle_lessons: number; last_seen?: string | null;
  };
  attendance?: { month: { lessons: number; rate: number | null; missed: number }; all: { lessons: number; rate: number | null; missed: number } } | null;
}

export interface JournalState {
  view: "home" | "class";
  classId: number | null;
  joint: number[] | null;
  /** Дата урока в поле «Дата» ("" — сегодня). */
  day: string;
  draft: Record<number, number>;
  marks: Record<number, Mark>;
  /** Оценки урока 1–5 (черновик, как звёзды и отметки). */
  grades: Record<number, number>;
  panelId: number | null;
  rowPop: RowPop;
  /** Меню «⋯» класса (координаты на экране) или null. */
  classMenu: { left: number; top: number } | null;
  showPasswords: boolean;
  flipped: number[];
  modal: JournalModal | null;
  /** Что показывает журнал класса: «Урок» — посещение и звёзды; «Ученики и входы» — коды входа, QR, призы. */
  mode: JournalMode;
}

export type JournalMode = "lesson" | "roster";

export const useJournal = create<JournalState>(() => ({
  view: "home", classId: null, joint: null, day: "", draft: {}, marks: {}, grades: {}, panelId: null, rowPop: null,
  classMenu: null, showPasswords: false, flipped: [], modal: null, mode: "lesson",
}));

const set = useJournal.setState;
const get = useJournal.getState;

const EMPTY = { draft: {}, marks: {}, grades: {}, panelId: null, rowPop: null } as const;

export function lessonDay(): string { return get().day || localToday(); }

export function hasPanel(): boolean { return PANEL_THEMES.includes(currentTheme()); }

/* ── Кто в журнале ── */

export function classStudents(state: PanelState, classId: number | null): Student[] {
  return state.students.filter((s) => s.class_id === classId).sort((a, b) => a.name.localeCompare(b.name, "ru"));
}

export function journalClassIds(j: Pick<JournalState, "joint" | "classId"> = get()): number[] {
  return j.joint || (j.classId ? [j.classId] : []);
}

export function journalStudents(state: PanelState, j: Pick<JournalState, "joint" | "classId"> = get()): Student[] {
  return journalClassIds(j).flatMap((id) => classStudents(state, id));
}

export function jointTitle(state: PanelState, joint: number[] | null): string {
  return (joint || []).map((id) => state.classes.find((c) => c.id === id)?.name || "").join(" + ");
}

/** Черновик урока: сколько звёзд поставлено, сколько учеников отмечено и сколько оценок. */
export function draftSize(): { sum: number; marked: number; graded: number } {
  const state = stateNow();
  const j = get();
  if (!state || j.view !== "class") return { sum: 0, marked: 0, graded: 0 };
  const list = journalStudents(state);
  return { sum: usedBank(j.draft, list), marked: list.filter((s) => j.marks[s.id]).length,
           graded: list.filter((s) => j.grades[s.id]).length };
}

/* ── Адрес: #journal, #journal/12, #journal/12+13 ── */

function writeRoute() {
  const j = get();
  setArg("journal", j.view === "class" ? journalClassIds(j).join("+") : "");
  setRoute();
}

/** Адрес → журнал (applyRoute): известные классы выбранной школы, иначе — плитки. */
export function fromArg(arg: string) {
  const state = stateNow();
  if (!state) return;
  const known = sortedClasses(state.classes, useNav.getState().school).map((c) => c.id);
  const wanted = String(arg || "").split("+").map(Number);
  const ids = known.filter((id) => wanted.includes(id));
  const j = get();
  const open = j.view === "class" ? journalClassIds(j).join("+") : "";
  if (open === ids.join("+")) return;
  set({
    ...EMPTY,
    joint: ids.length > 1 ? ids : null,
    view: ids.length ? "class" : "home",
    ...(ids.length ? { classId: ids[0] } : {}),
  });
}

/* ── Черновик: прежде чем уйти из класса — спросить ── */

/** Звёзды или отметки поставлены, но урок не завершён: спросить; согласились — черновик пропадает. */
export async function leaveDraft(): Promise<boolean> {
  const { sum, marked, graded } = draftSize();
  if (!sum && !marked && !graded) return true;
  const ok = await confirmAsk(sum ? "Звёзды не начислены" : "Урок не отмечен",
    sum ? `Вы поставили ${sum} ${starWord(sum)}, но урок не завершён. Если уйти, они пропадут.`
      : graded ? `Оценки (${graded}) ещё не сохранены — урок не завершён. Если уйти, они пропадут.`
      : `Отметки посещаемости (${marked}) ещё не сохранены — урок не завершён. Если уйти, они пропадут.`,
    sum ? "Уйти без начисления" : "Уйти без сохранения");
  if (ok) set({ draft: {}, marks: {}, grades: {} });
  return ok;
}

async function guarded(action: () => void) {
  if (await leaveDraft()) action();
}

/** Класс другой школы (из «Всех школ», задачи или «Моей недели») — в его школу на время. */
function visitClassSchool(id: number) {
  const school = stateNow()?.classes.find((c) => c.id === id)?.school_id;
  if (school !== undefined && school !== useNav.getState().school) visitSchool(school);
}

/** Открыть журнал класса (из плитки или полоски уроков дня). */
export function selectClass(id: number) {
  const j = get();
  if (j.view === "class" && !j.joint && j.classId === id) return;
  void guarded(() => {
    visitClassSchool(id);
    set({ ...EMPTY, joint: null, classId: id, view: "class" });
    writeRoute();
    window.scrollTo(0, 0);
  });
}

/** Общий журнал классов ids — из плитки урока или окна «Провести вместе с…». */
export function openJoint(ids: number[]) {
  const state = stateNow();
  if (!state) return;
  // Общий урок — классы одной школы; из «Всех школ» — на время в неё
  const school = state.classes.find((c) => c.id === ids[0])?.school_id ?? null;
  const list = sortedClasses(state.classes, school).map((c) => c.id).filter((id) => ids.includes(id));
  if (list.length < 2) { if (list.length) selectClass(list[0]); return; }
  const j = get();
  if (j.view === "class" && j.joint?.join() === list.join()) return;
  void guarded(() => {
    visitClassSchool(list[0]);
    set({ ...EMPTY, joint: list, classId: list[0], view: "class" });
    writeRoute();
    window.scrollTo(0, 0);
  });
}

/** Открыть журнал класса (или общий урок) на дату урока — с «Главной». */
export function openJournalAt(date: string, ids: number[]) {
  void guarded(() => {
    visitClassSchool(ids[0]);
    set({ ...EMPTY, joint: null, view: "home" });
    showPage("journal");
    setLessonDate(date);
    if (ids.length > 1) openJoint(ids);
    else selectClass(ids[0]);
  });
}

/** Назад к плиткам уроков и классов. */
export function goJournalHome() {
  if (get().view !== "class") return;
  void guarded(() => {
    set({ ...EMPTY, joint: null, view: "home" });
    leaveVisit();
    writeRoute();
    window.scrollTo(0, 0);
  });
}

/** Сменилась школа — журнал к плиткам, класс — первый в школе. */
export function resetForSchool(school: number | null) {
  const state = stateNow();
  const first = state ? sortedClasses(state.classes, school)[0]?.id ?? null : null;
  set({ ...EMPTY, joint: null, view: "home", classId: first, classMenu: null });
  setArg("journal", "");
}

/** Новый снимок: класс или общий урок пропали — к плиткам (loadState). */
export function afterState(state: PanelState) {
  const school = useNav.getState().school;
  const classes = sortedClasses(state.classes, school);
  const j = get();
  if (!classes.some((c) => c.id === j.classId)) {
    set({ classId: classes[0]?.id ?? null, draft: {}, marks: {}, grades: {}, view: "home" });
  }
  if (j.joint && !j.joint.every((id) => classes.some((c) => c.id === id))) {
    set({ joint: null, draft: {}, marks: {}, grades: {}, view: "home" });
  }
  if (j.panelId && !state.students.some((s) => s.id === j.panelId)) set({ panelId: null });
}

/* ── Дата урока ── */

export function setLessonDate(iso: string) {
  const state = stateNow();
  set({ day: iso });
  if (!state) return;
  const list = journalStudents(state);
  set({ draft: trimDraft(get().draft, list, lessonDay(), classGotOn(state.lessons, journalClassIds(), lessonDay())) });
}

/* ── Звёзды и посещаемость ── */

export function setDraft(studentId: number, wanted: number) {
  const state = stateNow();
  if (!state) return;
  const j = get();
  const student = state.students.find((s) => s.id === studentId) || null;
  const list = journalStudents(state);
  const day = lessonDay();
  const others = list.reduce((sum, s) => (s.id === studentId ? sum : sum + (j.draft[s.id] || 0)), 0);
  const { value, error } = clampDraft({
    value: wanted, student, away: isAway(j.marks[studentId]), day,
    given: classGotOn(state.lessons, journalClassIds(j), day), others, joint: Boolean(j.joint),
  });
  if (error) toast(error, "error");
  if (value < 0) return;
  set({ draft: { ...j.draft, [studentId]: value } });
}

export function setMark(studentId: number, status: Mark) {
  const j = get();
  const next = toggleMark(j.draft, j.marks, studentId, status);
  // Не был или уважительная — оценки за урок нет
  const grades = { ...j.grades };
  if (isAway(next.marks[studentId])) delete grades[studentId];
  set({ draft: next.draft, marks: next.marks, grades });
}

/** Оценка 1–5: повторное нажатие снимает. Ученику, которого не было, — нельзя. */
export function setGrade(studentId: number, grade: number) {
  const j = get();
  if (isAway(j.marks[studentId])) return;
  set({ grades: toggleGrade(j.grades, studentId, grade) });
}

export function resetLesson() { set({ draft: {}, marks: {}, grades: {} }); }

/* ── Окошки строк, меню класса, пароли, панель ученика ── */

export function togglePop(kind: "code" | "more", id: number) {
  const j = get();
  closeMenus(false);
  set({ classMenu: null, rowPop: j.rowPop?.kind === kind && j.rowPop.id === id ? null : { kind, id } });
}

export function closeRowPops() {
  if (get().rowPop || get().classMenu) set({ rowPop: null, classMenu: null });
}

export function openClassMenu(anchor: DOMRect) {
  if (get().classMenu) { closeMenus(); return; }
  closeMenus();
  set({ classMenu: { left: Math.max(8, anchor.left - 8), top: anchor.bottom + 4 } });
}

export function showLoginFor(id: number) {
  if (hasPanel()) { set({ rowPop: null }); openPanel(id); return; }
  // Окошко входа растёт из колонки «Вход» — она есть только в режиме «Ученики и входы»
  set({ rowPop: { kind: "code", id }, mode: "roster" });
}

export function togglePassword(id: number) {
  const { flipped } = get();
  set({ flipped: flipped.includes(id) ? flipped.filter((x) => x !== id) : [...flipped, id] });
}

/** Режим журнала класса; окошки строк закрываются — их кнопки могли скрыться. */
export function setJournalMode(mode: JournalMode) {
  set({ mode, rowPop: null });
}

export function togglePasswords() {
  set({ showPasswords: !get().showPasswords, flipped: [] });
}

export function passwordVisible(id: number): boolean {
  const j = get();
  return j.showPasswords !== j.flipped.includes(id);
}

export function openPanel(id: number) {
  if (!hasPanel()) return;
  set({ panelId: id, rowPop: null });
}

export function closePanel() {
  const id = get().panelId;
  set({ panelId: null });
  setTimeout(() => document.querySelector<HTMLElement>(`#tableHost .jt-row[data-id="${id}"]`)?.focus(), 0);
}

/* ── Окна ── */

export function openModal(modal: JournalModal) {
  closeMenus();
  set({ rowPop: null, modal });
}

export function closeModal() { set({ modal: null }); }

/** Сбросить (тесты). */
export function resetJournal() {
  set(useJournal.getInitialState(), true);
}
