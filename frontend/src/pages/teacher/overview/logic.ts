/* «Обзор»: табель за месяц — чистые функции. Заменяет OV_WEEKDAYS, OV_IN_MONTH, monthDays, ovNum, ovBlank, ovSum, ovAll,
   ovCellKind, timesheet, ovMonthHours, holidayTitle, holidayFor, ovCellTitle из static/js/overview.js
   (строки 13–145, 166–184, 317–324). */
import { formatDay } from "../../../shared/lib/dates";
import type { School, Staff } from "../data/types";
import { isoWeekday } from "../lib/time";

export const OV_WEEKDAYS = ["пн", "вт", "ср", "чт", "пт", "сб", "вс"];
export const OV_IN_MONTH = ["январе", "феврале", "марте", "апреле", "мае", "июне", "июле", "августе",
  "сентябре", "октябре", "ноябре", "декабре"];
const OV_KINDS = ["done", "ahead", "bad", "soft"] as const;
export const OV_SCOPES: Record<string, string> = { school: "школьные классы", kindergarten: "детские сады и группы" };

export interface MonthDay { iso: string; d: number; wd: number }

/** Дни месяца «ГГГГ-ММ»: [{iso, d, wd}] (wd: 1 — пн … 7 — вс). */
export function monthDays(month: string): MonthDay[] {
  const [y, m] = month.split("-").map(Number);
  const count = new Date(y, m, 0).getDate();
  return Array.from({ length: count }, (_, i) => {
    const iso = `${month}-${String(i + 1).padStart(2, "0")}`;
    return { iso, d: i + 1, wd: isoWeekday(iso) };
  });
}

/** Число в клетке: целое или с запятой — «5», «3,75». */
export function ovNum(value: number | null | undefined): string {
  return String(Math.round(Number(value || 0) * 100) / 100).replace(".", ",");
}

export interface Hours { done: number; ahead: number; bad: number; soft: number }

/** Урок в клетке табеля: что нужно для «Передать» и «Убрать» и для окна дня. */
export interface SheetLesson {
  id: number | null; entry_ids: number[]; date: string; source: string; user_id: number;
  start: string; end: string; school: string; cls: string; state: string; label: string; sub: string;
  kind: keyof Hours; hours: number;
}

export interface Cell extends Hours { lessons: SheetLesson[] }

function ovBlank(count: number): Cell[] {
  return Array.from({ length: count }, () => ({ done: 0, ahead: 0, bad: 0, soft: 0, lessons: [] }));
}

function ovSum(cells: Hours[]): Hours {
  const total = { done: 0, ahead: 0, bad: 0, soft: 0 };
  for (const cell of cells) for (const kind of OV_KINDS) total[kind] += cell[kind];
  return total;
}

export function ovAll(cell: Hours): number { return cell.done + cell.ahead + cell.bad + cell.soft; }

/** Чем закрашена клетка: bad — есть урок без отметки, отклонённый или на проверке; done — засчитано;
 *  ahead — впереди по плану; soft — по расписанию (без отметок в боте). */
export function ovCellKind(cell: Hours): string {
  if (cell.bad > 0) return "bad";
  if (cell.done > 0) return "done";
  if (cell.ahead > 0) return "ahead";
  return cell.soft > 0 ? "soft" : "";
}

/** Урок отчёта «Отметок» за месяц (сервер, service.month_report). */
export interface ReportLesson {
  id?: number | null; date: string; user_id: number | null; school_id: number; school: string; class: string;
  start: string; end: string; state: string; hours?: number | null; hours_override?: number | null;
  duration_minutes?: number; teacher?: string; original_teacher?: string; source?: string; entry_ids?: number[];
  status_label?: string;
}

export interface SheetDay extends MonthDay { today: boolean; hol?: string }
export interface SchoolRow { school_id: number; name: string; cells: Cell[]; total: Hours }
export interface SheetRow {
  user_id: number; name: string; tracked: boolean; cells: Cell[]; total: Hours;
  schools: SchoolRow[]; subs: { cells: Cell[]; total: Hours } | null;
}
export interface Timesheet { month: string; days: SheetDay[]; rows: SheetRow[]; totals: Cell[]; grand: Hours }

/** Табель за месяц. lessons — уроки отчёта «Отметок»: и из бота, и по расписанию (source = "schedule").
 *  Засчитанные — их часы, остальные — сколько ожидается: asHour — урок = час, иначе по длительности.
 *  Строки школ — каждая школа, где человек учитель (даже без часов). Замена (original_teacher) — отдельной строкой.
 *  Дни после today пустые: в табеле — только то, что уже было, и сегодняшний день. */
export function timesheet({ lessons, schools, users, month, today, asHour = true }: {
  lessons: ReportLesson[]; schools: Array<Pick<School, "id" | "name">>; users: Staff[]; month: string; today: string;
  asHour?: boolean;
}): Timesheet {
  const days = monthDays(month).map((day) => ({ ...day, today: day.iso === today }));
  const at = new Map(days.map((day, i) => [day.iso, i]));
  const schoolName = new Map((schools || []).map((s) => [s.id, s.name]));
  const userOf = new Map((users || []).map((u) => [u.id, u]));
  type Draft = Omit<SheetRow, "total" | "schools" | "subs"> & {
    schools: Map<number, Omit<SchoolRow, "total">>; subs: { cells: Cell[] } | null;
  };
  const rows = new Map<number, Draft>();

  const rowOf = (id: number, name?: string): Draft => {
    if (!rows.has(id)) {
      const user = userOf.get(id);
      const row: Draft = { user_id: id, name: user?.name || name || "", tracked: Boolean(user?.checkin_tracked),
                           cells: ovBlank(days.length), schools: new Map(), subs: null };
      // Все школы, где человек учитель — строкой, даже без уроков
      for (const [sid, posts] of Object.entries(user?.posts || {})) {
        const schoolId = Number(sid);
        if (posts.includes("teacher") && schoolName.has(schoolId)) {
          row.schools.set(schoolId, { school_id: schoolId, name: schoolName.get(schoolId)!, cells: ovBlank(days.length) });
        }
      }
      rows.set(id, row);
    }
    return rows.get(id)!;
  };
  const put = (row: Draft, i: number, kind: keyof Hours, hours: number, info: Omit<SheetLesson, "kind" | "hours">,
               schoolId: number, school: string, sub: boolean) => {
    row.cells[i][kind] += hours;
    row.cells[i].lessons.push({ ...info, kind, hours });
    if (sub) {
      row.subs = row.subs || { cells: ovBlank(days.length) };
      row.subs.cells[i][kind] += hours;
      return;
    }
    if (!row.schools.has(schoolId)) row.schools.set(schoolId, { school_id: schoolId, name: school, cells: ovBlank(days.length) });
    row.schools.get(schoolId)!.cells[i][kind] += hours;
  };

  for (const user of users || []) {
    const teaches = Object.values(user.posts || {}).some((posts) => posts.includes("teacher"));
    if (user.role !== "superadmin" && teaches) rowOf(user.id);
  }

  for (const lesson of lessons || []) {
    const i = at.get(lesson.date);
    if (i === undefined || lesson.user_id === null || lesson.user_id === undefined) continue;
    if (today && lesson.date > today) continue;             // будущие дни пустые: этих часов ещё нет
    const row = rowOf(lesson.user_id, lesson.teacher);
    const expected = asHour ? 1 : (lesson.duration_minutes || 0) / 60;
    const counted = Number(lesson.hours) || 0;
    let kind: keyof Hours, hours: number;
    if (counted > 0) { kind = "done"; hours = counted; }
    else if (lesson.state === "cancelled") continue;
    else if (lesson.hours_override === 0) continue;       // ручные 0 ч — урок не считается
    else if (lesson.state === "missing" || lesson.state === "review") { kind = "bad"; hours = expected; }
    else { kind = "ahead"; hours = expected; }
    put(row, i, kind, hours, { id: lesson.id ?? null, entry_ids: lesson.entry_ids || [], date: lesson.date,
                               source: lesson.source || "checkin", user_id: lesson.user_id,
                               start: lesson.start, end: lesson.end, school: lesson.school, cls: lesson.class,
                               state: lesson.state, label: lesson.status_label || "", sub: lesson.original_teacher || "" },
        lesson.school_id, lesson.school, Boolean(lesson.original_teacher));
  }

  const list: SheetRow[] = [...rows.values()].map((row) => ({
    ...row,
    total: ovSum(row.cells),
    schools: [...row.schools.values()].map((s) => ({ ...s, total: ovSum(s.cells) }))
      .sort((a, b) => a.name.localeCompare(b.name, "ru")),
    subs: row.subs ? { ...row.subs, total: ovSum(row.subs.cells) } : null,
  })).sort((a, b) => a.name.localeCompare(b.name, "ru"));

  const totals = ovBlank(days.length);
  for (const row of list) row.cells.forEach((cell, i) => { for (const kind of OV_KINDS) totals[i][kind] += cell[kind]; });
  return { month, days, rows: list, totals, grand: ovSum(totals) };
}

/** Засчитанные часы человека за месяц — строка под именем в «Сейчас на занятии». */
export function ovMonthHours(row: SheetRow | null | undefined): { hours: number; soft: boolean } {
  return { hours: row ? row.total.done : 0, soft: false };
}

/** Каникулы и праздники календаря «Отметок» (kind = holiday). */
export interface Holiday {
  id: number; kind: string; date_from: string; date_to: string; reason?: string | null; school?: string | null;
  school_id?: number | null; scope?: string | null;
}

/** Каникулы на день: «Каникулы — все школы, школьные классы», «Навруз — Genesis»; пусто — учебный день. */
export function holidayTitle(holidays: Holiday[] | undefined, iso: string): string {
  return (holidays || []).filter((h) => h.date_from <= iso && iso <= h.date_to)
    .map((h) => `${h.reason || "Каникулы"} — ${h.school || "все школы"}${OV_SCOPES[h.scope || ""] ? `, ${OV_SCOPES[h.scope || ""]}` : ""}`)
    .join("; ");
}

/** Касаются ли каникулы этого дня школы: её саму (или всех) и её вида — «школьные классы» не про детский сад. */
export function holidayFor(holidays: Holiday[] | undefined, iso: string, schoolId: number, kindergarten: boolean): boolean {
  return (holidays || []).some((h) => h.date_from <= iso && iso <= h.date_to
    && (h.school_id === null || h.school_id === undefined || h.school_id === schoolId)
    && (!h.scope || (h.scope === "kindergarten") === kindergarten));
}

/** Подсказка клетки: «16 ноября: засчитано 3 ч, впереди 1 ч». */
export function ovCellTitle(cell: Hours, day: MonthDay): string {
  const parts: string[] = [];
  if (cell.done) parts.push(`засчитано ${ovNum(cell.done)} ч`);
  if (cell.bad) parts.push(`без отметки или на проверке ${ovNum(cell.bad)} ч`);
  if (cell.ahead) parts.push(`впереди ${ovNum(cell.ahead)} ч`);
  if (cell.soft) parts.push(`по расписанию ${ovNum(cell.soft)} ч`);
  return `${formatDay(day.iso, { year: false })}: ${parts.join(", ")}`;
}
