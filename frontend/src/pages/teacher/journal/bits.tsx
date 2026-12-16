/* Мелкие части журнала: звезда-многоугольник, метка урока, кнопки Н · О · У. Заменяют starSvg (teacher.js 173),
   tagChip (schedule.js 163–168), markButtons (attendance.js 72–81). */
import type { PanelState } from "../data/types";
import { MARK_ORDER, MARKS, type Mark } from "../lib/attendance";
import { GRADES } from "../lib/grades";
import { tagById } from "../lib/schedule";

export const STAR_POINTS = "12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2";

export function StarSvg() {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><polygon points={STAR_POINTS} /></svg>;
}

/** Чип метки урока: цветная точка и подпись (короткая в клетке, полное имя — в подсказке). */
export function TagChip({ state, id, full = false }: { state: PanelState; id: string | null | undefined; full?: boolean }) {
  const tag = tagById(state, id);
  if (!tag) return null;
  return (
    <span className="tag-chip" data-tag={tag.id} title={tag.name}><i className="tag-dot" aria-hidden="true" />{full ? tag.name : tag.short}</span>
  );
}

/** Оценка 1–5: повторное нажатие снимает; ученику, которого не было, — недоступно. */
export function GradeButtons({ grade, name = "", disabled = false, onGrade }: {
  grade: number | undefined; name?: string; disabled?: boolean; onGrade: (g: number) => void;
}) {
  return (
    <span className="grade" role="group" aria-label={`Оценка${name ? `: ${name}` : ""}`}>
      {GRADES.map((g) => (
        <button key={g} type="button" className={`grade-btn g${g}`} aria-pressed={grade === g} tabIndex={-1} disabled={disabled}
                title={disabled ? "Ученика не было — оценки нет" : `Оценка ${g}${grade === g ? " — нажмите ещё раз, чтобы снять" : ""}`}
                aria-label={`Оценка ${g}${name ? `: ${name}` : ""}`} onClick={() => onGrade(g)}>{g}</button>
      ))}
    </span>
  );
}

/** Кнопки Н · О · У: повторное нажатие снимает отметку. */
export function MarkButtons({ status, name = "", onMark }: { status: Mark | undefined; name?: string; onMark: (m: Mark) => void }) {
  return (
    <span className="att" role="group" aria-label={`Посещаемость${name ? `: ${name}` : ""}`}>
      {MARK_ORDER.map((m) => (
        <button key={m} type="button" className={`att-btn ${m}`} aria-pressed={status === m} tabIndex={-1}
                title={`${MARKS[m].title}${status === m ? " — нажмите ещё раз, чтобы снять" : ""}`}
                aria-label={`${MARKS[m].title}${name ? `: ${name}` : ""}`} onClick={() => onMark(m)}>{MARKS[m].short}</button>
      ))}
    </span>
  );
}
