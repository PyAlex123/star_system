/* Вход учителя — чистые правила. */

/** Куда идти после входа. next приходит из нашего же редиректа и уже содержит подпуть;
 *  внешние адреса не пускаем — только пути своего сайта (login.html:76–81). */
export function nextPage(search: string, base: string): string {
  const next = new URLSearchParams(search).get("next") || "";
  return next.startsWith("/") && !next.startsWith("//") ? next : base + "/teacher";
}
