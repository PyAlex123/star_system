/* Вход учителя — чистые правила. */

const HOME = "https://zvezdy.invalid";

/** Куда идти после входа. next приходит из нашего же редиректа и уже содержит подпуть;
 *  внешние адреса не пускаем — только пути своего сайта (login.html:76–81).
 *  Браузер читает «\» как «/» и выбрасывает табы и переводы строк: «/\evil.com» и «/<таб>/evil.com»
 *  увели бы на чужой сайт. Поэтому такие символы не пускаем совсем, а адрес проверяем так же,
 *  как его разберёт браузер: он должен остаться на нашем сайте. */
export function nextPage(search: string, base: string): string {
  const next = new URLSearchParams(search).get("next") || "";
  const fallback = base + "/teacher";
  // eslint-disable-next-line no-control-regex
  if (!next.startsWith("/") || next.startsWith("//") || /[\\\u0000-\u001f\u007f]/.test(next)) return fallback;
  try {
    return new URL(next, HOME).origin === HOME ? next : fallback;
  } catch {
    return fallback;
  }
}
