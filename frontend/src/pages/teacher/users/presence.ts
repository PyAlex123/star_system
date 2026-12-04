/* «Сотрудники» и «Обзор»: кто сейчас на работе и где, отметка за сегодня. Заменяет staffMoment, staffMark, staffMarks,
   marksSummary, groupLessons, loadPresence, staffToday, presenceOf из static/js/bell.js (строки 69–138, 277–323).
   Уроки дня отмечающихся — из «Отметок» (/api/checkin/day, раз в две минуты), остальных — по расписанию. */
import { create } from "zustand";
import { api } from "../data/api";
import type { PanelState, Staff } from "../data/types";
import type { CheckinLesson } from "../lib/checkin";
import { clockMinutes, combinedName, entryShownOn, isoWeekday } from "../lib/time";
import { currentPerms } from "../shell/nav";

/** Урок дня сотрудника: где и когда. */
export interface DayLesson { start: string; end: string; school_id?: number | null; school?: string; class?: string; room?: string }

/** Урок из «Отметок» для отметки: состояние, время отметки, опоздание. */
export interface PlannedLesson {
  state: string; late_minutes?: number | null; checkin_at?: string | null; start?: string;
  school_id?: number | null; school?: string;
}

export type StaffMoment<T extends { start: string; end: string } = DayLesson> =
  | { kind: "none"; lesson?: undefined }
  | { kind: "lesson" | "break" | "before" | "done"; lesson: T };

/** Где сотрудник сейчас по своим урокам дня (minutes — от полуночи). lesson — идёт урок; break — между уроками
 *  (lesson — следующий); before — уроки впереди; done — все прошли (lesson — последний); none — уроков нет. */
export function staffMoment<T extends { start: string; end: string }>(lessons: T[], minutes: number): StaffMoment<T> {
  const list = lessons.slice().sort((a, b) => clockMinutes(a.start) - clockMinutes(b.start));
  if (!list.length) return { kind: "none" };
  const now = list.find((l) => clockMinutes(l.start) <= minutes && minutes < clockMinutes(l.end));
  if (now) return { kind: "lesson", lesson: now };
  const next = list.find((l) => clockMinutes(l.start) > minutes);
  if (next) return { kind: next === list[0] ? "before" : "break", lesson: next };
  const last = list.reduce((a, b) => (clockMinutes(b.end) > clockMinutes(a.end) ? b : a));
  return { kind: "done", lesson: last };
}

export interface StaffMark { cls: string; text: string; came: boolean; school?: string }

/** Отметка за сегодня по урокам из «Отметок». */
export function staffMark(planned: PlannedLesson[]): StaffMark | null {
  if (!planned.length) return null;
  const late = planned.find((l) => l.state === "late");
  if (late) return { cls: "late", text: `Опоздание ${late.late_minutes} мин`, came: true };
  const ok = planned.filter((l) => l.state === "ok");
  if (ok.length) {
    const first = ok.map((l) => l.checkin_at).filter(Boolean).sort()[0];
    return { cls: "ok", text: first ? `Отметка в ${first}` : "Засчитано", came: true };
  }
  if (planned.some((l) => l.state === "review")) return { cls: "review", text: "На проверке", came: true };
  if (planned.some((l) => l.state === "missing")) return { cls: "missing", text: "Нет отметки", came: false };
  if (planned.some((l) => l.state === "now")) return { cls: "", text: "Ждём отметку", came: false };
  return null;
}

/** Отметки за день по школам: одна школа — как staffMark; несколько — по значку на школу в порядке её первого урока
 *  («Genesis: Отметка в 08:50», «ForKids: Нет отметки» — пропуск во второй школе виден). */
export function staffMarks(planned: PlannedLesson[]): StaffMark[] {
  const schools = new Map<string | number, { name: string; items: PlannedLesson[] }>();
  const sorted = planned.slice().sort((a, b) => clockMinutes(a.start || "00:00") - clockMinutes(b.start || "00:00"));
  for (const lesson of sorted) {
    const key = lesson.school_id ?? lesson.school ?? "";
    if (!schools.has(key)) schools.set(key, { name: lesson.school || "", items: [] });
    schools.get(key)!.items.push(lesson);
  }
  if (schools.size <= 1) {
    const mark = staffMark(planned);
    return mark ? [mark] : [];
  }
  return [...schools.values()].flatMap(({ name, items }) => {
    const mark = staffMark(items);
    return mark ? [{ ...mark, school: name, text: name ? `${name}: ${mark.text}` : mark.text }] : [];
  });
}

/** Одна строка для сводки: пришёл, если отметился хоть где-то; «нет отметки» — если хоть в одной школе. */
export function marksSummary(marks: StaffMark[]): { cls: string; came: boolean } | null {
  if (!marks.length) return null;
  return { cls: marks.find((m) => m.cls === "missing")?.cls || marks[0].cls, came: marks.some((m) => m.came) };
}

/** Занятия одного времени в одной школе — один урок: объединённые классы вместе. */
export function groupLessons(items: DayLesson[]): DayLesson[] {
  const groups = new Map<string, DayLesson & { classes: string[] }>();
  for (const item of items) {
    const key = `${item.start}|${item.end}|${item.school_id}`;
    if (!groups.has(key)) groups.set(key, { ...item, classes: [] });
    const group = groups.get(key)!;
    if (item.class) group.classes.push(item.class);
    if (!group.room && item.room) group.room = item.room;
  }
  return [...groups.values()]
    .map(({ classes, ...rest }) => ({ ...rest, class: combinedName(classes) }))
    .sort((a, b) => clockMinutes(a.start) - clockMinutes(b.start));
}

/* ── Уроки дня из «Отметок» ── */

export interface PresenceDay { today: string; lessons: CheckinLesson[]; at: number }

export const usePresence = create<{ day: PresenceDay | null }>(() => ({ day: null }));

/** Перечитать уроки дня (администратор). Не загрузились — по расписанию. */
export async function loadPresence() {
  if (!currentPerms().admin) return;
  let day: PresenceDay;
  try {
    const data = await api<{ today: string; lessons?: CheckinLesson[] }>("/api/checkin/day");
    day = { today: data.today, lessons: data.lessons || [], at: Date.now() };
  } catch {
    day = { today: "", lessons: [], at: Date.now() };
  }
  usePresence.setState({ day });
}

export const PRESENCE_STALE_MS = 120000;

/** Уроки сотрудника сегодня: у отмечающегося — из «Отметок», у остальных — по расписанию. */
export function staffToday(state: PanelState, presence: PresenceDay | null, user: Staff, day: string):
  { lessons: DayLesson[]; planned: PlannedLesson[] } {
  const planned = presence?.today === day ? presence.lessons.filter((l) => l.user_id === user.id) : [];
  if (user.checkin_tracked && planned.length) {
    const live = planned.filter((l) => l.state !== "cancelled");
    return {
      lessons: groupLessons(live.map((l) => ({ start: l.start, end: l.end, school_id: l.school_id,
                                              school: l.school, class: l.class, room: l.room }))),
      planned: live.map((l) => ({ state: l.state, late_minutes: l.late_minutes, checkin_at: l.checkin?.at || null,
                                  start: l.start, school_id: l.school_id, school: l.school })),
    };
  }
  const weekday = isoWeekday(day);
  const entries = (state.schedule || []).filter((e) => e.user_id === user.id && e.weekday === weekday && entryShownOn(e, day));
  return {
    lessons: groupLessons(entries.map((e) => {
      const cls = state.classes.find((c) => c.id === e.class_id);
      return { start: e.start, end: e.end, school_id: cls?.school_id ?? null,
               school: state.schools.find((s) => s.id === cls?.school_id)?.name || "", class: cls?.name || "", room: e.room || "" };
    })),
    planned: [],
  };
}

export interface Presence {
  moment: StaffMoment;
  mark: { cls: string; came: boolean } | null;
  marks: StaffMark[];
  atWork: boolean;
  tracked: boolean;
}

export function presenceOf(state: PanelState, presence: PresenceDay | null, user: Staff, day: string, minutes: number): Presence {
  const { lessons, planned } = staffToday(state, presence, user, day);
  const moment = staffMoment(lessons, minutes);
  const marks = staffMarks(planned);
  const mark = marksSummary(marks);
  const atWork = moment.kind === "lesson" || moment.kind === "break" || (moment.kind === "before" && Boolean(mark?.came));
  return { moment, mark, marks, atWork, tracked: planned.length > 0 };
}

/** «Школа · 5-А · каб. 12». */
export function lessonWhere(lesson: DayLesson): string {
  return [lesson.school, lesson.class, lesson.room ? `каб. ${lesson.room}` : ""].filter(Boolean).join(" · ");
}

/** Учит хоть в одной школе. */
export function teachesAnywhere(user: Staff): boolean {
  return Object.values(user.posts || {}).some((posts) => (posts || []).includes("teacher"));
}

/** Сбросить (тесты). */
export function resetPresence() { usePresence.setState({ day: null }); }
