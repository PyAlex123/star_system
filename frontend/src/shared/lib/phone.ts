/* Телефон. Заменяет telHref из static/js/common.js (строки 47–52); phoneLink — компонент ui/PhoneLink. */

/** Ссылка для звонка: «+998 (90) 123-45-67» → «tel:+998901234567». Без цифр — "". */
export function telHref(phone: string | null | undefined): string {
  const text = String(phone || "").trim();
  const digits = text.replace(/\D/g, "");
  return digits ? `tel:${text.startsWith("+") ? "+" : ""}${digits}` : "";
}
