/* Покупки учеников и призы школы: приз куплен в кабинете, звёзды списаны — ждёт выдачи. Заменяет schoolPrizes,
   schoolOrders, orderAgo и CATEGORY_NAMES из static/js/teacher.js (строки 12, 2000–2038). */
import { formatDay } from "../../../shared/lib/dates";
import type { Order, PanelState, Prize } from "../data/types";
import { scopeSchools } from "../shell/roles";
import { isoDate } from "./time";

export const CATEGORY_NAMES: Record<string, string> = { small: "Небольшой приз", medium: "Средний приз", large: "Большой приз" };

/** Призы выбранной школы: общие и от её администрации; во «Всех школах» (school = null) — общие и всех школ. */
export function schoolPrizes(state: PanelState | undefined, school: number | null): Prize[] {
  const schools = new Set(scopeSchools(state, school).map((s) => s.id));
  return (state?.prizes || []).filter((p) => !p.school_id || schools.has(p.school_id));
}

/** Покупки учеников выбранной школы, во «Всех школах» — всех (сервер отдаёт их только тем, кто выдаёт).
 *  status — только такие. */
export function schoolOrders(state: PanelState | undefined, school: number | null, status: string | null = null): Order[] {
  if (!state) return [];
  const schools = new Set(scopeSchools(state, school).map((s) => s.id));
  const schoolOfClass = new Map(state.classes.map((c) => [c.id, c.school_id]));
  const classOf = new Map(state.students.map((s) => [s.id, s.class_id]));
  return (state.orders || []).filter((o) => classOf.has(o.student_id)
    && schools.has(schoolOfClass.get(classOf.get(o.student_id)!)!) && (!status || o.status === status));
}

/** «сегодня, 08:20» или «24 ноября, 08:20». */
export function orderAgo(iso: string | null | undefined, now: Date = new Date()): string {
  const d = new Date(iso || "");
  if (Number.isNaN(d.getTime())) return "";
  const day = (iso || "").slice(0, 10);
  const time = d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  return day === isoDate(now) ? `сегодня, ${time}` : `${formatDay(day, { year: false })}, ${time}`;
}
