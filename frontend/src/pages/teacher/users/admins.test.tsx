/* Администраторы: права как у суперадмина, но заводит и меняет их только суперадмин (owner). Помощники ролей,
   строки «Сотрудников» глазами суперадмина и администратора, окно «Новый сотрудник → Администратор». */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { useToasts } from "../../../shared/ui/Toast";
import { queryClient } from "../data/api";
import type { PanelState, Staff } from "../data/types";
import { resetBadges } from "../shell/badges";
import { resetNav } from "../shell/nav";
import { adminLabel, allPosts, canManageStaff, isOwner, postsLabel } from "../shell/roles";
import { TeacherApp } from "../TeacherApp";
import { resetUsers } from "./store";

const owner: Staff = { id: 1, name: "Суперадмин Центра", login: "admin", role: "superadmin", posts: {}, owner: true };
const anna: Staff = { id: 5, name: "Анна Админ", login: "anna", role: "superadmin", posts: {}, owner: false,
                      password_shown: "Anna-2026", bot_code: "ANNA1234" };
const boris: Staff = { id: 6, name: "Борис Админ", login: "boris", role: "superadmin", posts: {}, owner: false };
const teacher: Staff = { id: 2, name: "Каримова Дилноза", login: "teacher", role: "teacher", posts: { 1: ["teacher"] },
                         password_shown: "Teach-2026", bot_code: "TEAC1234" };

describe("роли администраторов", () => {
  it("суперадмин и администраторы", () => {
    expect([owner, anna, teacher, null].map(isOwner)).toEqual([true, false, false, false]);
    expect([owner, anna].map(adminLabel)).toEqual(["суперадмин", "администратор"]);
    expect(postsLabel(owner, 1)).toBe("суперадмин");
    expect(postsLabel(anna, null)).toBe("администратор");
    expect(allPosts(owner)).toBe("суперадмин");
    expect(allPosts(anna)).toBe("администратор системы");
  });

  it("кто кого меняет: администратора — только суперадмин", () => {
    expect([owner, anna, teacher].map((t) => canManageStaff(owner, t))).toEqual([true, true, true]);
    expect([owner, boris, anna, teacher].map((t) => canManageStaff(anna, t))).toEqual([false, false, false, true]);
    expect(canManageStaff(teacher, teacher)).toBe(false);
  });
});

/* ── На странице ── */

const calls: Array<{ path: string; method: string; body: unknown }> = [];
let state: PanelState;

const STATE = {
  schools: [{ id: 1, name: "Школа № 1", rewards: true }],
  classes: [{ id: 1, name: "5-А", school_id: 1 }],
  students: [], lessons: [], schedule: [], orders: [], prizes: [],
  users: [owner, anna, boris, teacher],
  me: owner,
} as unknown as PanelState;

function server() {
  return vi.fn((url: string, init: RequestInit = {}) => {
    const path = url.split("?")[0];
    const body = typeof init.body === "string" ? JSON.parse(init.body) : null;
    calls.push({ path: url, method: init.method || "GET", body });
    let payload: unknown = {};
    if (path === "/api/state") payload = state;
    else if (path === "/api/desk/count" || path === "/api/chats/unread") payload = { count: 0 };
    else if (path === "/api/checkin/day") payload = { today: "2026-12-10", lessons: [] };
    else if (path === "/api/users" && init.method === "POST") {
      payload = { user: { id: 7, name: body.name, login: body.login, role: "superadmin", owner: false }, password: "New-admin-2026" };
    }
    return Promise.resolve(new Response(JSON.stringify(payload), { status: 200 }));
  });
}

function mount(hash: string) {
  history.replaceState(null, "", `/teacher${hash}`);
  return render(<QueryClientProvider client={queryClient}><TeacherApp /></QueryClientProvider>);
}

const found = <T extends Element = HTMLElement>(selector: string) => waitFor(() => {
  const el = document.querySelector<T>(selector);
  if (!el) throw new Error(`нет ${selector}`);
  return el;
});

const mutations = () => calls.filter((c) => c.method !== "GET").map((c) => [c.method, c.path, c.body]);

/** Строка сотрудника по имени: метка и кнопки. */
function row(name: string) {
  const el = [...document.querySelectorAll("#userList .user-row")].find((r) => r.querySelector(".user-open")?.textContent === name)!;
  return {
    tag: el.querySelector(".tag-star")?.textContent || null,
    buttons: [...el.querySelectorAll(".acts button")].map((b) => b.getAttribute("aria-label")),
    password: el.querySelector(".pw-cell .mono")?.textContent || el.querySelector(".pw-unknown") ? "есть" : "—",
  };
}

beforeEach(() => {
  calls.length = 0;
  state = structuredClone(STATE);
  resetNav();
  resetBadges();
  resetUsers();
  queryClient.clear();
  useToasts.setState({ items: [] });
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
  document.body.className = "teacher";
});
afterEach(() => vi.unstubAllGlobals());

describe("«Сотрудники» с администраторами", () => {
  it("суперадмин: метки, порядок и кнопки у администраторов", async () => {
    vi.stubGlobal("fetch", server());
    mount("#users");
    await found("#userList .user-row");
    const names = [...document.querySelectorAll("#userList .user-open")].map((b) => b.textContent);
    expect(names).toEqual(["Суперадмин Центра", "Анна Админ", "Борис Админ", "Каримова Дилноза"]);
    expect(row("Суперадмин Центра")).toEqual({ tag: "суперадмин", buttons: ["Открыть"], password: "—" });
    expect(row("Анна Админ")).toEqual({ tag: "администратор", buttons: ["Открыть", "Новый пароль", "Удалить"], password: "есть" });
    expect(row("Каримова Дилноза").buttons).toEqual(["Открыть", "Новый пароль", "Удалить"]);
  });

  it("администратор: суперадмина и других администраторов не меняет", async () => {
    state.me = anna;
    state.users = [{ ...owner }, { ...anna }, { ...boris }, { ...teacher }];
    vi.stubGlobal("fetch", server());
    mount("#users");
    await found("#userList .user-row");
    expect(row("Суперадмин Центра")).toEqual({ tag: "суперадмин", buttons: ["Открыть"], password: "—" });
    expect(row("Борис Админ")).toEqual({ tag: "администратор", buttons: ["Открыть"], password: "—" });
    expect(row("Анна Админ").buttons).toEqual(["Открыть"]);
    expect(row("Каримова Дилноза")).toEqual({ tag: null, buttons: ["Открыть", "Новый пароль", "Удалить"], password: "есть" });
  });

  it("страница суперадмина глазами администратора — только просмотр", async () => {
    state.me = anna;
    vi.stubGlobal("fetch", server());
    mount("#users/1");
    const locked = await found("#staffLocked");
    expect(locked.textContent).toBe("Администратора меняет только суперадмин.");
    expect(document.getElementById("staffNote")).toBeNull();
    expect(document.getElementById("staffName")).toBeNull();
    expect(document.getElementById("staffTelegram")).toBeNull();
    const acts = [...document.querySelectorAll("#staffPage .sp-acts > *")].map((b) => b.textContent);
    expect(acts.some((t) => /Удалить|Карточка/.test(t || ""))).toBe(false);
  });

  it("суперадмин заводит администратора: переключатель и admin: true", async () => {
    vi.stubGlobal("fetch", server());
    mount("#users");
    fireEvent.click(await found("#usersHome .page-head .btn"));
    const kind = await found("#userKind");
    expect(document.getElementById("userModalTitle")!.textContent).toBe("Новый сотрудник");
    fireEvent.click([...kind.querySelectorAll("button")].find((b) => b.textContent === "Администратор")!);
    expect(document.getElementById("userModalTitle")!.textContent).toBe("Новый администратор");
    expect(document.getElementById("userPostsField")!.hidden).toBe(true);
    expect(document.getElementById("userCheckinField")!.hidden).toBe(true);
    fireEvent.change(document.getElementById("userName")!, { target: { value: "Вера Админ" } });
    fireEvent.change(document.getElementById("userLogin")!, { target: { value: "Vera" } });
    await act(async () => {
      fireEvent.click([...document.querySelectorAll<HTMLButtonElement>("#modalUser .modal-actions .btn")].find((b) => b.textContent === "Сохранить")!);
    });
    await waitFor(() => expect(mutations()).toEqual([["POST", "/api/users",
      { name: "Вера Админ", login: "vera", phone: "", password: null, admin: true }]]));
  });

  it("у администратора в окне нового сотрудника переключателя нет", async () => {
    state.me = anna;
    vi.stubGlobal("fetch", server());
    mount("#users");
    fireEvent.click(await found("#usersHome .page-head .btn"));
    await found("#userName");
    expect(document.getElementById("userKind")).toBeNull();
    expect(document.getElementById("userModalTitle")!.textContent).toBe("Новый сотрудник");
  });
});
