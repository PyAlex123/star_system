/* Телефон ссылкой для звонка (текст — как ввели). Заменяет phoneLink() из static/js/common.js (строки 54–58). */
import { telHref } from "../lib/phone";

export function PhoneLink({ phone, className = "" }: { phone: string | null | undefined; className?: string }) {
  const href = telHref(phone);
  return href ? <a className={className} href={href}>{phone}</a> : null;
}
