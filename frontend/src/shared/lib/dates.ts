/* Даты. Заменяет formatDay из static/js/common.js (строки 137–145). */

/** «2026-11-21» → «21 ноября 2026», с днём недели по желанию. */
export function formatDay(iso: string | null | undefined, { weekday = false, year = true } = {}): string {
  const [y, m, d] = String(iso).split("-").map(Number);
  if (!y || !m || !d) return String(iso || "");
  const date = new Date(y, m - 1, d);
  const text = date.toLocaleDateString("ru-RU", { day: "numeric", month: "long", ...(year ? { year: "numeric" } : {}) })
    .replace(/\s*г\.$/, "");
  return weekday ? `${text}, ${date.toLocaleDateString("ru-RU", { weekday: "long" })}` : text;
}
