/* Кабинет ученика: правила без разметки (pages/app/logic.ts). */
import { describe, expect, it } from "vitest";
import {
  avatarOrder, balancesAfter, cardPct, categoryColor, clockNow, diffAfterRefresh, EMPTY_BEFORE, entryTitle, firstName,
  goalProgress, groupByDate, isIssuedRow, lessonMeta, litStars, monthSummary, motivation, nextLesson, nextLessonWhen,
  nextPrize, orderedPrizes, ordersTitle, placeText, prizeView, ratingTitle, scopeKeys, starWord, surname, trophies, trophyName,
} from "./logic";
import type { MeData, Prize } from "./types";

const prize = (id: number, cost: number, affordable: boolean, left = 0): Prize =>
  ({ id, name: `Приз ${id}`, cost, affordable, left });

function me(over: Partial<MeData> = {}): MeData {
  return {
    student: { name: "Иванов Артём", class_name: "5-А", total_stars: 34, avatar_url: "/a.svg" },
    prizes: [prize(1, 70, false, 36), prize(2, 12, true), prize(3, 30, true), prize(4, 50, false, 16)],
    avatar_presets: ["fox", "robot", "cat", "rocket"],
    leaderboard: { top: [], my_place: 3, class_size: 28 },
    ...over,
  };
}

describe("слова и имена", () => {
  it("звезда / звезды / звёзд", () => {
    expect([1, 2, 5, 21].map(starWord)).toEqual(["звезда", "звезды", "звёзд", "звезда"]);
  });
  it("имя и фамилия из «Фамилия Имя»", () => {
    expect(firstName("Иванов Артём")).toBe("Артём");
    expect(firstName("Артём")).toBe("Артём");
    expect(surname("  Иванов Артём ")).toBe("Иванов");
    expect(firstName(null)).toBe("");
  });
});

describe("призы и цель", () => {
  it("сначала доступные — дорогие первыми, потом остальные — от дешёвых", () => {
    expect(orderedPrizes(me().prizes).all.map((p) => p.id)).toEqual([3, 2, 4, 1]);
  });
  it("цель — приз с булавкой, иначе ближайший недоступный", () => {
    expect(nextPrize(me().prizes, null)).toMatchObject({ prize: { id: 4 }, isGoal: false });
    expect(nextPrize(me().prizes, 1)).toMatchObject({ prize: { id: 1 }, isGoal: true });
    expect(nextPrize(me().prizes, 2), "доступный приз целью не бывает").toMatchObject({ prize: { id: 4 }, isGoal: false });
    expect(nextPrize([prize(9, 5, true)], null).prize).toBeNull();
  });
  it("прогресс: доля, отметки пути, клетки, полоса карточки", () => {
    expect(goalProgress(34, 50)).toEqual({ frac: 0.68, pct: 68, checks: [true, true, true, false], cells: 7 });
    expect(goalProgress(80, 50).frac).toBe(1);
    expect(cardPct(34, 70)).toBe(49);
    expect(cardPct(90, 70)).toBe(100);
  });
  it("цвет категории и созвездие по цене", () => {
    expect([10, 50, 70].map(categoryColor)).toEqual(["var(--cat-s)", "var(--cat-m)", "var(--cat-l)"]);
    expect(litStars(0.44)).toBe(4);
    expect(litStars(3)).toBe(10);
    expect(litStars(0.1, true)).toBe(10);
  });
  it("список — только у «Ясно и быстро»", () => {
    expect(prizeView("list", "clear")).toBe("list");
    expect(prizeView("list", "sky")).toBe("grid");
    expect(prizeView(null, "clear")).toBe("grid");
  });
});

describe("шапка и рейтинг", () => {
  it("место — только когда что-то заработано", () => {
    expect(placeText(me())).toBe("3-е место из 28");
    expect(placeText(me({ activity: { earned: 0, week: 0, month: 0, streak: 0 } }))).toBe("");
  });
  it("срезы рейтинга и заголовок", () => {
    const board = { top: [], class_size: 56 };
    expect(scopeKeys(me())).toEqual(["class"]);
    expect(scopeKeys(me({ leaderboards: { school: board, class: board } }))).toEqual(["class", "school"]);
    expect(ratingTitle(board, "parallel")).toBe("Топ-5 параллели · в параллели 56");
    expect(ratingTitle({ top: [] }, "class")).toBe("Топ-5 класса");
  });
  it("мотивация без стыда", () => {
    const data = me({ activity: { earned: 10, week: 0, month: 0, streak: 0 } });
    expect(motivation(data, { top: [], my_place: 4, gap_to_next: 3 }, "class"))
      .toEqual({ kind: "gap", gap: 3, place: 3, inside: "в классе" });
    expect(motivation(data, { top: [], my_place: 1 }, "school")).toEqual({ kind: "top", inside: "в школе" });
    expect(motivation(me({ activity: { earned: 0, week: 0, month: 0, streak: 0 } }), { top: [] }, "class"))
      .toEqual({ kind: "first-star", of: "класса" });
    expect(motivation(me({ student: { ...me().student, rating_hidden: true } }), { top: [] }, "class")).toEqual({ kind: "none" });
  });
});

describe("история", () => {
  const history = [
    { date: "2026-11-24", delta: -12, reason: "Приз: Брелок", prize: { id: 8, name: "Брелок" }, order: { status: "issued" } },
    { date: "2026-11-24", delta: 3, reason: "Урок (24.11)" },
    { date: "2026-11-20", delta: -5, reason: "Опоздание" },
    { date: "2026-10-30", delta: 4, reason: "Олимпиада" },
  ];
  it("заголовки записей", () => {
    expect(entryTitle(history[0], "5-А")).toEqual({ title: "Приз: Брелок", sub: "Куплено · выдан" });
    expect(entryTitle(history[1], "5-А")).toEqual({ title: "Урок", sub: "Звёзды за урок в 5-А" });
    expect(entryTitle(history[2], "5-А")).toEqual({ title: "Опоздание", sub: "Списал учитель" });
    expect(entryTitle(history[3], "5-А")).toEqual({ title: "Олимпиада", sub: "Начислил учитель" });
    expect(entryTitle({ date: "", delta: -9, prize: { id: 1, name: "Мяч" } }, "5-А")).toEqual({ title: "Приз: Мяч", sub: "Выдал учитель" });
  });
  it("«Приз выдан» открывается только у выданного", () => {
    expect(history.map(isIssuedRow)).toEqual([true, false, false, false]);
    expect(isIssuedRow({ ...history[0], order: { status: "waiting" } })).toBe(false);
  });
  it("баланс после каждой записи и группы по дням", () => {
    expect(balancesAfter(history, 30)).toEqual([30, 42, 39, 44]);
    expect(groupByDate(history).map((g) => [g.date, g.items.map((x) => x.i)]))
      .toEqual([["2026-11-24", [0, 1]], ["2026-11-20", [2]], ["2026-10-30", [3]]]);
  });
  it("итог месяца", () => {
    expect(monthSummary(history, new Date("2026-11-25T10:20:00+05:00"))).toEqual({ plus: 3, minus: 17, monthName: "ноябрь" });
  });
});

describe("занятия", () => {
  const schedule = [
    { weekday: 3, start: "08:30", end: "09:15", tag_name: "Робототехника", room: "12", teacher: "Учитель" },
    { weekday: 5, start: "12:00", end: "12:45" },
    { weekday: 1, start: "08:30", end: "09:15" },
  ];
  const wednesday = (hm: string) => new Date(`2026-11-25T${hm}:00`);
  it("день недели и время", () => {
    expect(clockNow(wednesday("10:20"))).toEqual({ weekday: 3, hm: "10:20" });
  });
  it("ближайшее занятие: идёт, сегодня, послезавтра, через неделю", () => {
    const now = nextLesson(schedule, wednesday("08:40"))!;
    expect(nextLessonWhen(now)).toBe("идёт сейчас, до 09:15");
    expect(nextLessonWhen(nextLesson(schedule, wednesday("07:00"))!)).toBe("сегодня в 08:30");
    expect(nextLessonWhen(nextLesson(schedule, wednesday("10:20"))!)).toBe("в пятницу в 12:00");
    expect(nextLessonWhen(nextLesson([schedule[0]], wednesday("10:20"))!)).toBe("в среду в 08:30");
    expect(nextLessonWhen(nextLesson([{ weekday: 4, start: "09:00", end: "10:00" }], wednesday("10:20"))!)).toBe("завтра в 09:00");
    expect(nextLesson([], wednesday("10:20"))).toBeNull();
  });
  it("метка урока — первой, кабинет с неразрывным пробелом", () => {
    expect(lessonMeta(schedule[0])).toBe("Робототехника · каб. 12 · Учитель");
    expect(lessonMeta(schedule[1])).toBe("");
  });
});

describe("профиль и покупки", () => {
  it("в «Созвездии» космические аватары — первыми", () => {
    expect(avatarOrder(["fox", "robot", "cat", "rocket"], "sky")).toEqual(["rocket", "robot", "fox", "cat"]);
    expect(avatarOrder(["fox", "robot"], "notebook")).toEqual(["fox", "robot"]);
  });
  it("трофеи: полученные, затем серые до четырёх", () => {
    const data = me({ history: [{ date: "", delta: -12, prize: { id: 2, name: "Брелок (светится)" } }] });
    const t = trophies(data);
    expect(t.title).toBe("Мои призы · 1 из 4");
    expect(t.shown.map((p) => [p.id, p.got])).toEqual([[2, true], [1, false], [3, false], [4, false]]);
    expect(trophyName("Брелок (светится)")).toBe("Брелок");
    expect(trophyName("«Знаток»")).toBe("«Знаток»");
  });
  it("заголовок «Мои покупки»", () => {
    const o = (status: "waiting" | "issued") => ({ id: 1, prize_name: "", cost: 1, status });
    expect(ordersTitle([o("waiting"), o("issued"), o("waiting")])).toBe("Мои покупки · ждут выдачи: 2");
    expect(ordersTitle([o("issued")])).toBe("Мои покупки");
  });
});

describe("что изменилось после обновления", () => {
  it("первая загрузка молчит", () => {
    const c = diffAfterRefresh(EMPTY_BEFORE, me());
    expect([c.notes, c.gained, c.celebrate]).toEqual([[], 0, null]);
    expect(c.next.balance).toBe(34);
  });
  it("новые звёзды и новый доступный приз", () => {
    const first = diffAfterRefresh(EMPTY_BEFORE, me()).next;
    const richer = me({ student: { ...me().student, total_stars: 52 }, prizes: [prize(4, 50, true), ...me().prizes.slice(1, 3)] });
    const c = diffAfterRefresh(first, richer);
    expect(c.gained).toBe(18);
    expect(c.celebrate).toBe(4);
  });
  it("покупку выдали или отменили: отмена — не «новые звёзды»", () => {
    const waiting = { id: 7, prize_name: "Мяч", cost: 12, status: "waiting" as const };
    const first = diffAfterRefresh(EMPTY_BEFORE, me({ orders: [waiting] })).next;
    const issued = diffAfterRefresh(first, me({ orders: [{ ...waiting, status: "issued" }] }));
    expect(issued.notes).toEqual([{ kind: "issued", order: { ...waiting, status: "issued" } }]);
    const back = me({ student: { ...me().student, total_stars: 46 }, orders: [{ ...waiting, status: "cancelled" }] });
    const cancelled = diffAfterRefresh(first, back);
    expect(cancelled.notes.map((n) => n.kind)).toEqual(["cancelled"]);
    expect(cancelled.gained).toBe(0);
  });
});
