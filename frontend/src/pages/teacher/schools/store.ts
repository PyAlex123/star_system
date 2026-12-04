/* «Школы» (только администратор): открытая карточка, правила отметок для карточки, окна «Сотрудник в школе» и
   «Школа или детский сад», удаление школы. Заменяет schoolView, schoolStaffPick, checkinRules, schoolStaff,
   schoolCounts, countsLine, hasPoint, bellsSummary, closeSchoolCard, setSchoolRewards, loadCheckinRules,
   openCheckinRules, openSchoolStaff, putSchoolPosts, saveSchoolStaff, dropFromSchool из static/js/schools.js и
   openSchool, saveSchool, removeSchool из static/js/teacher.js (строки 845–905). */
import { create } from "zustand";
import { plural, quoted } from "../../../shared/lib/words";
import { toast } from "../../../shared/ui/Toast";
import { showCheckin } from "../checkin/store";
import { api, reloadState, stateNow } from "../data/api";
import type { PanelState, School, Staff } from "../data/types";
import { kids } from "../journal/logic";
import { sortedClasses } from "../lib/time";
import { confirmAction } from "../shell/dialogs";
import { chooseSchool, closeMenus, leaveVisit, schoolOf, setArg, setRoute, useNav } from "../shell/nav";
import { isKindergarten, POSTS, postsOf } from "../shell/roles";

export interface CheckinRules { before: number; grace: number; wholeDay: boolean }

interface SchoolsStore {
  rules: CheckinRules | null;
  /** Окно «Сотрудник в школе»: школа, выбранный сотрудник, правка или добавление, должности. */
  pick: { school: number; user: number | null; edit: boolean; posts: string[] } | null;
  /** Окно «Школа или детский сад»: id — правка, null — новая. */
  schoolModal: { id: number | null; kind: string } | null;
}

export const useSchools = create<SchoolsStore>(() => ({ rules: null, pick: null, schoolModal: null }));
const set = useSchools.setState;
const get = useSchools.getState;

/* ── Помощники ── */

/** Сотрудники школы (без администратора). */
export function schoolStaff(state: PanelState, id: number): Staff[] {
  return (state.users || []).filter((u) => u.role !== "superadmin" && postsOf(u, id).length);
}

/** «5 классов · 60 учеников · 4 сотрудника». */
export function countsLine(state: PanelState, id: number): string {
  const classIds = new Set(state.classes.filter((c) => c.school_id === id).map((c) => c.id));
  const n = { classes: classIds.size, students: state.students.filter((s) => classIds.has(s.class_id)).length,
              staff: schoolStaff(state, id).length };
  const groups = isKindergarten(schoolOf(state, id))
    ? `${n.classes} ${plural(n.classes, "группа", "группы", "групп")}` : `${n.classes} ${plural(n.classes, "класс", "класса", "классов")}`;
  return `${groups} · ${n.students} ${kids(n.students)} · ${n.staff} ${plural(n.staff, "сотрудник", "сотрудника", "сотрудников")}`;
}

export function hasPoint(school: School | null | undefined): boolean { return school?.lat !== null && school?.lat !== undefined; }

/** «7 уроков, 08:00–14:05 · 5 учебных дней». */
export function bellsSummary(school: School): string {
  const bells = school.bells || [];
  const days = (school.days || 5) >= 6 ? "6 учебных дней" : "5 учебных дней";
  if (!bells.length) return `Время уроков не задано · ${days}`;
  const second = school.bells2?.bells || [];
  const extra = second.length
    ? ` · ${school.bells2!.name}: ${second.length} ${plural(second.length, "урок", "урока", "уроков")}, ${second[0].start}–${second[second.length - 1].end}`
    : "";
  return `${bells.length} ${plural(bells.length, "урок", "урока", "уроков")}, ${bells[0].start}–${bells[bells.length - 1].end}${extra} · ${days}`;
}

/* ── Карточка ── */

/** Правила отметок для карточки (один раз; «Изменить» в «Отметках» — прочитать заново при возврате). */
export async function loadCheckinRules() {
  if (get().rules) return;
  try {
    const { values } = await api<{ values: Record<string, unknown> }>("/api/checkin/settings");
    set({ rules: { before: Number(values.checkin_window_before_min), grace: Number(values.grace_minutes),
                   wholeDay: values.checkin_once_per_day !== false } });
  } catch {
    // без правил карточка покажет общую фразу
  }
}

export function openCheckinRules() {
  set({ rules: null });
  showCheckin("settings");
}

/** «← Все школы»: к плиткам, школа — снова та, что была выбрана. */
export function closeSchoolCard() {
  setArg("schools", "");
  leaveVisit();
  setRoute();
  window.scrollTo(0, 0);
}

/** Галочки «Система наград». false — ошибка (галочка возвращается как была). */
export async function setSchoolRewards(id: number, change: { rewards?: boolean; self_buy?: boolean }): Promise<boolean> {
  try {
    const result = await api<{ rewards: boolean; self_buy: boolean }>(`/api/schools/${id}/rewards`, { method: "PUT", json: change });
    await reloadState();
    toast("rewards" in change
      ? (result.rewards ? "Школа участвует в системе наград" : "Система наград в школе выключена: звёзд, призов и кабинета ученика нет")
      : (result.self_buy ? "Ученики покупают призы сами — купленное ждёт выдачи в разделе «Призы»" : "Призы снова выдаёт учитель"),
      "success");
    return true;
  } catch (error) {
    toast((error as Error).message, "error");
    return false;
  }
}

/** Школа карточки (открытая) или выбранная. */
function cardSchool(): School | null {
  const { args, school } = useNav.getState();
  return schoolOf(stateNow(), Number(args.schools) || school);
}

/* ── Сотрудник в школе ── */

export function openSchoolStaff(userId: number | null = null) {
  const school = cardSchool();
  if (!school) return;
  const user = userId ? (stateNow()?.users || []).find((u) => u.id === userId) : null;
  set({ pick: { school: school.id, user: user?.id ?? null, edit: Boolean(user), posts: user ? postsOf(user, school.id) : ["teacher"] } });
}
export function closeSchoolStaff() { set({ pick: null }); }

export function pickSchoolStaff(id: number) { set({ pick: { ...get().pick!, user: id } }); }

export function toggleSchoolStaffPost(post: string) {
  const pick = get().pick!;
  set({ pick: { ...pick, posts: pick.posts.includes(post) ? pick.posts.filter((p) => p !== post) : [...pick.posts, post] } });
}

async function putSchoolPosts(schoolId: number, userId: number, posts: string[]) {
  await api(`/api/schools/${schoolId}/staff/${userId}`, { method: "PUT", json: { posts } });
  await reloadState();
}

export function saveSchoolStaff() {
  const pick = get().pick;
  if (!pick?.user) { toast("Выберите сотрудника", "error"); return; }
  const posts = Object.keys(POSTS).filter((p) => pick.posts.includes(p));
  if (!pick.edit && !posts.length) { toast("Отметьте хотя бы одну должность", "error"); return; }
  const user = (stateNow()?.users || []).find((u) => u.id === pick.user)!;
  const wasTeacher = postsOf(user, pick.school).includes("teacher");
  const run = async () => {
    try {
      await putSchoolPosts(pick.school, pick.user!, posts);
      set({ pick: null });
      toast(!posts.length ? `${user.name} — больше не в этой школе` : pick.edit ? "Должности сохранены" : `${user.name} — в школе`, "success");
    } catch (error) {
      toast((error as Error).message, "error");
    }
  };
  if (wasTeacher && !posts.includes("teacher")) {
    confirmAction("Снять с должности учителя?",
      `${user.name} больше не будет вести журнал этой школы. Его уроки в расписании школы останутся без учителя.`,
      run, "Снять");
    return;
  }
  void run();
}

export function dropFromSchool(userId: number) {
  const user = (stateNow()?.users || []).find((u) => u.id === userId);
  const school = cardSchool();
  if (!user || !school) return;
  const teaches = postsOf(user, school.id).includes("teacher");
  confirmAction(`Убрать ${user.name} из школы?`,
    `Школа «${school.name}» пропадёт у сотрудника сразу.${teaches ? " Его уроки в расписании этой школы останутся без учителя." : ""} `
    + "Учётная запись остаётся — её можно добавить снова или в другую школу.",
    async () => {
      await putSchoolPosts(school.id, user.id, []);
      toast(`${user.name} — больше не в этой школе`, "success");
    }, "Убрать");
}

/* ── Школа или детский сад ── */

export function openSchool(id: number | null = null, kind = "school") {
  closeMenus();
  const school = id ? schoolOf(stateNow(), id) : null;
  set({ schoolModal: { id, kind: school ? school.kind || "school" : kind } });
}
export function closeSchool() { set({ schoolModal: null }); }

export async function saveSchool(name: string, kind: string) {
  const target = get().schoolModal?.id ?? null;
  const title = name.trim();
  if (!title) { toast("Введите название", "error"); return; }
  try {
    let created: number | null = null;
    if (target) {
      await api(`/api/schools/${target}`, { method: "PATCH", json: { name: title, kind } });
    } else {
      created = (await api<{ school: School }>("/api/schools", { method: "POST", json: { name: title, kind } })).school.id;
    }
    set({ schoolModal: null });
    const state = await reloadState();
    // Новая школа становится выбранной (как прежде activeSchool = новая)
    if (created !== null && schoolOf(state, created)) chooseSchool(created);
    toast(target ? "Сохранено" : kind === "kindergarten" ? "Детский сад добавлен" : "Школа добавлена", "success");
  } catch (error) {
    toast((error as Error).message, "error");
  }
}

/** «Удалить школу…» карточки школы (школа карточки выбрана на время). */
export function removeSchool() {
  closeMenus();
  const state = stateNow();
  const school = cardSchool();
  if (!state || !school) return;
  if (state.schools.length === 1) { toast("Нельзя удалить единственную школу", "error"); return; }
  const classes = sortedClasses(state.classes, school.id);
  const count = state.students.filter((s) => classes.some((c) => c.id === s.class_id)).length;
  confirmAction(`Удалить школу ${quoted(school.name)}?`,
    `Пропадут классы (${classes.length}) и ученики (${count}) вместе со звёздами и историей. Это нельзя отменить.`,
    async () => {
      await api(`/api/schools/${school.id}`, { method: "DELETE" });
      setArg("schools", "");
      useNav.setState({ school: null, visitFrom: undefined });
      setRoute(true);
      await reloadState();
      toast("Школа удалена", "success");
    }, "Удалить навсегда");
}

/** Сбросить (тесты). */
export function resetSchools() { set(useSchools.getInitialState(), true); }
