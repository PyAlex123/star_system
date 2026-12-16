/* Оценки в журнале (решение владельца 15.12.2026): пятибалльная шкала 1–5, одна оценка ученику за урок, отдельно
   от звёзд, во всех школах. Ученику не показываются. Ученику, которого не было (Н, У), оценку не ставят. */
import type { Lesson } from "../data/types";

export const GRADES = [1, 2, 3, 4, 5] as const;

/** Нажали оценку: та же ещё раз — снять, другая — поставить. */
export function toggleGrade(grades: Record<number, number>, id: number, grade: number): Record<number, number> {
  const next = { ...grades };
  if (next[id] === grade) delete next[id];
  else next[id] = grade;
  return next;
}

/** Средняя оценка до десятых: «4,3»; оценок нет — null. */
export function gradeAverage(values: number[]): number | null {
  if (!values.length) return null;
  return Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 10) / 10;
}

export function gradeText(avg: number | null | undefined): string {
  return avg === null || avg === undefined ? "—" : avg.toFixed(1).replace(".", ",");
}

/** Оценки урока: сколько и средняя. */
export function lessonGrades(lesson: Pick<Lesson, "grades">): { count: number; avg: number | null } {
  const values = Object.values(lesson.grades || {}).map(Number);
  return { count: values.length, avg: gradeAverage(values) };
}
