/* Отметки преподавателей: месяц, часы, состояния урока, код для бота. Заменяет ckStateLabel, shiftMonth, monthLabel,
   ckHours из static/js/checkin-page.js (строки 10–15, 49–74) и codeText из checkin.js (строки 273–275). */

const CK_STATES: Record<string, string> = {
  ok: "пришёл", late: "опоздал", missing: "нет отметки", review: "на проверке",
  now: "идёт", ahead: "впереди", cancelled: "отменён",
};
const CK_MONTHS = ["январь", "февраль", "март", "апрель", "май", "июнь", "июль", "август",
                   "сентябрь", "октябрь", "ноябрь", "декабрь"];

export function ckStateLabel(state: string): string { return CK_STATES[state] || state; }

export function shiftMonth(ym: string, step: number): string {
  const [y, m] = ym.split("-").map(Number);
  const date = new Date(y, m - 1 + step, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

export function monthLabel(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  return `${CK_MONTHS[m - 1]} ${y}`;
}

export function thisMonth(now: Date = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

/** Часы: «1,5», «2», «0,75». */
export function ckHours(value: number | null | undefined): string {
  return String(Math.round(Number(value || 0) * 100) / 100).replace(".", ",");
}

/** Код для бота «1234 5678». */
export function codeText(code: string | null | undefined): string {
  return code ? `${code.slice(0, 4)} ${code.slice(4)}` : "";
}
