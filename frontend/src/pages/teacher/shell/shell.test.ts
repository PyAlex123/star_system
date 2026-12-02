/* Каркас панели: права по должностям, переадресации, адреса, защита черновика, числа в меню. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { queryClient, STATE_KEY } from "../data/api";
import type { PanelState, Staff } from "../data/types";
import { badgeText, moreCount, waitingOrders } from "./badges";
import {
  addLeaveGuard, applyRoute, leaveGuard, parseHash, resetNav, resolveSchool, routeHash, selectSchool, showPage, switchPage, useNav,
} from "./nav";
import { allowedPage, allPosts, bodyClasses, canDesk, homePage, permsOf, postsLabel, stayOrLeave, type Perms } from "./roles";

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
    expect([admin, teacher, director].map((m) => homePage(p(m)))).toEqual(["overview", "home", "stats"]);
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
    expect(allPosts(both)).toBe("Завуч начальной школы · Учитель");
    expect(allPosts(admin)).toBe("администратор системы");
    expect(allPosts({ ...teacher, posts: {} })).toBe("Должностей пока нет");
  });
});

describe("адреса", () => {
  it("туда и обратно", () => {
    const cases: Array<[string, string, string]> = [
      ["me", "", "#me"], ["journal", "12+13", "#journal/12+13"], ["journal", "", "#journal"],
      ["schedule", "plan", "#schedule/plan"], ["schedule", "x", "#schedule"], ["schools", "3", "#schools/3"],
      ["users", "", "#users"], ["tasks", "12", "#tasks"],
    ];
    for (const [page, arg, hash] of cases) expect(routeHash(page, arg)).toBe(hash);
    expect(parseHash("#journal/12+13")).toEqual({ page: "journal", arg: "12+13" });
    expect(parseHash("#tasks/12")).toEqual({ page: "tasks", arg: "12" });
    expect(parseHash("#checkin-lesson-5")).toBeNull();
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
    window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
    history.replaceState(null, "", "/teacher-next");
  });
  afterEach(() => queryClient.clear());

  it("школа: выбранная → запомненная → первая; раздел по правам", () => {
    queryClient.setQueryData(STATE_KEY, state(director));
    resolveSchool(state(director), 9);
    expect(useNav.getState().school).toBe(1);
    resolveSchool(state(director), 2);
    expect(useNav.getState().school, "выбранная остаётся").toBe(1);
    switchPage("journal");
    expect(useNav.getState().page).toBe("stats");
    expect(window.location.hash).toBe("#stats");
    showPage("me");
    expect(useNav.getState().mounted).toEqual(["home", "stats", "me"]);
    expect(useNav.getState().visits.me).toBe(1);
  });

  it("адрес раздела со своим хвостом и смена школы по #schools/<id>", () => {
    queryClient.setQueryData(STATE_KEY, state(admin));
    resolveSchool(state(admin), null);
    applyRoute("#journal/12+13");
    expect(useNav.getState()).toMatchObject({ page: "journal", args: { journal: "12+13" } });
    applyRoute("#schools/2");
    expect(useNav.getState()).toMatchObject({ page: "schools", school: 2, args: { schools: "2" } });
    applyRoute("#nowhere");
    expect(useNav.getState().page).toBe("schools");
  });

  it("черновик: смена школы спрашивает, отказ — остаёмся", async () => {
    queryClient.setQueryData(STATE_KEY, state(teacher));
    resolveSchool(state(teacher), 1);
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
  });
  it("«Ещё» — сумма видимых разделов", () => {
    const counts = { desk: 3, chats: 4, checkin: 2 };
    expect(moreCount(counts, permsOf(teacher, school1))).toBe(7);
    expect(moreCount(counts, permsOf(admin, school1))).toBe(9);
    expect(moreCount(counts, permsOf(director, school1))).toBe(0);
    expect(badgeText(150)).toBe("99+");
  });
});
