/* «Мой кабинет»: ответ /api/checkin/my и подписи (cabinetState, weeklyNote, правила отметок из renderCabinetMonth
   в static/js/cabinet.js; monthWork из static/js/teacher.js, строки 2493–2502). */
import type { Lesson } from "../data/types";
import { ckHours, ckStateLabel } from "../lib/checkin";

export interface CabinetLesson {
  date: string;
  start: string;
  end: string;
  class?: string;
  school?: string;
  room?: string | null;
  state: string;
  minutes?: number;
  hours?: number;
  late_minutes?: number;
  checkin_at?: string | null;
  status_label?: string | null;
  flag_labels?: string[];
}

export interface Weekly { hours: number; from: string; schools?: Array<{ name: string; hours: number }> }

export interface CabinetData {
  tracked: boolean;
  telegram: { bound?: boolean; blocked?: boolean; username?: string | null; consent?: boolean };
  bot?: { username?: string | null };
  code?: string | null;
  link?: string | null;
  today_lessons?: CabinetLesson[];
  lessons: CabinetLesson[];
  summary: { planned: number; confirmed: number; hours: number; late: number; late_minutes: number; pending: number; rejected: number };
  weekly?: Weekly | null;
  rules: { whole_day?: boolean; merge_gap?: number; before: number; grace: number };
}

/** Подпись состояния урока для самого преподавателя. */
export function cabinetState(lesson: CabinetLesson, tracked: boolean): string {
  if (lesson.state === "late") return `опоздал на ${lesson.late_minutes} мин`;
  if (lesson.state === "ok") return lesson.checkin_at ? `пришёл в ${lesson.checkin_at}` : lesson.status_label || "засчитан";
  if (lesson.state === "missing") return lesson.status_label || "нет отметки";
  if (lesson.state === "now") return tracked ? "идёт — отметьтесь" : "идёт";
  return ckStateLabel(lesson.state);
}

/** Нагрузка в учебную неделю по расписанию — по ней считается зарплата. */
export function weeklyNote(weekly: Weekly | null | undefined, dotted: (iso: string) => string): string {
  if (!weekly) return "";
  const schools = (weekly.schools || []).length > 1
    ? ` По школам: ${weekly.schools!.map((s) => `${s.name} — ${ckHours(s.hours)} ч`).join(", ")}.` : "";
  return `В неделю — часы в учебную неделю по действующему расписанию (неделя с ${dotted(weekly.from)}): по ним считается зарплата.${schools}`;
}

export function rulesText(r: CabinetData["rules"]): string {
  const once = r.whole_day
    ? "Одна отметка — на все уроки дня в этой школе: если вы уже в школе, можно отметиться и раньше"
    : `Одна отметка — на уроки подряд в одной школе (перерыв до ${r.merge_gap} мин)`;
  return `Приход засчитывается за ${r.before} мин до начала урока, опоздание — позже ${r.grace} мин после начала. ${once}; в другой школе в тот же день — своя отметка. Часы — по расписанию.`;
}

/** Уроки, звёзды и классы сотрудника за месяц. Общий урок (несколько записей с одним group) — один урок.
 *  userId = null — все учителя; classIds — только эти классы. */
export function monthWork(lessons: Lesson[], userId: number | null, now: Date = new Date(), classIds: Set<number> | null = null) {
  const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const mine = (lessons || []).filter((l) => (userId === null || l.user_id === userId)
    && (!classIds || classIds.has(l.class_id)) && String(l.date).startsWith(month));
  return {
    lessons: new Set(mine.map((l) => (l.group ? `g${l.group}` : `l${l.id}`))).size,
    stars: mine.reduce((sum, l) => sum + (l.total_stars || 0), 0),
    classes: new Set(mine.map((l) => l.class_id)).size,
  };
}
