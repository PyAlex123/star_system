/* Расписание школы для журнала и «Главной»: занятия дня по урокам, состояние плитки урока, метки уроков.
   Заменяет schoolSchedule, lessonTags, tagById, cellEntries, uniqueClasses, entriesName, lessonHeld,
   lessonTileState, todayLessons из static/js/schedule.js (строки 129–135, 150–160, 195–220, 297–318). */
import type { LessonTag, PanelState, ScheduleEntry } from "../data/types";
import { BELLS2_FROM, clockMinutes, combinedName, sortedClasses } from "./time";
import type { School } from "../data/types";

const LESSON_TAGS_DEFAULT: LessonTag[] = [{ id: "t1", name: "Инф гос", short: "Гос" },
                                          { id: "t2", name: "Инф кружок", short: "Кружок" },
                                          { id: "t3", name: "Робототехника", short: "Робо" }];

export function lessonTags(state: PanelState | undefined): LessonTag[] {
  return state?.lesson_tags?.length ? state.lesson_tags : LESSON_TAGS_DEFAULT;
}

export function tagById(state: PanelState | undefined, id: string | null | undefined): LessonTag | null {
  return lessonTags(state).find((t) => t.id === id) || null;
}

/** Занятия школы по дням недели и времени. */
export function schoolSchedule(state: PanelState, schoolId: number | null): ScheduleEntry[] {
  const ids = new Set(sortedClasses(state.classes, schoolId).map((c) => c.id));
  return (state.schedule || []).filter((e) => ids.has(e.class_id))
    .sort((a, b) => a.weekday - b.weekday || a.start.localeCompare(b.start));
}

/** Занятия ячейки — классы урока в порядке списка классов школы. */
export function cellEntries(state: PanelState, schoolId: number | null, weekday: number, lesson: number, all: ScheduleEntry[]) {
  const order = new Map(sortedClasses(state.classes, schoolId).map((c, i) => [c.id, i]));
  return all.filter((e) => e.weekday === weekday && e.lesson === lesson)
    .sort((a, b) => (order.get(a.class_id) ?? 0) - (order.get(b.class_id) ?? 0));
}

/** Занятия по одному на класс: урок вдвоём — по занятию на учителя, а класс в нём один. */
export function uniqueClasses(entries: ScheduleEntry[]): ScheduleEntry[] {
  const seen = new Set<number>();
  return entries.filter((e) => !seen.has(e.class_id) && Boolean(seen.add(e.class_id)));
}

export function entriesName(state: PanelState, entries: ScheduleEntry[]): string {
  return combinedName(uniqueClasses(entries).map((e) => state.classes.find((c) => c.id === e.class_id)?.name || ""));
}

export function lessonHeld(state: PanelState, classId: number, day: string): boolean {
  return (state.lessons || []).some((l) => l.class_id === classId && l.date === day);
}

export type TileState = "done" | "now" | "next" | "past" | "later" | "gone";

/** Состояние плитки урока на дату: done — проведён; past — время прошло, урок не отмечен; now — идёт; later — впереди. */
export function lessonTileState(start: string, end: string, date: string, today: string, nowMinutes: number, held: boolean): TileState {
  if (held) return "done";
  if (date < today) return "past";
  if (date > today) return "later";
  if (nowMinutes >= clockMinutes(end)) return "past";
  return nowMinutes >= clockMinutes(start) ? "now" : "later";
}

/** Занятия дня по урокам: объединённые классы одной клетки таблицы — вместе; урок вдвоём — один. */
export function todayLessons(state: PanelState, schoolId: number | null, entries: ScheduleEntry[]): ScheduleEntry[][] {
  const groups: ScheduleEntry[][] = [];
  for (const e of entries) {
    const same = e.lesson ? groups.find((g) => g[0].lesson === e.lesson)
      : groups.find((g) => !g[0].lesson && g[0].class_id === e.class_id && g[0].start === e.start && g[0].end === e.end);
    if (same) same.push(e);
    else groups.push([e]);
  }
  return groups.map((g) => uniqueClasses(g.length > 1 && g[0].lesson ? cellEntries(state, schoolId, g[0].weekday, g[0].lesson, g) : g));
}

/** «2-й урок» или «2-й урок · Детский сад» — у второго времени уроков. */
export function lessonLabel(school: School | null | undefined, lesson: number | null | undefined): string {
  if (!lesson) return "";
  if (lesson <= BELLS2_FROM) return `${lesson}-й урок`;
  return `${lesson - BELLS2_FROM}-й урок · ${school?.bells2?.name || "второе время"}`;
}
