/* Навигация панели: открытый раздел, адрес, выбранная школа, меню. Заменяет currentPage, switchPage, showPage,
   routeHash, setRoute, applyRoute, onHistoryMove, selectSchool, useSchool, syncSchoolTheme, toggleMenu, closeMenus,
   toggleNavMore из static/js/teacher.js (строки 208–212, 337–360, 2363–2386, 2813–2938).
   Разделы, которые ещё не перенесены, хранят свой хвост адреса как есть (#journal/12+13, #schools/3) —
   их разметку и разбор возьмут на себя этапы 5–11. */
import { create } from "zustand";
import { applyTheme, currentTheme, setPrefCookie } from "../../../shared/theme/theme";
import { stateNow } from "../data/api";
import type { PanelState, School } from "../data/types";
import { allowedPage, scopePerms, stayOrLeave, type Perms } from "./roles";

/** Разделы панели в порядке разметки (static/teacher.html). */
export const PAGES = ["home", "journal", "prizes", "lessons", "cards", "schedule", "monitor", "stats",
                      "checkin", "tasks", "chats", "users", "me", "schools"] as const;
/** Разделы нижней панели на телефоне (.tabbar); остальные — в листе «Ещё». */
export const BAR_PAGES = ["home", "journal", "schedule", "prizes", "cards"];
/** Старые адреса: «Обзор» слит с «Главной» (решение владельца 05.12.2026). */
const PAGE_ALIASES: Record<string, string> = { overview: "home" };

export interface Route { page: string; arg: string }

/** Адрес раздела: #me, #schedule/plan, #journal/12+13, #schools/3, #users/7. */
export function routeHash(page: string, arg = ""): string {
  if (page === "schools" || page === "users") return arg ? `#${page}/${arg}` : `#${page}`;
  if (page === "schedule") return arg === "plan" || arg === "teachers" ? `#schedule/${arg}` : "#schedule";
  if (page === "journal") return arg ? `#journal/${arg}` : "#journal";
  return `#${page}`;
}

export function parseHash(hash: string): Route | null {
  let text = hash.replace(/^#/, "");
  try { text = decodeURIComponent(text); } catch { /* как есть */ }
  const [first, ...rest] = text.split("/");
  const page = PAGE_ALIASES[first] || first;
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
  /** Выбранная школа; null — «Все школы» (у кого их больше одной) или школ нет. */
  school: number | null;
  /** Школа выбрана на время (открыли класс или карточку школы из «Всех школ»): куда вернуться — null или id;
   *  undefined — не на время. */
  visitFrom: number | null | undefined;
  /** Открытое меню .menu-wrap (id: schoolMenu, excelMenu…) или null. */
  openWrap: string | null;
  navMore: boolean;
}

export const useNav = create<NavState>(() => ({
  page: "home", args: {}, visits: {}, mounted: ["home"], school: null, visitFrom: undefined, openWrap: null, navMore: false,
}));

const set = useNav.setState;
const get = useNav.getState;

export function schoolOf(state: PanelState | undefined, id: number | null): School | null {
  return state?.schools.find((s) => s.id === id) || null;
}

/** Права в выбранной школе (во «Всех школах» — по всем) — из текущего снимка. */
export function currentPerms(): Perms {
  return scopePerms(stateNow(), get().school);
}

/* ── Меню ── */

/** Окошки разделов (строки журнала, ячейки расписания): закрываются вместе с меню. */
interface MenuLayer { close: () => void; isOpen: () => boolean }
const menuLayers = new Set<MenuLayer>();
export function onCloseMenus(close: () => void, isOpen: () => boolean = () => false): () => void {
  const layer = { close, isOpen };
  menuLayers.add(layer);
  return () => { menuLayers.delete(layer); };
}

export function closeMenus(withRows = true) {
  if (get().openWrap || get().navMore) set({ openWrap: null, navMore: false });
  if (withRows) menuLayers.forEach((layer) => layer.close());
}

export function anyMenuOpen(): boolean {
  return Boolean(get().openWrap) || get().navMore || [...menuLayers].some((layer) => layer.isOpen());
}

/** Открыть или закрыть меню .menu-wrap по его id. */
export function toggleMenu(id: string) {
  const open = get().openWrap !== id;
  closeMenus();
  set({ openWrap: open ? id : null });
}

export function toggleSchoolMenu() { toggleMenu("schoolMenu"); }

/** Лист «Ещё» нижней панели на телефоне. */
export function toggleNavMore() {
  const open = !get().navMore;
  closeMenus();
  set({ navMore: open });
}

/* ── Esc и повторное нажатие раздела в меню: разделы добавляют свои слои ── */

const escapeLayers: Array<(event: KeyboardEvent) => boolean> = [];
/** Обработчик Esc раздела: true — обработан (дальше не идёт). Порядок — как добавлены. */
export function onEscape(fn: (event: KeyboardEvent) => boolean): () => void {
  escapeLayers.push(fn);
  return () => { escapeLayers.splice(escapeLayers.indexOf(fn), 1); };
}
export function escapeSections(event: KeyboardEvent): boolean {
  return escapeLayers.some((fn) => fn(event));
}

const reselect: Record<string, () => boolean> = {};
/** Нажали в меню раздел, который уже открыт (журнал класса → к плиткам). true — обработано. */
export function onReselect(page: string, fn: () => boolean): () => void {
  reselect[page] = fn;
  return () => { if (reselect[page] === fn) delete reselect[page]; };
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
  if (name === get().page && reselect[name]?.()) { closeMenus(); return; }
  const go = () => {
    if (name === "schools" || name === "users") set({ args: { ...get().args, [name]: "" } });
    showPage(name);
    setRoute();
  };
  // Были в школе на время (открыли класс из «Всех школ») — другой раздел снова по всем школам
  if (get().visitFrom !== undefined) {
    void leaveGuard(() => { leaveVisit(); go(); });
    return;
  }
  go();
}

/** «Карточка школы…» из меню школ: раздел «Школы» с карточкой этой школы (школа на время — выбранная). */
export function openSchoolCard(id: number) {
  const open = () => {
    set({ args: { ...get().args, schools: String(id) } });
    showPage("schools");
    setRoute();
  };
  if (id === get().school) { open(); return; }
  void leaveGuard(() => { visitSchool(id); open(); });
}

const argProviders: Record<string, () => string> = {};
/** Хвост адреса раздел считает сам (у «Расписания» — открытый вид: во «Всех школах» #schedule — это «Учителя»). */
export function provideArg(page: string, fn: () => string): () => void {
  argProviders[page] = fn;
  return () => { if (argProviders[page] === fn) delete argProviders[page]; };
}

export function currentHash(): string {
  const { page, args } = get();
  return routeHash(page, argProviders[page] ? argProviders[page]() : args[page] || "");
}

export function setRoute(replace = false) {
  const hash = currentHash();
  if (window.location.hash === hash) return;
  const url = window.location.pathname + window.location.search + hash;
  if (replace) history.replaceState(null, "", url);
  else history.pushState(null, "", url);
}

const routeListeners = new Set<(route: Route) => void>();
/** Разделы с хвостом адреса (журнал: #journal/12+13) разбирают его сами — до показа раздела. */
export function onRoute(fn: (route: Route) => void): () => void {
  routeListeners.add(fn);
  return () => { routeListeners.delete(fn); };
}

/** Записать хвост адреса раздела (раздел сам решает, когда звать setRoute). */
export function setArg(page: string, arg: string) {
  set({ args: { ...get().args, [page]: arg } });
}

/** Открыть раздел по адресу. Неизвестный раздел — не трогаем. */
export function applyRoute(hash = window.location.hash) {
  const route = parseHash(hash);
  if (!route) return;
  const state = stateNow();
  // Адрес школы или класса — в эту школу на время; другой адрес — назад во «Все школы»
  const classOf = (id: number) => state?.classes.find((c) => c.id === id);
  const journalIds = route.page === "journal" ? route.arg.split("+").map(Number).filter((id) => classOf(id)) : [];
  const wantSchool = route.page === "schools" && route.arg && schoolOf(state, Number(route.arg)) ? Number(route.arg)
    : journalIds.length ? classOf(journalIds[0])!.school_id : null;
  if (wantSchool === null && get().visitFrom !== undefined) leaveVisit();
  if (route.page === "schools") {
    set({ args: { ...get().args, schools: wantSchool ? String(wantSchool) : "" } });
    if (wantSchool && wantSchool !== get().school) visitSchool(wantSchool);
  } else if (route.page === "schedule") {
    set({ args: { ...get().args, schedule: route.arg === "plan" || route.arg === "teachers" ? route.arg : "" } });
  } else if (route.page === "users" || route.page === "journal") {
    if (route.page === "journal" && wantSchool !== null && wantSchool !== get().school) visitSchool(wantSchool);
    set({ args: { ...get().args, [route.page]: route.arg } });
  }
  routeListeners.forEach((fn) => fn(route));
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

/** Тема панели — тема выбранной школы (у «Всех школ» тема остаётся прежней); cookie zv_school — тема страницы
 *  при следующей загрузке. */
export function syncSchoolTheme() {
  const school = schoolOf(stateNow(), get().school);
  if (school) setPrefCookie("zv_school", String(school.id));
  if (school?.theme && school.theme !== currentTheme()) applyTheme(school.theme);
}

/** Выбор школы из шапки помнится во вкладке браузера (F5 его не сбрасывает), новая вкладка — «Все школы». */
function rememberScope() {
  const school = get().school;
  try { sessionStorage.setItem("zv_scope", school === null ? "all" : String(school)); } catch { /* приватный режим */ }
}
function rememberedScope(state: PanelState): number | null {
  let saved: string | null = null;
  try { saved = sessionStorage.getItem("zv_scope"); } catch { /* приватный режим */ }
  const id = Number(saved);
  return saved && saved !== "all" && schoolOf(state, id) ? id : null;
}

let scopeReady = false;      // выбор по умолчанию сделан (первая загрузка)

const resolvedListeners = new Set<(state: PanelState) => void>();
/** Новый снимок разобран, школа выбрана (renderAll у старой панели: разделы, которые рисуются при каждом снимке). */
export function onResolved(fn: (state: PanelState) => void): () => void {
  resolvedListeners.add(fn);
  return () => { resolvedListeners.delete(fn); };
}

/** После загрузки снимка (loadState): первая — запомненный во вкладке выбор или «Все школы»; выбранная школа
 *  пропала — «Все школы»; школа одна — она и выбрана. */
export function resolveSchool(state: PanelState) {
  let { school, visitFrom } = get();
  if (!scopeReady) { school = rememberedScope(state); scopeReady = true; }
  if (school !== null && !schoolOf(state, school)) { school = null; visitFrom = undefined; }
  if (visitFrom !== undefined && visitFrom !== null && !schoolOf(state, visitFrom)) visitFrom = null;
  if (state.schools.length <= 1) { school = state.schools[0]?.id ?? null; visitFrom = undefined; }
  if (school !== get().school || visitFrom !== get().visitFrom) set({ school, visitFrom });
  resolvedListeners.forEach((fn) => fn(state));
}

/** Права могли смениться (вход, школа): с недоступного раздела — на стартовый. */
export function applyRole() {
  const { page } = get();
  const next = stayOrLeave(page, currentPerms());
  if (next !== page) showPage(next);
}

/** Сделать школу выбранной (null — «Все школы»): тема — её, раздел — если доступен; журнал к плиткам (подписка
 *  журнала). В разделе «Школы» открытая карточка тоже переходит на эту школу. */
export function chooseSchool(id: number | null) {
  const { args } = get();
  set({ school: id, visitFrom: undefined, ...(args.schools ? { args: { ...args, schools: id ? String(id) : "" } } : {}) });
  syncSchoolTheme();
  applyRole();
}

/** На время перейти в школу класса (открыли класс, урок или карточку школы из общего вида). */
export function visitSchool(id: number | null | undefined) {
  if (id === null || id === undefined || id === get().school || !schoolOf(stateNow(), id)) return;
  const { visitFrom, school } = get();
  const from = visitFrom === undefined ? school : visitFrom;
  chooseSchool(id);
  set({ visitFrom: from });
}

/** Вернуться туда, откуда пришли в школу на время. true — вернулись. */
export function leaveVisit(): boolean {
  const { visitFrom } = get();
  if (visitFrom === undefined) return false;
  chooseSchool(schoolOf(stateNow(), visitFrom) ? visitFrom : null);
  return true;
}

/** Выбор в шапке: школа или null — «Все школы». Такой выбор не временный и помнится во вкладке. */
export function selectSchool(id: number | null) {
  closeMenus();
  if (id === get().school) {
    // Были в школе на время (открыли класс) — теперь она выбрана насовсем
    if (get().visitFrom !== undefined) { set({ visitFrom: undefined }); rememberScope(); }
    return;
  }
  void leaveGuard(() => {
    chooseSchool(id);
    rememberScope();
    setRoute();
  });
}

/** Сбросить (тесты). */
export function resetNav() {
  set(useNav.getInitialState(), true);
  scopeReady = false;
  guards.clear();
  menuLayers.clear();
  escapeLayers.length = 0;
  routeListeners.clear();
  resolvedListeners.clear();
  for (const key of Object.keys(argProviders)) delete argProviders[key];
  for (const key of Object.keys(reselect)) delete reselect[key];
}
