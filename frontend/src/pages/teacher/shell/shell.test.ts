/* Каркас панели: права по должностям, переадресации, адреса, защита черновика, числа в меню. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { queryClient, STATE_KEY } from "../data/api";
import type { PanelState, Staff } from "../data/types";
import { badgeText, moreCount, waitingOrders } from "./badges";
import {
  addLeaveGuard, applyRoute, BAR_PAGES, leaveGuard, PAGES, parseHash, resetNav, resolveSchool, routeHash, selectSchool, showPage,
  switchPage, useNav, visitSchool,
} from "./nav";
import { NAV_GROUPS, navItemShown } from "./Shell";
import {
  allowedPage, allPosts, allSchools, bodyClasses, canDesk, homePage, manageSchools, permsOf, postsLabel, postsOf, scopePerms,
  scopeSchools, stayOrLeave, teachSchools, type Perms,
} from "./roles";

const admin: Staff = { id: 1, name: "Админ", role: "superadmin" };
const teacher: Staff = { id: 2, name: "Каримова Дилноза", role: "teacher", posts: { "1": ["teacher"], "2": ["teacher"] } };
const director: Staff = { id: 3, name: "Директор", role: "school_admin", posts: { "1": ["director"] } };
const both: Staff = { id: 4, name: "Завуч", role: "teacher", posts: { "1": ["teacher", "head_primary"] } };
const school1 = { id: 1, name: "Школа № 1", rewards: true };
const school2 = { id: 2, name: "Звёздочка", rewards: false };

describe("права по должностям в выбранной школе", () => {
  it("кто что может", () => {
    expect(permsOf(admin, school1)).toMatchObject({ admin: true, teaches: true, manages: false, checkin: true, desk: true });
    expect(permsOf(teacher, school1)).toMatchObject({ admin: false, teaches: true, manages: false, rewards: true, desk: true });
    expect(permsOf(teacher, school2)).toMatchObject({ teaches: true, rewards: false });
    expect(permsOf(director, school1)).toMatchObject({ teaches: false, manages: true, desk: false });
    expect(permsOf(director, school2)).toMatchObject({ teaches: false, manages: false });
    expect(permsOf(both, school1)).toMatchObject({ teaches: true, manages: true });
  });

  it("классы на <body>", () => {
    expect(bodyClasses(permsOf(teacher, school1))).toEqual({
      "is-admin": false, "can-teach": true, "is-teacher": true, "is-sadmin": false, "can-checkin": false, "no-rewards": false, "can-desk": true,
    });
    expect(bodyClasses(permsOf(both, school1))["is-teacher"]).toBe(false);
    expect(bodyClasses(permsOf(teacher, school2))["no-rewards"]).toBe(true);
  });

  it("стартовый раздел и переадресации", () => {
    const p = (me: Staff, s = school1) => permsOf(me, s);
    // «Обзор» слит с «Главной»: администратор начинает с неё же
    expect([admin, teacher, director].map((m) => homePage(p(m)))).toEqual(["home", "home", "stats"]);
    expect([admin, teacher, director].map((m) => allowedPage("overview", p(m)))).toEqual(["home", "home", "stats"]);
    expect(homePage(p(director, school2))).toBe("schedule");
    const table: Array<[Perms, string, string]> = [
      [p(teacher), "users", "home"], [p(teacher), "overview", "home"], [p(teacher), "cards", "home"],
      [p(teacher, school2), "prizes", "home"], [p(teacher, school2), "stats", "home"], [p(teacher, school2), "lessons", "lessons"],
      [p(director), "journal", "stats"], [p(director, school2), "home", "schedule"], [p(director), "cards", "cards"],
      [p(director), "tasks", "stats"], [p(admin), "users", "users"], [p(teacher), "me", "me"],
    ];
    for (const [perms, page, want] of table) expect(allowedPage(page, perms), page).toBe(want);
    expect(stayOrLeave("checkin", p(teacher))).toBe("home");
    expect(stayOrLeave("home", p(director))).toBe("stats");
    expect(stayOrLeave("schedule", p(director))).toBe("schedule");
  });

  it("задачи и сообщения — тому, кто учит хоть где-то, и администратору", () => {
    expect([admin, teacher, director, both, null].map(canDesk)).toEqual([true, true, false, true, false]);
  });

  it("подписи должностей", () => {
    expect(postsLabel(both, 1)).toBe("учитель · завуч нач.");
    expect(postsLabel(admin, 1)).toBe("администратор");
    expect(postsLabel(director, 2)).toBe("нет должности в этой школе");
    expect(postsLabel(both, null), "«Все школы» — должности всех школ").toBe("учитель · завуч нач.");
    expect(postsLabel({ ...teacher, posts: {} }, null)).toBe("без должности");
    expect(allPosts(both)).toBe("Завуч начальной школы · Учитель");
    expect(allPosts(admin)).toBe("администратор системы");
    expect(allPosts({ ...teacher, posts: {} })).toBe("Должностей пока нет");
  });
});

describe("«Все школы»", () => {
  it("должности, награды, школы показа", () => {
    const s = state(both);
    expect(postsOf(teacher, null)).toEqual(["teacher"]);
    expect(postsOf({ ...both, posts: { 1: ["teacher"], 2: ["director", "teacher"] } }, null)).toEqual(["teacher", "director"]);
    expect([allSchools(s, null), allSchools(s, 1), allSchools({ ...s, schools: [school1] }, null)]).toEqual([true, false, false]);
    expect(scopePerms({ ...s, schools: [school2] }, null).rewards, "ни одной с наградами").toBe(false);
    expect(scopePerms(s, null).rewards).toBe(true);
    const garden = { id: 3, name: "Сад", kind: "kindergarten" };
    expect(scopeSchools({ ...s, schools: [garden, school1, school2] }, null).map((x) => x.id), "сады — после школ").toEqual([1, 2, 3]);
    expect(teachSchools(s, null).map((x) => x.id), "учит только в первой").toEqual([1]);
    expect(manageSchools(s, null).map((x) => x.id)).toEqual([1]);
    expect(manageSchools(state(admin), null).map((x) => x.id), "администратору — все").toEqual([1, 2]);
  });
});

describe("адреса", () => {
  it("туда и обратно", () => {
    const cases: Array<[string, string, string]> = [
      ["me", "", "#me"], ["journal", "12+13", "#journal/12+13"], ["journal", "", "#journal"],
      ["schedule", "plan", "#schedule/plan"], ["schedule", "teachers", "#schedule/teachers"], ["schedule", "x", "#schedule"], ["schools", "3", "#schools/3"],
      ["users", "", "#users"], ["tasks", "12", "#tasks"],
    ];
    for (const [page, arg, hash] of cases) expect(routeHash(page, arg)).toBe(hash);
    expect(parseHash("#journal/12+13")).toEqual({ page: "journal", arg: "12+13" });
    expect(parseHash("#tasks/12")).toEqual({ page: "tasks", arg: "12" });
    expect(parseHash("#checkin-lesson-5")).toBeNull();
    expect(parseHash("#overview")).toEqual({ page: "home", arg: "" });      // старый адрес «Обзора»
    expect(parseHash("")).toBeNull();
  });
});

function state(me: Staff): PanelState {
  return {
    schools: [school1, school2], me, lessons: [], schedule: [],
    classes: [{ id: 1, name: "5-А", school_id: 1 }, { id: 5, name: "Робототехника", school_id: 2 }],
    students: [{ id: 101, name: "Иванов Артём", class_id: 1 }, { id: 150, name: "Робот", class_id: 5 }],
    orders: [{ id: 1, student_id: 101, status: "waiting" }, { id: 2, student_id: 101, status: "issued" },
             { id: 3, student_id: 150, status: "waiting" }],
  };
}

describe("навигация", () => {
  beforeEach(() => {
    resetNav();
    sessionStorage.clear();
    window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
    history.replaceState(null, "", "/teacher");
  });
  afterEach(() => queryClient.clear());

  it("школа: новая вкладка — «Все школы», запомненная во вкладке — она, одна школа — выбрана; раздел по правам", () => {
    queryClient.setQueryData(STATE_KEY, state(director));
    resolveSchool(state(director));
    expect(useNav.getState().school, "«Все школы»").toBeNull();
    switchPage("journal");
    expect(useNav.getState().page).toBe("stats");
    expect(window.location.hash).toBe("#stats");
    showPage("me");
    expect(useNav.getState().mounted).toEqual(["home", "stats", "me"]);
    expect(useNav.getState().visits.me).toBe(1);
    resolveSchool(state(director));
    expect(useNav.getState().school, "новый снимок выбор не меняет").toBeNull();

    resetNav();
    sessionStorage.setItem("zv_scope", "2");
    resolveSchool(state(director));
    expect(useNav.getState().school, "F5 — выбор вкладки").toBe(2);
    resolveSchool({ ...state(director), schools: [school1] });
    expect(useNav.getState().school, "школа пропала, осталась одна — она").toBe(1);

    resetNav();
    sessionStorage.setItem("zv_scope", "9");
    resolveSchool(state(director));
    expect(useNav.getState().school, "запомненной школы нет — «Все школы»").toBeNull();
  });

  it("адрес класса и карточки школы — в школу на время; другой раздел — снова «Все школы»", () => {
    queryClient.setQueryData(STATE_KEY, state(admin));
    resolveSchool(state(admin));
    applyRoute("#journal/1");
    expect(useNav.getState()).toMatchObject({ page: "journal", school: 1, visitFrom: null, args: { journal: "1" } });
    applyRoute("#schools/2");
    expect(useNav.getState()).toMatchObject({ page: "schools", school: 2, visitFrom: null, args: { schools: "2" } });
    applyRoute("#nowhere");
    expect(useNav.getState().page).toBe("schools");
    applyRoute("#prizes");
    expect(useNav.getState()).toMatchObject({ page: "prizes", school: null, visitFrom: undefined });
    visitSchool(1);
    switchPage("stats");
    expect(useNav.getState()).toMatchObject({ page: "stats", school: null, visitFrom: undefined });
    visitSchool(1);
    selectSchool(1);
    expect(useNav.getState(), "выбрали ту же школу в шапке — насовсем").toMatchObject({ school: 1, visitFrom: undefined });
    expect(sessionStorage.getItem("zv_scope")).toBe("1");
  });

  it("черновик: смена школы спрашивает, отказ — остаёмся", async () => {
    queryClient.setQueryData(STATE_KEY, state(teacher));
    sessionStorage.setItem("zv_scope", "1");
    resolveSchool(state(teacher));
    let answer = false;
    const ask = vi.fn(async () => answer);
    const off = addLeaveGuard({ dirty: () => true, ask });
    selectSchool(2);
    await Promise.resolve();
    expect(ask).toHaveBeenCalled();
    expect(useNav.getState().school).toBe(1);
    answer = true;
    selectSchool(2);
    await vi.waitFor(() => expect(useNav.getState().school).toBe(2));
    off();
    const action = vi.fn();
    await leaveGuard(action);
    expect(action).toHaveBeenCalled();
  });
});

describe("числа в меню", () => {
  it("призы ждут выдачи — только в выбранной школе и у того, кто учит", () => {
    expect(waitingOrders(state(teacher), 1, permsOf(teacher, school1))).toBe(1);
    expect(waitingOrders(state(director), 1, permsOf(director, school1))).toBe(0);
    expect(waitingOrders(state(teacher), 2, permsOf(teacher, school2)), "школа без наград").toBe(0);
    expect(waitingOrders(state(teacher), null, scopePerms(state(teacher), null)), "«Все школы»").toBe(2);
  });
  it("«Ещё» — сумма видимых разделов", () => {
    const counts = { desk: 3, chats: 4, checkin: 2 };
    expect(moreCount(counts, permsOf(teacher, school1))).toBe(7);
    expect(moreCount(counts, permsOf(admin, school1))).toBe(9);
    expect(moreCount(counts, permsOf(director, school1))).toBe(0);
    expect(badgeText(150)).toBe("99+");
  });
});

describe("меню по группам", () => {
  const items = NAV_GROUPS.flatMap((group) => group.items);
  it("каждый раздел — в одной группе; «Мой кабинет» — отдельной кнопкой внизу", () => {
    const pages = items.map((item) => item.page);
    expect(new Set(pages).size).toBe(pages.length);
    expect([...pages, "me"].sort()).toEqual([...PAGES].sort());
  });

  it("подпись группы видна, пока в группе есть хоть один раздел", () => {
    const captions = (me: Staff, school = school1) => NAV_GROUPS
      .filter((group) => group.items.some((item) => navItemShown(item, permsOf(me, school)))).map((group) => group.caption);
    expect(captions(admin)).toEqual(["", "Занятия", "Награды", "Команда"]);
    expect(captions(teacher)).toEqual(["", "Занятия", "Награды", "Команда"]);
    expect(captions(director)).toEqual(["Занятия", "Награды"]);              // без «Главной», задач и отметок
    expect(captions(teacher, school2)).toEqual(["", "Занятия", "Команда"]);   // школа без наград
  });

  it("нижняя панель телефона — не больше четырёх разделов и «Ещё»", () => {
    const bar = (me: Staff) => items.filter((item) => item.bar && navItemShown(item, permsOf(me, school1))).map((item) => item.page);
    expect(bar(admin)).toEqual(["home", "journal", "schedule", "prizes"]);
    expect(bar(teacher)).toEqual(["home", "journal", "schedule", "prizes"]);
    expect(bar(director)).toEqual(["schedule", "prizes", "cards"]);
    expect(items.filter((item) => item.bar).map((item) => item.page)).toEqual(BAR_PAGES);
  });
});
