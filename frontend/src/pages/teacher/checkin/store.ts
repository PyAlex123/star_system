/* «Отметки преподавателей» (#checkin, только администратор): вкладка, день и месяц, фильтр школы, выбранные уроки
   очереди, окна. Данные раздела — в отдельной базе отметок, поэтому раздел грузит их сам (/api/checkin/…), а не из
   /api/state. Заменяет состояние и загрузку static/js/checkin-page.js (строки 29–46, 141–183, 340–345, 425–428,
   498–506, 516–560, 562–571, 640–680, 697–701, 748–751, 755–758, 774–781, 851–869, 871–906, 922–945, 990–1002). */
import { create } from "zustand";
import { plural } from "../../../shared/lib/words";
import { toast } from "../../../shared/ui/Toast";
import { confirmAction } from "../shell/dialogs";
import { api, stateNow } from "../data/api";
import {
  CK_TABS, type AuditItem, type CheckinAction, type CheckinException, type CheckinLesson, type CheckinTab, shiftMonth,
} from "../lib/checkin";
import { shiftDay } from "../lib/time";
import { useBadges } from "../shell/badges";
import { currentPerms, schoolOf, selectSchool, switchPage, useNav } from "../shell/nav";
import { openSchoolLocation } from "../map/LocationModal";
import { loadOverview } from "../overview/store";

/* ── Ответы сервера ── */

export interface CheckinOverview {
  bot: { enabled: boolean; username?: string | null };
  chat_connected: boolean;
  today: string;
  now: string;
  counts: { queue: number; today: number; tracked: number };
  readiness: {
    schools_without_coords: Array<{ id: number; name: string }>;
    tracked_without_telegram: Array<{ id: number; name: string }>;
    tracked_without_lessons?: Array<{ id: number; name: string }>;
    blocked_bot?: Array<{ id: number; name: string }>;
    entries_without_tracked_teacher: Array<{ class: string; weekday: number; start: string }>;
  };
}

export interface DayData { date: string; today: string; lessons: CheckinLesson[] }

export interface FeedLesson { start: string; end: string; class: string; status_label: string; flag_labels: string[] }
export interface FeedItem {
  kind: string;
  id: number;
  teacher: string;
  at: string;
  status: string;
  status_label: string;
  lat?: number | null;
  lon?: number;
  accuracy_m?: number | null;
  geo?: string | null;
  distance_m?: number | null;
  school?: { id: number; name: string; lat?: number | null; lon?: number | null; radius_m?: number | null } | null;
  nearest?: { name: string; distance_m: number } | null;
  video?: boolean;
  report_chat_id?: number | string | null;
  report_message_id?: number | null;
  lessons: FeedLesson[];
  // Фото кабинета (kind = "closing")
  until?: string;
  deadline?: string;
  photos?: number;
}
export interface FeedData { date: string; today: string; items: FeedItem[] }

export interface ReportRow {
  name: string; pending: number; confirmed: number; planned: number; late: number; late_minutes: number;
  rejected: number; hours: number; rate?: number | null; amount?: number | null;
}
export interface Report {
  month: string;
  totals: { lessons: number; confirmed: number; late: number; pending: number; hours: number; amount: number | null };
  teachers: ReportRow[];
  schools: Array<{ name: string; hours: number; lessons: number; teachers: Array<{ name: string; hours: number }> }>;
}

export interface SettingsField { key: string; type: string; label: string; description: string; min?: number; max?: number }
export interface SettingsView { fields: SettingsField[]; values: Record<string, number | boolean | string> }

export interface CheckinTeacher { id: number; name: string; checkin_tracked?: boolean }

/** Что показано под вкладками: последняя загрузка (seq — новая разметка, как прежний innerHTML). */
export type CheckinView =
  | { tab: "today"; seq: number; data: DayData }
  | { tab: "feed"; seq: number; data: FeedData }
  | { tab: "queue"; seq: number; lessons: CheckinLesson[] }
  | { tab: "sheet"; seq: number }
  | { tab: "report"; seq: number; report: Report }
  | { tab: "calendar"; seq: number; items: CheckinException[] }
  | { tab: "audit"; seq: number }
  | { tab: "settings"; seq: number; settings: SettingsView }
  | { tab: "error"; seq: number; message: string };

interface CheckinStore {
  tab: CheckinTab;
  /** ГГГГ-ММ-ДД; null — сегодня по часам школ. */
  day: string | null;
  /** ГГГГ-ММ; null — текущий. */
  month: string | null;
  /** Фильтр «Сегодня» и «Ленты» по школе ("" — все). */
  school: string;
  overview: CheckinOverview | null;
  teachers: CheckinTeacher[] | null;
  queue: CheckinLesson[];
  picked: number[];
  audit: AuditItem[];
  auditMore: boolean;
  /** «Сегодня»: раскрытые строки учителей (user_id:school_id). */
  openGroups: string[];
  view: CheckinView | null;
  /** Окно урока: номер и данные (seq — заново нарисовать карту). */
  lessonId: number | null;
  lesson: { seq: number; data: CheckinLesson } | null;
  lessonOpen: boolean;
  decision: { ids: number[]; action: CheckinAction } | null;
  exceptionOpen: boolean;
  oneOffOpen: boolean;
}

export const useCheckin = create<CheckinStore>(() => ({
  tab: "today", day: null, month: null, school: "", overview: null, teachers: null, queue: [], picked: [],
  audit: [], auditMore: false, openGroups: [], view: null,
  lessonId: null, lesson: null, lessonOpen: false, decision: null, exceptionOpen: false, oneOffOpen: false,
}));

const set = useCheckin.setState;
const get = useCheckin.getState;
let ticket = 0;
let seq = 0;

/** Сводка раздела и число «ждут решения» в меню и на вкладке «Очередь». */
export async function refreshCheckinOverview() {
  if (!currentPerms().checkin) return;
  let overview: CheckinOverview;
  try {
    overview = await api<CheckinOverview>("/api/checkin/overview");
  } catch {
    return;
  }
  set({ overview });
  useBadges.setState({ checkin: overview.counts.queue });
}

const LOADERS: Record<CheckinTab, () => Promise<Omit<CheckinView, "seq">>> = {
  async today() {
    const { day } = get();
    const data = await api<DayData>(`/api/checkin/day${day ? `?date=${day}` : ""}`);
    const schools = new Set(data.lessons.map((l) => String(l.school_id)));
    set({ day: data.date, ...(get().school && !schools.has(get().school) ? { school: "" } : {}) });
    return { tab: "today", data };
  },
  async feed() {
    const { day } = get();
    const data = await api<FeedData>(`/api/checkin/feed${day ? `?date=${day}` : ""}`);
    const schools = new Set(data.items.filter((i) => i.school).map((i) => String(i.school!.id)));
    set({ day: data.date, ...(get().school && !schools.has(get().school) ? { school: "" } : {}) });
    return { tab: "feed", data };
  },
  async queue() {
    const lessons = (await api<{ lessons: CheckinLesson[] }>("/api/checkin/queue")).lessons;
    const ids = new Set(lessons.map((l) => l.id));
    set({ queue: lessons, picked: get().picked.filter((id) => ids.has(id)) });
    return { tab: "queue", lessons };
  },
  /** Табель за месяц: данные — у блоков бывшего «Обзора» (overview/store). */
  async sheet() {
    await loadOverview();
    return { tab: "sheet" };
  },
  async report() {
    const { month } = get();
    const report = await api<Report>(`/api/checkin/report${month ? `?month=${month}` : ""}`);
    set({ month: report.month });
    return { tab: "report", report };
  },
  async calendar() {
    const items = (await api<{ exceptions: CheckinException[] }>("/api/checkin/exceptions")).exceptions;
    return { tab: "calendar", items };
  },
  async audit() {
    const items = (await api<{ items: AuditItem[] }>("/api/checkin/audit?limit=50")).items;
    set({ audit: items, auditMore: items.length === 50 });
    return { tab: "audit" };
  },
  async settings() {
    const settings = await api<SettingsView>("/api/checkin/settings");
    return { tab: "settings", settings };
  },
};

/** Перечитать сводку и открытую вкладку (loadCheckin). Ответ устаревшего запроса не рисуется. */
export async function loadCheckin() {
  if (!currentPerms().checkin) return;
  const my = ++ticket;
  const { tab } = get();
  try {
    await refreshCheckinOverview();
    const view = await LOADERS[tab]();
    if (my !== ticket) return;
    set({ view: { ...view, seq: ++seq } as CheckinView });
  } catch (error) {
    if (my !== ticket) return;
    set({ view: { tab: "error", seq: ++seq, message: (error as Error).message } });
  }
}

export function setCheckinTab(tab: string) {
  set({ tab: (CK_TABS as readonly string[]).includes(tab) ? tab as CheckinTab : "today" });
  void loadCheckin();
}

export function shiftCheckinDay(step: number) {
  const { day } = get();
  set({ day: step === 0 || !day ? null : shiftDay(day, step) });
  void loadCheckin();
}

export function shiftCheckinMonth(step: number) {
  const { month } = get();
  set({ month: step === 0 || !month ? null : shiftMonth(month, step) });
  void loadCheckin();
}

export function pickCheckinSchool(value: string) {
  set({ school: value });
  void loadCheckin();
}

export function toggleCheckinGroup(key: string) {
  const open = get().openGroups;
  set({ openGroups: open.includes(key) ? open.filter((k) => k !== key) : [...open, key] });
  void loadCheckin();
}

export function toggleCheckinPick(id: number, on: boolean) {
  const picked = get().picked.filter((p) => p !== id);
  set({ picked: on ? [...picked, id] : picked });
}

export function pickAllCheckin(on: boolean) {
  set({ picked: on ? get().queue.map((l) => l.id!) : [] });
}

/** «Показать ещё» в журнале правок. */
export async function moreCheckinAudit() {
  const { audit } = get();
  const last = audit[audit.length - 1];
  try {
    const items = (await api<{ items: AuditItem[] }>(`/api/checkin/audit?limit=50&before_id=${last.id}`)).items;
    set({ audit: get().audit.concat(items), auditMore: items.length === 50 });
  } catch (error) {
    toast((error as Error).message, "error");
  }
}

/* ── Окна ── */

/** Окно урока (и обновление открытого после решения). */
export async function openCheckinLesson(id: number) {
  set({ lessonId: id });
  try {
    const data = await api<CheckinLesson>(`/api/checkin/lessons/${id}`);
    set({ lesson: { seq: ++seq, data }, lessonOpen: true });
  } catch (error) {
    toast((error as Error).message, "error");
  }
}

export function closeCheckinLesson() { set({ lessonOpen: false }); }

export function openCheckinDecide(ids: number[], action: CheckinAction) {
  if (!ids.length) return;
  set({ decision: { ids, action } });
}

export function closeCheckinDecide() { set({ decision: null }); }

/** Решение с причиной: засчитать, не засчитывать, отменить, вернуть, часы вручную. */
export async function submitCheckinDecision(reason: string, hoursText: string) {
  const { decision } = get();
  if (!decision) return;
  if (!reason) { toast("Укажите причину — она попадёт в журнал правок", "error"); return; }
  const { ids, action } = decision;
  try {
    if (action === "hours") {
      const raw = hoursText.trim().replace(",", ".");
      const hours = raw === "" ? null : Number(raw);
      if (hours !== null && !(hours >= 0 && hours <= 12 && Math.round(hours * 4) === hours * 4)) {
        toast("Часы — от 0 до 12, шагом в четверть часа", "error");
        return;
      }
      await api(`/api/checkin/lessons/${ids[0]}`, { method: "PATCH", json: { hours, reason } });
    } else {
      await api("/api/checkin/lessons/decide", { method: "POST", json: { lesson_ids: ids, action, reason } });
    }
    set({ decision: null, picked: get().picked.filter((id) => !ids.includes(id)) });
    toast(ids.length > 1 ? `Готово: ${ids.length} ${plural(ids.length, "урок", "урока", "уроков")}` : "Сохранено", "success");
    const { lessonOpen, lessonId } = get();
    if (lessonOpen && lessonId !== null && ids.includes(lessonId)) await openCheckinLesson(lessonId);
    await loadCheckin();
  } catch (error) {
    toast((error as Error).message, "error");
  }
}

/** Преподаватели для окон календаря и разового урока — один раз за открытие панели. */
async function checkinTeachers(): Promise<CheckinTeacher[]> {
  const { teachers } = get();
  if (teachers) return teachers;
  const list = (await api<{ teachers: CheckinTeacher[] }>("/api/checkin/teachers")).teachers;
  set({ teachers: list });
  return list;
}

export async function openCheckinException() {
  try {
    await checkinTeachers();
  } catch (error) {
    toast((error as Error).message, "error");
    return;
  }
  set({ exceptionOpen: true });
}

export function closeCheckinException() { set({ exceptionOpen: false }); }

export async function openCheckinOneOff() {
  let teachers: CheckinTeacher[];
  try {
    teachers = await checkinTeachers();
  } catch (error) {
    toast((error as Error).message, "error");
    return;
  }
  if (!teachers.some((u) => u.checkin_tracked)) {
    toast("Пока никто не отмечается — включите сотруднику «Отмечается в боте»", "error");
    return;
  }
  set({ oneOffOpen: true });
}

export function closeCheckinOneOff() { set({ oneOffOpen: false }); }

export interface ExceptionBody {
  kind: string; date_from: string; date_to: string | null; school_id: number | null; reason: string; scope: string;
  user_id: number | null; entry_id: number | null; substitute_user_id: number | null;
}

/** Праздник, отмена или замена в календарь. true — сохранено. */
export async function saveCheckinException(body: ExceptionBody): Promise<boolean> {
  if (!body.date_from) { toast("Укажите дату", "error"); return false; }
  if (!body.reason) { toast("Укажите причину — она попадёт в журнал правок", "error"); return false; }
  try {
    await api("/api/checkin/exceptions", { method: "POST", json: body });
    set({ exceptionOpen: false });
    toast("Добавлено в календарь", "success");
    await loadCheckin();
    return true;
  } catch (error) {
    toast((error as Error).message, "error");
    return false;
  }
}

export function removeCheckinException(id: number) {
  confirmAction("Убрать из календаря?", "Уроки на эти даты вернутся по расписанию (кроме уже начавшихся).", async () => {
    await api(`/api/checkin/exceptions/${id}`, { method: "DELETE" });
    toast("Убрано", "success");
    await loadCheckin();
  }, "Убрать");
}

export interface OneOffBody { user_id: number; class_id: number; date: string; start: string; end: string; room: string; reason: string }

/** Разовый урок: после него — «Сегодня» на его дату. */
export async function saveCheckinOneOff(body: OneOffBody) {
  if (!body.class_id) { toast("Выберите класс", "error"); return; }
  if (!body.date || !body.start || !body.end || body.end <= body.start) { toast("Проверьте дату и время урока", "error"); return; }
  if (!body.reason) { toast("Укажите причину — она попадёт в журнал правок", "error"); return; }
  try {
    await api("/api/checkin/lessons", { method: "POST", json: body });
    set({ oneOffOpen: false });
    toast("Урок добавлен", "success");
    set({ day: body.date, ...(get().tab !== "today" ? { tab: "today" as const } : {}) });
    await loadCheckin();
  } catch (error) {
    toast((error as Error).message, "error");
  }
}

/** Правила отметок: значения полей формы по data-key. */
export async function saveCheckinSettings(values: Record<string, number | boolean | string>) {
  try {
    await api("/api/checkin/settings", { method: "PUT", json: { values } });
    toast("Настройки сохранены", "success");
    await loadCheckin();
  } catch (error) {
    toast((error as Error).message, "error");
  }
}

/** «Место на карте» из «Что мешает отметкам»: школа становится выбранной, окно точки школы. */
export function openCheckinSchoolLocation(id: number) {
  if (schoolOf(stateNow(), id) && useNav.getState().school !== id) selectSchool(id);
  openSchoolLocation(id);
}

/** Адрес #checkin-lesson-12 — кнопка «Открыть в панели» из группы «Отметки». */
export function openCheckinFromHash() {
  const match = window.location.hash.match(/^#checkin(?:-lesson-(\d+))?$/);
  if (!match || !currentPerms().checkin) return;
  if (useNav.getState().page !== "checkin") switchPage("checkin");
  if (match[1]) void openCheckinLesson(parseInt(match[1], 10));
}

/** Открыть раздел на вкладке — с «Главной» (очередь, табель), из окна дня табеля и карточки школы (настройки).
 *  day — день «Сегодня». */
export function showCheckin(tab: CheckinTab, day?: string) {
  set({ tab, ...(day ? { day } : {}) });
  if (useNav.getState().page !== "checkin") switchPage("checkin");
  else void loadCheckin();
}

/** Сбросить (тесты). */
export function resetCheckin() {
  set(useCheckin.getInitialState(), true);
  ticket = 0;
}
