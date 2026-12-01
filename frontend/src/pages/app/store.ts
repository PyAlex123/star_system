/* Кабинет ученика: состояние и действия (из static/js/app.js — вход, обновление, опрос класса, шторки, покупка,
   аватар, пароль, выход). Разметка читает состояние через useCabinet, действия вызывает напрямую. */
import { create } from "zustand";
import { BASE } from "../../shared/api/base";
import { ApiError, requestJson, type RequestOptions } from "../../shared/api/request";
import { quoted, fmt } from "../../shared/lib/words";
import { applyMode, applyTheme, cssToken, currentTheme } from "../../shared/theme/theme";
import { backButton, confirmAction, haptic, insideTelegram, webApp } from "../../shared/telegram/webapp";
import { toast } from "../../shared/ui/Toast";
import { diffAfterRefresh, EMPTY_BEFORE, firstName, prizeView, type Before } from "./logic";
import type { BoughtOrder, HistoryItem, MeData, Poll, Prize, Scope } from "./types";

export type Phase = "loading" | "net" | "error" | "closed" | "bye" | "app";
export type ViewName = "prizes" | "rating" | "history" | "profile";
export const VIEWS: ViewName[] = ["prizes", "rating", "history", "profile"];

/** Содержимое шторки #issuedSheet: «Приз выдан» из истории или «Куплено» после покупки. */
export type IssuedContent =
  | { kind: "issued"; item: HistoryItem; after: number }
  | { kind: "bought"; order: BoughtOrder; left: number };

/** Праздник «Хватает на приз»: снимок на момент открытия, как у старой страницы. */
export interface CelebrateState {
  prize: Prize; first: string; balance: number; selfBuy: boolean; theme: string;
  sure: boolean; busy: boolean;
}

export interface StarsToastState { delta: number; entry: HistoryItem | undefined; total: number; shown: boolean }

export interface CabinetState {
  phase: Phase;
  errorTitle: string;
  errorText: string;
  data: MeData | null;
  isPreview: boolean;
  telegramPhotoUrl: string | null;
  view: ViewName;
  /** Вкладки, на которые переходили: у них остаётся класс .tab-in. */
  animated: ViewName[];
  filter: "all" | "ready";
  scope: Scope;
  goal: number | null;
  savedView: string | null;
  poll: Poll | null;
  /** Последний показанный опрос: скрытая полоса сохраняет содержимое. */
  pollShown: Poll | null;
  avatarOpen: boolean;
  /** Выбор в шторке аватара (null — шторку ещё не открывали). */
  draft: string | null;
  issuedOpen: boolean;
  issued: IssuedContent | null;
  celebrate: CelebrateState | null;
  /** Класс темы у #celebrate: остаётся и после закрытия, как у старой страницы. */
  celebrateTheme: string | null;
  starsToast: StarsToastState | null;
  passwordOpen: boolean;
  modeCookie: string;
}

/* ── Хранилище устройства: в приватном режиме недоступно — не страшно ── */

const storage = {
  get(key: string): string | null { try { return localStorage.getItem(key); } catch { return null; } },
  set(key: string, value: string | null) {
    try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); } catch { /* приватный режим */ }
  },
};
const session = {
  get(key: string): string | null { try { return sessionStorage.getItem(key); } catch { return null; } },
  set(key: string, value: string | null) {
    try { if (value === null) sessionStorage.removeItem(key); else sessionStorage.setItem(key, value); } catch { /* приватный режим */ }
  },
};

export function getCookie(name: string): string | null {
  const m = document.cookie.match(new RegExp("(?:^|; )" + name + "=([^;]*)"));
  return m ? decodeURIComponent(m[1]) : null;
}

function savedGoal(): number | null {
  return parseInt(storage.get("zv_goal") || "") || null;
}

export const useCabinet = create<CabinetState>(() => ({
  phase: "loading",
  errorTitle: "Не получилось войти",
  errorText: "",
  data: null,
  isPreview: false,
  telegramPhotoUrl: null,
  view: "prizes",
  animated: [],
  filter: "all",
  scope: "class",
  goal: null,
  savedView: null,
  poll: null,
  pollShown: null,
  avatarOpen: false,
  draft: null,
  issuedOpen: false,
  issued: null,
  celebrate: null,
  celebrateTheme: null,
  starsToast: null,
  passwordOpen: false,
  modeCookie: "auto",
}));

const set = useCabinet.setState;
const get = useCabinet.getState;

/* ── Сессия ученика ── */

let token: string | null = null;
let before: Before = EMPTY_BEFORE;
let refreshTimer: ReturnType<typeof setInterval> | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let toastTimer: ReturnType<typeof setTimeout> | null = null;

/** Запрос от имени ученика: сессия передаётся токеном в заголовке. */
function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = { ...(options.headers as Record<string, string> | undefined) };
  if (token) headers.Authorization = `Bearer ${token}`;
  return requestJson<T>(path, { ...options, headers });
}

export const NO_TELEGRAM_TEXT =
  "Кабинет открывается из Telegram: отсканируй QR-код со своей карточки, " +
  "и в боте появится кнопка «Зайти в свой кабинет». " +
  "Нет Telegram — войди по логину и паролю с карточки.";

/** Порядок входа: Telegram → предпросмотр учителя → отладочный вход → сохранённая сессия. */
export async function authenticate(search: string): Promise<void> {
  const tg = webApp();
  if (tg?.initData) {
    const result = await api<{ token: string; telegram_photo_url?: string | null }>(
      "/api/auth/twa", { method: "POST", json: { init_data: tg.initData } });
    token = result.token;
    set({ telegramPhotoUrl: result.telegram_photo_url || null });
    session.set("stars_token", token);
    return;
  }
  // Эти режимы проверяются раньше сохранённой сессии, чтобы можно было переключаться между учениками
  const params = new URLSearchParams(search);
  const previewId = params.get("preview");       // предпросмотр из панели учителя (нужна cookie учителя)
  if (previewId) {
    const result = await api<{ token: string }>(`/api/auth/preview?student_id=${encodeURIComponent(previewId)}`, { method: "POST" });
    token = result.token;
    set({ isPreview: true });
    return;
  }
  const devId = params.get("dev");               // отладочный вход (только при включённом на сервере)
  if (devId) {
    const result = await api<{ token: string }>(`/api/auth/dev?student_id=${encodeURIComponent(devId)}`, { method: "POST" });
    token = result.token;
    session.set("stars_token", token);
    return;
  }
  const saved = session.get("stars_token");
  if (saved) { token = saved; return; }
  throw new ApiError(NO_TELEGRAM_TEXT, 401);
}

/* ── Тема ── */

/** В Telegram «Авто» у «Ясно и быстро» — по теме самого Telegram, а не системы. */
function syncMode() {
  if (!insideTelegram()) return;
  const saved = getCookie("zv_mode") || "auto";
  if (saved === "auto") document.documentElement.dataset.mode = webApp()!.colorScheme === "dark" ? "dark" : "light";
}

/** Шапка Telegram — цвета шапки кабинета, фон — цвет страницы. */
export function syncTelegramColors() {
  if (!insideTelegram()) return;
  const tg = webApp()!;
  try {
    tg.setHeaderColor?.(cssToken("--hero-bg"));
    tg.setBackgroundColor?.(cssToken("--bg"));
    tg.setBottomBarColor?.(cssToken("--surface"));
  } catch { /* старый клиент */ }
}

export function pickMode(mode: string) {
  applyMode(mode);
  syncMode();
  set({ modeCookie: getCookie("zv_mode") || "auto" });
}

function followSchoolTheme(data: MeData) {
  if (data.student.theme && data.student.theme !== currentTheme()) applyTheme(data.student.theme);
}

/* ── Загрузка и обновление ── */

function stopTimers() {
  if (refreshTimer) { clearInterval(refreshTimer); refreshTimer = null; }
}

function showClosed(data: MeData) {
  followSchoolTheme(data);
  stopTimers();
  set({ phase: "closed" });
}

/** Свежие данные: выдали или отменили покупку, новые звёзды, новый доступный приз. */
function afterRefresh(data: MeData) {
  const changes = diffAfterRefresh(before, data);
  before = changes.next;
  for (const note of changes.notes) {
    if (note.kind === "issued") toast(`Приз выдан: ${quoted(note.order.prize_name)}`, "success");
    else toast(`Покупка ${quoted(note.order.prize_name)} отменена — ${fmt(note.order.cost)} ★ вернулись`);
  }
  if (changes.gained) {
    haptic("success");
    showStarsToast(changes.gained, data.history?.[0], data.student.total_stars);
  }
  if (changes.celebrate !== null && !get().celebrate) openCelebrate(changes.celebrate);
}

export async function refresh(): Promise<void> {
  if (!token) return;
  const data = await api<MeData>("/api/me");
  if (data.closed) { set({ data }); showClosed(data); return; }
  followSchoolTheme(data);
  set({ data });
  afterRefresh(data);
}

function showStarsToast(delta: number, entry: HistoryItem | undefined, total: number) {
  set({ starsToast: { delta, entry, total, shown: true } });
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(hideStarsToast, 6000);
}

export function hideStarsToast() {
  const t = get().starsToast;
  if (t) set({ starsToast: { ...t, shown: false } });
}

/* ── Старт ── */

let started = false;

export async function start(location: { search: string }): Promise<void> {
  if (started) return;           // StrictMode в разработке вызывает эффекты дважды
  started = true;
  const tg = webApp();
  set({ goal: savedGoal(), savedView: storage.get("zv_prize_view"), modeCookie: getCookie("zv_mode") || "auto" });
  if (tg) {
    try {
      tg.ready?.();
      tg.expand?.();
    } catch { /* старый клиент */ }
    syncMode();
    syncTelegramColors();
    tg.onEvent?.("themeChanged", () => { syncMode(); syncTelegramColors(); });
    tg.BackButton?.onClick?.(closeSheets);
    if (insideTelegram()) {
      // Свайп вниз на iPhone закрывал кабинет посреди прокрутки рейтинга
      try { tg.disableVerticalSwipes?.(); } catch { /* старый клиент */ }
      try { tg.enableClosingConfirmation?.(); } catch { /* старый клиент */ }
    }
  }

  let data: MeData;
  try {
    await authenticate(location.search);
    data = await api<MeData>("/api/me");
  } catch (error) {
    session.set("stars_token", null);
    // Нет ответа сервера (нет статуса) — это сеть, а не отказ во входе
    const status = (error as ApiError).status;
    if (!status && (!navigator.onLine || error instanceof TypeError)) { set({ phase: "net" }); return; }
    set({ phase: "error", errorTitle: "Не получилось войти", errorText: (error as Error).message });
    return;
  }
  if (data.closed) { set({ data }); showClosed(data); return; }

  followSchoolTheme(data);
  set({ data, phase: "app" });
  afterRefresh(data);
  syncTelegramColors();

  // Вкладку можно открыть сразу по адресу: /app?view=rating
  const wanted = new URLSearchParams(location.search).get("view");
  if (wanted === "rating" || wanted === "history" || wanted === "profile") switchView(wanted);

  // Пока кабинет открыт — подтягиваем свежие звёзды (учитель мог начислить прямо сейчас)
  refreshTimer = setInterval(() => { refresh().catch(() => {}); }, 45000);
  // Опрос класса — чаще: учитель запустил, и карточка появляется почти сразу
  void loadPoll();
  pollTimer = setInterval(() => { if (!document.hidden) void loadPoll(); }, 20000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) { refresh().catch(() => {}); void loadPoll(); }
  });
}

/** Остановить таймеры (тесты). */
export function stopCabinet() {
  stopTimers();
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
}

/** Сбросить состояние (тесты). */
export function resetCabinet() {
  stopCabinet();
  started = false;
  token = null;
  before = EMPTY_BEFORE;
  set(useCabinet.getInitialState(), true);
}

/* ── Вкладки, фильтр, вид, цель ── */

export function switchView(name: ViewName) {
  const s = get();
  if (name === s.view) { window.scrollTo({ top: 0, behavior: "smooth" }); return; }
  haptic();
  set({ view: name, animated: s.animated.includes(name) ? s.animated : [...s.animated, name] });
  window.scrollTo(0, 0);
}

export function setFilter(filter: "all" | "ready") {
  set({ filter });
  haptic();
}

export function toggleView() {
  const now = prizeView(get().savedView, currentTheme());
  storage.set("zv_prize_view", now === "list" ? "grid" : "list");
  set({ savedView: storage.get("zv_prize_view") });
}

export function togglePin(id: number) {
  const goal = get().goal === id ? null : id;
  storage.set("zv_goal", goal === null ? null : String(goal));
  set({ goal });
  haptic();
}

export function pinHelp() {
  const { goal } = get();
  if (goal) { togglePin(goal); return; }
  setFilter("all");
  document.getElementById("prizesHost")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

export function setScope(scope: Scope) {
  set({ scope });
  haptic();
}

/* ── Шторки и праздник ── */

export function closeSheets() {
  set({ avatarOpen: false, issuedOpen: false, celebrate: null });
  backButton(false);
}

export function openAvatarSheet() {
  const { data } = get();
  if (!data) return;
  haptic();
  const preset = data.student.avatar?.type === "preset" ? data.student.avatar.value || null : null;
  set({ draft: preset || data.avatar_presets[0], avatarOpen: true });
  backButton(true);
}

export function pickDraft(preset: string) {
  set({ draft: preset });
  haptic();
}

export async function pickPreset(preset: string) {
  try {
    await api("/api/me/avatar", { method: "POST", json: { preset } });
    haptic("success");
    await refresh();
  } catch (error) {
    haptic("error");
    toast((error as Error).message, "error");
  }
}

export async function saveAvatar() {
  const { draft, data } = get();
  closeSheets();
  const current = data?.student.avatar?.type === "preset" ? data.student.avatar.value : null;
  if (draft && draft !== current) await pickPreset(draft);
}

export async function applyTelegramPhoto() {
  try {
    await api("/api/me/avatar", { method: "POST", json: { use_telegram_photo: true, telegram_photo_url: get().telegramPhotoUrl } });
    haptic("success");
    await refresh();
    toast("Поставили фото из Telegram", "success");
  } catch (error) {
    haptic("error");
    toast((error as Error).message, "error");
  }
}

export async function uploadPhoto(file: File | undefined) {
  if (!file) return;
  if (file.size > 5 * 1024 * 1024) { toast("Файл больше 5 МБ — выбери фото поменьше", "error"); return; }
  const form = new FormData();
  form.append("file", file);
  toast("Загружаем фото…");
  try {
    await api("/api/me/photo", { method: "POST", body: form });
    haptic("success");
    await refresh();
    closeSheets();
    toast("Готово! Теперь это твой аватар", "success");
  } catch (error) {
    haptic("error");
    toast((error as Error).message, "error");
  }
}

export function openIssued(index: number, after: number) {
  const item = get().data?.history?.[index];
  if (!item?.prize) return;
  set({ issued: { kind: "issued", item, after }, issuedOpen: true });
  backButton(true);
}

/** Праздник «Тебе хватает на приз» — у каждой темы свой. */
export function openCelebrate(prizeId: number) {
  const { data } = get();
  const p = data?.prizes.find((x) => x.id === prizeId);
  if (!data || !p || !p.affordable) return;
  haptic("success");
  set({
    celebrate: {
      prize: p, first: firstName(data.student.name), balance: data.student.total_stars, selfBuy: Boolean(data.self_buy),
      theme: currentTheme(), sure: false, busy: false,
    },
    celebrateTheme: currentTheme(),
  });
  backButton(true);
}

/** Покупка: первое нажатие — «Да, списать N ★», второе — покупка. */
export async function buyPrize() {
  const cel = get().celebrate;
  if (!cel) return;
  if (!cel.sure) { set({ celebrate: { ...cel, sure: true } }); haptic(); return; }
  set({ celebrate: { ...cel, busy: true } });
  try {
    const result = await api<{ order: BoughtOrder; total_stars: number }>(
      "/api/me/orders", { method: "POST", json: { prize_id: cel.prize.id } });
    haptic("success");
    closeSheets();
    set({ issued: { kind: "bought", order: result.order, left: result.total_stars }, issuedOpen: true });
    backButton(true);
    before = { ...before, balance: result.total_stars };          // списание — не «новые звёзды»
    await refresh();
  } catch (error) {
    const now = get().celebrate;
    if (now) set({ celebrate: { ...now, busy: false } });
    toast((error as Error).message, "error");
  }
}

/* ── Опрос класса ── */

export async function loadPoll() {
  if (!token) return;
  let poll: Poll | null;
  try {
    poll = (await api<{ poll: Poll | null }>("/api/me/poll")).poll;
  } catch {
    return;                   // нет связи — карточку не трогаем
  }
  set(poll && !poll.done ? { poll, pollShown: poll } : { poll });
}

export async function joinPoll(code: string) {
  const { poll, isPreview } = get();
  if (!poll || isPreview) return;
  try {
    const result = await api<{ url: string }>("/api/me/poll/join", { method: "POST", json: { code } });
    haptic();
    window.location.href = result.url;
  } catch (error) {
    haptic("error");
    toast((error as Error).message, "error");
    if ((error as ApiError).status === 409) void loadPoll();
  }
}

/* ── Пароль для входа с сайта ── */

export function togglePasswordForm() {
  set({ passwordOpen: !get().passwordOpen });
}

/** Сменить пароль. true — сменён (поля очищаются). */
export async function savePassword(current: string, next: string): Promise<boolean> {
  if (next.length < 5) { toast("Новый пароль — минимум 5 символов", "error"); return false; }
  try {
    // Смена пароля завершает все сессии, а этому устройству сервер выдаёт новую
    const result = await api<{ token?: string }>("/api/me/password", { method: "POST", json: { current, new: next } });
    if (result.token) {
      token = result.token;
      session.set("stars_token", token);
    }
  } catch (error) {
    haptic("error");
    toast((error as Error).message, "error");
    return false;
  }
  set({ passwordOpen: false });
  haptic("success");
  toast("Пароль изменён — теперь его знаешь только ты", "success");
  return true;
}

/* ── Выход ── */

export const LOGOUT_CONFIRM = "Выйти из аккаунта?\n\nТвой Telegram открепится от карточки. " +
  "Звёзды и аватар останутся — вернуться можно по своему QR-коду.";

export async function logoutAccount() {
  if (!(await confirmAction(LOGOUT_CONFIRM))) return;
  try {
    await api("/api/me/unbind", { method: "POST" });
  } catch (error) {
    haptic("error");
    toast((error as Error).message, "error");
    return;
  }
  haptic("success");
  // Обновление звёзд больше не нужно: токен недействителен, запросы вернут 401
  stopTimers();
  session.set("stars_token", null);
  token = null;
  closeSheets();
  set({ phase: "bye" });
}

export function closeCabinet() {
  if (insideTelegram()) {
    const tg = webApp()!;
    try { tg.disableClosingConfirmation?.(); } catch { /* старый клиент */ }
    tg.close?.();
    return;
  }
  window.location.reload();
}

/* ── Для разметки ── */

export const enterHref = () => `${BASE}/enter`;
