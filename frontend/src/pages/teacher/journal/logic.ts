/* Журнал: правила без разметки. Лимиты действуют на дату, а не на одно «Завершить урок»: классу (или общему уроку) —
   10 звёзд за день, ученику — 5; решает сервер (backend/routers/lessons.py), панель показывает остаток.
   Заменяет classStarsOn, classGotOn, studentGotOn, usedBank, bankLeft, setDraft (проверки), onLessonDateChange,
   idleSet, parallelTitle, classKey, classGridNames, parseLines, avatarUrl, openFinish (текст) из static/js/teacher.js. */
import { assetUrl, BASE } from "../../../shared/api/base";
import { plural } from "../../../shared/lib/words";
import type { Lesson, Student } from "../data/types";
import { MARK_ORDER, MARKS, type Mark } from "../lib/attendance";
import { dotted } from "../lib/time";

export const MAX_LESSON_BANK = 10;
export const MAX_STUDENT_STARS = 5;
/** Дата урока — от 30 дней назад до 7 вперёд (как LESSON_DAYS_BACK / LESSON_DAYS_AHEAD в backend/config.py). */
export const LESSON_DAYS_BACK = 30;
export const LESSON_DAYS_AHEAD = 7;
/** «Давно без звёзд» — столько уроков класса подряд ученик ничего не получил (как backend/stats.py). */
export const IDLE_LESSONS = 3;
/** Темы, где у журнала боковая панель ученика. */
export const PANEL_THEMES = ["sky", "clear", "sticker"];

export const starWord = (n: number) => plural(n, "звезда", "звезды", "звёзд");
export const kids = (n: number) => plural(n, "ученик", "ученика", "учеников");

export function avatarUrl(student: Student | null | undefined, base = BASE): string {
  const avatar = student?.avatar || {};
  if (avatar.type === "preset") return `${base}/static/img/avatars/${avatar.value}.svg`;
  if (avatar.value) return assetUrl(avatar.value, base);
  return `${base}/static/img/avatars/fox.svg`;
}

/** Сегодня по часам компьютера учителя (toISOString дал бы дату по Гринвичу). */
export function localToday(now: Date = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

/** Границы поля даты урока: [самая ранняя, самая поздняя] — те же, что проверяет сервер. */
export function lessonDateBounds(now: Date = new Date()): [string, string] {
  const shift = (days: number) => localToday(new Date(now.getFullYear(), now.getMonth(), now.getDate() + days));
  return [shift(-LESSON_DAYS_BACK), shift(LESSON_DAYS_AHEAD)];
}

export function classStarsOn(lessons: Lesson[], classId: number, day: string): number {
  return (lessons || []).filter((l) => l.class_id === classId && l.date === day).reduce((sum, l) => sum + (l.total_stars || 0), 0);
}

/** Уже начислено за дату всем классам урока. */
export function classGotOn(lessons: Lesson[], ids: number[], day: string): number {
  return ids.reduce((sum, id) => sum + classStarsOn(lessons, id, day), 0);
}

/** Уже начислено ученику за урок в эту дату. */
export function studentGotOn(student: Student, day: string): number {
  const reason = `Урок (${day})`;
  return (student.history || []).filter((h) => h.date === day && h.reason === reason && h.delta > 0)
    .reduce((sum, h) => sum + h.delta, 0);
}

export function usedBank(draft: Record<number, number>, students: Student[]): number {
  return students.reduce((sum, s) => sum + (draft[s.id] || 0), 0);
}

export function bankLeft(given: number, used: number): number {
  return Math.max(0, MAX_LESSON_BANK - given - used);
}

/** Поставить ученику value звёзд: ограничения ученика (5 за день) и банка дня. Возвращает итог и текст ошибки. */
export function clampDraft(opts: {
  value: number; student: Student | null; away: boolean; day: string; given: number; others: number; joint: boolean;
}): { value: number; error: string } {
  const { student, day, given, others, joint } = opts;
  let value = opts.value;
  if (value > 0 && opts.away) {
    return { value: -1, error: `${student?.name || "Ученик"}: отмечен(а) как отсутствующий — звёзды поставить нельзя` };
  }
  let error = "";
  const cap = Math.max(0, MAX_STUDENT_STARS - (student ? studentGotOn(student, day) : 0));
  if (value > cap) {
    error = cap ? `${student!.name}: за этот день можно добавить ещё не больше ${cap}`
      : `${student!.name} уже получил(а) ${MAX_STUDENT_STARS} звёзд за этот день`;
  }
  value = Math.max(0, Math.min(cap, value));
  const available = Math.max(0, MAX_LESSON_BANK - given - others);
  if (value > available) {
    error = available ? `В банке дня осталось только ${available}`
      : `Банк дня исчерпан: за ${dotted(day)} ${joint ? "классам урока" : "классу"} уже начислено ${MAX_LESSON_BANK} звёзд`;
    value = available;
  }
  return { value, error };
}

/** Другая дата — у неё свой банк: черновик подрезается под новые остатки (по порядку учеников). */
export function trimDraft(draft: Record<number, number>, students: Student[], day: string, given: number): Record<number, number> {
  let room = MAX_LESSON_BANK - given;
  const next = { ...draft };
  for (const student of students) {
    const cap = Math.max(0, MAX_STUDENT_STARS - studentGotOn(student, day));
    const value = Math.max(0, Math.min(next[student.id] || 0, cap, room));
    next[student.id] = value;
    room -= value;
  }
  return next;
}

/** Ученики класса, которые IDLE_LESSONS уроков подряд ничего не получили (видит только учитель). */
export function idleSet(lessons: Lesson[], students: Student[], classId: number): Set<number> {
  const list = (lessons || [])
    .filter((l) => l.class_id === classId && l.awards && (Object.keys(l.awards).length || Object.keys(l.undone || {}).length))
    .sort((a, b) => (a.date === b.date ? (b.id || 0) - (a.id || 0) : a.date < b.date ? 1 : -1));
  const idle = new Set<number>();
  if (list.length < IDLE_LESSONS) return idle;
  for (const student of students.filter((s) => s.class_id === classId)) {
    if (list.slice(0, IDLE_LESSONS).every((l) => !(String(student.id) in l.awards!))) idle.add(student.id);
  }
  return idle;
}

export function parallelTitle(parallel: number | null): string {
  if (!parallel) return "Другие";
  return `${parallel}-${parallel === 3 ? "и" : "е"} классы`;
}

/** «5-А», «5а», «5 А» — один и тот же класс. */
export function classKey(name: string): string { return String(name).toLowerCase().replace(/[\s-]/g, ""); }

export const GRID_LETTERS = ["А", "Б", "В", "Г", "Д"];

export function gridNames(picked: string[], other: string): string[] {
  return [...picked, ...other.split(/[,;\n]/).map((s) => s.trim()).filter(Boolean)];
}

export function gridButtonText(count: number, garden: boolean): string {
  return !count ? "Создать"
    : garden ? `Создать ${count} ${plural(count, "группу", "группы", "групп")}`
    : `Создать ${count} ${plural(count, "класс", "класса", "классов")}`;
}

/** Звёзды из таблицы не переносятся — новый ученик начинает с 0 ★. Говорим об этом, если они там были. */
export function starsNote(ignored: number | undefined): string {
  return ignored ? ". Звёзды из таблицы не перенесены: новые ученики начинают с 0\u00a0★" : "";
}

/** Строки, вставленные из таблицы: «Класс | ФИО», «ФИО» — и по-прежнему «Класс | ФИО | Звёзды», «ФИО | Звёзды»
 *  из старых таблиц. Звёзды уходят на сервер только чтобы он сказал, что не перенёс их (новый ученик — с 0 ★). */
export function parseLines(text: string, fallbackClass: string, schoolId: number | null) {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const items: Array<{ school_id: number | null; class_name: string; name: string; total_stars: number }> = [];
  lines.forEach((line, index) => {
    const separator = line.includes("\t") ? "\t" : line.includes(";") ? ";" : ",";
    const cols = line.split(separator).map((c) => c.trim().replace(/^"|"$/g, ""));
    if (!cols.length) return;
    const first = cols[0].toLowerCase();
    if (index === 0 && (first.includes("класс") || first.includes("группа") || first.includes("фио"))) return;
    let className = fallbackClass;
    let name = "";
    let starsCount = 0;
    if (cols.length >= 3) {
      className = cols[0] || className;
      name = cols[1];
      starsCount = parseInt(cols[2]) || 0;
    } else if (cols.length === 2) {
      if (!isNaN(parseInt(cols[1]))) {
        name = cols[0];
        starsCount = parseInt(cols[1]) || 0;
      } else {
        className = cols[0] || className;
        name = cols[1];
      }
    } else {
      name = cols[0];
    }
    if (name) items.push({ school_id: schoolId, class_name: className, name, total_stars: starsCount });
  });
  return items;
}

/** Заголовок окна «Итог урока»: «Урок 5-А за 27.11: звёзды — 8 ★ 5 ученикам; не было — 2; опоздал — 1». */
export function finishTitle(opts: {
  title: string; day: string; withStars: boolean; sum: number; givenCount: number; counts: Record<Mark, number>; marked: number;
  graded?: number;
}): string {
  const [, mm, dd] = opts.day.split("-");
  const parts: string[] = [];
  if (opts.withStars) {
    parts.push(opts.sum ? `звёзды — ${opts.sum} ★ ${opts.givenCount} ${plural(opts.givenCount, "ученику", "ученикам", "ученикам")}` : "без звёзд");
  }
  for (const m of MARK_ORDER) if (opts.counts[m]) parts.push(`${MARKS[m].word} — ${opts.counts[m]}`);
  if (!opts.marked) parts.push("все на месте");
  if (opts.graded) parts.push(`${opts.graded} ${plural(opts.graded, "оценка", "оценки", "оценок")}`);
  return `Урок ${opts.title} за ${dd}.${mm}: ${parts.join("; ")}`;
}
