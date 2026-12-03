/* «Расписание»: чистые правила без разметки — время уроков, срок занятия, кто изменил, учителя урока, виды страницы.
   Заменяет makeBells, bellsError, visibleDays, weekSchedule, bellOf, classDefaultTag, entryState, changedAt,
   entryAuthor, scheduleViews, currentScheduleView, scheduleTeacherIds, schoolTeachers, cellTeacherIds, onAdmin,
   sameIds, lessonsInUse, lessonEntries, lessonTeachers, nextWeekdayDate из static/js/schedule.js и
   shortDate, entryBoundsLabel, dayBefore из static/js/checkin.js. */
import type { Bell, PanelState, ScheduleEntry, School, Staff } from "../data/types";
import { schoolSchedule, lessonHeld } from "../lib/schedule";
import { bellRows, clockMinutes, clockText, entryShownOn, isoDate, type BellRow } from "../lib/time";
import { allSchools, isAdmin, managesIn, postsOf, scopeClasses, staffList, staffName, teachesIn } from "../shell/roles";
import type { ScheduleView } from "./store";

export const MAX_BELLS = 12;

/* ── Время уроков ── */

/** Уроки по порядку: первый в first, каждый length минут, перемены pause минут. За полночь не уходим. */
export function makeBells(first: string, length: number, pause: number, count: number): Bell[] {
  const bells: Bell[] = [];
  let start = clockMinutes(first);
  for (let i = 0; i < count; i++) {
    const end = start + length;
    if (end > 24 * 60 - 1) break;
    bells.push({ start: clockText(start), end: clockText(end) });
    start = end + pause;
  }
  return bells;
}

/** Что не так со временем уроков — текст ошибки или "". */
export function bellsError(bells: Bell[]): string {
  if (!bells.length) return "Нужен хотя бы один урок";
  for (let i = 0; i < bells.length; i++) {
    const { start, end } = bells[i];
    const n = i + 1;
    if (!start || !end) return `Заполните время ${n}-го урока`;
    if (end <= start) return `${n}-й урок должен заканчиваться позже, чем начинается`;
    if (i > 0 && start < bells[i - 1].end) return `${n}-й урок начинается раньше, чем закончится ${n - 1}-й`;
  }
  return "";
}

/** Сколько дней показать: учебные дни школы, но не меньше дня, на котором уже есть занятия. */
export function visibleDays(days: number | null | undefined, entries: Array<{ weekday: number }>): number {
  return Math.max(days || 5, ...entries.map((e) => e.weekday));
}

/** Урок школы по номеру из любого набора. */
export function bellOf(school: School | null | undefined, lesson: number): BellRow | null {
  return bellRows(school).find((row) => row.lesson === lesson) || null;
}

/** Номера уроков, на которых стоят действующие занятия школы. */
export function lessonsInUse(state: PanelState, school: number | null, today: string): Set<number> {
  return new Set(schoolSchedule(state, school).filter((e) => e.lesson && !(e.valid_to && e.valid_to < today)).map((e) => e.lesson!));
}

/* ── Неделя и занятия ── */

/** Занятия школы на открытой неделе: каждое — если действует в свой день этой недели. */
export function weekSchedule(state: PanelState, school: number | null, dates: string[]): ScheduleEntry[] {
  return schoolSchedule(state, school).filter((e) => entryShownOn(e, dates[e.weekday - 1]));
}

/** Проведено ли занятие в эту дату; «не отмечен» — только за прошедшие дни, когда занятие уже было в расписании. */
export function entryState(state: PanelState, entry: ScheduleEntry, date: string, today: string) {
  const done = date <= today && lessonHeld(state, entry.class_id, date);
  const missed = !done && date < today && date >= String(entry.created_at || "").slice(0, 10);
  return { done, missed };
}

/** Метка нового урока класса — самая частая среди его занятий (как на сервере). */
export function classDefaultTag(state: PanelState, classId: number, today: string): string | null {
  const counts = new Map<string, number>();
  for (const e of state.schedule || []) {
    if (e.class_id !== classId || !e.tag || (e.valid_to && e.valid_to < today)) continue;
    counts.set(e.tag, (counts.get(e.tag) || 0) + 1);
  }
  let best: string | null = null;
  for (const [tag, n] of counts) if (best === null || n > counts.get(best)!) best = tag;
  return best;
}

/** Занятия урока, которому принадлежит занятие: урок вдвоём — занятия того же класса, дня, времени и срока. */
export function lessonEntries(state: PanelState, entry: ScheduleEntry): ScheduleEntry[] {
  const same = (e: ScheduleEntry) => e.class_id === entry.class_id && e.weekday === entry.weekday && e.start === entry.start
    && e.end === entry.end && (e.valid_from || null) === (entry.valid_from || null) && (e.valid_to || null) === (entry.valid_to || null);
  return (state.schedule || []).filter(same);
}

export function lessonTeachers(state: PanelState, entry: ScheduleEntry): number[] {
  return [...new Set(lessonEntries(state, entry).map((e) => e.user_id).filter((id): id is number => id !== null && id !== undefined))];
}

/* ── Учителя ── */

/** Учителя школы по должности, без администратора: учителя нового урока по умолчанию. */
export function schoolTeachers(state: PanelState, school: number | null): Staff[] {
  return staffList(state).filter((u) => u.role !== "superadmin" && postsOf(u, school).includes("teacher"))
    .sort((a, b) => String(a.name).localeCompare(String(b.name), "ru"));
}

/** Учителя клетки: у занятой — её учителя, у пустой — все учителя школы. */
export function cellTeacherIds(state: PanelState, school: number | null, entries: ScheduleEntry[]): number[] {
  const admins = new Set(staffList(state).filter((u) => u.role === "superadmin").map((u) => u.id));
  if (entries.length) {
    return [...new Set(entries.map((e) => e.user_id).filter((id): id is number => id !== null && id !== undefined && !admins.has(id)))];
  }
  return schoolTeachers(state, school).map((u) => u.id);
}

/** Занятия, записанные на администратора (старое умолчание): они не считаются в часах. */
export function onAdmin(state: PanelState, entries: ScheduleEntry[]): boolean {
  return entries.some((e) => staffList(state).find((u) => u.id === e.user_id)?.role === "superadmin");
}

export function sameIds(set: Set<number>, ids: number[]): boolean {
  return set.size === new Set(ids).size && ids.every((id) => set.has(id));
}

/** Учителя, у кого есть уроки в школах показа (по расписанию), — по имени. */
export function scheduleTeacherIds(state: PanelState, school: number | null): number[] {
  const ids = new Set(scopeClasses(state, school).map((c) => c.id));
  const users = new Set((state.schedule || []).filter((e) => e.user_id && ids.has(e.class_id)).map((e) => e.user_id!));
  return [...users].sort((a, b) => (staffName(state, a) || "").localeCompare(staffName(state, b) || "", "ru"));
}

/* ── Срок и автор занятия ── */

/** «24.11» в этом году, «24.11.25» — в другом. */
export function shortDate(iso: string, now: Date = new Date()): string {
  const [y, m, d] = iso.split("-");
  return y === String(now.getFullYear()) ? `${d}.${m}` : `${d}.${m}.${y.slice(2)}`;
}

/** Подпись срока на карточке занятия: «до 31.12», «с 01.12», «01.12–31.12». Без срока — пусто. */
export function entryBoundsLabel(entry: ScheduleEntry, today: string, now: Date = new Date()): string {
  const from = entry.valid_from && entry.valid_from > today ? entry.valid_from : "";
  const to = entry.valid_to || "";
  if (from && to) return `${shortDate(from, now)}–${shortDate(to, now)}`;
  if (to) return `до ${shortDate(to, now)}`;
  if (from) return `с ${shortDate(from, now)}`;
  return "";
}

/** День до даты — для «старое занятие действует по…». */
export function dayBefore(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return isoDate(new Date(y, m - 1, d - 1));
}

/** Ближайший после сегодняшнего день с этим днём недели — «с какого дня» по умолчанию. */
export function nextWeekdayDate(weekday: number, now: Date = new Date()): string {
  const ahead = ((weekday - (((now.getDay() + 6) % 7) + 1)) + 7) % 7 || 7;
  return isoDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + ahead));
}

export const AUTHOR_ROLES: Record<string, string> = { superadmin: "администратор", teacher: "учитель", school_admin: "администрация школы" };

/** «26.11, 14:05» или «сегодня, 14:05» — по часам этого компьютера. */
export function changedAt(iso: string | null | undefined, now: Date = new Date()): string {
  const d = new Date(iso || "");
  if (Number.isNaN(d.getTime())) return "";
  const time = d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  if (d.toDateString() === now.toDateString()) return `сегодня, ${time}`;
  return `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}, ${time}`;
}

/** «Изменено: Каримова (администрация школы), сегодня, 14:05» — у занятия, если его меняли. */
export function entryAuthor(entry: ScheduleEntry | null | undefined, now: Date = new Date()): string {
  if (!entry?.updated_by_name) return "";
  const role = AUTHOR_ROLES[entry.updated_by_role || ""] || "";
  return `Изменено: ${entry.updated_by_name}${role ? ` (${role})` : ""}, ${changedAt(entry.updated_at, now)}`;
}

/* ── Виды страницы ── */

/** Виды: в школе — «Таблица · (Моя неделя) · План занятий»; во «Всех школах» — «Моя неделя» (кто ведёт уроки),
 *  «Учителя» (администратор — первым, руководство) и «План занятий». */
export function scheduleViews(state: PanelState, school: number | null): Array<[ScheduleView, string]> {
  const me = state.me;
  const mine = (state.schedule || []).some((e) => e.user_id === me?.id);
  if (!allSchools(state, school)) return [["table", "Таблица"], ...(mine ? [["mine", "Моя неделя"] as [ScheduleView, string]] : []), ["plan", "План занятий"]];
  const views: Array<[ScheduleView, string]> = [];
  if (mine || (!isAdmin(me) && teachesIn(me, null))) views.push(["mine", "Моя неделя"]);
  if (isAdmin(me)) views.unshift(["teachers", "Учителя"]);
  else if (managesIn(me, null)) views.push(["teachers", "Учителя"]);
  views.push(["plan", "План занятий"]);
  return views;
}

/** Открытый вид: выбранный, если он есть в этом режиме, иначе первый (во «Всех школах» «Таблица» из адреса
 *  #schedule — это «Моя неделя» или «Учителя»). */
export function currentView(state: PanelState | undefined, school: number | null, view: ScheduleView): ScheduleView {
  if (!state) return view;
  const views = scheduleViews(state, school).map(([key]) => key);
  return views.includes(view) ? view : views[0];
}
