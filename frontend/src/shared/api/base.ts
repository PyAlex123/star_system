/* Подпуть сайта и адреса файлов. Заменяет BASE и assetUrl() из static/js/common.js (строки 9, 27–30).
   Подпуть приходит из оболочки страницы: <script>window.APP_BASE = "{{BASE}}"</script> — его подставляет сервер. */

declare global {
  interface Window { APP_BASE?: string }
}

/** Подпуть: "" — сайт в корне домена, иначе "/stars" и т. п. */
export const BASE: string = (typeof window !== "undefined" && window.APP_BASE) || "";

/** Адрес файла с учётом подпути; внешние адреса (https://…) — как есть. */
export function assetUrl(path: string | null | undefined, base: string = BASE): string {
  if (!path) return "";
  return /^https?:\/\//.test(path) ? path : base + path;
}
