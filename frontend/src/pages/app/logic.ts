/* Кабинет ученика: правила без разметки (из static/js/app.js). Всё, что зависит от «сейчас», цели или вида,
   получает их параметром — так функции проверяются в Vitest без браузера. */
import { plural } from "../../shared/lib/words";
import type { Board, HistoryItem, Lesson, MeData, Order, Prize, Scope } from "./types";

export const starWord = (n: number) => plural(n, "звезда", "звезды", "звёзд");

export const STAR_POINTS = "12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2";

export const AVATAR_NAMES: Record<string, string> = {
  fox: "Лиса", cat: "Кошка", panda: "Панда", bear: "Медведь", tiger: "Тигр", wolf: "Волк", koala: "Коала",
  owl: "Сова", penguin: "Пингвин", frog: "Лягушка", shark: "Акула", dino: "Динозаврик", dragon: "Дракончик",
  unicorn: "Единорог", ghost: "Привидение", slime: "Клякса", strawberry: "Клубничка", bolt: "Молния",
  robot: "Робот", cyborg: "Киборг", astronaut: "Космонавт", alien: "Пришелец", rocket: "Ракета", planet: "Планета",
};
const SPACE_FIRST = ["astronaut", "rocket", "planet", "alien", "robot"];

export function firstName(full: string | null | undefined): string {
  const parts = String(full || "").trim().split(/\s+/);
  return parts[1] || parts[0] || "";
}

export function surname(full: string | null | undefined): string {
  return String(full || "").trim().split(/\s+/)[0] || "";
}

/* ── Призы и цель ── */

/** Сначала то, на что хватает (дорогие первыми), потом остальное — от дешёвых. */
export function orderedPrizes(prizes: Prize[]) {
  const ok = prizes.filter((p) => p.affordable).sort((a, b) => b.cost - a.cost);
  const no = prizes.filter((p) => !p.affordable).sort((a, b) => a.cost - b.cost);
  return { ok, no, all: [...ok, ...no] };
}

/** Цель в «Звёздном квесте» — приз с булавкой; иначе ближайший недоступный. */
export function nextPrize(prizes: Prize[], goalId: number | null) {
  const { no } = orderedPrizes(prizes);
  const goal = no.find((p) => p.id === goalId);
  return { prize: goal || no[0] || null, isGoal: Boolean(goal) };
}

export function categoryColor(cost: number): string {
  return cost >= 70 ? "var(--cat-l)" : cost >= 50 ? "var(--cat-m)" : "var(--cat-s)";
}

/** Список призов — только у «Ясно и быстро» и только если ученик его выбрал. */
export function prizeView(saved: string | null, theme: string): "list" | "grid" {
  return saved === "list" && theme === "clear" ? "list" : "grid";
}

/* ── Созвездие: 10 звёзд-точек в форме по цене приза, горят по прогрессу ── */

export const SHAPES = {
  dipper: { p: [[4, 12], [15, 16], [26, 22], [37, 27], [48, 30], [52, 48], [74, 52], [80, 34], [64, 28], [94, 18]],
            e: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 7], [7, 8], [8, 4], [7, 9]] },
  arrow: { p: [[4, 50], [16, 44], [28, 38], [40, 33], [52, 28], [64, 23], [76, 18], [92, 10], [78, 5], [88, 26]],
           e: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 7], [7, 8], [7, 9]] },
  crown: { p: [[6, 52], [10, 22], [24, 38], [34, 12], [46, 34], [56, 6], [66, 34], [78, 12], [90, 24], [94, 52]],
           e: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 7], [7, 8], [8, 9], [9, 0]] },
} as const;

export function constellationShape(price: number) {
  return SHAPES[price >= 70 ? "crown" : price >= 50 ? "dipper" : "arrow"];
}

export function litStars(frac: number, draw = false): number {
  return draw ? 10 : Math.max(0, Math.min(10, Math.round(frac * 10)));
}

/* ── Шапка ── */

/** Заработано за всё время: по этому числу считается место в рейтинге. */
export function earnedTotal(data: MeData): number {
  return data.activity?.earned ?? data.student.total_stars;
}

export function placeText(data: MeData): string {
  const b = data.leaderboard;
  return earnedTotal(data) > 0 && b?.my_place ? `${b.my_place}-е место из ${b.class_size}` : "";
}

/** Цель в шапке: доля, проценты, отметки пути (quest) и клетки (sticker). */
export function goalProgress(balance: number, cost: number) {
  const frac = Math.min(1, balance / cost);
  return {
    frac,
    pct: Math.round(frac * 100),
    checks: [0, 1, 2, 3].map((k) => frac >= k / 4),
    cells: Math.round(frac * 10),
  };
}

/** Полоса на карточке приза. */
export function cardPct(balance: number, cost: number): number {
  return Math.min(100, Math.round(balance / cost * 100));
}

/* ── Рейтинг ── */

/** Уровни рейтинга: подпись вкладки, «Топ-5 …», «… в классе». */
export const RATING_SCOPES: Record<Scope, [string, string, string]> = {
  class: ["Класс", "класса", "в классе"],
  parallel: ["Параллель", "параллели", "в параллели"],
  school: ["Школа", "школы", "в школе"],
};

export function ratingBoards(data: MeData): Partial<Record<Scope, Board>> {
  return data.leaderboards || { class: data.leaderboard };
}

export function scopeKeys(data: MeData): Scope[] {
  const boards = ratingBoards(data);
  return (Object.keys(RATING_SCOPES) as Scope[]).filter((k) => boards[k]);
}

export function scoreOf(entry: { score?: number; total_stars?: number }): number {
  return (entry.score ?? entry.total_stars) as number;
}

export function ratingTitle(board: Board, scope: Scope): string {
  const [, of, inside] = RATING_SCOPES[scope];
  return board.class_size ? `Топ-5 ${of} · ${inside} ${board.class_size}` : `Топ-5 ${of}`;
}

/** Мотивация без стыда: «ещё N звёзд до M-го места». Части с жирным — отдельно, текст строит разметка. */
export type Motivation =
  | { kind: "none" }
  | { kind: "first-star"; of: string }
  | { kind: "top"; inside: string }
  | { kind: "gap"; gap: number; place: number; inside: string };

export function motivation(data: MeData, board: Board, scope: Scope): Motivation {
  const [, of, inside] = RATING_SCOPES[scope];
  const earned = earnedTotal(data);
  if (data.student.rating_hidden) return { kind: "none" };
  if (earned === 0) return { kind: "first-star", of };
  if (board.my_place === 1) return { kind: "top", inside };
  if (board.gap_to_next && board.my_place) return { kind: "gap", gap: board.gap_to_next, place: board.my_place - 1, inside };
  return { kind: "none" };
}

/* ── История ── */

export function entryTitle(item: HistoryItem, className: string): { title: string; sub: string } {
  if ((item.reason || "").startsWith("Урок (")) return { title: "Урок", sub: `Звёзды за урок в ${className}` };
  if (item.order) {
    const name = item.prize?.name || String(item.reason || "").replace(/^Приз: /, "");
    return { title: `Приз: ${name}`, sub: item.order.status === "issued" ? "Куплено · выдан" : "Куплено · ждёт выдачи" };
  }
  if (item.prize) return { title: `Приз: ${item.prize.name}`, sub: "Выдал учитель" };
  if (item.delta > 0) return { title: item.reason || "Начисление", sub: "Начислил учитель" };
  return { title: item.reason || "Списание", sub: "Списал учитель" };
}

/** «Приз выдан» открывается только у выданного; купленное и ждущее выдачи — без штампа. */
export function isIssuedRow(item: HistoryItem): boolean {
  return item.delta <= 0 && Boolean(item.prize) && (!item.order || item.order.status === "issued");
}

/** Баланс после каждой записи (история — новые сверху). */
export function balancesAfter(history: HistoryItem[], total: number): number[] {
  let running = total;
  return history.map((h) => { const value = running; running -= h.delta; return value; });
}

export function groupByDate(history: HistoryItem[]) {
  const groups: Array<{ date: string; items: Array<{ item: HistoryItem; i: number }> }> = [];
  history.forEach((item, i) => {
    let g = groups[groups.length - 1];
    if (!g || g.date !== item.date) { g = { date: item.date, items: [] }; groups.push(g); }
    g.items.push({ item, i });
  });
  return groups;
}

/** Итог месяца («Ясно и быстро»): месяц — по UTC, как у старой страницы. */
export function monthSummary(history: HistoryItem[], now: Date) {
  const month = now.toISOString().slice(0, 7);
  const inMonth = history.filter((h) => String(h.date).startsWith(month));
  return {
    plus: inMonth.filter((h) => h.delta > 0).reduce((s, h) => s + h.delta, 0),
    minus: inMonth.filter((h) => h.delta < 0).reduce((s, h) => s - h.delta, 0),
    monthName: now.toLocaleDateString("ru-RU", { month: "long" }),
  };
}

/* ── Занятия ── */

export const WEEKDAY_SHORT = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
const WEEKDAY_ON = ["в понедельник", "во вторник", "в среду", "в четверг", "в пятницу", "в субботу", "в воскресенье"];

/** День недели (1 — понедельник) и «ЧЧ:ММ» по часам устройства. */
export function clockNow(now: Date) {
  return {
    weekday: ((now.getDay() + 6) % 7) + 1,
    hm: `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`,
  };
}

/** Ближайшее занятие по расписанию класса: {entry, offset} (0 — сегодня) или null. */
export function nextLesson(schedule: Lesson[], now: Date) {
  if (!schedule.length) return null;
  const { weekday, hm } = clockNow(now);
  for (let offset = 0; offset <= 7; offset++) {
    const day = ((weekday - 1 + offset) % 7) + 1;
    const entry = schedule.filter((e) => e.weekday === day && (offset > 0 || e.end > hm))
      .sort((a, b) => a.start.localeCompare(b.start))[0];
    if (entry) return { entry, offset, now: offset === 0 && entry.start <= hm };
  }
  return null;
}

export function nextLessonWhen(next: NonNullable<ReturnType<typeof nextLesson>>): string {
  const { entry, offset } = next;
  return next.now ? `идёт сейчас, до ${entry.end}`
    : offset === 0 ? `сегодня в ${entry.start}`
    : offset === 1 ? `завтра в ${entry.start}`
    : `${WEEKDAY_ON[entry.weekday - 1]} в ${entry.start}`;
}

/** «Робототехника · каб. 12 · Учитель»: метка урока — первой. */
export function lessonMeta(e: Lesson): string {
  return [e.tag_name || "", e.room ? `каб. ${e.room}` : "", e.teacher || ""].filter(Boolean).join(" · ");
}

export function sortedLessons(schedule: Lesson[]): Lesson[] {
  return schedule.slice().sort((a, b) => a.weekday - b.weekday || a.start.localeCompare(b.start));
}

/* ── Профиль ── */

export function avatarOrder(presets: string[], theme: string): string[] {
  if (theme !== "sky") return presets.slice();
  return [...SPACE_FIRST.filter((a) => presets.includes(a)), ...presets.filter((a) => !SPACE_FIRST.includes(a))];
}

export function currentPreset(data: MeData): string | null {
  const a = data.student.avatar || {};
  return a.type === "preset" ? a.value || null : null;
}

/** «Звёздный квест»: полученные призы — цветные, остальные — серые силуэты (не больше 8). */
export function trophies(data: MeData) {
  const got: Array<{ id: number; name: string; image?: string | null }> = [];
  for (const h of data.history || []) {
    if (h.prize && !got.some((g) => g.id === h.prize!.id)) got.push(h.prize);
  }
  const rest = data.prizes.filter((p) => !got.some((g) => g.id === p.id)).slice(0, Math.max(0, 4 - got.length));
  const total = new Set([...data.prizes.map((p) => p.id), ...got.map((g) => g.id)]).size;
  const shown = [...got.map((p) => ({ ...p, got: true })), ...rest.map((p) => ({ ...p, got: false }))].slice(0, 8);
  return { title: `Мои призы · ${got.length} из ${total}`, shown };
}

export function trophyName(name: string): string {
  return name.split(/[«(/]/)[0].trim() || name;
}

/* ── Мои покупки ── */

export function ordersTitle(orders: Order[]): string {
  const waiting = orders.filter((o) => o.status === "waiting").length;
  return waiting ? `Мои покупки · ждут выдачи: ${waiting}` : "Мои покупки";
}

/* ── Что изменилось после обновления ── */

export interface Before {
  orders: Map<number, string> | null;
  balance: number | null;
  affordable: Set<number> | null;
}

export const EMPTY_BEFORE: Before = { orders: null, balance: null, affordable: null };

export interface Changes {
  /** Уведомления о покупках: выдан или отменён (звёзды вернулись). */
  notes: Array<{ kind: "issued" | "cancelled"; order: Order }>;
  /** Новые звёзды — «+N» (не после возврата за отменённую покупку). */
  gained: number;
  /** Первый приз, на который теперь хватает. */
  celebrate: number | null;
  next: Before;
}

/** Первая загрузка молчит: сравнивать не с чем. */
export function diffAfterRefresh(before: Before, data: MeData): Changes {
  const orders = data.orders || [];
  const notes: Changes["notes"] = [];
  let refunded = false;
  if (before.orders) {
    for (const o of orders) {
      if (before.orders.get(o.id) !== "waiting" || o.status === "waiting") continue;
      if (o.status === "issued") notes.push({ kind: "issued", order: o });
      else { refunded = true; notes.push({ kind: "cancelled", order: o }); }
    }
  }
  const bal = data.student.total_stars;
  const gained = before.balance !== null && bal > before.balance && !refunded ? bal - before.balance : 0;
  const now = new Set(data.prizes.filter((p) => p.affordable).map((p) => p.id));
  const fresh = before.affordable ? [...now].filter((id) => !before.affordable!.has(id)) : [];
  return {
    notes, gained, celebrate: fresh.length ? fresh[0] : null,
    next: { orders: new Map(orders.map((o) => [o.id, o.status])), balance: bal, affordable: now },
  };
}
