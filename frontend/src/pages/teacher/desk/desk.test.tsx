/* «Задачи»: срок словами, права и слова (случаи tests/test_frontend.py: test_desk_due_text, test_desk_rights_and_words);
   на странице — список, окно задачи, комментарий, ответ на просьбу без причины, новая задача. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { useToasts } from "../../../shared/ui/Toast";
import { queryClient } from "../data/api";
import { resetSide } from "../data/side";
import type { PanelState, Staff } from "../data/types";
import {
  deskDueText, deskDueValue, deskDueWhen, deskLinksText, deskStamp, deskStatusText, deskTeachers, deskWho, type DeskTask,
} from "../lib/desk";
import { resetBadges } from "../shell/badges";
import { resetNav } from "../shell/nav";
import { canDesk } from "../shell/roles";
import { TeacherApp } from "../TeacherApp";
import { openDeskPerson, resetDesk, useDesk, wireDesk } from "./store";

describe("срок задачи словами", () => {
  it.each([
    [null, "2026-11-26T11:00", "без срока", false],
    ["2026-11-26T15:00", "2026-11-26T11:00", "сегодня до 15:00", false],
    ["2026-11-26T23:59", "2026-11-26T11:00", "сегодня", false],
    ["2026-11-27T09:00", "2026-11-26T11:00", "завтра до 09:00", false],
    ["2026-11-30T15:00", "2026-11-26T11:00", "до 30.11, 15:00", false],
    ["2026-12-01T23:59", "2026-11-26T11:00", "до 01.12", false],
    ["2027-01-05T10:00", "2026-11-26T11:00", "до 05.01.2027, 10:00", false],
    ["2026-11-26T10:30", "2026-11-26T11:00", "просрочено с 10:30", true],
    ["2026-11-26T11:00", "2026-11-26T11:00", "просрочено с 11:00", true],
    ["2026-11-24T15:00", "2026-11-26T11:00", "просрочено на 2 дня", true],
    ["2026-11-21T15:00", "2026-11-26T11:00", "просрочено на 5 дней", true],
    ["2026-11-25T23:59", "2026-11-26T00:10", "просрочено на 1 день", true],
  ] as const)("%s в %s → %s", (due, now, text, late) => {
    const [y, mo, d, h, mi] = now.replace("T", "-").replace(":", "-").split("-").map(Number);
    expect(deskDueText(due, new Date(y, mo - 1, d, h, mi))).toEqual({ text, late });
  });
});

describe("права и слова", () => {
  it("раздел видят руководство центра и учителя хотя бы одной школы", () => {
    expect(canDesk({ id: 1, name: "", role: "superadmin", posts: {} })).toBe(true);
    expect(canDesk({ id: 2, name: "", role: "teacher", posts: { 1: ["director"], 2: ["teacher"] } })).toBe(true);
    expect(canDesk({ id: 3, name: "", role: "teacher", posts: { 1: ["director", "head_primary"] } })).toBe(false);   // администрация без уроков
    expect(canDesk(null)).toBe(false);
  });
  it("кто, где, состояние", () => {
    const task: DeskTask = { id: 1, kind: "task", status: "open", title: "", author_name: "Администратор", assignee_name: "Петрова Анна",
                             school_name: "Школа № 1", class_name: "5-Б", student_name: "" };
    expect(deskWho(task, true)).toBe("исполнитель: Петрова Анна");
    expect(deskWho(task, false)).toBe("от Администратор");
    expect(deskLinksText(task)).toBe("Школа № 1 · 5-Б");
    expect(deskStatusText(task)).toBe("в работе");
    const request: DeskTask = { id: 2, kind: "request", status: "declined", title: "", author_name: "Учитель" };
    expect(deskWho(request, true)).toBe("от Учитель");
    expect(deskWho(request, false)).toBe("руководству центра");
    expect(deskStatusText(request)).toBe("отклонена");
  });
  it("исполнители — только учителя, по имени; срок из полей формы", () => {
    const users = [{ id: 1, name: "Админ", role: "superadmin", posts: {} }, { id: 3, name: "Яковлев", posts: { 1: ["teacher"] } },
                   { id: 4, name: "Директор", posts: { 1: ["director"] } }, { id: 2, name: "Алиева", posts: { 2: ["teacher"] } }] as Staff[];
    expect(deskTeachers(users).map((u) => u.id)).toEqual([2, 3]);
    expect(deskDueValue("2026-11-30", "")).toBe("2026-11-30");
    expect(deskDueValue("2026-11-30", "15:00")).toBe("2026-11-30T15:00");
    expect(deskDueValue("", "15:00")).toBeNull();
  });
  it("моменты и срок в окне", () => {
    const ts = Math.floor(new Date(2026, 10, 28, 15, 4).getTime() / 1000);
    expect(deskStamp(ts)).toBe("28.11 15:04");
    expect(deskStamp(null)).toBe("");
    expect(deskDueWhen("2026-11-30T15:00")).toBe("30.11.2026, 15:00");
    expect(deskDueWhen("2026-11-30T23:59")).toBe("30.11.2026");
    expect(deskDueWhen(null)).toBe("без срока");
  });
});

/* ── На странице ── */

const STATE = {
  schools: [{ id: 1, name: "Школа № 1", rewards: true }],
  classes: [{ id: 1, name: "5-А", school_id: 1 }, { id: 3, name: "5-Б", school_id: 1 }],
  students: [{ id: 101, name: "Иванов Артём", class_id: 1, total_stars: 0 }],
  lessons: [], schedule: [],
  me: { id: 2, name: "Каримова Дилноза", login: "teacher", role: "teacher", posts: { 1: ["teacher"] } },
  users: [{ id: 2, name: "Каримова Дилноза", role: "teacher", posts: { 1: ["teacher"] } },
          { id: 5, name: "Юсупов Бобур", role: "teacher", posts: { 1: ["teacher"] } }],
} as unknown as PanelState;

const TASK: DeskTask = { id: 9, kind: "task", title: "Проверить тетради", status: "open", open: true, box: "today", due: "2026-11-25T18:00",
                         class_id: 1, class_name: "5-А", author_name: "Администратор", assignee_name: "Каримова Дилноза", unseen: true,
                         created_at: 1795000000, comments: 0 };
const REQUEST: DeskTask = { id: 12, kind: "request", title: "Нужны карточки", status: "new", open: true, author_name: "Каримова Дилноза",
                            created_at: 1795000000 };

const calls: Array<[string, string, unknown]> = [];
let state: PanelState;
let comments: Array<{ id: number; author_id: number; author_name: string; body: string; created_at: number }>;

function server() {
  return vi.fn((url: string, init: RequestInit = {}) => {
    const path = url.split("?")[0];
    const method = init.method || "GET";
    const body = typeof init.body === "string" ? JSON.parse(init.body) : null;
    calls.push([method, url, body]);
    let payload: unknown = {};
    if (path === "/api/state") payload = state;
    else if (path === "/api/desk/count") payload = { count: 1 };
    else if (path === "/api/chats/unread") payload = { count: 0 };
    else if (path === "/api/desk/tasks" && method === "GET") {
      const kind = new URLSearchParams(url.split("?")[1]).get("kind");
      payload = kind === "request" ? { tasks: [REQUEST], counts: { all: 1 } }
        : { tasks: [TASK], counts: { all: 1, overdue: 0, today: 1, later: 0 }, closed: 0 };
    } else if (path === "/api/desk/tasks" && method === "POST") payload = { tasks: [{ id: 20 }, { id: 21 }] };
    else if (path === "/api/desk/tasks/9" && method === "GET") {
      payload = { task: TASK, comments, can: { comment: true, finish: true } };
    } else if (path === "/api/desk/tasks/12" && method === "GET") {
      payload = { task: REQUEST, comments: [], can: { answer: true, comment: true, delete: true } };
    } else if (path === "/api/desk/tasks/9/comments") {
      comments = [{ id: 1, author_id: 2, author_name: "Каримова Дилноза", body: body.body, created_at: 1795000000 }];
      payload = { comments };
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
const mutations = () => calls.filter(([method]) => method !== "GET");
const lastToast = () => { const items = useToasts.getState().items; return items[items.length - 1]?.message; };

beforeEach(() => {
  calls.length = 0;
  comments = [];
  state = structuredClone(STATE);
  resetNav();
  resetBadges();
  resetSide();
  resetDesk();
  wireDesk();
  queryClient.clear();
  useToasts.setState({ items: [] });
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
  document.body.className = "teacher";
  sessionStorage.setItem("zv_scope", "1");
});
afterEach(() => vi.unstubAllGlobals());

describe("«Задачи» со страницы сотрудника", () => {
  it("открывают его задачи: все открытые, фильтр по исполнителю", () => {
    resetNav();
    resetDesk();
    useDesk.setState({ kind: "request", box: "late", status: "closed" });
    openDeskPerson(7);
    // Сам переход в раздел (по правам из снимка) снимает стенд: users.spec → «Задачи» со страницы учителя
    expect(useDesk.getState()).toMatchObject({ kind: "task", box: "all", status: "open", person: "7" });
  });
});

describe("«Задачи» на странице", () => {
  it("список учителя: плитки, строка, значок у «Мне поручили»", async () => {
    vi.stubGlobal("fetch", server());
    mount("#tasks");
    const row = await found("#deskList .desk-row");
    expect(row.className).toBe("desk-row unseen");
    expect(row.querySelector(".home-what small")!.textContent).toBe("от Администратор · 5-А");
    expect(document.getElementById("deskSub")!.textContent).toBe("Что вам поручили и о чём вы просили");
    expect(document.getElementById("deskAdd")!.textContent).toBe("Написать просьбу");
    expect([...document.querySelectorAll("#deskTiles .desk-tile b")].map((b) => b.textContent)).toEqual(["1", "0", "1", "0"]);
    await waitFor(() => expect(document.querySelector<HTMLElement>("#deskKinds [data-desk-count]")!.hidden).toBe(false));
  });

  it("окно задачи: прочитано, комментарий, «Открыть в журнале»", async () => {
    vi.stubGlobal("fetch", server());
    mount("#tasks");
    fireEvent.click(await found("#deskList .desk-row"));
    await found("#modalDeskView");
    expect(document.getElementById("deskViewTitle")!.textContent).toBe("Проверить тетради");
    expect(document.querySelector("#deskViewMeta .desk-journal")!.textContent).toBe("Открыть в журнале");
    await waitFor(() => expect(document.querySelector("#deskList .desk-row")!.className).toBe("desk-row "));
    const box = document.getElementById("deskComment") as HTMLTextAreaElement;
    expect(box.placeholder).toBe("Комментарий — можно приложить к «Выполнено»");
    box.value = "Сделаю к вечеру";
    await act(async () => { fireEvent.click(document.querySelector("#deskCommentBox button")!); });
    await waitFor(() => expect(document.querySelectorAll("#deskViewComments .desk-comment.mine")).toHaveLength(1));
    expect(box.value).toBe("");
    expect(mutations()).toEqual([["POST", "/api/desk/tasks/9/comments", { body: "Сделаю к вечеру" }]]);
  });

  it("адрес #tasks/12 открывает задачу; отклонить без причины нельзя", async () => {
    vi.stubGlobal("fetch", server());
    mount("#tasks/12");
    await found("#modalDeskView #deskReply");
    const decline = [...document.querySelectorAll<HTMLButtonElement>("#deskViewReply button")].find((b) => b.textContent === "Отклонить")!;
    await act(async () => { fireEvent.click(decline); });
    expect(lastToast()).toBe("Напишите, почему просьба отклонена");
    expect(document.activeElement?.id).toBe("deskReply");
    expect(mutations()).toEqual([]);
  });

  it("новая задача у руководства: проверки и запрос", async () => {
    state.me = { ...state.me, role: "superadmin", posts: {} } as PanelState["me"];
    vi.stubGlobal("fetch", server());
    mount("#tasks");
    await found("#deskList .desk-row");
    expect(document.getElementById("deskAdd")!.textContent).toBe("Поставить задачу");
    fireEvent.click(document.getElementById("deskAdd")!);
    const name = await found<HTMLInputElement>("#deskTaskName");
    fireEvent.click(document.getElementById("deskTaskSave")!);
    expect(lastToast()).toBe("Напишите, что нужно сделать");
    fireEvent.change(name, { target: { value: "Отчёт" } });
    const picks = document.querySelectorAll<HTMLInputElement>("#deskPickList input");
    expect(picks).toHaveLength(2);
    fireEvent.click(picks[0]);
    fireEvent.click(picks[1]);
    expect(document.getElementById("deskPickHint")!.textContent).toBe("Выбрано: 2 — каждому своя задача");
    fireEvent.change(document.getElementById("deskTaskSchool")!, { target: { value: "1" } });
    expect((document.getElementById("deskTaskClass") as HTMLSelectElement).disabled).toBe(false);
    fireEvent.change(document.getElementById("deskDueTime")!, { target: { value: "15:00" } });
    fireEvent.click(document.getElementById("deskTaskSave")!);
    expect(lastToast()).toBe("Укажите день срока");
    fireEvent.change(document.getElementById("deskDueDate")!, { target: { value: "2026-11-30" } });
    await act(async () => { fireEvent.click(document.getElementById("deskTaskSave")!); });
    await waitFor(() => expect(lastToast()).toBe("Поставлено задач: 2"));
    expect(mutations()).toEqual([["POST", "/api/desk/tasks", {
      title: "Отчёт", body: "", school_id: 1, class_id: null, student_id: null, due: "2026-11-30T15:00", assignee_ids: [2, 5],
    }]]);
  });
});
