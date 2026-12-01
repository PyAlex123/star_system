/* Слова и числа. Заменяет plural, fmt, quoted, initials из static/js/common.js (строки 33–45, 147–150). */

/** Русские формы: plural(5, "звезда", "звезды", "звёзд") → "звёзд". */
export function plural(n: number, one: string, few: string, many: string): string {
  const mod10 = n % 10, mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return few;
  return many;
}

/** Число с неразрывным пробелом в тысячах: 1 250. */
export function fmt(n: number | null | undefined): string {
  return Number(n || 0).toLocaleString("ru-RU").replace(/\s/g, " ");
}

/** «Название» в ёлочках; внутренние кавычки — „лапки“. */
export function quoted(name: string): string {
  return "«" + String(name).replace(/«/g, "„").replace(/»/g, "“") + "»";
}

/** Инициалы для аватара: «Иванова Мария Сергеевна» → «ИМ», «Алишер» → «А». */
export function initials(name: string | null | undefined): string {
  const words = String(name || "").trim().split(/\s+/).filter((w) => /[\p{L}\d]/u.test(w));
  return words.slice(0, 2).map((w) => w.match(/[\p{L}\d]/u)![0].toUpperCase()).join("") || "?";
}
