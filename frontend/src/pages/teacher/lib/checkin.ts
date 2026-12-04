/* Отметки преподавателей: месяц, часы, состояния урока, код для бота, журнал правок, календарь, точка школы.
   Чистые помощники без разметки — их берут «Отметки», «Мой кабинет», «Главная», а дальше «Школы», «Сотрудники»
   и «Обзор». Заменяет ckStateLabel, shiftMonth, monthLabel, ckHours, tgMessageLink, ckMoney, CK_FIELD_NAMES,
   CK_STATUS_NAMES, CK_WHAT, ckValue, auditSummary, ckDayGroups, ckGroupState, formatStamp, exceptionScope,
   CK_KIND_NAMES/HINTS, CK_ACTIONS из static/js/checkin-page.js (строки 9–139, 260–280, 640–646, 760–769) и codeText,
   shortDate, entryBoundsLabel, dayBefore, tgState, staffLink, readRate (здесь parseRate), parseCoords, mapLink, formatCoords
   из static/js/checkin.js (строки 28–90, 262–283, 368–378). */
import { formatDay } from "../../../shared/lib/dates";
import { fmt } from "../../../shared/lib/words";
import { isoDate } from "./time";

const CK_STATES: Record<string, string> = {
  ok: "пришёл", late: "опоздал", missing: "нет отметки", review: "на проверке",
  now: "идёт", ahead: "впереди", cancelled: "отменён",
};
const CK_MONTHS = ["январь", "февраль", "март", "апрель", "май", "июнь", "июль", "август",
                   "сентябрь", "октябрь", "ноябрь", "декабрь"];

export function ckStateLabel(state: string): string { return CK_STATES[state] || state; }

export function shiftMonth(ym: string, step: number): string {
  const [y, m] = ym.split("-").map(Number);
  const date = new Date(y, m - 1 + step, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

export function monthLabel(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  return `${CK_MONTHS[m - 1]} ${y}`;
}

export function thisMonth(now: Date = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

/** Часы: «1,5», «2», «0,75». */
export function ckHours(value: number | null | undefined): string {
  return String(Math.round(Number(value || 0) * 100) / 100).replace(".", ",");
}

/** Код для бота «1234 5678». */
export function codeText(code: string | null | undefined): string {
  return code ? `${code.slice(0, 4)} ${code.slice(4)}` : "";
}

/* ── Раздел «Отметки» ── */

export const CK_TABS = ["today", "queue", "feed", "sheet", "report", "calendar", "audit", "settings"] as const;
export type CheckinTab = typeof CK_TABS[number];

export const CK_KIND_NAMES: Record<string, string> = { holiday: "Праздник", cancel: "Отмена", substitute: "Замена" };
export const CK_KIND_HINTS: Record<string, string> = {
  holiday: "Уроков в эти дни нет — во всех школах или в одной. Часы за них не считаются. Детский сад на школьные каникулы не уходит.",
  cancel: "Отменить занятие, все уроки преподавателя (болеет) или уроки одной школы. Выберите хотя бы что-то одно.",
  substitute: "Уроки ведёт другой преподаватель: отметится и получит часы он. Выберите, кого заменяют, и кто заменяет.",
};
export type CheckinAction = "approve" | "reject" | "cancel" | "reopen" | "hours";
export const CK_ACTIONS: Record<CheckinAction, { title: string; sub: string; button: string }> = {
  approve: { title: "Засчитать", sub: "Урок войдёт в часы.", button: "Засчитать" },
  reject: { title: "Не засчитывать", sub: "Урок не войдёт в часы.", button: "Не засчитывать" },
  cancel: { title: "Отменить урок", sub: "Урока не было и не будет — часы не считаются.", button: "Отменить урок" },
  reopen: { title: "Вернуть урок", sub: "Отменённый урок снова ждёт отметки или решения.", button: "Вернуть" },
  hours: { title: "Часы вручную", sub: "Ручные часы главнее статуса урока.", button: "Сохранить" },
};

/** Ссылка на сообщение в закрытой супергруппе: t.me/c/<номер без -100>/<сообщение>. */
export function tgMessageLink(chatId: number | string | null | undefined, messageId: number | null | undefined): string {
  const chat = String(chatId || "");
  if (!messageId || !chat.startsWith("-100")) return "";
  return `https://t.me/c/${chat.slice(4)}/${messageId}`;
}

export function ckMoney(value: number | null | undefined): string {
  return value === null || value === undefined ? "—" : `${fmt(value)} сум`;
}

/** «25 ноября, 14:07» по часам браузера — для журнала правок. */
export function formatStamp(iso: string | null | undefined): string {
  const date = new Date(iso || "");
  if (Number.isNaN(date.getTime())) return iso || "";
  return `${formatDay(isoDate(date), { year: false })}, ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

const CK_FIELD_NAMES: Record<string, string> = {
  status: "статус", hours_override: "часы", hourly_rate: "ставка", checkin_tracked: "отмечается",
  checkin_manager: "ведёт отметки", tg_id: "Telegram", tg_username: "Telegram", late_minutes: "опоздание",
  lat: "широта", lon: "долгота", radius_m: "радиус", address: "адрес", report_chat_id: "группа",
  grace_minutes: "не опоздание, мин", checkin_window_before_min: "отметка заранее, мин",
  video_note_deadline_sec: "время на кругляшок, с", review_after_min: "на проверку через, мин",
  merge_gap_min: "перерыв между уроками, мин", lesson_horizon_days: "уроки вперёд, дней",
  checkin_once_per_day: "одна отметка на день", remind_before_min: "напомнить до урока, мин",
  close_photo_enabled: "фото кабинета", close_photo_before_min: "фото кабинета — до конца урока, мин",
  close_photo_deadline_min: "фото кабинета — ждать, мин",
  notify_teacher_late: "напоминать преподавателю",
  name: "имя", phone: "телефон", posts: "должности", note: "заметка",
};
const CK_STATUS_NAMES: Record<string, string> = {
  planned: "впереди", checked_in: "отметился", late: "опоздал", no_checkin: "нет отметки",
  needs_review: "на проверке", approved: "засчитан", rejected: "не засчитан", cancelled: "отменён",
};
const CK_WHAT: Record<string, string> = {
  "lesson:approve": "засчитал урок", "lesson:reject": "не засчитал урок", "lesson:cancel": "отменил урок",
  "lesson:reopen": "вернул урок", "lesson:hours": "изменил часы урока", "lesson:create": "добавил разовый урок",
  "exception:create": "добавил в календарь", "exception:delete": "убрал из календаря",
  "settings:update": "изменил настройки", "settings:report_chat": "подключил группу «Отметки»",
  "school:location": "задал место школы", "user:update": "изменил сотрудника", "user:invite": "выдал приглашение", "user:new_code": "выдал новый код",
  "user:unbind_telegram": "отвязал Telegram", "user:telegram_bound": "привязал Telegram",
  "user:password": "выдал новый пароль", "user:photo": "убрал фото сотрудника",
};

/** Названия школ и должностей для «должности: …» в журнале правок (школы — из снимка панели). */
export interface AuditNames { school?: (id: number) => string | undefined; post?: (post: string) => string | undefined }

function ckValue(field: string, value: unknown, names: AuditNames): string {
  if (value === null || value === undefined || value === "") return "—";
  if (field === "status") return CK_STATUS_NAMES[value as string] || String(value);
  if (typeof value === "boolean") return value ? "да" : "нет";
  if (field === "hours_override") return `${ckHours(value as number)} ч`;
  if (field === "hourly_rate") return `${fmt(value as number)} сум/ч`;
  if (field === "posts") {
    const parts = Object.entries((value || {}) as Record<string, string[]>).filter(([, list]) => list && list.length)
      .map(([id, list]) => `${names.school?.(Number(id)) || "школа"}: ${list.map((p) => names.post?.(p) || p).join(", ")}`);
    return parts.join("; ") || "—";
  }
  if (field === "note") return String(value).length > 80 ? `«${String(value).slice(0, 80)}…»` : `«${value}»`;
  return String(value);
}

export interface AuditItem {
  id?: number;
  entity: string;
  entity_id?: number | null;
  action: string;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  reason?: string | null;
  user_name?: string | null;
  created_at?: string;
}

/** Запись журнала правок словами: «засчитал урок», «статус: нет отметки → засчитан». */
export function auditSummary(item: AuditItem, names: AuditNames = {}): { what: string; changes: string[] } {
  const what = CK_WHAT[`${item.entity}:${item.action}`] || `${item.entity}: ${item.action}`;
  const before = item.before || {};
  const after = item.after || {};
  if (item.entity === "exception") {
    const row = (item.after || item.before || {}) as Record<string, string>;
    const dates = row.date_from && row.date_to && row.date_from !== row.date_to
      ? `${row.date_from} — ${row.date_to}` : (row.date_from || "");
    return { what, changes: row.kind ? [`${(CK_KIND_NAMES[row.kind] || row.kind).toLowerCase()}: ${dates}`] : [] };
  }
  const changes = Object.keys(CK_FIELD_NAMES)
    .filter((field) => field in after && JSON.stringify(before[field]) !== JSON.stringify(after[field]))
    .filter((field) => !(field === "tg_username" && "tg_id" in after))
    .map((field) => [field, ckValue(field, before[field], names), ckValue(field, after[field], names)])
    .filter(([, from, to]) => from !== to)
    .map(([field, from, to]) => `${CK_FIELD_NAMES[field]}: ${from} → ${to}`);
  return { what, changes };
}

/** Фото кабинета после последнего урока блока. */
export interface CheckinClosing {
  id: number; status: string; received_at?: string | null; deadline?: string | null; photos?: number;
}

/** Урок «Отметок» (/api/checkin/day, /queue, /lessons/<id>, /staff/<id>): id = null — урок по расписанию. */
export interface CheckinLesson {
  id: number | null;
  date: string;
  start: string;
  end: string;
  school: string;
  class: string;
  status: string;
  status_label: string;
  state: string;
  user_id: number;
  teacher: string;
  original_teacher?: string;
  school_id: number;
  class_id?: number;
  room?: string;
  one_off?: boolean;
  late_minutes?: number | null;
  flag_labels?: string[];
  note?: string;
  cancel_source?: string;
  hours?: number;
  hours_override?: number | null;
  duration_minutes?: number;
  stars_given?: boolean;
  reviewed_by?: string;
  checkin?: {
    id: number; at: string; geo?: string | null; distance_m?: number | null; video?: boolean;
    lat?: number | null; lon?: number | null; accuracy_m?: number | null;
    report_chat_id?: number | string | null; report_message_id?: number | null;
    school?: MapSchool | null;
  } | null;
  closing?: CheckinClosing | null;
  history?: AuditItem[];
}

/** Школа на карте отметки: точка и радиус. */
export interface MapSchool { id?: number; name?: string; lat?: number | null; lon?: number | null; radius_m?: number | null }

/** Уроки дня — по учителю и школе: одна отметка закрывает все его уроки в школе, и показывать её
 *  у каждого урока незачем. Порядок — по первому уроку. */
export function ckDayGroups<T extends { user_id: number; school_id: number; start: string; teacher: string }>(lessons: T[]):
  Array<{ key: string; lessons: T[] }> {
  const groups = new Map<string, { key: string; lessons: T[] }>();
  for (const lesson of lessons) {
    const key = `${lesson.user_id}:${lesson.school_id}`;
    if (!groups.has(key)) groups.set(key, { key, lessons: [] });
    groups.get(key)!.lessons.push(lesson);
  }
  return [...groups.values()].sort((a, b) => a.lessons[0].start.localeCompare(b.lessons[0].start)
    || String(a.lessons[0].teacher).localeCompare(String(b.lessons[0].teacher), "ru"));
}

/** Общее состояние строки учителя: что важнее всего увидеть. Отменённые уроки не в счёт, пока есть другие. */
export function ckGroupState(lessons: Array<{ state: string }>): string {
  const live = lessons.filter((l) => l.state !== "cancelled");
  if (!live.length) return "cancelled";
  const states = new Set(live.map((l) => l.state));
  return ["missing", "review", "late", "now", "ok", "ahead"].find((s) => states.has(s)) || live[0].state;
}

/** Запись календаря: праздник, отмена, замена (/api/checkin/exceptions). */
export interface CheckinException {
  id: number; kind: string; date_from: string; date_to: string; reason: string; author?: string | null;
  school?: string | null; scope?: string | null; teacher?: string | null; entry?: string | null; substitute?: string | null;
}

/** «школа «…» · преподаватель: …» — для кого запись календаря. */
export function exceptionScope(item: CheckinException): string {
  const parts: string[] = [];
  parts.push(item.school ? `школа «${item.school}»` : item.kind === "holiday" ? "все школы" : "");
  if (item.kind === "holiday") {
    parts.push(({ school: "школьные классы", kindergarten: "детские сады и группы" } as Record<string, string>)[item.scope || ""] || "для всех");
  }
  if (item.teacher) parts.push(item.kind === "substitute" ? `заменяют: ${item.teacher}` : `преподаватель: ${item.teacher}`);
  if (item.entry) parts.push(`занятие: ${item.entry}`);
  if (item.substitute) parts.push(`заменяет: ${item.substitute}`);
  return parts.filter(Boolean).join(" · ");
}

/* ── Сотрудник и Telegram ── */

/** bound — привязан, blocked — остановил бота, none — не привязан (код — на карточке сотрудника). */
export function tgState(user: { tg_id?: number | null; tg_blocked_at?: string | null }): "bound" | "blocked" | "none" {
  if (user.tg_id) return user.tg_blocked_at ? "blocked" : "bound";
  return "none";
}

/** Ссылка сотрудника в бот — туда же ведёт QR карточки. Пусто, пока бот не подключён. */
export function staffLink(code: string | null | undefined, bot: string | null | undefined): string {
  return bot && code ? `https://t.me/${bot}?start=inv_${code}` : "";
}

/** Ставка из поля: пусто — без ставки (null), иначе целое число сум. Ошибка — с объяснением. */
export function parseRate(text: string): number | null {
  const raw = text.trim().replace(/\s/g, "");
  if (!raw) return null;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0 || value > 10000000) {
    throw new Error("Ставка — целое число сум от 0 до 10 000 000");
  }
  return value;
}

/* ── Срок занятия расписания (checkin.js, строки 28–47) ── */

/** «31.12» в этом году, «31.12.27» — в другом (год — по часам браузера). */
export function shortDate(iso: string, now: Date = new Date()): string {
  const [y, m, d] = iso.split("-");
  return y === String(now.getFullYear()) ? `${d}.${m}` : `${d}.${m}.${y.slice(2)}`;
}

/** Подпись срока на карточке занятия: «до 31.12», «с 01.12», «01.12–31.12». Без срока — пусто;
 *  уже наступившее «с» не показываем. */
export function entryBoundsLabel(entry: { valid_from?: string | null; valid_to?: string | null },
                                 today: string = isoDate(new Date())): string {
  const from = entry.valid_from && entry.valid_from > today ? entry.valid_from : "";
  const to = entry.valid_to || "";
  if (from && to) return `${shortDate(from)}–${shortDate(to)}`;
  if (to) return `до ${shortDate(to)}`;
  if (from) return `с ${shortDate(from)}`;
  return "";
}

/** День до даты ГГГГ-ММ-ДД — для «старое занятие действует по…». */
export function dayBefore(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return isoDate(new Date(y, m - 1, d - 1));
}

/* ── Точка школы на карте ── */

const COORD = String.raw`(-?\d{1,3}(?:\.\d+)?)`;

/** Координаты из того, что вставили: «41.311, 69.279», «41.311 69.279», ссылка Google или Яндекс Карт.
    В ссылке Google главнее метка здания (!3d…!4d…), чем «@…» — это центр экрана, он бывает в стороне;
    у Яндекса метка — pt= и whatshere, центр экрана — ll= (порядок там «долгота, широта»).
    Пусто — null (очистить). Непонятное — ошибка с подсказкой. */
export function parseCoords(text: string | null | undefined): { lat: number; lon: number } | null {
  let value = String(text || "").trim();
  if (!value) return null;
  try { value = decodeURIComponent(value); } catch { /* не ссылка — как есть */ }
  const yandex = /yandex/i.test(value);
  const pick = (match: RegExpMatchArray | null, swap = false) => match && (swap ? [match[2], match[1]] : [match[1], match[2]]);
  const pair = pick(value.match(new RegExp(String.raw`!3d${COORD}!4d${COORD}`)))
    || pick(value.match(new RegExp(String.raw`(?:[?&]pt=|whatshere\[point\]=)${COORD},${COORD}`)), true)
    || pick(value.match(new RegExp(String.raw`[?&](?:q|query|ll)=${COORD},\s*${COORD}`)), yandex)
    || pick(value.match(new RegExp(String.raw`@${COORD},\s*${COORD}`)))
    || pick(value.match(new RegExp(String.raw`^${COORD}°?\s*[NnСс]?\s*[,;\s]\s*${COORD}°?\s*[EeВв]?$`)));
  if (!pair) throw new Error("Не получилось прочитать координаты. Вставьте их как в картах: 41.311081, 69.279737");
  const lat = Number(pair[0]);
  const lon = Number(pair[1]);
  if (!(lat >= -90 && lat <= 90) || !(lon >= -180 && lon <= 180)) {
    throw new Error("Широта — от −90 до 90, долгота — от −180 до 180. Проверьте, не перепутан ли порядок");
  }
  return { lat, lon };
}

export function mapLink(lat: number | null | undefined, lon: number | null | undefined): string {
  return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=18/${lat}/${lon}`;
}

export function formatCoords(lat: number | null | undefined, lon: number | null | undefined): string {
  return lat === null || lat === undefined ? "" : `${Number(lat).toFixed(6)}, ${Number(lon).toFixed(6)}`;
}
