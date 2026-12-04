/* «Сообщения»: текст сообщения — только текстом, состояния сообщения, даты и строка последнего сообщения, вкладки и лента
   (случаи tests/test_frontend.py: test_chat_message_does_not_run_html, test_chat_message_states,
   test_chat_day_labels_and_preview, test_chat_filter_and_feed); на странице — открыть чат, прочитано, отправить. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { assetUrl } from "../../../shared/api/base";
import { queryClient } from "../data/api";
import type { PanelState } from "../data/types";
import { resetBadges, useBadges } from "../shell/badges";
import { resetNav } from "../shell/nav";
import { TeacherApp } from "../TeacherApp";
import { ChatFeed, ChatMessageView } from "./ChatsPage";
import { chatDayLabel, chatFilter, chatPreview, chatTime, type Chat, type ChatMessage } from "./logic";
import { resetChats } from "./store";

const msg = (over: Partial<ChatMessage> = {}): ChatMessage => ({
  id: 7, chat_id: 1, author_id: 2, author_name: "Петрова Анна", body: "Привет", image: null, created_at: 1795000000,
  deleted: false, can_delete: false, ...over,
});
const html = (node: React.ReactElement) => render(node).container.innerHTML;

describe("сообщение", () => {
  it("текст и имя — только текстом, ссылки не превращаются в HTML", () => {
    const evil = '<img src=x onerror="alert(1)"><script>alert(2)</script> https://example.com';
    const out = html(<ChatMessageView m={msg({ body: evil, author_name: "<b>Злой</b>" })} myId={1} group />);
    expect(out).not.toContain("<img src=x");
    expect(out).not.toContain("<script>");
    expect(out).not.toContain("<b>Злой</b>");
    expect(out).toContain("&lt;img src=x onerror=\"alert(1)\"&gt;&lt;script&gt;");
    expect(out).toContain("&lt;b&gt;Злой&lt;/b&gt;");
    expect(out).not.toContain("<a ");
    const picture = html(<ChatMessageView m={msg({ body: "", image: "/static/uploads/chat/chat-1.webp" })} myId={1} />);
    expect(picture).toContain(`src="${assetUrl("/static/uploads/chat/chat-1.webp", "")}"`);
    expect(picture).not.toContain("chat-text");
    expect(assetUrl("/static/uploads/chat/chat-1.webp", "/stars")).toBe("/stars/static/uploads/chat/chat-1.webp");
  });

  it("своё, чужое, в личном — без имени, удалённое", () => {
    const mine = render(<ChatMessageView m={msg({ author_id: 1, can_delete: true })} myId={1} group />).container;
    expect(mine.querySelector(".chat-msg")!.className).toBe("chat-msg mine");
    expect(mine.querySelector(".chat-author")).toBeNull();
    expect(mine.querySelector(".chat-del")!.getAttribute("aria-label")).toBe("Удалить сообщение");
    const other = render(<ChatMessageView m={msg()} myId={1} group />).container;
    expect(other.querySelector(".chat-author")!.textContent).toBe("Петрова Анна");
    expect(other.querySelector(".chat-del")).toBeNull();
    expect(html(<ChatMessageView m={msg()} myId={1} group={false} />)).not.toContain("chat-author");
    const gone = render(<ChatMessageView m={msg({ deleted: true, body: "", can_delete: true })} myId={1} />).container;
    expect(gone.textContent).toContain("Сообщение удалено");
    expect(gone.querySelector(".chat-del")).toBeNull();
  });
});

describe("даты и строка последнего сообщения", () => {
  const now = new Date(2026, 10, 28, 15, 0);
  const at = (y: number, mo: number, d: number, h = 10) => Math.floor(new Date(y, mo - 1, d, h, 0).getTime() / 1000);
  it("разделители и время", () => {
    expect(chatDayLabel(at(2026, 11, 28), now)).toBe("Сегодня");
    expect(chatDayLabel(at(2026, 11, 27, 23), now)).toBe("Вчера");
    expect(chatDayLabel(at(2026, 11, 3), now)).toBe("3 ноября");
    expect(chatDayLabel(at(2025, 12, 30), now)).toBe("30 декабря 2025");
    expect(chatTime(at(2026, 11, 28, 9))).toBe("09:00");
  });
  it("кто и что", () => {
    expect(chatPreview(msg({ author_id: 1, body: "Добрый\n  день" }), 1)).toBe("Вы: Добрый день");
    expect(chatPreview(msg({ body: "", image: "x.webp" }), 1)).toBe("Петрова Анна: Картинка");
    expect(chatPreview(msg({ deleted: true, body: "" }), 1)).toBe("Петрова Анна: Сообщение удалено");
  });
});

describe("вкладки и лента", () => {
  it("чаты вкладки и поиска", () => {
    const chats = [{ id: 1, kind: "all", title: "Все преподаватели", unread: 0 }, { id: 2, kind: "school", title: "Школа № 1", unread: 3 },
                   { id: 3, kind: "direct", title: "Петрова Анна", unread: 1 }] as Chat[];
    const ids = (tab: string, q = "") => chatFilter(chats, tab, q).map((c) => c.id);
    expect([ids("all"), ids("unread"), ids("direct"), ids("groups")]).toEqual([[1, 2, 3], [2, 3], [3], [1, 2]]);
    expect(ids("all", "петров")).toEqual([3]);
  });
  it("подряд одного автора — имя один раз; новый день — снова", () => {
    const messages = [msg({ id: 1 }), msg({ id: 2, created_at: 1795000060 }), msg({ id: 3, created_at: 1795000060 + 86400 })];
    const out = render(<ChatFeed messages={messages} myId={1} group now={new Date(1795000060 * 1000 + 86400000)} />).container;
    expect(out.querySelectorAll(".chat-day")).toHaveLength(2);
    expect(out.querySelectorAll(".chat-author")).toHaveLength(2);
  });
});

/* ── На странице ── */

const STATE = {
  schools: [{ id: 1, name: "Школа № 1", rewards: true }],
  classes: [], students: [], lessons: [], schedule: [],
  me: { id: 2, name: "Каримова Дилноза", login: "teacher", role: "teacher", posts: { 1: ["teacher"] } },
} as unknown as PanelState;

const calls: Array<[string, string, unknown]> = [];
let messages: ChatMessage[];

function server() {
  return vi.fn((url: string, init: RequestInit = {}) => {
    const path = url.split("?")[0];
    const method = init.method || "GET";
    const body = typeof init.body === "string" ? JSON.parse(init.body)
      : init.body instanceof FormData ? Object.fromEntries(init.body.entries()) : null;
    calls.push([method, url, body]);
    let payload: unknown = {};
    if (path === "/api/state") payload = STATE;
    else if (path === "/api/desk/count") payload = { count: 0 };
    else if (path === "/api/chats/unread") payload = { count: 2 };
    else if (path === "/api/chats") {
      payload = { unread: 2, colleagues: [], chats: [
        { id: 4, kind: "direct", title: "Юсупов Бобур", members: 2, unread: 2, read_id: 0, last: messages[messages.length - 1] },
        { id: 1, kind: "all", title: "Все преподаватели", members: 3, unread: 0, read_id: 0, last: null },
      ] };
    } else if (path === "/api/chats/4/messages" && method === "GET") {
      payload = { messages: url.includes("after=") ? [] : messages, more: false };
    } else if (path === "/api/chats/4/messages" && method === "POST") {
      payload = { message: msg({ id: 30, chat_id: 4, author_id: 2, author_name: "Каримова Дилноза", body: (body as { body: string }).body }) };
    }
    return Promise.resolve(new Response(JSON.stringify(payload), { status: 200 }));
  });
}

beforeEach(() => {
  calls.length = 0;
  messages = [msg({ id: 11, chat_id: 4, author_id: 5, author_name: "Юсупов Бобур", body: "Поменяемся уроками?" }),
              msg({ id: 12, chat_id: 4, author_id: 5, author_name: "Юсупов Бобур", body: "В среду" })];
  resetNav();
  resetBadges();
  resetChats();
  queryClient.clear();
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
  window.matchMedia = vi.fn(() => ({ matches: true })) as unknown as typeof window.matchMedia;
  document.body.className = "teacher";
  sessionStorage.setItem("zv_scope", "1");
});
afterEach(() => vi.unstubAllGlobals());

describe("«Сообщения» на странице", () => {
  it("список, открыть чат — прочитано, отправить", async () => {
    vi.stubGlobal("fetch", server());
    history.replaceState(null, "", "/teacher-next#chats");
    render(<QueryClientProvider client={queryClient}><TeacherApp /></QueryClientProvider>);
    const item = await waitFor(() => {
      const el = document.querySelector<HTMLButtonElement>("#chatList .chat-item");
      if (!el) throw new Error("нет списка");
      return el;
    });
    expect(item.querySelector(".chat-item-bottom small")!.textContent).toBe("Юсупов Бобур: В среду");
    expect(item.querySelector(".nav-count")!.getAttribute("aria-label")).toBe("Непрочитанных: 2");
    expect(document.getElementById("chatPane")!.hidden).toBe(true);
    await act(async () => { fireEvent.click(item); });
    await waitFor(() => expect(document.querySelectorAll("#chatFeed .chat-msg")).toHaveLength(2));
    expect(document.getElementById("page-chats")!.className).toBe("page active in-chat");
    expect(document.getElementById("chatTitle")!.textContent).toBe("Юсупов Бобур");
    expect(document.getElementById("chatSub")!.textContent).toBe("личный чат");
    await waitFor(() => expect(useBadges.getState().chats).toBe(0));
    expect(document.querySelector("#chatList .chat-item .nav-count")).toBeNull();
    expect(document.activeElement?.id).toBe("chatInput");
    const input = document.getElementById("chatInput") as HTMLTextAreaElement;
    input.value = "Да, давайте";
    await act(async () => { fireEvent.keyDown(input, { key: "Enter" }); });
    await waitFor(() => expect(document.querySelectorAll("#chatFeed .chat-msg.mine")).toHaveLength(1));
    expect(input.value).toBe("");
    expect(calls.filter(([method]) => method !== "GET")).toEqual([
      ["POST", "/api/chats/4/read", { last_id: 12 }],
      ["POST", "/api/chats/4/messages", { body: "Да, давайте" }],
    ]);
  });
});
