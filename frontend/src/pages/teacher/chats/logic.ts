/* «Сообщения»: время и даты ленты, строка последнего сообщения, чаты вкладки, разбивка ленты по дням и авторам.
   Заменяет CHAT_TABS, CHAT_MONTHS, chatTime, chatDayLabel, chatPreview, chatFilter и счёт chatFeedHtml
   (static/js/chats.js, строки 6–8, 28–58, 92–104). Чистые функции с тестом (chats.test.tsx). */

export const CHAT_TABS = [["all", "Все"], ["unread", "Непрочитанные"], ["direct", "Личные"], ["groups", "Группы"]] as const;
export type ChatTab = (typeof CHAT_TABS)[number][0];
export const CHAT_BODY_MAX = 2000;
export const CHAT_IMAGE_MAX = 5 * 1024 * 1024;
const CHAT_MONTHS = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа",
                     "сентября", "октября", "ноября", "декабря"];

export interface ChatMessage {
  id: number;
  chat_id?: number;
  author_id: number;
  author_name?: string | null;
  body?: string | null;
  image?: string | null;
  /** Секунды UTC. */
  created_at: number;
  deleted?: boolean;
  can_delete?: boolean;
}

export interface Chat {
  id: number;
  kind: "all" | "school" | "direct";
  title: string;
  photo?: string | null;
  members?: number;
  unread: number;
  read_id?: number;
  last?: ChatMessage | null;
}

export interface Colleague { id: number; name: string; photo?: string | null; admin?: boolean; chat_id?: number | null }

/** Ответ /api/chats. */
export interface ChatList { chats: Chat[]; colleagues: Colleague[]; unread: number }

/** «15:04» по местным часам; ts — секунды UTC. */
export function chatTime(ts: number): string {
  const d = new Date(ts * 1000);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** Разделитель по датам: «Сегодня», «Вчера», «26 ноября» (другой год — с годом). */
export function chatDayLabel(ts: number, now: Date): string {
  const d = new Date(ts * 1000);
  const day = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diff = Math.round((today.getTime() - day.getTime()) / 86400000);
  if (diff === 0) return "Сегодня";
  if (diff === 1) return "Вчера";
  const label = `${d.getDate()} ${CHAT_MONTHS[d.getMonth()]}`;
  return d.getFullYear() === now.getFullYear() ? label : `${label} ${d.getFullYear()}`;
}

/** Строка последнего сообщения в списке: «Вы: …», «Петрова Анна: …», «Картинка», «Сообщение удалено». */
export function chatPreview(last: ChatMessage | null | undefined, myId: number | null | undefined): string {
  if (!last) return "";
  const text = last.deleted ? "Сообщение удалено" : (last.body || "").replace(/\s+/g, " ").trim() || (last.image ? "Картинка" : "");
  const who = last.author_id === myId ? "Вы" : last.author_name;
  return who ? `${who}: ${text}` : text;
}

/** Чаты вкладки и поиска (по названию). */
export function chatFilter<T extends Pick<Chat, "kind" | "title" | "unread">>(chats: T[] | null | undefined, tab: string, query: string): T[] {
  const needle = String(query || "").trim().toLowerCase();
  return (chats || []).filter((c) =>
    (tab === "unread" ? c.unread > 0 : tab === "direct" ? c.kind === "direct" : tab === "groups" ? c.kind !== "direct" : true)
    && (!needle || String(c.title).toLowerCase().includes(needle)));
}

/** Лента: разделитель перед первым сообщением дня (day — его подпись); имя автора — у первого из подряд идущих
 *  сообщений одного автора (и после разделителя или паузы больше 10 минут). */
export function chatFeedItems(messages: ChatMessage[], now: Date): Array<{ message: ChatMessage; day: string | null; author: boolean }> {
  let day = "";
  let prev: ChatMessage | null = null;
  return messages.map((m) => {
    const label = chatDayLabel(m.created_at, now);
    const head = label !== day ? label : null;
    const author = Boolean(head) || !prev || prev.author_id !== m.author_id || m.created_at - prev.created_at > 600;
    day = label;
    prev = m;
    return { message: m, day: head, author };
  });
}
