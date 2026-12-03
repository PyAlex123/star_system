/* Окошко ячейки таблицы и открытие окон «Расписания»: класс, объединённые классы, учителя и метка урока — запрос
   PUT /api/schedule/cell. Заменяет openCell, startCombine, toggleCellClass, saveCellCombo, saveCell, pickCellTag,
   pickCellClass, toggleCellTeacher, editCellEntry, openScheduleEntry, openBells из static/js/schedule.js (664–953). */
import { toast } from "../../../shared/ui/Toast";
import { api, reloadState, stateNow } from "../data/api";
import type { PanelState, ScheduleEntry } from "../data/types";
import { cellEntries, lessonLabel, tagById } from "../lib/schedule";
import { combinedName, sortedClasses } from "../lib/time";
import { thisWeekDates, WEEKDAYS_FULL } from "../lib/week";
import { closeMenus, schoolOf, useNav } from "../shell/nav";
import { cellTeacherIds, sameIds, schoolTeachers, weekSchedule } from "./logic";
import { closeCellPop, openModal, useSchedule, type CellPick } from "./store";

const get = useSchedule.getState;

/* ── Фокус в окошке после перерисовки ── */

let pendingFocus: string | null = null;

/** Поставить фокус в окошко на элемент selector — после того как окошко перерисуется. */
export function focusInPop(selector: string) {
  pendingFocus = selector;
  setTimeout(applyPopFocus, 0);
}

export function applyPopFocus() {
  if (!pendingFocus) return;
  const target = document.getElementById("cellPop")?.querySelector<HTMLElement>(pendingFocus);
  pendingFocus = null;
  target?.focus({ preventScroll: true });
}

/* ── Данные ячейки ── */

function ctx() {
  const state = stateNow()!;
  const school = useNav.getState().school;
  return { state, school };
}

/** Занятия ячейки на открытой неделе. */
export function currentCellEntries(state: PanelState, school: number | null, weekday: number, lesson: number): ScheduleEntry[] {
  return cellEntries(state, school, weekday, lesson, weekSchedule(state, school, thisWeekDates(get().week)));
}

function updateCell(patch: Partial<CellPick>) {
  const cell = get().cell;
  if (cell) useSchedule.setState({ cell: { ...cell, ...patch } });
}

function where(state: PanelState, school: number | null, weekday: number, lesson: number): string {
  return `${WEEKDAYS_FULL[weekday - 1]}, ${lessonLabel(schoolOf(state, school), lesson)}`;
}

/* ── Окошко ── */

export function openCell(weekday: number, lesson: number) {
  const cell = get().cell;
  if (cell?.weekday === weekday && cell?.lesson === lesson) { closeCellPop(); return; }
  closeMenus();
  const { state, school } = ctx();
  if (!sortedClasses(state.classes, school).length) { toast("Сначала добавьте классы", "error"); return; }
  const entries = currentCellEntries(state, school, weekday, lesson);
  const ids = [...new Set(entries.map((e) => e.class_id))];
  const date = thisWeekDates(get().week)[weekday - 1];
  useSchedule.setState({ cell: {
    school: school!, weekday, lesson, date, combine: ids.length > 1, draft: new Set(ids),
    teachers: new Set(cellTeacherIds(state, school, entries)), tag: entries.length ? entries[0].tag || null : undefined,
  } });
  focusInPop('[aria-checked="true"], .cp-classes button');
}

/** Режим «несколько классов»: отмечаем классы, потом «Сохранить». */
export function startCombine() {
  if (!get().cell) return;
  updateCell({ combine: true });
  focusInPop(".cp-classes button");
}

export function toggleCellClass(classId: number) {
  const cell = get().cell;
  if (!cell) return;
  const draft = new Set(cell.draft);
  if (draft.has(classId)) draft.delete(classId);
  else draft.add(classId);
  updateCell({ draft });
  focusInPop(`.cp-classes [data-class="${classId}"]`);
}

/** Отмеченные учителя — в порядке списка. */
function teachersPicked(state: PanelState, school: number | null, picks: Set<number>): number[] {
  return schoolTeachers(state, school).map((u) => u.id).filter((id) => picks.has(id));
}

/** Классы урока целиком ([] — убрать урок) и отмеченные учителя. */
async function saveCell(classIds: number[]) {
  const { state, school } = ctx();
  const { weekday, lesson, date, tag, teachers } = get().cell!;
  const json: Record<string, unknown> = {
    school_id: school, weekday, lesson, date, class_ids: classIds, user_ids: teachersPicked(state, school, teachers),
  };
  if (tag !== undefined) json.tag = tag;            // не выбрана у новой клетки — метка класса
  await api("/api/schedule/cell", { method: "PUT", json });
}

export async function saveCellCombo() {
  const cell = get().cell;
  if (!cell) return;
  const { state, school } = ctx();
  const { weekday, lesson, draft } = cell;
  const classes = sortedClasses(state.classes, school).filter((c) => draft.has(c.id));
  try {
    await saveCell(classes.map((c) => c.id));
    closeCellPop();
    const fresh = await reloadState();
    toast(classes.length ? `${combinedName(classes.map((c) => c.name))}: ${where(fresh, school, weekday, lesson)}`
      : `Урок убран: ${where(fresh, school, weekday, lesson)}`, "success");
  } catch (error) {
    toast((error as Error).message, "error");
  }
}

/** Метка урока: повторное нажатие снимает. У занятой клетки — сохраняется сразу. */
export async function pickCellTag(id: string) {
  const cell = get().cell;
  if (!cell) return;
  const { state, school } = ctx();
  const entries = currentCellEntries(state, school, cell.weekday, cell.lesson);
  const before = cell.tag;
  updateCell({ tag: before === id ? (entries.length ? null : undefined) : id });
  if (!entries.length || cell.combine) { focusInPop(`.cp-tags [data-tag="${id}"]`); return; }
  try {
    await saveCell([...new Set(entries.map((e) => e.class_id))]);
    const fresh = await reloadState();
    const tag = get().cell?.tag;
    toast(tag ? `Метка: ${tagById(fresh, tag)?.name}` : "Метка снята", "success");
  } catch (error) {
    updateCell({ tag: before });
    toast((error as Error).message, "error");
  }
  focusInPop(`.cp-tags [data-tag="${id}"]`);
}

export async function pickCellClass(classId: number | null) {
  const cell = get().cell;
  if (!cell) return;
  const { state, school } = ctx();
  const { weekday, lesson } = cell;
  const entries = currentCellEntries(state, school, weekday, lesson);
  const ids = [...new Set(entries.map((e) => e.class_id))];
  if (ids.length === 1 && ids[0] === classId && sameIds(cell.teachers, cellTeacherIds(state, school, entries))
      && (cell.tag || null) === (entries[0].tag || null)) { closeCellPop(); return; }
  try {
    await saveCell(classId ? [classId] : []);
    closeCellPop();
    const fresh = await reloadState();
    toast(classId ? `${fresh.classes.find((c) => c.id === classId)?.name || "Класс"}: ${where(fresh, school, weekday, lesson)}`
      : `Урок убран: ${where(fresh, school, weekday, lesson)}`, "success");
  } catch (error) {
    toast((error as Error).message, "error");
  }
}

/** Галочка учителя. Пустая клетка — выбор применится вместе с классом; «несколько классов» — по «Сохранить»;
 *  у занятой клетки — сохраняется сразу. */
export async function toggleCellTeacher(id: number) {
  const cell = get().cell;
  if (!cell) return;
  const picks = new Set(cell.teachers);
  if (picks.has(id)) picks.delete(id);
  else picks.add(id);
  updateCell({ teachers: picks });
  const { state, school } = ctx();
  const entries = currentCellEntries(state, school, cell.weekday, cell.lesson);
  if (!entries.length || cell.combine) { focusInPop(`[data-teacher="${id}"]`); return; }
  try {
    await saveCell([...new Set(entries.map((e) => e.class_id))]);
    await reloadState();
    toast(picks.size > 1 ? "Учителя сохранены" : "Учитель сохранён", "success");
  } catch (error) {
    const back = new Set(get().cell?.teachers || []);
    if (back.has(id)) back.delete(id);
    else back.add(id);
    updateCell({ teachers: back });
    toast((error as Error).message, "error");
  }
  focusInPop(`[data-teacher="${id}"]`);
}

/* ── Окна ── */

export function openScheduleEntry(id: number | null = null) {
  const { state, school } = ctx();
  if (!school) { toast("Сначала выберите школу", "error"); return; }
  if (!sortedClasses(state.classes, school).length) { toast("Сначала добавьте классы", "error"); return; }
  openModal({ kind: "entry", id });
}

export function editCellEntry(id: number) {
  closeCellPop();
  openScheduleEntry(id);
}

export function openBells() {
  const { state, school } = ctx();
  if (!schoolOf(state, school)) { toast("Сначала выберите школу", "error"); return; }
  openModal({ kind: "bells" });
}
