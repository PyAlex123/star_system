/* Неделя по дням: даты недели, подпись «23–29 ноября», расписание недели сотрудника по всем его школам («Моя неделя»,
   «Учителя», страница сотрудника). Заменяет WEEKDAYS, WEEKDAYS_FULL, thisWeekDates, weekRangeLabel (static/js/schedule.js),
   weekDayCount (schedule.js, «Все школы»), staffWeek и teachersWeek (static/js/staff.js). */
import type { ScheduleEntry, School, SchoolClass } from "../data/types";
import { entryShownOn, isoDate } from "./time";

export const WEEKDAYS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
export const WEEKDAYS_FULL = ["понедельник", "вторник", "среда", "четверг", "пятница", "суббота", "воскресенье"];

const MONTHS_GEN = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа",
                    "сентября", "октября", "ноября", "декабря"];

/** Даты недели (пн–вс) со сдвигом offset недель от текущей. */
export function thisWeekDates(offset = 0, now: Date = new Date()): string[] {
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7) + offset * 7);
  return Array.from({ length: 7 }, (_, i) => isoDate(new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i)));
}

/** «23–29 ноября» или «30 ноября – 6 декабря». */
export function weekRangeLabel(dates: string[]): string {
  const [, m1, d1] = dates[0].split("-").map(Number);
  const [, m2, d2] = dates[6].split("-").map(Number);
  return m1 === m2 ? `${d1}–${d2} ${MONTHS_GEN[m2 - 1]}` : `${d1} ${MONTHS_GEN[m1 - 1]} – ${d2} ${MONTHS_GEN[m2 - 1]}`;
}

export interface WeekLesson {
  start: string; end: string; school: string; school_id: number; lesson: number | null;
  classes: string[]; class_ids: number[]; room: string; tag: string | null;
}
export interface WeekDay { weekday: number; date: string; lessons: WeekLesson[] }

/** Расписание недели сотрудника: занятия, которые стоят в таблице на этой неделе (как entryShownOn), по дням;
 *  объединённые классы (одно время, одна школа) — одной строкой. Неделя — та, где today. Только дни с уроками.
 *  Кабинет — свой у занятия, иначе кабинет класса (как lessonRoom). */
export function staffWeek(schedule: ScheduleEntry[] | undefined, userId: number | undefined, today: string,
                          classes: SchoolClass[] | undefined, schools: School[] | undefined): WeekDay[] {
  const classOf = new Map((classes || []).map((c) => [c.id, c]));
  const schoolName = new Map((schools || []).map((s) => [s.id, s.name]));
  const [y, m, d] = today.split("-").map(Number);
  const shift = (new Date(y, m - 1, d).getDay() + 6) % 7;            // 0 — понедельник
  const days: WeekDay[] = [];
  for (let weekday = 1; weekday <= 7; weekday++) {
    const date = isoDate(new Date(y, m - 1, d - shift + weekday - 1));
    const groups = new Map<string, WeekLesson>();
    for (const entry of schedule || []) {
      if (entry.user_id !== userId || entry.weekday !== weekday || !entryShownOn(entry, date)) continue;
      const cls = classOf.get(entry.class_id);
      if (!cls) continue;
      const key = `${entry.start}|${entry.end}|${cls.school_id}`;
      if (!groups.has(key)) {
        groups.set(key, { start: entry.start, end: entry.end, school: schoolName.get(cls.school_id) || "",
                          school_id: cls.school_id, lesson: entry.lesson || null,
                          classes: [], class_ids: [], room: entry.room || "", tag: entry.tag || null });
      }
      const group = groups.get(key)!;
      if (!group.class_ids.includes(cls.id)) { group.classes.push(cls.name); group.class_ids.push(cls.id); }
      if (!group.room && entry.room) group.room = entry.room;
      if (!group.lesson && entry.lesson) group.lesson = entry.lesson;
    }
    const lessons = [...groups.values()].sort((a, b) => a.start.localeCompare(b.start));
    for (const lesson of lessons) {
      if (!lesson.room) lesson.room = lesson.class_ids.map((id) => classOf.get(id)?.room).find(Boolean) || "";
    }
    if (lessons.length) days.push({ weekday, date, lessons });
  }
  return days;
}

/** Неделя учителей («Расписание» → «Учителя»): по каждому — его staffWeek; учителя без уроков на этой неделе
 *  не попадают. */
export function teachersWeek(schedule: ScheduleEntry[] | undefined, userIds: number[], today: string,
                             classes: SchoolClass[] | undefined, schools: School[] | undefined) {
  return (userIds || []).map((id) => {
    const days = staffWeek(schedule, id, today, classes, schools);
    return { user_id: id, days, lessons: days.reduce((sum, d) => sum + d.lessons.length, 0) };
  }).filter((row) => row.lessons);
}

/** Сколько колонок дней: Пн–Пт, суббота — если учатся в субботу или есть уроки; воскресенье — если есть уроки. */
export function weekDayCount(weeks: WeekDay[][], schools: School[]): number {
  const used = new Set(weeks.flatMap((week) => week.map((d) => d.weekday)));
  if (used.has(7)) return 7;
  return used.has(6) || schools.some((s) => (s.days || 5) >= 6) ? 6 : 5;
}
