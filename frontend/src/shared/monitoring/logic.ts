/* Вопрос «Мониторинга» глазами ученика — правила ответа. Заменяет константы, pickValue и answerComplete
   из static/js/m-render.js (строки 11–14, 105–128). Один и тот же вид на странице ученика /m и (с этапа 10)
   в превью конструктора. */

export const MOOD_LEVELS: Array<[number, string]> = [[5, "Отлично"], [4, "Хорошо"], [3, "Нормально"], [2, "Не очень"], [1, "Плохо"]];
export const LIGHT_VALUES = ["green", "yellow", "red"] as const;
export const OTHER_OPTION = "_other";
export const INSTANT_TYPES = ["mood", "scale", "light"];     // касание сразу ведёт дальше

export type QuestionType = "mood" | "scale" | "light" | "single" | "multi" | "short" | "long";

export interface Option { id: string; text: string; exclusive?: boolean }

export interface Question {
  id: string;
  type: QuestionType;
  text: string;
  required?: boolean;
  options?: Option[];
  other?: boolean;
  scale?: { min: number; max: number; left?: string; right?: string };
  lights?: string[];
}

/** Ответ: v — лица, шкала, светофор; o — выбранный вариант (или список); t — текст. */
export interface Answer { v?: number | string; o?: string | string[]; t?: string }

export function moodLabel(value: number): string {
  return MOOD_LEVELS.find(([v]) => v === value)?.[1] ?? "";
}

export function picked(value: Answer | undefined, key: string | number): boolean {
  if (!value) return false;
  if (Array.isArray(value.o)) return value.o.includes(String(key));
  return value.o === key || value.v === key;
}

/** Что нажали: значение (лица, шкала, светофор) или вариант. */
export type Pick = { v: string } | { o: string };

/** Ответ после нажатия на вариант: новое значение по старому. */
export function pickValue(q: Question, current: Answer | undefined, pick: Pick): Answer {
  if ("v" in pick) return { v: q.type === "light" ? pick.v : parseInt(pick.v, 10) };
  const key = pick.o;
  if (q.type === "single") {
    return key === OTHER_OPTION ? { o: key, t: current?.o === key ? current.t || "" : "" } : { o: key };
  }
  const exclusive = new Set((q.options || []).filter((o) => o.exclusive).map((o) => o.id));
  let list = Array.isArray(current?.o) ? current!.o.slice() as string[] : [];
  if (list.includes(key)) list = list.filter((k) => k !== key);
  else list = exclusive.has(key) ? [key] : [...list.filter((k) => !exclusive.has(k)), key];
  const next: Answer = { o: list };
  if (list.includes(OTHER_OPTION)) next.t = current?.t || "";
  return next;
}

/** Ответ готов к отправке? Для «Другое» нужен текст, для текста — непустая строка. */
export function answerComplete(q: Question, value: Answer | undefined): boolean {
  if (!value) return false;
  if (q.type === "short" || q.type === "long") return Boolean((value.t || "").trim());
  if (q.type === "multi") {
    const list = Array.isArray(value.o) ? value.o : [];
    return list.length > 0 && (!list.includes(OTHER_OPTION) || Boolean((value.t || "").trim()));
  }
  if (q.type === "single") return value.o !== OTHER_OPTION || Boolean((value.t || "").trim());
  return value.v !== undefined;
}
