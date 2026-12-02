/* Посещаемость: по умолчанию ученик был; учитель отмечает только отклонения — не был (Н), опоздал (О),
   уважительная причина (У). «Не был» и «уважительная» — без звёзд за этот урок. Заменяет static/js/attendance.js
   (MARKS, isAway, toggleMark, countMarks, marksText, studentAttendance, averageAttendance). */
import type { Lesson } from "../data/types";

export type Mark = "absent" | "late" | "excused";

export const MARKS: Record<Mark, { short: string; title: string; word: string }> = {
  absent: { short: "Н", title: "Не был", word: "не было" },
  late: { short: "О", title: "Опоздал", word: "опоздал" },
  excused: { short: "У", title: "Уважительная причина", word: "уважительная" },
};
export const MARK_ORDER: Mark[] = ["absent", "late", "excused"];

/** Отметки, при которых звёзд за урок нет. */
export function isAway(status: string | null | undefined): boolean {
  return status === "absent" || status === "excused";
}

/** Нажали Н / О / У. Повторное нажатие снимает отметку; «Н» и «У» снимают звёзды ученика из черновика. */
export function toggleMark(draft: Record<number, number>, marks: Record<number, Mark>, id: number, status: Mark) {
  const nextMarks = { ...marks };
  const nextDraft = { ...draft };
  if (nextMarks[id] === status) delete nextMarks[id];
  else nextMarks[id] = status;
  if (isAway(nextMarks[id])) delete nextDraft[id];
  return { draft: nextDraft, marks: nextMarks };
}

/** Сколько каких отметок; ids — только эти ученики. */
export function countMarks(marks: Record<string | number, string>, ids: number[] | null = null): Record<Mark, number> {
  const keep = ids ? new Set(ids.map(String)) : null;
  const counts: Record<Mark, number> = { absent: 0, late: 0, excused: 0 };
  for (const [id, status] of Object.entries(marks || {})) {
    if ((!keep || keep.has(String(id))) && status in counts) counts[status as Mark] += 1;
  }
  return counts;
}

/** «не было 2 · опоздал 1» — пусто, если все были. */
export function marksText(counts: Record<Mark, number>): string {
  return MARK_ORDER.filter((m) => counts[m]).map((m) => `${MARKS[m].word} ${counts[m]}`).join(" · ");
}

/** Посещаемость ученика по урокам его класса за период (включительно). rate — доля «был» и «опоздал», %. */
export function studentAttendance(lessons: Lesson[], student: { id: number; class_id: number }, from: string | null = null, to: string | null = null) {
  const mine = (lessons || []).filter((l) => l.class_id === student.class_id && (!from || l.date >= from) && (!to || l.date <= to));
  const counts: Record<Mark, number> = { absent: 0, late: 0, excused: 0 };
  for (const lesson of mine) {
    const status = (lesson.attendance || {})[String(student.id)];
    if (status in counts) counts[status as Mark] += 1;
  }
  const missed = counts.absent + counts.excused;
  return { lessons: mine.length, ...counts, missed,
           rate: mine.length ? Math.round((100 * (mine.length - missed)) / mine.length) : null };
}

/** Средняя посещаемость уроков: доля «был» среди всех учеников этих уроков. sizes — {class_id: учеников}. */
export function averageAttendance(lessons: Lesson[], sizes: Record<number, number>): number | null {
  let seats = 0;
  let away = 0;
  for (const lesson of lessons || []) {
    seats += sizes[lesson.class_id] || 0;
    away += Object.values(lesson.attendance || {}).filter(isAway).length;
  }
  return seats ? Math.round((100 * Math.max(0, seats - away)) / seats) : null;
}
