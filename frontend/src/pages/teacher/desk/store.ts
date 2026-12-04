/* «Задачи» (#tasks): вид, фильтры, список с сервера, открытая задача и окна. Заменяет переменные и действия
   static/js/desk.js: openDeskList, setDeskKind, setDeskBox, setDeskState, onDeskQuery, onDeskFilter, loadDesk,
   deskChanged, openDeskTask, deskJournalTarget, openDeskJournal, sendDeskComment, finishDeskTask, reopenDeskTask,
   answerDeskRequest, deleteDeskTask, openDeskNew, editDeskTask, openDeskRequest (строки 15–31, 141–198, 282–289,
   356–573, 640–647). Корзины («просрочены · сегодня · позже») считает сервер по часам школ. */
import { create } from "zustand";
import { quoted } from "../../../shared/lib/words";
import { toast } from "../../../shared/ui/Toast";
import { api, stateNow } from "../data/api";
import { loadDeskHome } from "../data/side";
import type { SchoolClass } from "../data/types";
import { localToday } from "../journal/logic";
import { openJournalAt, openPanel } from "../journal/store";
import { DESK_STATUS, type DeskTask, type DeskView } from "../lib/desk";
import { refreshDeskBadge } from "../shell/badges";
import { confirmAction } from "../shell/dialogs";
import { onRoute, switchPage, useNav } from "../shell/nav";
import { canDesk, isAdmin, teachesIn } from "../shell/roles";

export type DeskKind = "task" | "request";

export interface DeskList { tasks: DeskTask[]; counts: Record<string, number>; closed?: number }

/** Связи задачи в окне: школа → класс → ученик (необязательно). */
export interface DeskLinks { school_id: number | null; class_id: number | null; student_id: number | null }

interface DeskState {
  kind: DeskKind;
  box: string;
  status: "open" | "closed";
  query: string;
  /** Фильтры руководства: школа и сотрудник (id строкой, "" — все). */
  school: string;
  person: string;
  /** Ответ /api/desk/tasks: { tasks, counts, closed }. */
  data: DeskList | null;
  /** Ошибка последней загрузки (список показывает её до следующего ответа). */
  error: string | null;
  /** Плитки просьб — по последнему списку открытых. */
  requestCounts: { all: number; new: number; in_work: number };
  /** Открытая задача; viewSeq растёт при каждой загрузке (поле ответа рисуется заново). */
  view: DeskView | null;
  viewOpen: boolean;
  viewSeq: number;
  /** Окно задачи: edit — правка или null — новая; seq — новое открытие (поля заново). */
  taskModal: { edit: DeskTask | null; seq: number } | null;
  /** Окно просьбы: школа по умолчанию. */
  requestModal: { links: DeskLinks; seq: number } | null;
}

const INITIAL: DeskState = {
  kind: "task", box: "all", status: "open", query: "", school: "", person: "", data: null, error: null,
  requestCounts: { all: 0, new: 0, in_work: 0 }, view: null, viewOpen: false, viewSeq: 0, taskModal: null, requestModal: null,
};

export const useDesk = create<DeskState>(() => ({ ...INITIAL }));

const set = useDesk.setState;
const get = useDesk.getState;
let seq = 0;          // последний запрос списка (старые ответы не перерисовывают)
let modalSeq = 0;

/* ── Список ── */

export async function loadDesk() {
  const me = stateNow()?.me;
  if (!canDesk(me)) return;
  const d = get();
  const box = d.kind === "request" ? "all" : d.box;
  const params = new URLSearchParams({ kind: d.kind, box, status: d.status });
  if (d.query.trim()) params.set("q", d.query.trim());
  if (isAdmin(me) && d.school) params.set("school_id", d.school);
  if (isAdmin(me) && d.person) params.set("assignee_id", d.person);
  const mine = ++seq;
  try {
    const data = await api<DeskList>(`/api/desk/tasks?${params}`);
    if (mine !== seq) return;
    const now = get();
    // Плитки просьб считаются из открытых; у закрытых — прежние числа
    const requestCounts = now.kind === "request" && now.status === "open"
      ? { all: data.tasks.length, new: data.tasks.filter((t) => t.status === "new").length,
          in_work: data.tasks.filter((t) => t.status === "in_work").length }
      : now.requestCounts;
    set({ data, error: null, requestCounts });
  } catch (error) {
    if (mine !== seq) return;
    set({ error: (error as Error).message });
  }
}

/** «Все задачи» с «Главной»: раздел и, если нужно, вид. */
export function openDeskList(kind: DeskKind | null = null) {
  if (kind) set({ kind, box: "all", status: "open" });
  switchPage("tasks");
}

/** «Задачи» со страницы сотрудника: задачи с фильтром по исполнителю (setDeskKind сбросил бы фильтр). */
export function openDeskPerson(id: number) {
  set({ kind: "task", box: "all", status: "open", person: String(id) });
  switchPage("tasks");
}

export function setDeskKind(kind: DeskKind) {
  if (kind === get().kind) return;
  set({ kind, box: "all", status: "open", person: "" });
  void loadDesk();
}

export function setDeskBox(box: string) {
  set({ box, status: "open" });
  void loadDesk();
}

export function setDeskState(status: "open" | "closed") {
  set(status === "closed" ? { status, box: "all" } : { status });
  void loadDesk();
}

export function setDeskQuery(query: string) {
  set({ query });
  void loadDesk();
}

export function setDeskFilter(school: string, person: string) {
  set({ school, person });
  void loadDesk();
}

/** После любого изменения: список, значок и «Главная». */
export function deskChanged() {
  void refreshDeskBadge(true);
  const page = useNav.getState().page;
  if (page === "tasks") void loadDesk();
  if (page === "home") void loadDeskHome(true);
}

/* ── Окно задачи ── */

export async function openDeskTask(id: number) {
  let view: DeskView;
  try {
    view = await api<DeskView>(`/api/desk/tasks/${id}`);
  } catch (error) {
    toast((error as Error).message, "error");
    return;
  }
  set({ view, viewOpen: true, viewSeq: get().viewSeq + 1 });
  // Открыли — «новое» прочитано: строка списка
  const data = get().data;
  if (useNav.getState().page === "tasks" && data?.tasks.some((t) => t.id === id && t.unseen)) {
    set({ data: { ...data, tasks: data.tasks.map((t) => (t.id === id ? { ...t, unseen: false } : t)) } });
  }
}

export function closeDeskView() { set({ viewOpen: false }); }

/** Куда ведёт «Открыть в журнале»: класс задачи, если человек ведёт уроки в его школе. */
export function deskJournalTarget(task: DeskTask): SchoolClass | null {
  const state = stateNow();
  const cls = task.class_id ? state?.classes.find((c) => c.id === task.class_id) || null : null;
  if (!cls || !teachesIn(state?.me, cls.school_id)) return null;
  return cls;
}

export function openDeskJournal() {
  const task = get().view?.task;
  const cls = task && deskJournalTarget(task);
  if (!task || !cls) return;
  closeDeskView();
  openJournalAt(localToday(), [cls.id]);
  if (task.student_id && stateNow()?.students.some((s) => s.id === task.student_id)) openPanel(task.student_id);
}

/** Комментарий. true — отправлен (поле можно очистить). */
export async function sendDeskComment(body: string): Promise<boolean> {
  const view = get().view;
  if (!view) return false;
  try {
    const data = await api<{ comments: DeskView["comments"] }>(`/api/desk/tasks/${view.task.id}/comments`, { method: "POST", json: { body } });
    set({ view: { ...view, comments: data.comments }, viewSeq: get().viewSeq + 1 });
    deskChanged();
    return true;
  } catch (error) {
    toast((error as Error).message, "error");
    return false;
  }
}

export async function finishDeskTask(comment: string): Promise<boolean> {
  const view = get().view;
  if (!view) return false;
  try {
    await api(`/api/desk/tasks/${view.task.id}/done`, { method: "POST", json: { comment } });
    closeDeskView();
    toast("Задача выполнена", "success", "check");
    deskChanged();
    return true;
  } catch (error) {
    toast((error as Error).message, "error");
    return false;
  }
}

export async function reopenDeskTask() {
  const view = get().view;
  if (!view) return;
  try {
    await api(`/api/desk/tasks/${view.task.id}/reopen`, { method: "POST" });
    await openDeskTask(view.task.id);
    toast("Снова в работе", "success", "undo");
    deskChanged();
  } catch (error) {
    toast((error as Error).message, "error");
  }
}

/** Руководство отвечает на просьбу: состояние (или только ответ — status null). false — не отправлено. */
export async function answerDeskRequest(status: string | null, reply: string): Promise<boolean> {
  const view = get().view;
  if (!view) return false;
  if (status === "declined" && !reply) {
    toast("Напишите, почему просьба отклонена", "error");
    return false;
  }
  const json: Record<string, string> = { reply };
  if (status) json.status = status;
  try {
    await api(`/api/desk/tasks/${view.task.id}`, { method: "PATCH", json });
    await openDeskTask(view.task.id);
    toast(status ? `Просьба: ${DESK_STATUS[status]}` : "Ответ сохранён", "success", "check");
    deskChanged();
  } catch (error) {
    toast((error as Error).message, "error");
  }
  return true;
}

export function deleteDeskTask() {
  const task = get().view?.task;
  if (!task) return;
  confirmAction(task.kind === "task" ? "Удалить задачу?" : "Удалить просьбу?",
    `${quoted(task.title)} исчезнет вместе с комментариями.`,
    async () => {
      await api(`/api/desk/tasks/${task.id}`, { method: "DELETE" });
      closeDeskView();
      toast("Удалено", "success", "trash");
      deskChanged();
    }, "Удалить");
}

/* ── Окна «Новая задача» и «Просьба» ── */

/** Новая задача (руководство центра); учителю — просьба. */
export function openDeskNew() {
  if (!isAdmin(stateNow()?.me)) { openDeskRequest(); return; }
  set({ taskModal: { edit: null, seq: ++modalSeq } });
}

export function editDeskTask() {
  const task = get().view?.task;
  if (!task) return;
  closeDeskView();
  set({ taskModal: { edit: task, seq: ++modalSeq } });
}

export function closeDeskTaskModal() { set({ taskModal: null }); }

/** После сохранения новой задачи — к открытым задачам. */
export function deskTaskSaved(isNew: boolean) {
  closeDeskTaskModal();
  const d = get();
  if (isNew && (d.kind !== "task" || d.status !== "open")) set({ kind: "task", status: "open", box: "all" });
  deskChanged();
}

export function openDeskRequest() {
  const state = stateNow();
  if (isAdmin(state?.me)) { openDeskNew(); return; }
  const active = useNav.getState().school;
  const school = state?.schools.some((s) => s.id === active) ? active : null;
  set({ requestModal: { links: { school_id: school, class_id: null, student_id: null }, seq: ++modalSeq } });
}

export function closeDeskRequestModal() { set({ requestModal: null }); }

export function deskRequestSaved() {
  closeDeskRequestModal();
  set({ kind: "request", status: "open", box: "all" });
  deskChanged();
}

/* ── Адрес #tasks/12 — сразу открыть задачу (ссылка из сообщения или закладка) ── */

let wired = false;
export function wireDesk() {
  if (wired) return;
  wired = true;
  onRoute((route) => {
    const id = Number(route.arg);
    if (route.page !== "tasks" || !id) return;
    // Раздел покажет applyRoute сразу после слушателей — задачу открываем, если права пустили в раздел
    queueMicrotask(() => { if (useNav.getState().page === "tasks") void openDeskTask(id); });
  });
}

/** Сбросить (тесты). */
export function resetDesk() {
  seq = 0;
  wired = false;
  set({ ...INITIAL }, true);
}
