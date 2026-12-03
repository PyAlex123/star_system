/* Панель на React целиком: «Мой кабинет», меню по ролям, телефон, пароль, выход, вход истёк. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { useToasts } from "../../../shared/ui/Toast";
import { go, queryClient } from "../data/api";
import { thisMonth } from "../lib/checkin";
import type { PanelState } from "../data/types";
import { resetBadges } from "../shell/badges";
import { resetNav } from "../shell/nav";
import { TeacherApp } from "../TeacherApp";

const lastToast = () => { const items = useToasts.getState().items; return items[items.length - 1]?.message; };
const calls: Array<{ path: string; method: string; body: unknown }> = [];
let me = { id: 2, name: "Каримова Дилноза Рустамовна", login: "teacher", role: "teacher", phone: null as string | null,
           posts: { "1": ["teacher"], "2": ["teacher"] } as Record<string, string[]> };

function snapshot(): PanelState {
  return {
    schools: [{ id: 1, name: "Школа № 1", rewards: true }, { id: 2, name: "Звёздочка", rewards: false }],
    classes: [{ id: 1, name: "5-А", school_id: 1 }], students: [{ id: 101, name: "Иванов Артём", class_id: 1 }],
    lessons: [{ id: 1, class_id: 1, user_id: 2, date: `${thisMonth()}-02`, total_stars: 7 }], schedule: [],
    orders: [{ id: 1, student_id: 101, status: "waiting" }], me: { ...me },
  };
}

const cabinet = {
  tracked: false, telegram: { bound: false }, code: "12345678", link: "https://t.me/bot?start=x", bot: { username: "bot" },
  today_lessons: [], lessons: [], summary: { planned: 0, confirmed: 0, hours: 0, late: 0, late_minutes: 0, pending: 0, rejected: 0 },
  weekly: null, rules: { before: 15, grace: 5, merge_gap: 20 },
};

function server(status: Record<string, number> = {}) {
  return vi.fn((url: string, init: RequestInit = {}) => {
    const path = url.split("?")[0];
    const body = typeof init.body === "string" ? JSON.parse(init.body) : null;
    calls.push({ path: url, method: init.method || "GET", body });
    if (status[path]) return Promise.resolve(new Response(JSON.stringify({ detail: "Неверный пароль" }), { status: status[path] }));
    // «Статистика» здесь не проверяется: без данных — её экран ошибки, а не падение разметки на пустом ответе
    if (path === "/api/stats") return Promise.resolve(new Response(JSON.stringify({ detail: "Нет данных" }), { status: 503 }));
    let payload: unknown = {};
    if (path === "/api/state") payload = snapshot();
    else if (path === "/api/checkin/my") payload = cabinet;
    else if (path === "/api/desk/count") payload = { count: 3 };
    else if (path === "/api/chats/unread") payload = { count: 120 };
    else if (path === "/api/auth/teacher/profile") { me = { ...me, phone: body.phone || null }; payload = { phone: me.phone }; }
    return Promise.resolve(new Response(JSON.stringify(payload), { status: 200 }));
  });
}

function mount(hash = "#me") {
  history.replaceState(null, "", `/teacher-next${hash}`);
  return render(<QueryClientProvider client={queryClient}><TeacherApp /></QueryClientProvider>);
}

beforeEach(() => {
  calls.length = 0;
  me = { ...me, phone: null };
  resetNav();
  resetBadges();
  queryClient.clear();
  useToasts.setState({ items: [] });
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
  document.body.className = "teacher";
  document.cookie = "zv_school=; max-age=0; path=/";
});
afterEach(() => vi.unstubAllGlobals());

describe("«Мой кабинет»", () => {
  it("шапка, школы, код для бота, журнал за месяц; меню по правам", async () => {
    vi.stubGlobal("fetch", server());
    mount();
    await waitFor(() => expect(document.getElementById("page-me")!.className).toBe("page active"));
    expect(document.getElementById("profileName")!.textContent).toBe("Каримова Дилноза Рустамовна");
    expect(document.getElementById("profileRole")!.textContent).toBe("Учитель");
    expect(document.getElementById("profilePhone")!.textContent).toBe("не указан");
    expect(document.querySelectorAll("#meSchools .me-school")).toHaveLength(2);
    await waitFor(() => expect(document.querySelector("#meBot .staff-code")!.textContent).toBe("1234 5678"));
    expect(document.getElementById("meRules")!.textContent).toBe("Часы по отметкам появятся здесь, когда администратор включит вам отметки в боте.");
    expect(document.getElementById("meJournal")!.textContent).toMatch(/^Журнал: 1 урок, выдано 7 , 1 класс$/);
    expect(document.body.className.split(" ").sort()).toEqual(["can-desk", "can-teach", "is-teacher", "teacher"]);
    expect(document.getElementById("meBtn")!.getAttribute("aria-current")).toBe("page");
    expect(document.getElementById("navMore")!.className).toBe("nav-more on");
    expect(document.getElementById("prizesNavCount")!.textContent).toBe("1");
    await waitFor(() => expect(document.getElementById("chatsNavCount")!.textContent).toBe("99+"));
    expect(document.getElementById("navMoreCount")!.textContent).toBe("99+");
    expect(document.getElementById("schoolCount")!.textContent).toBe("1 класс");
    expect(window.location.hash).toBe("#me");
  });

  it("телефон: Enter сохраняет, пусто — убирает", async () => {
    vi.stubGlobal("fetch", server());
    mount();
    await waitFor(() => expect(document.getElementById("profileName")!.textContent).not.toBe("—"));
    fireEvent.click(screen.getByRole("button", { name: "Изменить" }));
    const field = await screen.findByLabelText("Телефон");
    fireEvent.change(field, { target: { value: " +998 90 111-22-33 " } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(document.getElementById("profilePhone")!.textContent).toBe("+998 90 111-22-33"));
    expect(calls.find((c) => c.path === "/api/auth/teacher/profile")!.body).toEqual({ phone: "+998 90 111-22-33" });
    expect(document.getElementById("modalMyPhone")).toBeNull();
    expect(useToasts.getState().items.map((t) => t.message)).toContain("Телефон сохранён");
  });

  it("пароль: пустые поля и несовпадение — без запроса; ошибка сервера — уведомлением", async () => {
    vi.stubGlobal("fetch", server({ "/api/auth/teacher/password": 400 }));
    mount();
    await waitFor(() => expect(document.getElementById("profileName")!.textContent).not.toBe("—"));
    fireEvent.click(screen.getByRole("button", { name: "Сменить пароль" }));
    const save = () => fireEvent.click(document.querySelector("#modalMyPassword .btn:not(.btn-ghost)")!);
    save();
    expect(lastToast()).toBe("Заполните все поля");
    fireEvent.change(document.getElementById("myCurrent")!, { target: { value: "old" } });
    fireEvent.change(document.getElementById("myNew")!, { target: { value: "new-1" } });
    fireEvent.change(document.getElementById("myRepeat")!, { target: { value: "new-2" } });
    save();
    expect(lastToast()).toBe("Новые пароли не совпадают");
    expect(calls.some((c) => c.path === "/api/auth/teacher/password")).toBe(false);
    fireEvent.change(document.getElementById("myRepeat")!, { target: { value: "new-1" } });
    save();
    await waitFor(() => expect(lastToast()).toBe("Неверный пароль"));
    expect(calls.find((c) => c.path === "/api/auth/teacher/password")!.body).toEqual({ current: "old", new: "new-1" });
  });
});

describe("каркас", () => {
  it("руководство школы без уроков — со «Статистики»; классы прав на <body>", async () => {
    me = { ...me, posts: { "1": ["director"] } };
    vi.stubGlobal("fetch", server());
    mount("");
    await waitFor(() => expect(document.getElementById("page-stats")!.className).toBe("page active"));
    expect(document.body.classList.contains("is-sadmin")).toBe(true);
    expect(document.body.classList.contains("can-desk")).toBe(false);
    expect(window.location.hash).toBe("#stats");
    me = { ...me, posts: { "1": ["teacher"], "2": ["teacher"] } };
  });

  it("сессия истекла — на вход (из Telegram — снова через Telegram)", async () => {
    const to = vi.spyOn(go, "to").mockImplementation(() => {});
    sessionStorage.setItem("zv_tg", "1");
    vi.stubGlobal("fetch", server({ "/api/state": 401 }));
    mount();
    await waitFor(() => expect(to).toHaveBeenCalledWith("/login?tg=1"));
    sessionStorage.clear();
    to.mockRestore();
  });

  it("выход: сессия закрыта, без входа через Telegram", async () => {
    const to = vi.spyOn(go, "to").mockImplementation(() => {});
    sessionStorage.setItem("zv_tg", "1");
    vi.stubGlobal("fetch", server());
    mount();
    await waitFor(() => expect(document.getElementById("profileName")!.textContent).not.toBe("—"));
    fireEvent.click(screen.getByRole("button", { name: "Выйти" }));
    await waitFor(() => expect(to).toHaveBeenCalledWith("/login"));
    expect(calls.find((c) => c.path === "/api/auth/teacher/logout")!.method).toBe("POST");
    expect(sessionStorage.getItem("zv_tg")).toBeNull();
    to.mockRestore();
  });

  it("меню школ: «Все школы» по умолчанию; школа — её тема и права, выбор помнится во вкладке", async () => {
    sessionStorage.removeItem("zv_scope");
    vi.stubGlobal("fetch", server());
    mount();
    await waitFor(() => expect(document.getElementById("schoolLabel")!.textContent).toBe("Все школы"));
    fireEvent.click(screen.getByRole("button", { name: "Школа" }));
    expect(document.getElementById("schoolMenu")!.className).toBe("menu-wrap side-school open");
    expect(screen.getByRole("menuitemradio", { name: "Все школы" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Звёздочка" }));
    expect(document.getElementById("schoolLabel")!.textContent).toBe("Звёздочка");
    expect(document.getElementById("schoolMenu")!.className).toBe("menu-wrap side-school");
    await waitFor(() => expect(document.body.classList.contains("no-rewards")).toBe(true));
    expect(document.cookie).toContain("zv_school=2");
    expect(sessionStorage.getItem("zv_scope")).toBe("2");
    fireEvent.click(screen.getByRole("button", { name: "Школа" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Все школы" }));
    expect(document.getElementById("schoolLabel")!.textContent).toBe("Все школы");
    expect(sessionStorage.getItem("zv_scope")).toBe("all");
    fireEvent.keyDown(document, { key: "Escape" });
  });
});
