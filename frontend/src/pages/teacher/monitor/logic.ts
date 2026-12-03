/* «Мониторинг» в панели — правила без разметки: время и подписи опросов, классы запуска, таблица итогов и правки
   конструктора «Моих форм». Заменяет константы и чистые части static/js/monitoring.js (строки 5–10, 84–131, 294–310,
   644–666) и static/js/m-builder.js (строки 6–11, 232–360). */
import { BASE } from "../../../shared/api/base";
import { plural } from "../../../shared/lib/words";
import type { Question } from "../../../shared/monitoring/logic";

export const MON_TIMES: Array<number | null> = [5, 10, 15, 20, 45, null];      // null — до ручного закрытия
export const MON_TYPES: Record<string, string> = {
  mood: "Настроение", scale: "Шкала", light: "Светофор", single: "Один вариант",
  multi: "Несколько вариантов", short: "Короткий ответ", long: "Развёрнутый ответ",
};
export const LAUNCH_STARS = [0, 1, 2, 3, 5];
export const LIVE_POLL = 2000;

/* ── Данные сервера (/api/monitoring/…) ── */

export interface LibraryQuestion extends Question { std: string; when: string }
export interface LibrarySet {
  key: string; title: string; about: string; minutes: number; questions: string[]; uses_topic: boolean; uses_goals: boolean;
}
export interface Library { questions: LibraryQuestion[]; sets: LibrarySet[] }
export interface MonLink { code: string; path: string; url: string }

export interface Run {
  id: number; title: string; set_key: string | null; form_id: number | null; kind: string;
  classes: Array<{ id: number; name: string }>; all_classes: number | boolean; topic: string; goals: string[];
  code: string | null; lesson_date: string; owner_name: string; questions: number; open: boolean; stopped: boolean;
  seconds_left: number | null; joined: number; finished: number; stars: number;
}
export interface Participant {
  id: number; name: string; class_name: string; guest: boolean; duplicate: boolean; verified: boolean; stars: number;
  answered: number; finished: boolean;
}
export interface LiveRun extends Run {
  participants: Participant[]; total_questions: number; link: { path: string; url: string } | null;
}
export interface ResultItem {
  id: string; std: string | null; type: string; text: string; answered: number;
  options?: Array<{ key: string | number; label: string; count: number }>;
  average?: number; scale?: { min: number; max: number } | null;
  texts?: Array<{ text: string; name: string; class_name: string }>;
}
export interface ResultRow {
  id: number; name: string; class_name: string; guest: boolean; finished: boolean; score: number | null;
  answers: Record<string, { text: string; correct: boolean | null }>;
}
export interface Results extends Run {
  results: ResultItem[];
  columns: Array<{ id: string; std: string | null; type: string; text: string; test: boolean }>;
  rows: ResultRow[]; is_test: boolean; max_score: number;
}
export interface FormBrief {
  id: number; title: string; kind: "survey" | "test"; questions: number; updated_at: number;
  uses_topic: boolean; uses_goals: boolean; school_id: number;
}
/** Вопрос формы в конструкторе: свой (std = null) или стандартный из библиотеки. */
export interface FormQuestion extends Question {
  std: string | null;
  correct?: string[];
  points?: number;
}
export interface FormSettings { after: "none" | "score" | "full"; shuffle?: boolean; show_names?: boolean }
export interface Form {
  id: number; title: string; kind: "survey" | "test"; settings: FormSettings; questions: FormQuestion[];
  school_id?: number; updated_at?: number;
}

/** Что запускаем: готовый набор (key) или своя форма (formId). */
export interface LaunchSource {
  key: string | null; formId?: number; title: string; about: string; minutes: number | null;
  uses_topic: boolean; uses_goals: boolean;
}

/* ── Подписи ── */

export const answeredWord = (n: number) => plural(n, "ответил", "ответили", "ответили");
export const questionsWord = (n: number) => plural(n, "вопрос", "вопроса", "вопросов");

/** Адрес без https:// — крупно на экране и под QR. */
export function monUrlText(url: string | null | undefined): string {
  return String(url || "").replace(/^https?:\/\//, "");
}

/** QR-код ссылки школы (картинка сервера). */
export function monQrUrl(school: number | null, size = 10): string {
  return `${BASE}/api/monitoring/link/qr.png?school_id=${school}&size=${size}`;
}

export function monClasses(run: Pick<Run, "all_classes" | "classes">): string {
  return run.all_classes ? "все классы" : run.classes.map((c) => c.name).join(", ");
}

export function monLeft(run: Pick<Run, "open" | "seconds_left">): string {
  if (!run.open) return "завершён";
  if (run.seconds_left == null) return "до закрытия вручную";
  const left = Math.max(0, run.seconds_left);
  return `осталось ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
}

/** Вопрос набора коротко: «{тема}» и «{цель}» ещё не заполнены. */
export function monShortText(text: string): string {
  return text.replace("«{тема}»", "урока").replace("{цель}", "цель урока");
}

/** Сколько секунд осталось на экране класса: от прихода данных идёт свой отсчёт. */
export function liveSecondsLeft(run: Pick<Run, "seconds_left"> | null, receivedAt: number, now: number): number | null {
  if (!run || run.seconds_left == null) return null;
  return Math.max(0, Math.round(run.seconds_left - (now - receivedAt) / 1000));
}

export function liveTimerText(run: Pick<Run, "open" | "seconds_left">, left: number | null): string {
  if (!run.open) return "Опрос завершён";
  if (left == null) return "Без ограничения";
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
}

/** aria-expanded кнопки меню, как у старой панели: атрибут появляется, когда меню открыли (toggleMenu), и пропадает,
 *  когда разметку рисуют заново. touched — меню открывали после последней перерисовки. */
export function menuExpanded(open: boolean, touched: boolean): boolean | undefined {
  return open ? true : touched ? false : undefined;
}

/* ── Запуск ── */

export function busyClassIds(open: Run[]): Set<number> {
  return new Set(open.flatMap((r) => r.classes.map((c) => c.id)));
}

/** Классы по умолчанию: у кого сейчас (±15 минут) занятие по расписанию, иначе выбранный в журнале; без тех,
 *  у кого уже идёт опрос. entries — занятия школы сегодня. */
export function defaultLaunchClasses(entries: Array<{ class_id: number; start: string; end: string }>, nowMinutes: number,
                                     journalClass: number | null, busy: Set<number>): number[] {
  const toMin = (hm: string) => { const [h, m] = hm.split(":").map(Number); return h * 60 + m; };
  const near = entries.filter((e) => toMin(e.start) - 15 <= nowMinutes && nowMinutes <= toMin(e.end) + 15).map((e) => e.class_id);
  return [...new Set(near.length ? near : [journalClass])].filter((id): id is number => Boolean(id) && !busy.has(id!));
}

/** Подсказка под классами запуска. */
export function launchClassesHint(chosen: number, anyBusy: boolean): string {
  const hints: string[] = [];
  if (!chosen) hints.push("Не выбрано ни одного класса — опрос пойдёт для всех классов школы.");
  if (anyBusy) hints.push("Серые — у них уже идёт опрос.");
  return hints.join(" ");
}

/** Цели урока: по одной на строку, пустые — мимо. */
export function goalLines(text: string): string[] {
  return text.split("\n").map((g) => g.trim()).filter(Boolean);
}

/* ── Таблица «участник × вопрос» ── */

export type SortKey = "name" | "class" | "score" | "state";
export interface MonSort { key: SortKey; dir: number }

function sortValue(row: ResultRow, key: SortKey): string | number {
  if (key === "score") return row.score ?? -1;
  if (key === "state") return row.finished ? 1 : 0;
  if (key === "class") return row.class_name;
  return row.name;
}

/** Повторный щелчок по столбцу меняет направление; баллы сначала — по убыванию. */
export function nextSort(sort: MonSort, key: SortKey): MonSort {
  return sort.key === key ? { key, dir: -sort.dir } : { key, dir: key === "score" ? -1 : 1 };
}

export function tableRows(rows: ResultRow[], classFilter: string, sort: MonSort): ResultRow[] {
  return rows.filter((row) => !classFilter || row.class_name === classFilter).slice().sort((a, b) => {
    const x = sortValue(a, sort.key), y = sortValue(b, sort.key);
    return (typeof x === "number" ? x - (y as number) : String(x).localeCompare(String(y), "ru")) * sort.dir;
  });
}

export function tableClasses(rows: ResultRow[]): string[] {
  return [...new Set(rows.map((row) => row.class_name))].sort((a, b) => a.localeCompare(b, "ru"));
}

/** Доля ответа в процентах. */
export function share(count: number, answered: number): number {
  return answered ? Math.round((count / answered) * 100) : 0;
}

/* ── Конструктор ── */

export const MB_TYPES: Array<[Question["type"], string]> = [
  ["mood", "Настроение — 5 лиц"], ["scale", "Шкала 1–5 или 1–10"], ["light", "Светофор"],
  ["single", "Один вариант"], ["multi", "Несколько вариантов"], ["short", "Короткий ответ"], ["long", "Развёрнутый ответ"],
];
export const MB_GRADED = ["single", "multi", "short"];
export const MB_SAVE_DELAY = 1200;
export const MB_MAX_QUESTIONS = 30;

/** Свободный id: q1, q2, … */
export function newId(prefix: string, taken: Set<string>): string {
  let n = 1;
  while (taken.has(`${prefix}${n}`)) n++;
  return `${prefix}${n}`;
}

export function blankQuestion(type: Question["type"], questions: FormQuestion[]): FormQuestion {
  const q: FormQuestion = { id: newId("q", new Set(questions.map((x) => x.id))), std: null, type, text: "", required: true };
  if (type === "single" || type === "multi") { q.options = [{ id: "a", text: "" }, { id: "b", text: "" }]; q.other = false; }
  if (type === "scale") q.scale = { min: 1, max: 5, left: "", right: "" };
  if (type === "light") q.lights = ["всё понятно", "есть вопросы", "не понял"];
  return q;
}

/** Сменить тип вопроса: текст, обязательность и (между «один» и «несколько») варианты остаются. */
export function retype(q: FormQuestion, type: Question["type"], questions: FormQuestion[]): FormQuestion {
  const fresh = blankQuestion(type, questions);
  return { ...fresh, id: q.id, text: q.text, required: q.required,
    ...(q.options && fresh.options ? { options: q.options, other: q.other } : {}) };
}

/** Копия вопроса сразу за ним — со своим id. */
export function copyQuestion(questions: FormQuestion[], i: number): FormQuestion {
  const copy = JSON.parse(JSON.stringify(questions[i])) as FormQuestion;
  copy.id = newId("q", new Set(questions.map((q) => q.id)));
  return copy;
}

/** Следующий свободный id варианта: a…j. */
export function nextOptionId(q: FormQuestion): string {
  const ids = new Set((q.options || []).map((o) => o.id));
  return "abcdefghij".split("").find((c) => !ids.has(c))!;
}

/** Правильный ответ: у «одного варианта» — только он, у «нескольких» — переключить. */
export function toggleCorrect(q: FormQuestion, optionId: string): string[] {
  const list = q.correct || [];
  return q.type === "single" ? [optionId] : list.includes(optionId) ? list.filter((c) => c !== optionId) : [...list, optionId];
}

/** Тип формы: тест — «после отправки» не меньше балла; опрос — без правильных ответов и баллов. */
export function applyKind(form: Form, kind: Form["kind"]) {
  form.kind = kind;
  if (kind === "test" && form.settings.after === "none") form.settings.after = "score";
  if (kind === "survey") {
    form.questions.forEach((q) => { delete q.correct; delete q.points; });
    form.settings.after = "none";
  }
}

/** Баллы вопроса: 1–100. */
export function clampPoints(text: string): number {
  return Math.max(1, Math.min(100, parseInt(text, 10) || 1));
}

/** Правильные написания короткого ответа — по одному на строку. */
export function spellings(text: string): string[] {
  return text.split("\n").map((s) => s.trim()).filter(Boolean);
}

/** Вопрос в превью: пустой текст — «Текст вопроса», заготовки — словами. */
export function previewQuestion(q: FormQuestion): FormQuestion {
  return { ...q, text: (q.text || "Текст вопроса").replace("{тема}", "…").replace("{цель}", "цель урока") };
}

/** Запуск своей формы: тема и цели — если в тексте вопросов есть {тема} и {цель}. */
export function formLaunchSource(form: Form): LaunchSource {
  const qs = form.questions;
  const has = (marker: string) => qs.some((q) => (q.text || "").includes(marker));
  return {
    key: null, formId: form.id, title: form.title, minutes: 10, uses_topic: has("{тема}"), uses_goals: has("{цель}"),
    about: `${form.kind === "test" ? "Тест" : "Опрос"}: ${qs.length} ${questionsWord(qs.length)}`,
  };
}

export function briefLaunchSource(form: FormBrief): LaunchSource {
  return {
    key: null, formId: form.id, title: form.title, minutes: 10, uses_topic: form.uses_topic, uses_goals: form.uses_goals,
    about: `${form.kind === "test" ? "Тест" : "Опрос"}: ${form.questions} ${questionsWord(form.questions)}`,
  };
}
