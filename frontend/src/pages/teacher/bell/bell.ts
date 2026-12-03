/* Звонок: идёт урок — сколько до конца, перемена — сколько до следующего; свои занятия — из расписания.
   Заменяет bellMoment, leftText, leftWords, myEntriesOn, bellSlots, ownText, slotName, slotUntil, bellView
   из static/js/bell.js (строки 18–52, 131–206). Часы — устройства. */
import { plural } from "../../../shared/lib/words";
import type { LessonTag, PanelState, ScheduleEntry, School } from "../data/types";
import { allSchools, scopeClasses } from "../shell/roles";
import {
  bellRows, clockMinutes, combinedName, daySeconds, entryShownOn, isoDate, isoWeekday, lessonRoom, overlaps, sortedClasses,
} from "../lib/time";

export interface Slot { start: string; end: string; n: number | null; set?: string; lesson?: number }

export type Moment =
  | { kind: "none" }
  | { kind: "before" | "lesson" | "break" | "after"; i: number; left: number; total: number | null };

/** Где мы в ленте уроков дня (sec — секунды от полуночи). Звонок с урока (ровно end) — уже перемена. */
export function bellMoment(slots: Slot[], sec: number): Moment {
  if (!slots.length) return { kind: "none" };
  for (let i = 0; i < slots.length; i++) {
    const start = clockMinutes(slots[i].start) * 60;
    const end = clockMinutes(slots[i].end) * 60;
    if (sec < start) {
      if (i === 0) return { kind: "before", i, left: start - sec, total: null };
      const prev = clockMinutes(slots[i - 1].end) * 60;
      return { kind: "break", i, left: start - sec, total: start - prev };
    }
    if (sec < end) return { kind: "lesson", i, left: end - sec, total: end - start };
  }
  return { kind: "after", i: slots.length - 1, left: 0, total: null };
}

/** Сколько осталось: меньше часа — «12:34», больше — «1 ч 05 мин». */
export function leftText(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  if (s >= 3600) {
    const m = Math.ceil(s / 60);
    return `${Math.floor(m / 60)} ч ${String(m % 60).padStart(2, "0")} мин`;
  }
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

/** То же словами — для экранного диктора: меняется раз в минуту. */
export function leftWords(sec: number): string {
  const m = Math.max(1, Math.ceil(sec / 60));
  if (m < 60) return `${m} ${plural(m, "минута", "минуты", "минут")}`;
  const h = Math.floor(m / 60), rest = m % 60;
  return `${h} ${plural(h, "час", "часа", "часов")}${rest ? ` ${rest} ${plural(rest, "минута", "минуты", "минут")}` : ""}`;
}

const LESSON_TAGS_DEFAULT: LessonTag[] = [{ id: "t1", name: "Инф гос", short: "Гос" },
                                          { id: "t2", name: "Инф кружок", short: "Кружок" },
                                          { id: "t3", name: "Робототехника", short: "Робо" }];

/** Школа звонка, когда школа не выбрана («Все школы»): где у меня урок сейчас, иначе следующий сегодня, иначе
 *  последний сегодня. null — своих уроков сегодня нет (звонка нет). classes — классы (id → school_id). */
export function bellSchoolAt(schedule: ScheduleEntry[] | undefined, classes: Array<{ id: number; school_id: number }>,
                             userId: number | undefined, now: Date): number | null {
  const day = isoDate(now);
  const weekday = isoWeekday(day);
  const schoolOf = new Map((classes || []).map((c) => [c.id, c.school_id]));
  const mine = (schedule || []).filter((e) => e.user_id === userId && e.weekday === weekday
    && schoolOf.has(e.class_id) && entryShownOn(e, day))
    .sort((a, b) => clockMinutes(a.start) - clockMinutes(b.start));
  if (!mine.length) return null;
  const minutes = now.getHours() * 60 + now.getMinutes();
  const pick = mine.find((e) => clockMinutes(e.start) <= minutes && minutes < clockMinutes(e.end))
    || mine.find((e) => clockMinutes(e.start) > minutes) || mine[mine.length - 1];
  return schoolOf.get(pick.class_id) ?? null;
}

/** Школа звонка: выбранная; во «Всех школах» — школа своего урока сегодня (bellSchoolAt). */
export function bellSchool(state: PanelState, schoolId: number | null, now: Date): School | null {
  if (!allSchools(state, schoolId)) return state.schools.find((s) => s.id === schoolId) || null;
  const id = bellSchoolAt(state.schedule, scopeClasses(state, null), state.me?.id, now);
  return state.schools.find((s) => s.id === id) || null;
}

/** Свои занятия на сегодня в этой школе. */
export function myEntriesOn(state: PanelState, schoolId: number, day: string): ScheduleEntry[] {
  const ids = new Set(sortedClasses(state.classes, schoolId).map((c) => c.id));
  const weekday = isoWeekday(day);
  return (state.schedule || []).filter((e) => e.user_id === state.me?.id && ids.has(e.class_id)
    && e.weekday === weekday && entryShownOn(e, day));
}

/** Уроки школы по звонкам и свои занятия в другое время (без наложений по старшинству). */
export function bellSlots(school: School, mine: ScheduleEntry[]): Slot[] {
  const busy = new Set(mine.map((e) => e.lesson).filter(Boolean));
  const rank = (row: { lesson: number; set: string }) => (busy.has(row.lesson) ? 0 : row.set ? 2 : 1);
  const slots: Slot[] = [];
  for (const row of bellRows(school).sort((a, b) => rank(a) - rank(b) || clockMinutes(a.start) - clockMinutes(b.start))) {
    if (slots.some((s) => overlaps(s, row))) continue;
    slots.push({ start: row.start, end: row.end, n: row.n, set: row.set, lesson: row.lesson });
  }
  for (const e of mine.slice().sort((a, b) => clockMinutes(a.start) - clockMinutes(b.start))) {
    if (e.lesson || slots.some((s) => overlaps(s, e))) continue;
    slots.push({ start: e.start, end: e.end, n: null });
  }
  return slots.sort((a, b) => clockMinutes(a.start) - clockMinutes(b.start));
}

/** «5-А · Робототехника, каб. 12» — свои классы на этом уроке. */
function ownText(state: PanelState, entries: ScheduleEntry[]): string {
  const names = combinedName(entries.map((e) => state.classes.find((c) => c.id === e.class_id)?.name || "").filter(Boolean));
  const room = lessonRoom(entries, state.classes);
  const tags = state.lesson_tags?.length ? state.lesson_tags : LESSON_TAGS_DEFAULT;
  const tag = tags.find((t) => t.id === entries[0]?.tag)?.name || "";
  return names + (tag ? ` · ${tag}` : "") + (room ? `, каб. ${room}` : "");
}

const slotName = (slot: Slot) => (slot.n ? `${slot.n}-й урок${slot.set ? ` · ${slot.set}` : ""}` : "урок");
const slotUntil = (slot: Slot) => (slot.n ? `до ${slot.n}-го урока` : "до урока");

export interface BellView {
  key: string;
  kind: string;
  title: string;
  cap?: string;
  meta: string[];
  left: number;
  done: number | null;
}

/** Что показать в звонке сейчас; null — виджета нет (выходной, у школы нет уроков). */
export function bellView(state: PanelState, school: School | null, now: Date = new Date()): BellView | null {
  if (!school) return null;
  const day = isoDate(now);
  const mine = myEntriesOn(state, school.id, day);
  if (isoWeekday(day) > (school.days || 5) && !mine.length) return null;
  const slots = bellSlots(school, mine);
  const moment = bellMoment(slots, daySeconds(now));
  if (moment.kind === "none") return null;
  const own = (slot: Slot) => mine.filter((e) => overlaps(e, slot));
  const ownFrom = (i: number) => slots.slice(i).find((s) => own(s).length);
  const slot = slots[moment.i];
  const view: BellView = {
    key: `${school.id}|${day}|${moment.kind}|${moment.i}`, kind: moment.kind, title: "", meta: [],
    left: moment.left, done: moment.total ? 1 - moment.left / moment.total : null,
  };
  if (moment.kind === "lesson") {
    view.title = `Идёт ${slotName(slot)}`;
    view.cap = "до конца урока";
    view.meta.push(`${slot.start}–${slot.end}`);
    const next = ownFrom(moment.i + 1);
    if (own(slot).length) view.meta.push(`у вас ${ownText(state, own(slot))}`);
    else if (next) view.meta.push(`у вас окно, дальше ${slotName(next)} в ${next.start} — ${ownText(state, own(next))}`);
  } else if (moment.kind === "after") {
    view.title = "Уроки на сегодня закончились";
    view.meta.push(`последний урок — до ${slots[slots.length - 1].end}`);
  } else {
    // Перемена или утро до уроков: считаем до следующего урока
    view.title = moment.kind === "break" ? "Перемена" : "До начала уроков";
    view.cap = slotUntil(slot);
    view.meta.push(`${slotName(slot)} в ${slot.start}`);
    const next = ownFrom(moment.i);
    if (next === slot) view.meta.push(`у вас ${ownText(state, own(slot))}`);
    else if (next) {
      view.meta.push(`${moment.kind === "before" ? "ваш первый" : "ваш следующий"} — ${slotName(next)} в ${next.start}, ${ownText(state, own(next))}`);
    }
  }
  return view;
}
