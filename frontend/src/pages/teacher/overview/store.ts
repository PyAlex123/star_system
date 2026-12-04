/* «Обзор» (только администратор): выбранный месяц табеля, уроки отчёта «Отметок» по месяцам, нагрузка в неделю,
   каникулы, правила счёта часов, окна «Каникулы» и «Передать / Убрать». Заменяет данные и загрузку
   static/js/overview.js (строки 147–215, 427–575). */
import { create } from "zustand";
import { toast } from "../../../shared/ui/Toast";
import { api, stateNow } from "../data/api";
import type { PanelState } from "../data/types";
import { shiftMonth } from "../lib/checkin";
import { dotted, isoDate } from "../lib/time";
import { refreshCheckinBadge } from "../shell/badges";
import { useDialogs } from "../shell/dialogs";
import { currentPerms } from "../shell/nav";
import { loadPresence } from "../users/presence";
import { monthDays, timesheet, type Holiday, type ReportLesson, type SheetLesson, type Timesheet } from "./logic";

/** Нагрузка в учебную неделю по расписанию (отчёт «Отметок»): человек и его школы. */
export interface WeeklyRow { user_id: number; hours: number; schools: Array<{ school_id: number; hours: number }> }

export type SheetActionKind = "transfer" | "void";

interface OverviewStore {
  /** ГГГГ-ММ; null — текущий месяц. */
  month: string | null;
  reports: Record<string, ReportLesson[]>;
  weekly: Record<string, WeeklyRow[]>;
  holidays: Record<string, Holiday[]>;
  /** Настройка «Отметок» «Урок считается за час». */
  asHour: boolean;
  /** «Часы по отметкам — с даты»: раньше — по расписанию. */
  since: string;
  loadedAt: number;
  holidayOpen: boolean;
  /** Окно «Передать» / «Убрать»: урок дня табеля и чей он. */
  action: { kind: SheetActionKind; lesson: SheetLesson; name: string } | null;
}

export const useOverview = create<OverviewStore>(() => ({
  month: null, reports: {}, weekly: {}, holidays: {}, asHour: true, since: "", loadedAt: 0, holidayOpen: false, action: null,
}));

const set = useOverview.setState;
const get = useOverview.getState;

export function ovToday(): string { return isoDate(new Date()); }
export function ovThisMonth(): string { return ovToday().slice(0, 7); }
export function ovMonth(): string { return get().month || ovThisMonth(); }

async function loadOverviewReport(month: string) {
  const last = monthDays(month).slice(-1)[0].iso;
  const [report, calendar] = await Promise.all([
    api<{ lessons?: ReportLesson[]; weekly?: WeeklyRow[] }>(`/api/checkin/report?month=${month}`).catch(() => null),
    api<{ exceptions?: Holiday[] }>(`/api/checkin/exceptions?date_from=${month}-01&date_to=${last}`).catch(() => null),
  ]);
  const { reports, weekly, holidays } = get();
  set({
    reports: { ...reports, [month]: report ? report.lessons || [] : reports[month] || [] },
    ...(report ? { weekly: { ...weekly, [month]: report.weekly || [] } } : {}),
    ...(calendar ? { holidays: { ...holidays, [month]: (calendar.exceptions || []).filter((e) => e.kind === "holiday") } } : {}),
  });
}

/** Кто где сейчас, отчёт за месяц, очередь «Отметок» и правила счёта — при заходе и раз в две минуты. */
export async function loadOverview() {
  if (!currentPerms().admin) return;
  set({ loadedAt: Date.now() });
  const month = ovMonth();
  const jobs: Array<Promise<unknown>> = [loadPresence(), loadOverviewReport(ovThisMonth()), refreshCheckinBadge()];
  if (month !== ovThisMonth()) jobs.push(loadOverviewReport(month));
  jobs.push(api<{ values?: Record<string, unknown> }>("/api/checkin/settings").then((data) => {
    set({ asHour: data.values?.lesson_as_hour !== false, since: String(data.values?.checkin_since || "") });
  }).catch(() => {}));
  await Promise.all(jobs);
}

export async function shiftOverviewMonth(step: number) {
  let month: string | null = step ? shiftMonth(ovMonth(), step) : null;
  if (month === ovThisMonth()) month = null;
  set({ month });
  const shown = ovMonth();
  if (!get().reports[shown]) await loadOverviewReport(shown);
}

/** Табель месяца из снимка панели и отчёта «Отметок». */
export function buildSheet(state: PanelState | undefined, reports: Record<string, ReportLesson[]>, asHour: boolean,
                           month: string): Timesheet {
  return timesheet({ lessons: reports[month] || [], schools: state?.schools || [], users: state?.users || [],
                     month, today: ovToday(), asHour });
}

export function overviewSheet(month: string): Timesheet {
  return buildSheet(stateNow(), get().reports, get().asHour, month);
}

/** Нагрузка в учебную неделю по расписанию: человек целиком или одна школа. */
export function ovWeekHours(weekly: WeeklyRow[] | undefined, userId: number, schoolId: number | null = null): number {
  const row = (weekly || []).find((w) => w.user_id === userId);
  if (!row) return 0;
  return schoolId === null ? row.hours : row.schools.find((s) => s.school_id === schoolId)?.hours || 0;
}

/* ── Каникулы и праздники (календарь «Отметок», kind = holiday) ── */

export function openSheetHoliday() { set({ holidayOpen: true }); }
export function closeSheetHoliday() { set({ holidayOpen: false }); }

async function refreshSheetMonth() {
  const month = ovMonth();
  await loadOverviewReport(month);
  if (month !== ovThisMonth()) await loadOverviewReport(ovThisMonth());
}

export interface HolidayBody { from: string; to: string; reason: string; school: string; scope: string }

/** true — добавлено (поля дат очистить). */
export async function saveSheetHoliday(body: HolidayBody): Promise<boolean> {
  const to = body.to || body.from;
  const reason = body.reason.trim() || "Каникулы";
  if (!body.from) { toast("Укажите, с какого дня каникулы", "error"); return false; }
  if (to < body.from) { toast("«По» не может быть раньше «с»", "error"); return false; }
  try {
    await api("/api/checkin/exceptions", {
      method: "POST",
      json: { kind: "holiday", date_from: body.from, date_to: to, school_id: body.school ? parseInt(body.school, 10) : null,
              reason, scope: body.scope },
    });
    await refreshSheetMonth();
    toast(`${reason}: ${dotted(body.from)}${to !== body.from ? `–${dotted(to)}` : ""} — часы не считаются`, "success");
    return true;
  } catch (error) {
    toast((error as Error).message, "error");
    return false;
  }
}

export async function deleteSheetHoliday(id: number) {
  try {
    await api(`/api/checkin/exceptions/${id}`, { method: "DELETE" });
    await refreshSheetMonth();
    toast("Каникулы убраны — часы в эти дни снова считаются", "success");
  } catch (error) {
    toast((error as Error).message, "error");
  }
}

/* ── «Передать» и «Убрать» урок из окна дня ── */

export function openSheetAction(kind: SheetActionKind, lesson: SheetLesson, name: string) {
  useDialogs.setState({ info: null });
  set({ action: { kind, lesson, name } });
}
export function closeSheetAction() { set({ action: null }); }

/** Учителя, кому можно передать урок: с должностью «учитель», без администратора. */
export function sheetTeachers(exceptId: number) {
  return (stateNow()?.users || []).filter((u) => u.role !== "superadmin" && u.id !== exceptId
    && Object.values(u.posts || {}).some((posts) => posts.includes("teacher")))
    .sort((a, b) => String(a.name).localeCompare(String(b.name), "ru"));
}

export async function saveSheetAction(reasonText: string, teacher: string) {
  const action = get().action;
  if (!action) return;
  const { kind, lesson } = action;
  const reason = reasonText.trim();
  if (!reason) { toast("Укажите причину — она попадёт в историю правок", "error"); return; }
  const json: Record<string, unknown> = lesson.id
    ? { lesson_id: lesson.id, reason } : { entry_ids: lesson.entry_ids, date: lesson.date, reason };
  if (kind === "transfer") {
    json.user_id = parseInt(teacher, 10);
    if (!json.user_id) { toast("Выберите учителя", "error"); return; }
  }
  try {
    await api(`/api/checkin/timesheet/${kind}`, { method: "POST", json });
    set({ action: null });
    const month = lesson.date.slice(0, 7);
    await loadOverviewReport(month);
    if (month !== ovThisMonth()) await loadOverviewReport(ovThisMonth());
    const name = sheetTeachers(lesson.user_id).find((u) => String(u.id) === teacher)?.name || "";
    toast(kind === "transfer" ? `Урок передан: ${name}` : "Урок убран из табеля", "success");
  } catch (error) {
    toast((error as Error).message, "error");
  }
}

/** Сбросить (тесты). */
export function resetOverview() { set(useOverview.getInitialState(), true); }
