/* «Сообщения» (#chats): список чатов, открытая переписка, отправка, новый личный чат. Заменяет переменные и действия
   static/js/chats.js (строки 12–25, 106–441): setChatCount, chatTickFast, loadChats, setChatTab, onChatSearch, openChat,
   closeChat, scrollChatDown, keepChatBottom, onChatScroll, fetchNewMessages, markChatRead, onChatFile, clearChatImage,
   sendChatMessage, deleteChatMessage, openChatNew, openDirect, showChats.
   Обновление опросом: открытый чат — раз в 4 с (chatTickFast), список и значок — раз в 20 с (shell/badges.chatTickSlow);
   на скрытой вкладке опрос стоит. Прокрутку ленты ведёт страница: действия оставляют «план» (вниз или сохранить место),
   страница выполняет его после отрисовки. */
import { create } from "zustand";
import type { ApiError } from "../../../shared/api/request";
import { toast } from "../../../shared/ui/Toast";
import { api, stateNow } from "../data/api";
import { useBadges } from "../shell/badges";
import { confirmAction } from "../shell/dialogs";
import { useNav } from "../shell/nav";
import { canDesk } from "../shell/roles";
import { CHAT_BODY_MAX, CHAT_IMAGE_MAX, type Chat, type ChatList, type ChatMessage, type ChatTab } from "./logic";

interface ChatsState {
  list: ChatList | null;
  /** Список не загрузился ни разу — текст ошибки. */
  listError: string | null;
  tab: ChatTab;
  query: string;
  /** id открытого чата. */
  open: number | null;
  /** Сообщения открытого чата по возрастанию; more — есть старше первого. */
  msgs: ChatMessage[];
  more: boolean;
  /** Лента: загружается, готова или ошибка. */
  feed: "loading" | "ready" | { error: string };
  /** Выбранная картинка. */
  image: File | null;
  sending: boolean;
  /** Окно «Новый личный чат». */
  newOpen: boolean;
}

const INITIAL: ChatsState = {
  list: null, listError: null, tab: "all", query: "", open: null, msgs: [], more: false, feed: "ready", image: null,
  sending: false, newOpen: false,
};

export const useChats = create<ChatsState>(() => ({ ...INITIAL }));

const set = useChats.setState;
const get = useChats.getState;

/* ── Лента, поле ввода, выбор файла: элементы страницы ── */

const dom: { feed: HTMLDivElement | null; input: HTMLTextAreaElement | null; file: HTMLInputElement | null } = { feed: null, input: null, file: null };
export function bindChatDom(part: Partial<typeof dom>) { Object.assign(dom, part); }

let stick = true;          // лента «прилипла» к низу: догрузившаяся картинка не уводит от новых сообщений
let autoAt = 0;            // когда страница сама прокрутила ленту (такие события прокрутки — не читателя)
let polling = false;
let loadingOlder = false;
/** Что сделать с прокруткой после отрисовки ленты: вниз или сохранить место (догрузили старые). */
let scrollPlan: "bottom" | { height: number } | null = null;

function nearBottom(): boolean {
  const feed = dom.feed;
  return !feed || feed.scrollHeight - feed.scrollTop - feed.clientHeight < 80;
}

/** Новая лента: вниз, если просили или читали внизу (renderChatFeed). */
function renderFeed(update: Partial<ChatsState>, toBottom = false) {
  if (toBottom || nearBottom()) scrollPlan = "bottom";
  set(update);
}

export function scrollChatDown() {
  const feed = dom.feed;
  autoAt = Date.now();
  stick = true;
  if (feed) feed.scrollTop = feed.scrollHeight;
}

/** После отрисовки ленты (страница зовёт из useLayoutEffect). */
export function applyScrollPlan() {
  const plan = scrollPlan;
  scrollPlan = null;
  const feed = dom.feed;
  if (!plan || !feed) return;
  if (plan === "bottom") scrollChatDown();
  else feed.scrollTop = feed.scrollHeight - plan.height + feed.scrollTop;
}

/** Картинка догрузилась — если читали внизу, остаёмся внизу. */
export function keepChatBottom() {
  if (stick && dom.feed) scrollChatDown();
}

/* ── Значок и опрос ── */

export function setChatCount(count: number) {
  useBadges.setState({ chats: count || 0 });
}

/** Раз в 4 секунды: новые сообщения открытого чата. */
export async function chatTickFast() {
  if (document.hidden || polling || get().open === null || useNav.getState().page !== "chats") return;
  polling = true;
  try {
    await fetchNewMessages();
  } finally {
    polling = false;
  }
}

/* ── Список ── */

export async function loadChats() {
  if (!canDesk(stateNow()?.me)) return;
  let list: ChatList;
  try {
    list = await api<ChatList>("/api/chats");
  } catch (error) {
    if (!get().list) set({ listError: (error as Error).message });
    return;
  }
  set({ list, listError: null });
  setChatCount(list.unread);
}

export function setChatTab(tab: ChatTab) { set({ tab }); }
export function setChatQuery(query: string) { set({ query }); }

export function currentChat(s: Pick<ChatsState, "list" | "open"> = get()): Chat | null {
  return s.list?.chats.find((c) => c.id === s.open) || null;
}

/* ── Переписка ── */

export async function openChat(id: number) {
  if (get().open !== id) {
    set({ open: id, msgs: [], more: false });
    clearChatImage();
    if (dom.input) dom.input.value = "";
  }
  set({ feed: "loading" });
  let data: { messages: ChatMessage[]; more: boolean };
  try {
    data = await api(`/api/chats/${id}/messages`);
  } catch (error) {
    if (get().open !== id) return;
    set({ feed: { error: (error as Error).message } });
    if ((error as ApiError).status === 404) { closeChat(); void loadChats(); }
    return;
  }
  if (get().open !== id) return;
  renderFeed({ msgs: data.messages, more: data.more, feed: "ready" }, true);
  void markChatRead();
  if (window.matchMedia("(min-width: 701px)").matches) dom.input?.focus();
}

/** Телефон: из переписки — назад к списку. */
export function closeChat() {
  set({ open: null, msgs: [] });
}

/** Прокрутили к началу — догружаем старые, место прокрутки сохраняем. */
export async function onChatScroll() {
  const feed = dom.feed;
  if (!feed) return;
  if (Date.now() - autoAt > 500) stick = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 80;
  const { more, msgs, open } = get();
  if (feed.scrollTop > 80 || !more || loadingOlder || !msgs.length) return;
  loadingOlder = true;
  try {
    const data = await api<{ messages: ChatMessage[]; more: boolean }>(`/api/chats/${open}/messages?before=${msgs[0].id}`);
    if (get().open !== open) return;
    const near = nearBottom();
    scrollPlan = near ? "bottom" : { height: feed.scrollHeight };
    set({ msgs: [...data.messages, ...get().msgs], more: data.more });
  } catch { /* попробуем при следующей прокрутке */ } finally {
    loadingOlder = false;
  }
}

async function fetchNewMessages() {
  const { open: id, msgs } = get();
  const last = msgs.length ? msgs[msgs.length - 1].id : 0;
  let data: { messages: ChatMessage[] };
  try {
    data = await api(`/api/chats/${id}/messages?after=${last}`);
  } catch (error) {
    if ((error as ApiError).status === 404 && get().open === id) { closeChat(); void loadChats(); }
    return;
  }
  if (get().open !== id || !data.messages.length) return;
  const known = new Set(get().msgs.map((m) => m.id));
  const fresh = data.messages.filter((m) => !known.has(m.id));
  if (!fresh.length) return;
  renderFeed({ msgs: [...get().msgs, ...fresh] });
  void markChatRead();
}

/** Прочитано до последнего сообщения — и в списке, и на значке. */
export async function markChatRead() {
  const chat = currentChat();
  const msgs = get().msgs;
  if (!chat || !msgs.length || document.hidden) return;
  const last = msgs[msgs.length - 1].id;
  if ((chat.read_id || 0) >= last && !chat.unread) return;
  try {
    await api(`/api/chats/${chat.id}/read`, { method: "POST", json: { last_id: last } });
  } catch {
    return;
  }
  const list = get().list;
  if (!list) return;
  const unread = Math.max(0, list.unread - chat.unread);
  set({ list: { ...list, unread, chats: list.chats.map((c) => (c.id === chat.id ? { ...c, unread: 0, read_id: last } : c)) } });
  setChatCount(unread);
}

/* ── Отправка ── */

export function pickChatImage() { dom.file?.click(); }

export function onChatFile() {
  const file = dom.file?.files?.[0];
  if (!file) return;
  if (file.size > CHAT_IMAGE_MAX) {
    if (dom.file) dom.file.value = "";
    toast("Картинка больше 5 МБ — уменьшите её", "error");
    return;
  }
  set({ image: file });
}

export function clearChatImage() {
  if (dom.file) dom.file.value = "";
  set({ image: null });
}

/** Поле растёт до пяти строк. */
export function growChatInput() {
  const input = dom.input;
  if (!input) return;
  input.style.height = "auto";
  input.style.height = `${Math.min(input.scrollHeight, 132)}px`;
}

export async function sendChatMessage() {
  const input = dom.input;
  const { image, sending, open: id } = get();
  const body = (input?.value || "").trim();
  if ((!body && !image) || sending || id === null) return;
  if (body.length > CHAT_BODY_MAX) { toast(`Сообщение длиннее ${CHAT_BODY_MAX} знаков — разделите его`, "error"); return; }
  const form = new FormData();
  form.append("body", body);
  if (image) form.append("image", image);
  set({ sending: true });
  try {
    const data = await api<{ message: ChatMessage }>(`/api/chats/${id}/messages`, { method: "POST", body: form });
    if (input) input.value = "";
    growChatInput();
    clearChatImage();
    if (get().open === id && !get().msgs.some((m) => m.id === data.message.id)) {
      renderFeed({ msgs: [...get().msgs, data.message] }, true);
    }
    const list = get().list;
    if (list) {
      const chats = list.chats.map((c) => (c.id === get().open ? { ...c, last: data.message, read_id: data.message.id } : c))
        .sort((a, b) => (b.last?.created_at || 0) - (a.last?.created_at || 0));
      set({ list: { ...list, chats } });
    }
  } catch (error) {
    toast((error as Error).message, "error");
  } finally {
    set({ sending: false });
    // Кнопка «Отправить» снова доступна после отрисовки — фокус в поле (как прежде, после снятия disabled)
    input?.focus();
  }
}

export function deleteChatMessage(messageId: number) {
  const id = get().open;
  confirmAction("Удалить сообщение?", "Вместо него у всех будет строка «Сообщение удалено».", async () => {
    await api(`/api/chats/${id}/messages/${messageId}`, { method: "DELETE" });
    renderFeed({ msgs: get().msgs.map((m) => (m.id === messageId ? { ...m, deleted: true, body: "", image: null, can_delete: false } : m)) });
    void loadChats();
  }, "Удалить");
}

/* ── Новый личный чат ── */

export function openChatNew() { set({ newOpen: true }); }
export function closeChatNew() { set({ newOpen: false }); }

export async function openDirect(userId: number) {
  try {
    const data = await api<{ chat: Chat }>("/api/chats/direct", { method: "POST", json: { user_id: userId } });
    closeChatNew();
    await loadChats();
    // Как прежде: проверяется открытый сейчас чат (если он пропал из списка — новый дописывается в начало)
    const list = get().list;
    if (!currentChat() && list) {
      set({ list: { ...list, chats: [{ ...data.chat, members: 2, unread: 0, read_id: 0, last: null }, ...list.chats] } });
    }
    void openChat(data.chat.id);
  } catch (error) {
    toast((error as Error).message, "error");
  }
}

/** Раздел открыт: список и, на компьютере, последний открытый чат. */
export async function showChats() {
  await loadChats();
  const open = get().open;
  if (open !== null && currentChat()) void openChat(open);
  else if (open !== null) closeChat();
}

/** Сбросить (тесты). */
export function resetChats() {
  stick = true;
  autoAt = 0;
  polling = false;
  loadingOlder = false;
  scrollPlan = null;
  Object.assign(dom, { feed: null, input: null, file: null });
  set({ ...INITIAL }, true);
}
