/* Числа в меню: задачи, сообщения, отметки на проверке; покупки учеников — опросом раз в минуту.
   Заменяет refreshDeskBadge, syncMoreCount (desk.js 104–136), setChatCount, refreshChatBadge, chatTickSlow
   (chats.js 104–128), refreshCheckinBadge (checkin-page.js 141–154), pollOrders и счётчик призов из renderOrdersPanel
   (teacher.js 2060–2067, 2109–2120). */
import { create } from "zustand";
import { modalOpen } from "../../../shared/ui/Modal";
import { api, reloadState, stateNow } from "../data/api";
import type { PanelState } from "../data/types";
import { currentPerms, hasDraft, useNav } from "./nav";
import type { Perms } from "./roles";

/** Значок в меню «Задачи» — не чаще раза в 20 секунд (и раз в минуту сам). */
const DESK_COUNT_EVERY = 20000;

export const useBadges = create<{ desk: number; chats: number; checkin: number }>(() => ({ desk: 0, chats: 0, checkin: 0 }));

let deskCountAt = 0;

/** «99+» для больших чисел. */
export function badgeText(count: number): string { return count > 99 ? "99+" : String(count); }

/** Призы, которые ждут выдачи в выбранной школе (видит учитель школы с наградами). */
export function waitingOrders(state: PanelState | undefined, school: number | null, p: Perms): number {
  if (!state || !p.teaches || !p.rewards) return 0;
  const schoolOfClass = new Map(state.classes.map((c) => [c.id, c.school_id]));
  const classOf = new Map(state.students.map((s) => [s.id, s.class_id]));
  return (state.orders || []).filter((o) => o.status === "waiting" && classOf.has(o.student_id)
    && schoolOfClass.get(classOf.get(o.student_id)!) === school).length;
}

/** Сумма чисел листа «Ещё» на телефоне: только видимые разделы. */
export function moreCount(counts: { desk: number; chats: number; checkin: number }, p: Perms): number {
  return (p.desk ? counts.desk + counts.chats : 0) + (p.checkin ? counts.checkin : 0);
}

export async function refreshDeskBadge(force = false) {
  if (!currentPerms().desk) return;
  if (!force && Date.now() - deskCountAt < DESK_COUNT_EVERY) return;
  deskCountAt = Date.now();
  try {
    useBadges.setState({ desk: (await api<{ count?: number }>("/api/desk/count")).count || 0 });
  } catch { /* значок подождёт */ }
}

export async function refreshChatBadge() {
  if (!currentPerms().desk) return;
  try {
    useBadges.setState({ chats: (await api<{ count?: number }>("/api/chats/unread")).count || 0 });
  } catch { /* значок подождёт до следующего раза */ }
}

/** Раз в 20 секунд: список сообщений (если раздел открыт — его заберёт раздел) или только значок. */
const chatListeners = new Set<() => void>();
export function onChatTick(fn: () => void): () => void {
  chatListeners.add(fn);
  return () => chatListeners.delete(fn);
}
export function chatTickSlow() {
  if (document.hidden || !currentPerms().desk) return;
  if (useNav.getState().page === "chats" && chatListeners.size) chatListeners.forEach((fn) => fn());
  else void refreshChatBadge();
}

export async function refreshCheckinBadge() {
  if (!currentPerms().checkin) return;
  try {
    const overview = await api<{ counts: { queue: number } }>("/api/checkin/overview");
    useBadges.setState({ checkin: overview.counts.queue });
  } catch { /* значок подождёт */ }
}

/** Раз в минуту — не купил ли кто-то приз: тогда перечитать снимок (если не мешаем окну или черновику). */
export async function pollOrders() {
  const state = stateNow();
  const p = currentPerms();
  if (document.hidden || !state?.me || !p.teaches || !p.rewards) return;
  try {
    const { orders } = await api<{ orders: Array<{ id: number }> }>("/api/orders/waiting");
    const known = new Set((state.orders || []).filter((o) => o.status === "waiting").map((o) => o.id));
    const fresh = orders.map((o) => o.id);
    if (fresh.length !== known.size || fresh.some((id) => !known.has(id))) {
      if (!modalOpen() && !hasDraft()) await reloadState();
    }
  } catch { /* нет связи — проверим в следующий раз */ }
}

/** Сбросить (тесты). */
export function resetBadges() {
  deskCountAt = 0;
  chatListeners.clear();
  useBadges.setState(useBadges.getInitialState(), true);
}
