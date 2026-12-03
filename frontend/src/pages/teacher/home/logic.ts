/* «Главная» — рабочий стол учителя: всё считается из уже загруженного. Чистые функции получают данные и «сейчас»
   аргументами (today — «ГГГГ-ММ-ДД», minutes — минуты от полуночи). Заменяет weekMonday, homeOccurrences, isPassed,
   isDue, missedLessons, weekProgress, markStreak, activityGrid, nextSchoolDay из static/js/home.js (строки 12–157).
   «Мой урок» — занятие расписания, где учитель я; руководству центра — уроки всех учителей выбранной школы. */
import type { Lesson, ScheduleEntry } from "../data/types";
import { clockMinutes, entryShownOn, isoWeekday, shiftDay, weekMonday } from "../lib/time";

export const HOME_MISSED_DAYS = 14;      // «Не отмечены» — за последние две недели
export const HOME_ACTIVITY_WEEKS = 16;   // сетка «Активность»; на телефоне видны последние 8
export const HOME_TODO_MAX = 8;          // «Что осталось сделать» — дальше «ещё N»
export const HOME_MONTHS_SHORT = ["янв", "фев", "мар", "апр", "май", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];

export interface Occurrence {
  date: string;
  start: string;
  end: string;
  lesson: number | null;
  entries: ScheduleEntry[];
  classIds: number[];
  /** Классы, у которых занятие к этой дате уже было в расписании (внесённое в среду не «пропущено» в понедельник). */
  dueIds: number[];
  /** У всех этих классов есть запись урока за дату. */
  held: boolean;
  /** Школа урока (у школ свои номера уроков; во «Всех школах» — подпись). */
  school?: number;
}

/** Уроки по расписанию с from по to включительно. Занятия одной клетки таблицы (один номер урока) — один общий урок. */
export function homeOccurrences(entries: ScheduleEntry[], lessons: Lesson[], from: string, to: string): Occurrence[] {
  const held = new Set((lessons || []).map((l) => `${l.class_id}|${l.date}`));
  const result: Occurrence[] = [];
  for (let day = from; day <= to; day = shiftDay(day, 1)) {
    const weekday = isoWeekday(day);
    const groups = new Map<string, ScheduleEntry[]>();
    for (const entry of entries || []) {
      if (entry.weekday !== weekday || !entryShownOn(entry, day)) continue;
      // Урок вдвоём в другое время — занятия обоих учителей, урок один
      const key = entry.lesson ? `cell${entry.lesson}` : `at${entry.class_id}|${entry.start}|${entry.end}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(entry);
    }
    for (const group of groups.values()) {
      const due = group.filter((e) => day >= String(e.created_at || "").slice(0, 10));
      result.push({
        date: day, start: group[0].start, end: group[0].end, lesson: group[0].lesson || null, entries: group,
        classIds: [...new Set(group.map((e) => e.class_id))],
        dueIds: [...new Set(due.map((e) => e.class_id))],
        held: due.length > 0 && due.every((e) => held.has(`${e.class_id}|${day}`)),
      });
    }
  }
  return result.sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start));
}

/** Урок по расписанию уже прошёл: дата раньше сегодняшней или сегодня, и время конца наступило. */
export function isPassed(item: Occurrence, today: string, minutes: number): boolean {
  return item.date < today || (item.date === today && clockMinutes(item.end) <= minutes);
}

/** Урок должен был пройти и считается в счётчиках: прошёл и занятие тогда уже было в расписании. */
export function isDue(item: Occurrence, today: string, minutes: number): boolean {
  return item.dueIds.length > 0 && isPassed(item, today, minutes);
}

/** Неотмеченные уроки за последние days дней (считая сегодня) — новые сверху. */
export function missedLessons(occurrences: Occurrence[], today: string, minutes: number, days = HOME_MISSED_DAYS): Occurrence[] {
  const from = shiftDay(today, 1 - days);
  return occurrences.filter((o) => o.date >= from && isDue(o, today, minutes) && !o.held).reverse();
}

/** «X из Y» на этой неделе; prev — то же на прошлой неделе к тому же дню и времени. */
export function weekProgress(occurrences: Occurrence[], today: string, minutes: number) {
  const count = (day: string) => {
    const due = occurrences.filter((o) => o.date >= weekMonday(day) && o.date <= day && isDue(o, day, minutes));
    return { due: due.length, done: due.filter((o) => o.held).length };
  };
  const now = count(today);
  const before = count(shiftDay(today, -7));
  return { done: now.done, due: now.due, prevDone: before.done, prevDue: before.due, delta: now.done - before.done };
}

/** Дней подряд: учебные дни, в которые отмечены все уроки. Сегодня засчитывается, когда отмечено всё,
 *  и не обрывает серию, пока не кончился. */
export function markStreak(occurrences: Occurrence[], today: string): number {
  const byDay = new Map<string, Occurrence[]>();
  for (const o of occurrences) {
    if (!o.dueIds.length || o.date > today) continue;
    if (!byDay.has(o.date)) byDay.set(o.date, []);
    byDay.get(o.date)!.push(o);
  }
  let streak = 0;
  for (const day of [...byDay.keys()].sort().reverse()) {
    const all = byDay.get(day)!.every((o) => o.held);
    if (day === today) {
      if (all) streak += 1;
      continue;
    }
    if (!all) break;
    streak += 1;
  }
  return streak;
}

export interface ActivityDay { date: string; count: number; future: boolean; level: number }
export interface ActivityColumn { monday: string; days: ActivityDay[]; month: string | null }

/** Сетка «Активность»: weeks колонок-недель по 7 дней; level 0–4 от самого насыщенного дня; month — у недели,
 *  где начинается месяц (и у первой колонки). Общий урок объединённых классов — один. */
export function activityGrid(lessons: Lesson[], today: string, weeks: number) {
  const counts = new Map<string, number>();
  const seen = new Set<string>();
  for (const lesson of lessons || []) {
    const key = lesson.group ? `g${lesson.group}` : `l${lesson.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    counts.set(lesson.date, (counts.get(lesson.date) || 0) + 1);
  }
  const first = shiftDay(weekMonday(today), -7 * (weeks - 1));
  const columns: ActivityColumn[] = [];
  let max = 0;
  for (let w = 0; w < weeks; w++) {
    const monday = shiftDay(first, 7 * w);
    const days: ActivityDay[] = [];
    for (let i = 0; i < 7; i++) {
      const date = shiftDay(monday, i);
      const future = date > today;
      const count = future ? 0 : counts.get(date) || 0;
      max = Math.max(max, count);
      days.push({ date, count, future, level: 0 });
    }
    const start = days.find((d) => d.date.endsWith("-01"));
    columns.push({ monday, days, month: start ? start.date.slice(0, 7) : w === 0 ? monday.slice(0, 7) : null });
  }
  for (const column of columns) {
    for (const day of column.days) day.level = day.count ? Math.max(1, Math.ceil((day.count / max) * 4)) : 0;
  }
  return { columns, max, total: [...counts.entries()].filter(([d]) => d >= first && d <= today).reduce((s, [, n]) => s + n, 0) };
}

/** Следующий учебный день школы: days 5 — без субботы и воскресенья, 6 — с субботой. */
export function nextSchoolDay(today: string, days: number | null | undefined): string {
  let day = shiftDay(today, 1);
  while (isoWeekday(day) > (days || 5)) day = shiftDay(day, 1);
  return day;
}
