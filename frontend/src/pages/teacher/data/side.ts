/* Данные разделов, которые приходят не со снимком /api/state: задачи для «Главной», план занятий школы, отметки за
   месяц. Те же сроки свежести, что у старой панели: задачи — раз в 20 с, план — раз в минуту на школу, отметки —
   раз в 5 минут. Заменяет loadDeskHome (static/js/desk.js 292–304), loadPlans и schoolPlans (plans.js 83–110),
   загрузку отметок в loadHome (home.js 206–222). */
import { create } from "zustand";
import { stateNow } from "./api";
import { api } from "./api";
import type { DeskTask } from "../lib/desk";
import type { Plan } from "../lib/plans";
import type { CabinetData } from "../me/cabinet";
import { canDesk, isAdmin } from "../shell/roles";

const DESK_COUNT_EVERY = 20000;
const PLANS_FRESH_MS = 60000;
const CHECKIN_FRESH_MS = 5 * 60000;

interface SideData {
  deskHome: { kind: "task" | "request"; tasks: DeskTask[] } | null;
  /** school — id школы или "all" («Все школы»: /api/plans без school_id). */
  plans: { school: number | "all"; plans: Plan[]; today: string; at: number } | null;
  checkin: { month: string; at: number; data?: CabinetData; error?: boolean } | null;
  /** План не загрузился: «Расписание» → «План занятий» показывает ошибку вместо «Загружаем…». */
  plansError?: { school: number | "all"; message: string } | null;
}

export const useSide = create<SideData>(() => ({ deskHome: null, plans: null, checkin: null, plansError: null }));

let deskHomeAt = 0;
let plansLoading: number | "all" | null = null;
let checkinLoading = false;

/** Открытые для «Главной»: учителю — его задачи, руководству центра — просьбы учителей. */
export async function loadDeskHome(force = false) {
  const me = stateNow()?.me;
  if (!canDesk(me)) return;
  if (!force && useSide.getState().deskHome && Date.now() - deskHomeAt < DESK_COUNT_EVERY) return;
  deskHomeAt = Date.now();
  const kind = isAdmin(me) ? "request" : "task";
  try {
    const data = await api<{ tasks: DeskTask[] }>(`/api/desk/tasks?kind=${kind}`);
    useSide.setState({ deskHome: { kind, ...data } });
  } catch { /* подождёт */ }
}

/** Ключ планов: id выбранной школы или "all" — «Все школы» (plansKey). */
export function plansKey(school: number | null, all: boolean): number | "all" | null {
  return school ?? (all ? "all" : null);
}

/** План занятий школы или всех школ (свежий — не старше минуты). */
export async function loadPlans(school: number | "all" | null, force = false) {
  if (!school) return;
  const now = useSide.getState().plans;
  const fresh = now && now.school === school && Date.now() - now.at < PLANS_FRESH_MS;
  if ((fresh && !force) || plansLoading === school) return;
  plansLoading = school;
  try {
    const data = await api<{ plans: Plan[]; today: string }>(school === "all" ? "/api/plans" : `/api/plans?school_id=${school}`);
    useSide.setState({ plans: { school, plans: data.plans, today: data.today, at: Date.now() }, plansError: null });
  } catch (error) {
    useSide.setState({ plansError: { school, message: (error as Error).message } });
  } finally {
    plansLoading = null;
  }
}

/** Планы выбранной школы (во «Всех школах» — всех), если уже загружены. */
export function schoolPlans(school: number | "all" | null): Plan[] | null {
  const plans = useSide.getState().plans;
  return plans && plans.school === school ? plans.plans : null;
}

/** Отметки за месяц (часы в «Главной»). */
export async function loadCheckinMonth(month: string) {
  const now = useSide.getState().checkin;
  const fresh = now && now.month === month && Date.now() - now.at < CHECKIN_FRESH_MS;
  if (fresh || checkinLoading) return;
  checkinLoading = true;
  try {
    useSide.setState({ checkin: { month, at: Date.now(), data: await api<CabinetData>(`/api/checkin/my?month=${month}`) } });
  } catch {
    useSide.setState({ checkin: { month, at: Date.now(), error: true } });
  } finally {
    checkinLoading = false;
  }
}

/** Сбросить (тесты). */
export function resetSide() {
  deskHomeAt = 0;
  plansLoading = null;
  checkinLoading = false;
  useSide.setState(useSide.getInitialState(), true);
}
