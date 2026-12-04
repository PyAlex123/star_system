/* «Задачи»: срок, состояние, связи, кто — словами; учителя для окна задачи, срок из полей формы. Заменяет DESK_STATUS,
   DESK_STATUS_TAG, DESK_BOXES, DESK_REQUEST_BOXES, deskIso, deskDays, deskDueText, deskStatusText, deskLinksText, deskWho,
   deskStamp, deskTeachers, deskDueValue из static/js/desk.js (строки 7–11, 42–101, 576–580). */
import { plural } from "../../../shared/lib/words";
import type { Staff } from "../data/types";

export const DESK_STATUS: Record<string, string> = { open: "в работе", done: "выполнена", new: "новая", in_work: "в работе", declined: "отклонена" };
export const DESK_STATUS_TAG: Record<string, string> = { open: "tag-accent", done: "tag-ok", new: "tag-star", in_work: "tag-accent", declined: "" };
/** «Главная»: три ближайшие открытые. */
export const DESK_HOME_MAX = 3;
/** Плитки задач — корзины по сроку (считает сервер). */
export const DESK_BOXES = [["all", "Все"], ["overdue", "Просрочены"], ["today", "Сегодня"], ["later", "Позже"]] as const;
/** У просьб срока нет — плитки по состоянию (считаются из открытых). */
export const DESK_REQUEST_BOXES = [["all", "Все"], ["new", "Новые"], ["in_work", "В работе"]] as const;

export interface DeskTask {
  id: number;
  kind: "task" | "request";
  title: string;
  status: string;
  box?: string;
  due?: string | null;
  school_name?: string | null;
  class_name?: string | null;
  student_name?: string | null;
  author_name?: string | null;
  assignee_name?: string | null;
  open?: boolean;
  unseen?: boolean;
  /** Сколько комментариев. */
  comments?: number;
  body?: string | null;
  reply?: string | null;
  created_at?: number | null;
  closed_at?: number | null;
  closed_by_name?: string | null;
  author_id?: number | null;
  assignee_id?: number | null;
  school_id?: number | null;
  class_id?: number | null;
  student_id?: number | null;
}

export interface DeskComment { id: number; author_id: number; author_name?: string | null; body: string; created_at: number }

/** Задача целиком (окно): комментарии и что можно сделать. */
export interface DeskView {
  task: DeskTask;
  comments: DeskComment[];
  can: { answer?: boolean; comment?: boolean; finish?: boolean; delete?: boolean; edit?: boolean; reopen?: boolean };
}

function deskIso(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Сколько дней от a до b (обе «ГГГГ-ММ-ДД»). */
function deskDays(a: string, b: string): number {
  const utc = (iso: string) => { const [y, m, d] = iso.split("-").map(Number); return Date.UTC(y, m - 1, d); };
  return Math.round((utc(b) - utc(a)) / 86400000);
}

/** Срок словами: «сегодня до 15:00», «завтра до 09:00», «до 30.11, 15:00», «просрочено на 2 дня», «просрочено с 15:00»;
 *  срок «до конца дня» (23:59) — без времени. late — показывать цветом опасности. */
export function deskDueText(due: string | null | undefined, now: Date): { text: string; late: boolean } {
  if (!due) return { text: "без срока", late: false };
  const [day, time] = due.split("T");
  const today = deskIso(now);
  const clock = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  const allDay = time === "23:59";
  if (day < today || (day === today && time <= clock)) {
    const days = deskDays(day, today);
    if (days >= 1) return { text: `просрочено на ${days} ${plural(days, "день", "дня", "дней")}`, late: true };
    return { text: `просрочено с ${time}`, late: true };
  }
  if (day === today) return { text: allDay ? "сегодня" : `сегодня до ${time}`, late: false };
  if (deskDays(today, day) === 1) return { text: allDay ? "завтра" : `завтра до ${time}`, late: false };
  const [y, m, d] = day.split("-");
  const date = `${d}.${m}${y === today.slice(0, 4) ? "" : `.${y}`}`;
  return { text: allDay ? `до ${date}` : `до ${date}, ${time}`, late: false };
}

export function deskStatusText(task: { status?: string } | null | undefined): string { return DESK_STATUS[task?.status || ""] || ""; }

/** «Школа № 1 · 5-Б · Иванов Артём» — что указано. */
export function deskLinksText(task: DeskTask): string {
  return [task.school_name, task.class_name, task.student_name].filter(Boolean).join(" · ");
}

/** Кому или от кого — с точки зрения того, кто смотрит. */
export function deskWho(task: DeskTask, admin: boolean): string {
  if (task.kind === "task") return admin ? `исполнитель: ${task.assignee_name || "—"}` : `от ${task.author_name || "руководства"}`;
  return admin ? `от ${task.author_name || "—"}` : "руководству центра";
}

/** Момент (секунды UTC) по местным часам: «28.11 15:04». */
export function deskStamp(ts: number | null | undefined): string {
  if (!ts) return "";
  const date = new Date(ts * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(date.getDate())}.${pad(date.getMonth() + 1)} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Учителя для окна задачи: не администратор и учитель хотя бы в одной школе; по имени. */
export function deskTeachers(users: Staff[] | null | undefined): Staff[] {
  return (users || [])
    .filter((u) => u.role !== "superadmin" && Object.values(u.posts || {}).some((p) => (p || []).includes("teacher")))
    .sort((a, b) => String(a.name).localeCompare(String(b.name), "ru"));
}

/** Срок из полей формы: «ГГГГ-ММ-ДДTЧЧ:ММ», только дата — до конца дня, пусто — без срока. */
export function deskDueValue(day: string, time: string): string | null {
  if (!day) return null;
  return time ? `${day}T${time}` : day;
}

/** Срок в окне задачи: «30.11.2026, 15:00», до конца дня — без времени. */
export function deskDueWhen(due: string | null | undefined): string {
  return due ? due.replace(/^(\d{4})-(\d\d)-(\d\d)T(\d\d:\d\d)$/, "$3.$2.$1, $4").replace(", 23:59", "") : "без срока";
}
