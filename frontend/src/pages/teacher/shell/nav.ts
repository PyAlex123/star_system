/* Навигация панели: открытый раздел, адрес, выбранная школа, меню. Заменяет currentPage, switchPage, showPage,
   routeHash, setRoute, applyRoute, onHistoryMove, selectSchool, useSchool, syncSchoolTheme, toggleMenu, closeMenus,
   toggleNavMore из static/js/teacher.js (строки 208–212, 337–360, 2363–2386, 2813–2938).
   Разделы, которые ещё не перенесены, хранят свой хвост адреса как есть (#journal/12+13, #schools/3) —
   их разметку и разбор возьмут на себя этапы 5–11. */
import { create } from "zustand";
import { applyTheme, currentTheme, setPrefCookie } from "../../../shared/theme/theme";
import { stateNow } from "../data/api";
import type { PanelState, School } from "../data/types";
import { allowedPage, permsOf, stayOrLeave, type Perms } from "./roles";

/** Разделы панели в порядке разметки (static/teacher.html). */
export const PAGES = ["overview", "home", "journal", "prizes", "lessons", "cards", "schedule", "monitor", "stats",
                      "checkin", "tasks", "chats", "users", "me", "schools"] as const;
/** Разделы листа «Ещё» на телефоне (#navRest). */
export const REST_PAGES = ["tasks", "chats", "lessons", "monitor", "stats", "checkin", "schools", "users", "me"];

export interface Route { page: string; arg: string }

/** Адрес раздела: #me, #schedule/plan, #journal/12+13, #schools/3, #users/7. */
export function routeHash(page: string, arg = ""): string {
  if (page === "schools" || page === "users") return arg ? `#${page}/${arg}` : `#${page}`;
  if (page === "schedule") return arg === "plan" ? "#schedule/plan" : "#schedule";
  if (page === "journal") return arg ? `#journal/${arg}` : "#journal";
  return `#${page}`;
}

export function parseHash(hash: string): Route | null {
  let text = hash.replace(/^#/, "");
  try { text = decodeURIComponent(text); } catch { /* как есть */ }
  const [page, ...rest] = text.split("/");
  if (!(PAGES as readonly string[]).includes(page)) return null;
  return { page, arg: rest.join("/") };
}

export interface NavState {
  page: string;
  /** Хвост адреса у разделов: { journal: "12+13", schools: "3", schedule: "plan" }. */
  args: Record<string, string>;
  /** Сколько раз раздел открывали: раздел перечитывает свои данные при каждом заходе (как showPage). */
  visits: Record<string, number>;
  /** Раздел монтируется при первом заходе и дальше только прячется. */
  mounted: string[];
  school: number | null;
  schoolMenu: boolean;
  navMore: boolean;
}

export const useNav = create<NavState>(() => ({
  page: "home", args: {}, visits: {}, mounted: ["home"], school: null, schoolMenu: false, navMore: false,
}));

const set = useNav.setState;
const get = useNav.getState;

export function schoolOf(state: PanelState | undefined, id: number | null): School | null {
  return state?.schools.find((s) => s.id === id) || null;
}

/** Права в выбранной школе — из текущего снимка. */
export function currentPerms(): Perms {
  const state = stateNow();
  return permsOf(state?.me, schoolOf(state, get().school));
}

/* ── Меню ── */

/** Закрыть меню и всплывающие окошки. Разделы с окошками (строки журнала, ячейки расписания) добавят свои. */
const menuClosers = new Set<() => void>();
export function onCloseMenus(fn: () => void): () => void {
  menuClosers.add(fn);
  return () => menuClosers.delete(fn);
}

export function closeMenus() {
  if (get().schoolMenu || get().navMore) set({ schoolMenu: false, navMore: false });
  menuClosers.forEach((fn) => fn());
}

export function anyMenuOpen(): boolean { return get().schoolMenu || get().navMore; }

export function toggleSchoolMenu() {
  const open = !get().schoolMenu;
  closeMenus();
  set({ schoolMenu: open });
}

/** Лист «Ещё» нижней панели на телефоне. */
export function toggleNavMore() {
  const open = !get().navMore;
  closeMenus();
  set({ navMore: open });
}

/* ── Защита черновика: смена школы, «Назад» в браузере, закрытие вкладки ── */

export interface LeaveGuard {
  /** Есть несохранённое (закрытие вкладки — браузер переспросит). */
  dirty: () => boolean;
  /** Спросить, уходить ли («Назад», смена школы). true — уходим. */
  ask: () => Promise<boolean>;
}
const guards = new Set<LeaveGuard>();

export function addLeaveGuard(guard: LeaveGuard): () => void {
  guards.add(guard);
  return () => guards.delete(guard);
}

export function hasDraft(): boolean { return [...guards].some((g) => g.dirty()); }

/** Выполнить действие, если черновика нет или пользователь согласился его оставить. */
export async function leaveGuard(action: () => void): Promise<void> {
  for (const guard of guards) {
    if (guard.dirty() && !(await guard.ask())) return;
  }
  action();
}

/* ── Разделы ── */

/** Открыть раздел (без смены адреса): переадресации по правам, отметка в меню, наверх страницы. */
export function showPage(name: string) {
  const target = allowedPage(name, currentPerms());
  closeMenus();
  const { mounted, visits } = get();
  set({
    page: target,
    mounted: mounted.includes(target) ? mounted : [...mounted, target],
    visits: { ...visits, [target]: (visits[target] || 0) + 1 },
  });
  window.scrollTo(0, 0);
}

/** Раздел из меню: из меню «Школы» и «Сотрудники» — к списку. */
export function switchPage(name: string) {
  if (name === "schools" || name === "users") set({ args: { ...get().args, [name]: "" } });
  showPage(name);
  setRoute();
}

/** «Карточка школы…» из меню школ: раздел «Школы» с карточкой этой школы. */
export function openSchoolCard(id: number) {
  set({ args: { ...get().args, schools: String(id) } });
  showPage("schools");
  setRoute();
}

export function currentHash(): string {
  const { page, args } = get();
  return routeHash(page, args[page] || "");
}

export function setRoute(replace = false) {
  const hash = currentHash();
  if (window.location.hash === hash) return;
  const url = window.location.pathname + window.location.search + hash;
  if (replace) history.replaceState(null, "", url);
  else history.pushState(null, "", url);
}

/** Открыть раздел по адресу. Неизвестный раздел — не трогаем. */
export function applyRoute(hash = window.location.hash) {
  const route = parseHash(hash);
  if (!route) return;
  if (route.page === "schools") {
    const id = Number(route.arg);
    const school = route.arg ? schoolOf(stateNow(), id) : null;
    set({ args: { ...get().args, schools: school ? String(id) : "" } });
    if (school && id !== get().school) chooseSchool(id);
  } else if (route.page === "schedule") {
    set({ args: { ...get().args, schedule: route.arg === "plan" ? "plan" : "" } });
  } else if (route.page === "users" || route.page === "journal") {
    set({ args: { ...get().args, [route.page]: route.arg } });
  }
  showPage(route.page);
}

/** «Назад» и «Вперёд» в браузере. С черновиком урока сначала спрашиваем. */
export function onHistoryMove() {
  if (window.location.hash === currentHash()) return;
  if (hasDraft()) {
    const target = window.location.href;
    history.pushState(null, "", window.location.pathname + window.location.search + currentHash());   // пока остаёмся
    void leaveGuard(() => { history.replaceState(null, "", target); applyRoute(); });
    return;
  }
  applyRoute();
}

/* ── Школа ── */

/** Тема панели — тема выбранной школы; выбор помнит cookie zv_school. */
export function syncSchoolTheme() {
  const school = schoolOf(stateNow(), get().school);
  if (school) setPrefCookie("zv_school", String(school.id));
  if (school?.theme && school.theme !== currentTheme()) applyTheme(school.theme);
}

/** После загрузки снимка: выбранная школа пропала — запомненная (cookie) или первая. */
export function resolveSchool(state: PanelState, remembered: number | null) {
  if (schoolOf(state, get().school)) return;
  const id = schoolOf(state, remembered) ? remembered : state.schools[0]?.id ?? null;
  set({ school: id });
}

/** Права могли смениться (вход, школа): с недоступного раздела — на стартовый. */
export function applyRole() {
  const { page } = get();
  const next = stayOrLeave(page, currentPerms());
  if (next !== page) showPage(next);
}

/** Сделать школу выбранной: тема — её, раздел — если доступен. */
export function chooseSchool(id: number) {
  set({ school: id });
  syncSchoolTheme();
  applyRole();
}

export function selectSchool(id: number) {
  closeMenus();
  if (id === get().school) return;
  void leaveGuard(() => {
    chooseSchool(id);
    setRoute();
  });
}

/** Сбросить (тесты). */
export function resetNav() {
  set(useNav.getInitialState(), true);
  guards.clear();
  menuClosers.clear();
}
