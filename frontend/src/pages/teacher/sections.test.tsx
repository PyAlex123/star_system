/* Разделы этапа 6: задачи и планы на «Главной», покупки, уроки, призы, статистика — чистые функции; на странице —
   отмена покупки с причиной, отмена начисления, сохранение приза. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { useToasts } from "../../shared/ui/Toast";
import { queryClient } from "./data/api";
import type { PanelState } from "./data/types";
import { deskDueText, deskLinksText, deskWho, type DeskTask } from "./lib/desk";
import { orderAgo, schoolOrders, schoolPrizes } from "./lib/orders";
import { planDates, planSummary, type Plan } from "./lib/plans";
import { lessonEntries, lessonMeta } from "./lessons/LessonsPage";
import { emptyShowcase, prizePayload, scopedPrizes } from "./prizes/PrizesPage";
import { resetBadges } from "./shell/badges";
import { resetNav } from "./shell/nav";
import { canEditPrize } from "./shell/roles";
import { periodWord, ranking, scopeChoice, type StatsData } from "./stats/StatsPage";
import { TeacherApp } from "./TeacherApp";

const lastToast = () => { const items = useToasts.getState().items; return items[items.length - 1]?.message; };

describe("задачи на «Главной»", () => {
  const now = new Date(2026, 10, 26, 12, 30);
  it("срок словами", () => {
    expect(deskDueText(null, now)).toEqual({ text: "без срока", late: false });
    expect(deskDueText("2026-11-26T15:00", now)).toEqual({ text: "сегодня до 15:00", late: false });
    expect(deskDueText("2026-11-26T23:59", now).text).toBe("сегодня");
    expect(deskDueText("2026-11-27T09:00", now).text).toBe("завтра до 09:00");
    expect(deskDueText("2026-11-30T15:00", now).text).toBe("до 30.11, 15:00");
    expect(deskDueText("2027-01-10T23:59", now).text).toBe("до 10.01.2027");
    expect(deskDueText("2026-11-26T10:00", now)).toEqual({ text: "просрочено с 10:00", late: true });
    expect(deskDueText("2026-11-24T10:00", now)).toEqual({ text: "просрочено на 2 дня", late: true });
  });
  it("связи и «кто» — с точки зрения смотрящего", () => {
    const task: DeskTask = { id: 1, kind: "task", title: "Отчёт", status: "open", school_name: "Школа № 1", class_name: "5-Б",
                             author_name: "Директор", assignee_name: "Каримова" };
    expect(deskLinksText(task)).toBe("Школа № 1 · 5-Б");
    expect(deskWho(task, false)).toBe("от Директор");
    expect(deskWho(task, true)).toBe("исполнитель: Каримова");
    expect(deskWho({ ...task, kind: "request" }, false)).toBe("руководству центра");
  });
});

describe("план занятий на «Главной»", () => {
  const status = (held: number, planned: number, on_track: boolean) =>
    ({ held, planned, on_track, ahead: 0, behind: 0, scheduled: 0, state: "", diff: 0 });
  const plans: Plan[] = [
    { id: 1, class_name: "5-А", teachers: [2], date_from: "2026-09-01", date_to: "2026-12-31", status: status(12, 10, true) },
    { id: 2, class_name: "5-Б", teachers: [2], date_from: "2026-09-01", date_to: "2026-12-31", status: status(4, 8, false) },
    { id: 3, class_name: "6-А", teachers: [2], date_from: "2026-01-10", date_to: "2026-05-31", status: status(0, 9, false) },
  ];
  it("действующие планы: проведено не больше плана, отстающие", () => {
    const sum = planSummary(plans, "2026-11-26");
    expect([sum.held, sum.planned, sum.count, sum.behind.map((p) => p.id)]).toEqual([14, 18, 2, [2]]);
  });
  it("даты: через Новый год — с обоими годами", () => {
    expect(planDates("2026-09-01", "2026-10-31")).toBe("01.09 – 31.10.2026");
    expect(planDates("2026-12-01", "2027-01-31")).toBe("01.12.2026 – 31.01.2027");
  });
});

const STATE: PanelState = {
  schools: [{ id: 1, name: "Школа № 1", rewards: true }, { id: 2, name: "Звёздочка", rewards: false }],
  classes: [{ id: 1, name: "5-А", school_id: 1 }, { id: 2, name: "Робототехника", school_id: 2 }],
  students: [{ id: 101, name: "Иванов Артём", class_id: 1, total_stars: 40 }, { id: 102, name: "Петрова Анна", class_id: 1, total_stars: 12 },
             { id: 201, name: "Сидоров Олег", class_id: 2, total_stars: 0 }],
  lessons: [{ id: 7, class_id: 1, user_id: 2, date: "2026-11-25", total_stars: 5, awards: { 101: 3, 102: 2 }, undone: {},
              attendance: { 102: "late" } }],
  schedule: [],
  orders: [
    { id: 1, student_id: 101, status: "waiting", prize_id: 8, prize_name: "Брелок", cost: 12, created_at: "2026-11-25T09:15:00" },
    { id: 2, student_id: 201, status: "waiting", prize_id: 8, prize_name: "Брелок", cost: 12, created_at: "2026-11-24T09:15:00" },
    { id: 3, student_id: 102, status: "issued", prize_id: 7, prize_name: "Коврик", cost: 30, created_at: "2026-11-20T09:15:00" },
  ],
  prizes: [{ id: 7, name: "Коврик", cost: 30, category: "medium" }, { id: 8, name: "Брелок", cost: 12, category: "small" },
           { id: 9, name: "Грамота", cost: 5, school_id: 1, active: false }, { id: 10, name: "Значок", cost: 5, school_id: 2 }],
  me: { id: 2, name: "Каримова Дилноза Рустамовна", login: "teacher", role: "teacher", posts: { 1: ["teacher"] } },
} as unknown as PanelState;

describe("покупки и призы", () => {
  it("покупки и витрина выбранной школы", () => {
    expect(schoolOrders(STATE, 1).map((o) => o.id)).toEqual([1, 3]);
    expect(schoolOrders(STATE, 1, "waiting").map((o) => o.id)).toEqual([1]);
    expect(schoolPrizes(STATE, 1).map((p) => p.id)).toEqual([7, 8, 9]);
    expect(orderAgo("2026-11-25T09:15:00", new Date(2026, 10, 25, 12))).toBe("сегодня, 09:15");
    expect(orderAgo("2026-11-20T09:15:00", new Date(2026, 10, 25, 12))).toBe("20 ноября, 09:15");
  });
  it("переключатель витрины и пустая витрина", () => {
    const all = schoolPrizes(STATE, 1);
    expect(scopedPrizes(all, "common").map((p) => p.id)).toEqual([7, 8]);
    expect(scopedPrizes(all, "school").map((p) => p.id)).toEqual([9]);
    expect(emptyShowcase([], "all", true)).toEqual({ title: "Призов пока нет", hint: "" });
    expect(emptyShowcase(all, "school", true)).toEqual({ title: "У этой школы своих призов пока нет",
      hint: "Добавьте приз — его увидят только дети этой школы." });
    expect(emptyShowcase(all, "common", false).title).toBe("Общих призов пока нет");
  });
  it("кто правит приз: администратор — любой, руководство школы — только призы школы", () => {
    const head = { ...STATE.me, posts: { 1: ["director"] } };
    const teacher = STATE.me;
    const admin = { ...STATE.me, role: "superadmin", posts: {} };
    const [common, own] = [STATE.prizes![0], STATE.prizes![2]];
    expect([canEditPrize(admin, common), canEditPrize(head, common), canEditPrize(head, own), canEditPrize(teacher, own)])
      .toEqual([true, false, true, false]);
  });
  it("запрос сохранения: поля и порядок прежние", () => {
    const fields = { name: " Брелок ", cost: "0", desc: " мини ", category: "small" };
    expect(JSON.stringify(prizePayload(fields, { school_id: null }, true)))
      .toBe('{"name":"Брелок","cost":1,"desc":"мини","category":"small","active":true,"school_id":null}');
    expect(JSON.stringify(prizePayload({ ...fields, cost: "45" }, {}, false))).toBe('{"name":"Брелок","cost":45,"desc":"мини","category":"small"}');
  });
});

describe("уроки", () => {
  it("начисления: действующие, потом отменённые; подпись урока", () => {
    const lesson = { ...STATE.lessons[0], awards: { 101: 3 }, undone: { 102: 2 } };
    expect(lessonEntries(lesson)).toEqual([[101, 3, false], [102, 2, true]]);
    expect(lessonEntries({ id: 1, class_id: 1, date: "2026-11-25" })).toEqual([]);
    expect(lessonMeta(STATE.lessons[0], "5-А", true)).toBe("среда · 5-А · 2 ученика · опоздал 1");
    expect(lessonMeta({ id: 2, class_id: 1, date: "2026-11-23", students_rewarded: 1, joint_names: "5-А + 5-Б" }, "5-А", false))
      .toBe("понедельник · 5-А · общий урок 5-А + 5-Б");
  });
});

describe("статистика", () => {
  const kid = (id: number, class_id: number, parallel: number, earned: number, period: number, name: string, hidden = false) =>
    ({ id, name, class_id, class_name: "", parallel, earned, period, hidden, idle: false, idle_lessons: 0 });
  const d = {
    school_id: 1,
    classes: [{ id: 3, name: "6-А", parallel: 6 }, { id: 1, name: "5-А", parallel: 5 }, { id: 2, name: "5-Б", parallel: 5 }],
    students: [kid(1, 1, 5, 40, 2, "Борисов"), kid(2, 2, 5, 40, 9, "Алиев"), kid(3, 3, 6, 70, 0, "Власов"), kid(4, 1, 5, 99, 9, "Скрыт", true)],
  } as unknown as StatsData;
  it("подпись периода", () => {
    expect([periodWord(7), periodWord(30), periodWord(null)]).toEqual(["за 7 дней", "за 30 дней", "за всё время"]);
  });
  it("срез: параллели по возрастанию, значение — текущее или первое", () => {
    expect(scopeChoice(d, "parallel", null)).toEqual({ options: [{ value: 5, label: "5 параллель" }, { value: 6, label: "6 параллель" }], value: 5 });
    expect(scopeChoice(d, "parallel", 6).value).toBe(6);
    expect(scopeChoice(d, "class", 99).value).toBe(3);
    expect(scopeChoice(d, "school", 5)).toEqual({ options: [], value: null });
  });
  it("рейтинг: без скрытых, по срезу, при равенстве — по имени", () => {
    expect(ranking(d, "school", null, "earned").map((s) => s.id)).toEqual([3, 2, 1]);
    expect(ranking(d, "parallel", 5, "period").map((s) => s.id)).toEqual([2, 1]);
    expect(ranking(d, "class", 3, "earned").map((s) => s.id)).toEqual([3]);
  });
});

/* ── На странице ── */

const calls: Array<{ path: string; method: string; body: unknown }> = [];
let state: PanelState;

function server() {
  return vi.fn((url: string, init: RequestInit = {}) => {
    const path = url.split("?")[0];
    const body = typeof init.body === "string" ? JSON.parse(init.body) : null;
    calls.push({ path: url, method: init.method || "GET", body });
    let payload: unknown = {};
    if (path === "/api/state") payload = state;
    else if (path === "/api/desk/count" || path === "/api/chats/unread") payload = { count: 0 };
    else if (path === "/api/monitoring/runs") payload = { open: [], recent: [] };
    else if (path === "/api/lessons/7/undo") {
      state = { ...state, lessons: [{ ...state.lessons[0], awards: { 102: 2 }, undone: { 101: 3 } }] };
      payload = { stars: 3 };
    } else if (path === "/api/orders/1/cancel") {
      state = { ...state, orders: state.orders!.map((o) => (o.id === 1 ? { ...o, status: "cancelled", cancel_reason: body.reason } : o)) };
    } else if (path === "/api/prizes" && init.method === "POST") payload = { prize: { id: 11 } };
    return Promise.resolve(new Response(JSON.stringify(payload), { status: 200 }));
  });
}

function mount(hash: string) {
  history.replaceState(null, "", `/teacher-next${hash}`);
  return render(<QueryClientProvider client={queryClient}><TeacherApp /></QueryClientProvider>);
}

/** Элемент, когда появится (waitFor ждёт, пока колбэк не перестанет бросать). */
const found = <T extends Element = HTMLElement>(selector: string) => waitFor(() => {
  const el = document.querySelector<T>(selector);
  if (!el) throw new Error(`нет ${selector}`);
  return el;
});

const mutations = () => calls.filter((c) => c.method !== "GET").map((c) => [c.method, c.path, c.body]);

beforeEach(() => {
  calls.length = 0;
  state = structuredClone(STATE);
  resetNav();
  resetBadges();
  queryClient.clear();
  useToasts.setState({ items: [] });
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
  document.body.className = "teacher";
  document.cookie = "zv_school=; max-age=0; path=/";
  sessionStorage.setItem("zv_scope", "1");       // школа выбрана в шапке («Все школы» — отдельные случаи)
});
afterEach(() => vi.unstubAllGlobals());

describe("на странице", () => {
  it("«Уроки»: отмена начисления — запрос, тост, «Вернуть»", async () => {
    vi.stubGlobal("fetch", server());
    mount("#lessons");
    const toggle = await found("#lessonList .lesson-toggle");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const first = document.querySelector("#lessonList .lesson-item")!;
    expect(first.querySelector(".n")!.textContent).toBe("Иванов Артём");
    fireEvent.click(first.querySelector("button")!);
    await waitFor(() => expect(document.querySelector("#lessonList .lesson-item.undone .b button")?.textContent).toBe("Вернуть"));
    expect(mutations()).toEqual([["POST", "/api/lessons/7/undo", { student_id: 101 }]]);
    expect(lastToast()).toBe("Отменено: −3 ★ · Иванов Артём");
  });

  it("«Призы»: отмена покупки с причиной", async () => {
    vi.stubGlobal("fetch", server());
    mount("#prizes");
    const acts = await found("#ordersPanel .ord-acts");
    expect(document.querySelectorAll("#ordersPanel .ord-acts")).toHaveLength(1);         // школа 1: одна ждёт, одна выдана
    expect(document.getElementById("ordersPanelTitle")!.textContent).toBe("Ждут выдачи · 1");
    fireEvent.click(acts.querySelector<HTMLButtonElement>("button[aria-label^='Отменить покупку']")!);
    const reason = await found<HTMLInputElement>("#cancelReason");
    fireEvent.change(reason, { target: { value: "Приз закончился" } });
    await act(async () => { fireEvent.click(document.getElementById("confirmBtn")!); });
    await waitFor(() => expect(lastToast()).toBe("Покупка отменена — 12 ★ вернулись ученику"));
    expect(mutations()).toEqual([["POST", "/api/orders/1/cancel", { reason: "Приз закончился" }]]);
    await waitFor(() => expect(document.querySelectorAll("#ordersPanel .ord-acts")).toHaveLength(0));
  });

  it("окно приза у администратора: новый общий приз", async () => {
    state.me = { ...state.me, role: "superadmin", posts: {} } as PanelState["me"];
    vi.stubGlobal("fetch", server());
    mount("#prizes");
    fireEvent.click(await found("#page-prizes .prize-editor"));
    const name = await found<HTMLInputElement>("#prizeName");
    expect(document.getElementById("prizeModalSub")!.textContent).toBe("Общий приз: его видят дети всех школ.");
    fireEvent.change(name, { target: { value: "Наклейки" } });
    fireEvent.change(document.getElementById("prizeDesc")!, { target: { value: "набор" } });
    expect(document.getElementById("prizeDescLen")!.textContent).toBe("5 / 60");
    fireEvent.click(document.querySelector("#prizeCategory [data-cat=large]")!);
    expect(document.querySelector("#prizeCategory [data-cat=large]")!.getAttribute("aria-checked")).toBe("true");
    fireEvent.change(document.getElementById("prizeSchool")!, { target: { value: "1" } });
    expect(document.getElementById("prizeModalSub")!.textContent).toMatch(/^Приз школы «Школа № 1»/);
    fireEvent.click([...document.querySelectorAll<HTMLButtonElement>("#modalPrize .modal-actions .btn")].find((b) => b.textContent === "Сохранить")!);
    await waitFor(() => expect(lastToast()).toBe("Приз сохранён — дети увидят его в витрине"));
    expect(mutations()).toEqual([["POST", "/api/prizes",
      { name: "Наклейки", cost: 30, desc: "набор", category: "large", active: true, school_id: 1 }]]);
  });
});
