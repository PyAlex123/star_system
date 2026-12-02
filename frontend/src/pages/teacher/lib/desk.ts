/* «Задачи»: срок, состояние, связи, кто — словами. Заменяет DESK_STATUS, DESK_STATUS_TAG, deskIso, deskDays, deskDueText,
   deskStatusText, deskLinksText, deskWho из static/js/desk.js (строки 7–8, 42–88). */
import { plural } from "../../../shared/lib/words";

export const DESK_STATUS: Record<string, string> = { open: "в работе", done: "выполнена", new: "новая", in_work: "в работе", declined: "отклонена" };
export const DESK_STATUS_TAG: Record<string, string> = { open: "tag-accent", done: "tag-ok", new: "tag-star", in_work: "tag-accent", declined: "" };
/** «Главная»: три ближайшие открытые. */
export const DESK_HOME_MAX = 3;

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
