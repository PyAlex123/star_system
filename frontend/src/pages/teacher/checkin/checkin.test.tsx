/* «Отметки преподавателей» (этап 9): помощники checkin.js и checkin-page.js — те же входы и ожидания, что
   в tests/test_frontend.py (строки 147–338); на странице — «Сегодня», решение по очереди с причиной, праздник в календарь,
   правила. Сверено с bell/bell.test.ts: что там уже проверено (shiftMonth назад, monthLabel, codeText), здесь не повторяется. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { fmt } from "../../../shared/lib/words";
import { useToasts } from "../../../shared/ui/Toast";
import { queryClient } from "../data/api";
import type { PanelState, ScheduleEntry } from "../data/types";
import {
  auditSummary, ckDayGroups, ckGroupState, ckHours, ckStateLabel, codeText, dayBefore, entryBoundsLabel, exceptionScope,
  parseCoords, parseRate, shiftMonth, staffLink, tgMessageLink, tgState, type CheckinException,
} from "../lib/checkin";
import { entryActiveOn, entryShownOn, shiftDay } from "../lib/time";
import { geoDistance, pointsCenter } from "../map/map";
import { resetBadges } from "../shell/badges";
import { resetNav } from "../shell/nav";
import { TeacherApp } from "../TeacherApp";
import { feedWhere } from "./CheckinPage";
import { resetCheckin, type FeedItem } from "./store";

/* ── Помощники checkin.js ── */

describe("координаты школы", () => {
  it.each([
    ["41.311081, 69.279737", { lat: 41.311081, lon: 69.279737 }],
    ["41.311081 69.279737", { lat: 41.311081, lon: 69.279737 }],
    ["  41.3;69.2 ", { lat: 41.3, lon: 69.2 }],
    ["41.311081° N, 69.279737° E", { lat: 41.311081, lon: 69.279737 }],
    ["https://www.google.com/maps/place/x/@41.3110811,69.2797372,17z/data=x", { lat: 41.3110811, lon: 69.2797372 }],
    // Метка здания (!3d…!4d…) главнее центра экрана (@…) — иначе точка уезжает в сторону
    ["https://www.google.com/maps/place/School/@41.30,69.20,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d41.3111!4d69.2797",
     { lat: 41.3111, lon: 69.2797 }],
    ["https://maps.google.com/?q=41.3111,69.2797", { lat: 41.3111, lon: 69.2797 }],
    // Яндекс: «долгота, широта»
    ["https://yandex.uz/maps/10335/tashkent/?ll=69.279737%2C41.311081&z=17", { lat: 41.311081, lon: 69.279737 }],
    ["https://yandex.ru/maps/?pt=69.2797,41.3111&z=18&l=map", { lat: 41.3111, lon: 69.2797 }],
    ["", null],
  ])("читает %s", (text, expected) => {
    expect(parseCoords(text)).toEqual(expected);
  });

  it.each(["Ташкент", "41.3", "141.3, 69.2", "41.3, 200", "41,311 69,279"])("не читает %s — с объяснением", (text) => {
    let message = "ok";
    try { parseCoords(text); } catch (error) { message = (error as Error).message; }
    expect(message).not.toBe("ok");
    expect(message.length).toBeGreaterThan(20);
  });

  it("середина точек учителей далеко от точки школы (ForKids 30.11: 915 м)", () => {
    const points = [{ lat: 41.2830, lon: 69.3455 }, { lat: 41.2831, lon: 69.3456 }, { lat: 41.2829, lon: 69.3454 }];
    const center = pointsCenter(points, 41.291113, 69.343167)!;
    expect(center.count).toBe(3);
    expect(center.distance).toBeGreaterThan(880);
    expect(center.distance).toBeLessThan(950);
    expect(pointsCenter([], 1, 1)).toBeNull();
    expect(pointsCenter([{ lat: 41.2830, lon: 69.3455 }], 41.291113, 69.343167)!.count).toBe(1);
    expect(Math.abs(Math.round(geoDistance(41, 69, 42, 69)) - 111_195)).toBeLessThanOrEqual(50);
  });
});

describe("срок занятия", () => {
  const entry = (fields: Partial<ScheduleEntry>) => ({ id: 1, class_id: 1, weekday: 1, start: "", end: "", ...fields }) as ScheduleEntry;
  it("действует ли — как backend/checkin/domain.entry_active_on: пустое «с» — с того дня, как внесли", () => {
    const e = entry({ created_at: "2026-11-10", valid_from: null, valid_to: "2026-12-31" });
    expect(["2026-11-09", "2026-11-10", "2026-12-31", "2027-01-01"].map((d) => entryActiveOn(e, d))).toEqual([false, true, true, false]);
    expect(entryActiveOn(entry({ valid_from: "2026-12-01", created_at: "2026-11-30" }), "2026-11-30")).toBe(false);
    expect(entryActiveOn(entry({ weekday: 1 }), "2000-01-01")).toBe(true);
  });
  it("в таблице — без даты внесения (как _shown_on на сервере)", () => {
    const e = entry({ created_at: "2026-11-25", valid_from: null, valid_to: "2026-12-31" });
    expect([entryShownOn(e, "2026-11-23"), entryShownOn(e, "2027-01-01"), entryShownOn(entry({ valid_from: "2026-12-07" }), "2026-11-30")])
      .toEqual([true, false, false]);
  });
  it("подпись срока и день до", () => {
    expect(entryBoundsLabel({ valid_to: "2026-12-31" }, "2026-11-24")).toMatch(/^до 31\.12/);
    expect(entryBoundsLabel({ valid_from: "2026-12-01" }, "2026-11-24")).toMatch(/^с 01\.12/);
    expect(entryBoundsLabel({ valid_from: "2026-11-01" }, "2026-11-24")).toBe("");      // уже действующее «с» не показываем
    expect(dayBefore("2026-03-01")).toBe("2026-02-28");
    expect(dayBefore("2027-01-01")).toBe("2026-12-31");
  });
});

describe("Telegram сотрудника", () => {
  it("код постоянный: привязан, остановил бота, не привязан", () => {
    expect(tgState({ tg_id: 900 })).toBe("bound");
    expect(tgState({ tg_id: 900, tg_blocked_at: "2026-11-20" })).toBe("blocked");
    expect(tgState({})).toBe("none");
    expect(tgState({ bot_code: "TCHR2345" } as object)).toBe("none");
    expect(codeText("TCHR2345")).toBe("TCHR 2345");
    expect(codeText(null)).toBe("");
    expect(staffLink("TCHR2345", "faraday_system_bot")).toBe("https://t.me/faraday_system_bot?start=inv_TCHR2345");
    expect(staffLink("TCHR2345", null)).toBe("");                                       // бот не подключён — ссылки нет
  });
  it("ставка: пусто — без ставки, иначе целое число", () => {
    expect(parseRate("")).toBeNull();
    expect(parseRate("60 000")).toBe(60000);
    expect(() => parseRate("1,5")).toThrow(/целое число/);
  });
});

/* ── Помощники checkin-page.js ── */

describe("раздел «Отметки»", () => {
  it("ссылка на сообщение — только в супергруппе", () => {
    expect(tgMessageLink(-1001234567890, 42)).toBe("https://t.me/c/1234567890/42");
    expect(tgMessageLink("-1001234567890", 42)).toBe("https://t.me/c/1234567890/42");
    expect(tgMessageLink(-4321, 42)).toBe("");                                           // у обычной группы ссылки нет
    expect(tgMessageLink(-1001234567890, 0)).toBe("");
  });
  it("месяц и день", () => {
    expect([shiftMonth("2026-12", 1), shiftMonth("2026-11", 0)]).toEqual(["2027-01", "2026-11"]);
    expect([shiftDay("2026-12-31", 1), shiftDay("2026-03-01", -1)]).toEqual(["2027-01-01", "2026-02-28"]);
  });
  it("состояния и часы", () => {
    expect(["missing", "review", "x"].map(ckStateLabel)).toEqual(["нет отметки", "на проверке", "x"]);
    expect([0.75, 2, 0.8333].map(ckHours)).toEqual(["0,75", "2", "0,83"]);
  });
  it("«Сегодня»: строка на учителя в школе, состояние — самое важное", () => {
    const lessons = [
      { id: 1, user_id: 2, school_id: 1, start: "09:00", state: "ok", teacher: "Спартак" },
      { id: 2, user_id: 3, school_id: 1, start: "09:00", state: "ok", teacher: "Суннат" },
      { id: 3, user_id: 2, school_id: 1, start: "09:45", state: "ok", teacher: "Спартак" },
      { id: 4, user_id: 2, school_id: 5, start: "14:00", state: "ahead", teacher: "Спартак" },
    ];
    expect(ckDayGroups(lessons).map((g) => [g.key, g.lessons.map((l) => l.id)])).toEqual([["2:1", [1, 3]], ["3:1", [2]], ["2:5", [4]]]);
    const state = (states: string[]) => ckGroupState(states.map((s) => ({ state: s })));
    expect(state(["late", "ok", "ok"])).toBe("late");                                   // опоздал на первый — видно сразу
    expect(state(["ok", "ok", "ahead"])).toBe("ok");
    expect([state(["ok", "review"]), state(["review", "missing"])]).toEqual(["review", "missing"]);
    expect([state(["cancelled", "ok"]), state(["cancelled"])]).toEqual(["ok", "cancelled"]);
  });
  it("журнал правок словами", () => {
    expect(auditSummary({ entity: "lesson", action: "approve", before: { status: "no_checkin", hours_override: null },
                          after: { status: "approved", hours_override: null } }))
      .toEqual({ what: "засчитал урок", changes: ["статус: нет отметки → засчитан"] });
    const rate = auditSummary({ entity: "user", action: "update", before: { hourly_rate: 80000 }, after: { hourly_rate: 90000 } });
    expect(rate.what).toBe("изменил сотрудника");
    expect(rate.changes[0]).toMatch(/^ставка: 80/);
    expect(auditSummary({ entity: "x", action: "y", before: null, after: null })).toEqual({ what: "x: y", changes: [] });
    const posts = auditSummary({ entity: "user", action: "update", before: { posts: {} }, after: { posts: { 1: ["director"] } } },
                               { school: (id) => (id === 1 ? "Школа № 1" : undefined), post: (p) => (p === "director" ? "директор" : undefined) });
    expect(posts.changes).toEqual(["должности: — → Школа № 1: директор"]);
    expect(auditSummary({ entity: "exception", action: "create", after: { kind: "holiday", date_from: "2026-12-08", date_to: "2026-12-08" } }))
      .toEqual({ what: "добавил в календарь", changes: ["праздник: 2026-12-08"] });
  });
  it("для кого запись календаря", () => {
    const item = (fields: Partial<CheckinException>) => ({ id: 1, kind: "holiday", date_from: "", date_to: "", reason: "", ...fields });
    expect(exceptionScope(item({ scope: "school" }))).toBe("все школы · школьные классы");
    expect(exceptionScope(item({ school: "Бек", scope: "" }))).toBe("школа «Бек» · для всех");
    expect(exceptionScope(item({ kind: "substitute", teacher: "Спартак", substitute: "Суннат" }))).toBe("заменяют: Спартак · заменяет: Суннат");
    expect(exceptionScope(item({ kind: "cancel", teacher: "Спартак", entry: "5-А, Пн 09:00" }))).toBe("преподаватель: Спартак · занятие: 5-А, Пн 09:00");
  });
  it("где была точка в ленте", () => {
    const base: FeedItem = { kind: "checkin", id: 1, teacher: "Т", at: "07:50", status: "accepted", status_label: "", lessons: [] };
    const school = { id: 1, name: "Школа № 1", radius_m: 200 };
    expect(feedWhere({ ...base, school, geo: "ok", distance_m: 23, accuracy_m: 8 })).toBe("Школа № 1 · 23 м от школы · радиус 200 м · точность ±8 м");
    expect(feedWhere({ ...base, school, geo: "far", distance_m: 1500 })).toBe(`Школа № 1 · далеко от школы: ${fmt(1500)} м · радиус 200 м`);
    expect(feedWhere({ ...base, school, geo: "no_school_point" })).toBe("Школа № 1 · у школы нет точки на карте · радиус 200 м");
    expect(feedWhere({ ...base, nearest: { name: "Бек", distance_m: 147 } })).toBe("Урока не было. Ближе всего школа «Бек» — 147 м");
    expect(feedWhere(base)).toBe("Урока не было");
  });
});

/* ── На странице ── */

const STATE = {
  schools: [{ id: 1, name: "Школа № 1", rewards: true, lat: 41.3, lon: 69.2, radius_m: 200 }, { id: 2, name: "Звёздочка", rewards: false }],
  classes: [{ id: 1, name: "5-А", school_id: 1 }, { id: 2, name: "Робототехника", school_id: 2 }],
  students: [],
  lessons: [],
  schedule: [{ id: 5, class_id: 1, user_id: 2, weekday: 3, start: "08:55", end: "09:40" }],
  me: { id: 1, name: "Администратор", login: "admin", role: "superadmin", posts: {} },
  users: [{ id: 2, name: "Каримова Дилноза", role: "teacher", posts: { 1: ["teacher"] }, checkin_tracked: true }],
} as unknown as PanelState;

const LESSON = {
  id: 31, date: "2026-11-24", start: "08:55", end: "09:40", school: "Школа № 1", class: "5-А", status: "no_checkin",
  status_label: "нет отметки", state: "missing", user_id: 2, teacher: "Каримова Дилноза", school_id: 1, hours: 0.75,
  duration_minutes: 45, flag_labels: [], checkin: null, history: [],
};

const OVERVIEW = {
  bot: { enabled: false }, chat_connected: false, today: "2026-11-25", now: "2026-11-25T10:20:00+05:00",
  counts: { queue: 1, today: 2, tracked: 1 },
  readiness: { schools_without_coords: [{ id: 2, name: "Звёздочка" }], tracked_without_telegram: [{ id: 2, name: "Каримова Дилноза" }],
               entries_without_tracked_teacher: [] },
};

const calls: Array<{ path: string; method: string; body: unknown }> = [];

function server() {
  return vi.fn((url: string, init: RequestInit = {}) => {
    const path = url.split("?")[0];
    const body = typeof init.body === "string" ? JSON.parse(init.body) : null;
    calls.push({ path: url, method: init.method || "GET", body });
    let payload: unknown = {};
    if (path === "/api/state") payload = STATE;
    else if (path === "/api/desk/count" || path === "/api/chats/unread") payload = { count: 0 };
    else if (path === "/api/checkin/overview") payload = OVERVIEW;
    else if (path === "/api/checkin/day") {
      payload = { date: "2026-11-25", today: "2026-11-25", lessons: [
        { ...LESSON, id: 40, date: "2026-11-25", status: "checked_in", status_label: "отметился", state: "ok",
          checkin: { id: 9, at: "07:50", geo: "ok", distance_m: 20, video: true } },
        { ...LESSON, id: 41, date: "2026-11-25", start: "09:50", end: "10:35", status: "checked_in", status_label: "отметился", state: "ok",
          checkin: { id: 9, at: "07:50", geo: "ok", distance_m: 20, video: true } },
      ] };
    } else if (path === "/api/checkin/queue") payload = { lessons: [LESSON] };
    else if (path === "/api/checkin/lessons/decide") payload = { lessons: [] };
    else if (path === "/api/checkin/teachers") payload = { teachers: [{ id: 2, name: "Каримова Дилноза", checkin_tracked: true }] };
    else if (path === "/api/checkin/exceptions") payload = { exceptions: [] };
    else if (path === "/api/checkin/settings") {
      payload = { fields: [
        { key: "grace_minutes", type: "int", label: "Не опоздание", description: "Минут после звонка.", min: 0, max: 30 },
        { key: "checkin_once_per_day", type: "bool", label: "Одна отметка на день", description: "Одна на все уроки." },
      ], values: { grace_minutes: 5, checkin_once_per_day: true } };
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
const lastToast = () => { const items = useToasts.getState().items; return items[items.length - 1]?.message; };
// Вкладки на виду (#checkinTabs) и редкие — в меню «Ещё» (#ckMoreMenu)
const tab = (name: string) => document.querySelector<HTMLButtonElement>(`.ck-tabs-wrap [data-tab=${name}]`)!;

beforeEach(() => {
  calls.length = 0;
  resetNav();
  resetBadges();
  resetCheckin();
  queryClient.clear();
  useToasts.setState({ items: [] });
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
  document.body.className = "teacher";
  vi.stubGlobal("fetch", server());
});
afterEach(() => vi.unstubAllGlobals());

describe("«Отметки» на странице", () => {
  it("«Сегодня»: что мешает, плитки, строка учителя раскрывается", async () => {
    mount("#checkin");
    const group = await found("#checkinHost .ck-group");
    expect(tab("today").getAttribute("aria-selected")).toBe("true");
    expect(document.getElementById("checkinQueueCount")!.textContent).toBe("1");
    const ready = [...document.querySelectorAll("#checkinHost .ck-ready li > span")].map((s) => s.textContent);
    expect(ready).toEqual([
      "Telegram-бот не подключён — преподаватели пока не могут отмечаться. Подключает тот, кто обслуживает сервер.",
      "Группа «Отметки» не подключена: добавьте бота в закрытую группу и отправьте там /setchat.",
      "У школы «Звёздочка» нет точки на карте — все отметки там уйдут на проверку.",
      "Каримова Дилноза отмечается, но Telegram не привязан — выдайте карточку сотрудника с QR.",
    ]);
    expect(document.querySelector("#checkinHost .ck-tile.ok b")!.textContent).toBe("1");          // плитки — по учителям
    expect(group.querySelector(".ck-meta")!.textContent).toBe("отметка 07:50 · 20 м");
    fireEvent.click(group);
    await waitFor(() => expect(document.querySelectorAll("#checkinHost .ck-group-lessons .ck-row")).toHaveLength(2));
    expect(document.querySelector("#checkinHost .ck-group")!.getAttribute("aria-expanded")).toBe("true");
  });

  it("«Очередь»: решение по выбранным — с причиной", async () => {
    mount("#checkin");
    await found("#checkinHost .ck-group");
    fireEvent.click(tab("queue"));
    const box = await found<HTMLInputElement>("#checkinHost .ck-row.pick input[type=checkbox]");
    expect(document.getElementById("ckPickedLabel")!.textContent).toBe("Отметьте уроки");
    expect(document.querySelector<HTMLButtonElement>("#ckBulkApprove")!.disabled).toBe(true);
    fireEvent.click(box);
    expect(document.getElementById("ckPickedLabel")!.textContent).toBe("Выбрано: 1");
    expect(document.querySelector<HTMLInputElement>("#ckPickAll")!.checked).toBe(true);
    fireEvent.click(document.getElementById("ckBulkApprove")!);
    const reason = await found<HTMLTextAreaElement>("#ckDecideReason");
    expect(document.getElementById("ckDecideTitle")!.textContent).toBe("Засчитать");
    expect(document.querySelector("#ckDecideHoursField")!.hasAttribute("hidden")).toBe(true);
    fireEvent.click(document.getElementById("ckDecideSubmit")!);
    expect(lastToast()).toBe("Укажите причину — она попадёт в журнал правок");
    fireEvent.change(reason, { target: { value: "  Директор подтвердил  " } });
    await act(async () => { fireEvent.click(document.getElementById("ckDecideSubmit")!); });
    await waitFor(() => expect(lastToast()).toBe("Сохранено"));
    expect(mutations()).toEqual([["POST", "/api/checkin/lessons/decide", { lesson_ids: [31], action: "approve", reason: "Директор подтвердил" }]]);
    expect(document.getElementById("modalCheckinDecide")).toBeNull();
  });

  it("«Календарь»: праздник — поля и порядок запроса прежние", async () => {
    mount("#checkin");
    await found("#checkinHost .ck-group");
    fireEvent.click(tab("calendar"));
    fireEvent.click(await found("#checkinHost .ck-toolbar .btn:not(.btn-ghost)"));
    const from = await found<HTMLInputElement>("#ckExFrom");
    expect(from.value).toBe("2026-11-25");
    expect(document.querySelector("#ckExKind [data-kind=holiday]")!.getAttribute("aria-checked")).toBe("true");
    expect(document.querySelector("#ckExTeacherField")!.hasAttribute("hidden")).toBe(true);
    fireEvent.click(document.querySelector("#ckExKind [data-kind=cancel]")!);
    expect(document.querySelector("#ckExTeacherField")!.hasAttribute("hidden")).toBe(false);
    expect([...document.querySelectorAll("#ckExEntry option")].map((o) => o.textContent)).toEqual(["Все занятия", "5-А, Ср 08:55–09:40 — Каримова Дилноза"]);
    fireEvent.click(document.querySelector("#ckExKind [data-kind=holiday]")!);
    fireEvent.change(document.getElementById("ckExFrom")!, { target: { value: "2026-12-08" } });
    fireEvent.change(document.getElementById("ckExTo")!, { target: { value: "2026-12-08" } });
    fireEvent.change(document.getElementById("ckExReason")!, { target: { value: "День Конституции" } });
    await act(async () => { fireEvent.click([...document.querySelectorAll<HTMLButtonElement>("#modalCheckinException .modal-actions .btn")].pop()!); });
    await waitFor(() => expect(lastToast()).toBe("Добавлено в календарь"));
    expect(mutations()).toEqual([["POST", "/api/checkin/exceptions", {
      kind: "holiday", date_from: "2026-12-08", date_to: "2026-12-08", school_id: null, reason: "День Конституции", scope: "school",
      user_id: null, entry_id: null, substitute_user_id: null,
    }]]);
  });

  it("«Настройки»: значения полей по порядку", async () => {
    mount("#checkin");
    await found("#checkinHost .ck-group");
    fireEvent.click(tab("settings"));
    const grace = await found<HTMLInputElement>("#ckSet_grace_minutes");
    fireEvent.change(grace, { target: { value: "7" } });
    await act(async () => { fireEvent.click(document.querySelector<HTMLButtonElement>("#checkinHost .modal-actions .btn")!); });
    await waitFor(() => expect(lastToast()).toBe("Настройки сохранены"));
    expect(mutations()).toEqual([["PUT", "/api/checkin/settings", { values: { grace_minutes: 7, checkin_once_per_day: true } }]]);
  });
});
