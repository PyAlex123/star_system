/* Даты и время уроков панели. Заменяет isoDate, isoWeekday, clockMinutes, clockText, combinedName, bellRows,
   lessonRoom, entryActiveOn, entryShownOn из static/js/schedule.js и checkin.js, overlaps и daySeconds — из bell.js. */
import type { ScheduleEntry, School, SchoolClass } from "../data/types";

/** Номера уроков второго времени школы (school.bells2): 101, 102, … */
export const BELLS2_FROM = 100;

export function isoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** День недели ISO-даты: 1 — понедельник … 7 — воскресенье. */
export function isoWeekday(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return ((new Date(y, m - 1, d).getDay() + 6) % 7) + 1;
}

/** «12.11.2026» из «2026-11-12». */
export function dotted(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${d}.${m}.${y}`;
}

export function clockMinutes(text: string): number {
  const [h, m] = String(text).split(":").map(Number);
  return h * 60 + m;
}

export function clockText(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

export function daySeconds(d: Date): number {
  return d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds();
}

export function overlaps(a: { start: string; end: string }, b: { start: string; end: string }): boolean {
  return clockMinutes(a.start) < clockMinutes(b.end) && clockMinutes(b.start) < clockMinutes(a.end);
}

/** Короткое имя объединённых классов: «7-А», «8-АБВ», «7-АВ + 9-Б». */
export function combinedName(names: string[]): string {
  const parts: Array<string | { grade: string; letters: string[] }> = [];
  const grades = new Map<string, { grade: string; letters: string[] }>();
  for (const name of names) {
    const m = /^(\d{1,2})\s*-?\s*([А-ЯЁA-Z])$/i.exec(String(name).trim());
    if (!m) { parts.push(name); continue; }
    if (!grades.has(m[1])) {
      const group = { grade: m[1], letters: [] as string[] };
      grades.set(m[1], group);
      parts.push(group);
    }
    grades.get(m[1])!.letters.push(m[2]);
  }
  return parts.map((p) => (typeof p === "string" ? p : `${p.grade}-${p.letters.join("")}`)).join(" + ");
}

export interface BellRow { lesson: number; n: number; start: string; end: string; set: string }

/** Уроки основного и второго времени по началу (при равном — основное первым). */
export function bellRows(school: School | null | undefined): BellRow[] {
  const main = (school?.bells || []).map((b, i) => ({ lesson: i + 1, n: i + 1, start: b.start, end: b.end, set: "" }));
  const name = school?.bells2?.name || "";
  const second = (school?.bells2?.bells || []).map((b, i) =>
    ({ lesson: BELLS2_FROM + i + 1, n: i + 1, start: b.start, end: b.end, set: name }));
  return [...main, ...second].sort((a, b) => clockMinutes(a.start) - clockMinutes(b.start) || (a.set ? 1 : 0) - (b.set ? 1 : 0));
}

/** Кабинет урока: свой у занятия, иначе — кабинет класса. */
export function lessonRoom(entries: ScheduleEntry[], classes: SchoolClass[]): string {
  return entries.find((e) => e.room)?.room
    || entries.map((e) => classes.find((c) => c.id === e.class_id)?.room).find(Boolean) || "";
}

/** Действует ли занятие в дату. Пустое «с» — с того дня, как его внесли. */
export function entryActiveOn(entry: ScheduleEntry, iso: string): boolean {
  const from = entry.valid_from || (entry.created_at || "").slice(0, 10);
  const to = entry.valid_to || "";
  return (!from || from <= iso) && (!to || iso <= to);
}

/** Стоит ли занятие в расписании в этот день — только по явному сроку «с … по …». */
export function entryShownOn(entry: ScheduleEntry, iso: string): boolean {
  return entryActiveOn({ ...entry, created_at: "" }, iso);
}

export function sortedClasses(classes: SchoolClass[], schoolId: number | null): SchoolClass[] {
  return classes.filter((c) => c.school_id === schoolId).sort((a, b) => a.name.localeCompare(b.name, "ru", { numeric: true }));
}

/** Дата через step дней (step может быть отрицательным). */
export function shiftDay(iso: string, step: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  return isoDate(new Date(y, m - 1, d + step));
}

/** Понедельник недели, в которую входит дата. */
export function weekMonday(iso: string): string {
  return shiftDay(iso, 1 - isoWeekday(iso));
}
