/* «Сотрудники» (только администратор): фильтр «Сейчас на работе», окно сотрудника, страница сотрудника #users/<id>
   (работа за месяц — /api/checkin/staff/<id>?month=). Заменяет usersFilter, setUsersFilter из static/js/bell.js,
   userTarget, userPosts, toggleUserPost, postsPayload, openUser, saveUser из static/js/teacher.js (строки 2846–2945)
   и userView, staffMonth, staffData, loadStaffPage, shiftStaffMonth, closeStaffPage, saveStaffNote, saveStaffSettings,
   staffWrite, staffTasks из static/js/staff.js. */
import { create } from "zustand";
import { toast } from "../../../shared/ui/Toast";
import { api, reloadState, stateNow } from "../data/api";
import type { Staff } from "../data/types";
import type { AuditItem, CheckinLesson } from "../lib/checkin";
import { parseRate, shiftMonth, thisMonth } from "../lib/checkin";
import type { FeedItem } from "../checkin/store";
import { openDirect } from "../chats/store";
import { openDeskPerson } from "../desk/store";
import type { Weekly } from "../me/cabinet";
import { currentPerms, setArg, setRoute, switchPage, useNav } from "../shell/nav";
import { POSTS } from "../shell/roles";
import { showCredentials } from "./bits";

/** Ответ /api/checkin/staff/<id>?month=. */
export interface StaffData {
  user_id: number;
  today: string;
  summary: { hours: number; late: number; late_minutes: number; pending: number; rejected: number;
             amount?: number | null; rate?: number | null };
  weekly: Weekly | null;
  lessons: CheckinLesson[];
  checkins: Array<FeedItem & { date: string }>;
  history: AuditItem[];
}

interface UsersStore {
  filter: "all" | "work";
  /** Окно сотрудника: id — правка, null — новый; preset — школа и должность нового (из карточки школы). */
  modal: { id: number | null; preset: { school: number; post: string } | null } | null;
  /** Страница сотрудника: месяц (null — текущий), ответ сервера, ошибка. */
  month: string | null;
  data: StaffData | null;
  error: string | null;
}

export const useUsers = create<UsersStore>(() => ({ filter: "all", modal: null, month: null, data: null, error: null }));
const set = useUsers.setState;
const get = useUsers.getState;
let ticket = 0;

export function setUsersFilter(filter: "all" | "work") { set({ filter }); }

/** Должности по школам → тело запроса (в порядке POSTS, пустые школы — без записи). */
export function postsPayload(posts: Record<string, string[]>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [key, list] of Object.entries(posts)) if (list.length) out[key] = Object.keys(POSTS).filter((p) => list.includes(p));
  return out;
}

export function togglePost(posts: Record<string, string[]>, school: number, post: string): Record<string, string[]> {
  const key = String(school);
  const list = posts[key] || [];
  return { ...posts, [key]: list.includes(post) ? list.filter((p) => p !== post) : [...list, post] };
}

/* ── Окно сотрудника ── */

/** preset — для «Новый сотрудник» из раздела «Школы»: { school, post }. */
export function openUser(id: number | null = null, preset: { school: number; post: string } | null = null) {
  set({ modal: { id, preset } });
}
export function closeUser() { set({ modal: null }); }

export interface UserForm {
  name: string; login: string; phone: string; password: string; posts: Record<string, string[]>;
  tracked: boolean; rate: string;
  /** Новый администратор (права как у суперадмина, все школы, без должностей) — заводит только суперадмин. */
  admin?: boolean;
}

export async function saveUser(form: UserForm) {
  const target = get().modal?.id ?? null;
  const name = form.name.trim();
  const login = form.login.trim().toLowerCase();
  const phone = form.phone.trim();
  const posts = postsPayload(form.posts);
  if (!name) { toast("Введите имя", "error"); return; }
  let checkin: { checkin_tracked: boolean; hourly_rate?: number | null };
  try {
    checkin = { checkin_tracked: form.tracked, hourly_rate: parseRate(form.rate) };
  } catch (error) {
    toast((error as Error).message, "error");
    return;
  }
  const user = target ? (stateNow()?.users || []).find((u) => u.id === target) : null;
  const admin = target ? user?.role === "superadmin" : Boolean(form.admin);
  // Не ведёт уроков — и отмечаться не в чем
  if (!admin && !Object.values(posts).some((list) => list.includes("teacher"))) checkin = { checkin_tracked: false };
  try {
    if (target) {
      const json = admin ? { name, phone, ...checkin } : { name, phone, posts, ...checkin };
      await api(`/api/users/${target}`, { method: "PATCH", json });
      set({ modal: null });
      await reloadState();
      toast("Сохранено", "success");
    } else {
      if (!login) { toast("Введите логин", "error"); return; }
      const json = admin ? { name, login, phone, password: form.password || null, admin: true }
        : { name, login, phone, posts, password: form.password || null };
      const result = await api<{ user: Staff; password: string }>("/api/users", { method: "POST", json });
      if (checkin.checkin_tracked || (checkin.hourly_rate !== null && checkin.hourly_rate !== undefined)) {
        await api(`/api/users/${result.user.id}`, { method: "PATCH", json: checkin });
      }
      set({ modal: null });
      await reloadState();
      showCredentials(result.user, result.password);
    }
  } catch (error) {
    toast((error as Error).message, "error");
  }
}

/* ── Страница сотрудника ── */

export function staffMonth(): string { return get().month || thisMonth(); }

/** Перечитать работу за месяц открытого сотрудника. */
export async function loadStaffPage() {
  const id = Number(useNav.getState().args.users) || null;
  if (!id || !currentPerms().admin) return;
  const my = ++ticket;
  try {
    const data = await api<StaffData>(`/api/checkin/staff/${id}?month=${staffMonth()}`);
    if (my !== ticket || Number(useNav.getState().args.users) !== id) return;
    set({ data, error: null });
  } catch (error) {
    if (my !== ticket) return;
    set({ error: (error as Error).message });
  }
}

/** Открыли другого сотрудника (или вернулись к списку) — месяц текущий, данных ещё нет. */
export function resetStaffPage() {
  ticket++;
  set({ month: null, data: null, error: null });
}

export function shiftStaffMonth(step: number) {
  const next = step === 0 ? null : shiftMonth(staffMonth(), step);
  set({ month: next === thisMonth() ? null : next, data: null, error: null });
  void loadStaffPage();
}

export function closeStaffPage() {
  setArg("users", "");
  resetStaffPage();
  setRoute();
  window.scrollTo(0, 0);
}

export async function saveStaffNote(id: number, note: string) {
  try {
    await api(`/api/users/${id}`, { method: "PATCH", json: { note } });
    await reloadState();
    void loadStaffPage();
    toast("Заметка сохранена", "success");
  } catch (error) {
    toast((error as Error).message, "error");
  }
}

export interface StaffSettings { name: string; phone: string; posts: Record<string, string[]>; tracked: boolean; rate: string }

export async function saveStaffSettings(user: Staff, form: StaffSettings) {
  const name = form.name.trim();
  if (!name) { toast("Введите имя", "error"); return; }
  const admin = user.role === "superadmin";
  let checkin: { checkin_tracked: boolean; hourly_rate?: number | null };
  try {
    checkin = { checkin_tracked: form.tracked, hourly_rate: parseRate(form.rate) };
  } catch (error) {
    toast((error as Error).message, "error");
    return;
  }
  const posts = postsPayload(form.posts);
  if (!admin && !Object.values(posts).some((list) => list.includes("teacher"))) checkin = { checkin_tracked: false };
  const phone = form.phone.trim();
  const json = admin ? { name, phone, ...checkin } : { name, phone, posts, ...checkin };
  try {
    await api(`/api/users/${user.id}`, { method: "PATCH", json });
    await reloadState();
    void loadStaffPage();
    toast("Сохранено", "success");
  } catch (error) {
    toast((error as Error).message, "error");
  }
}

/** «Написать» — личный чат с сотрудником в «Сообщениях». */
export function staffWrite(id: number) {
  switchPage("chats");
  void openDirect(id);
}

/** «Задачи» — его задачи в «Задачах». */
export function staffTasks(id: number) { openDeskPerson(id); }

/** Сбросить (тесты). */
export function resetUsers() {
  set(useUsers.getInitialState(), true);
  ticket = 0;
}
