/* Права в панели — по должностям в выбранной школе. Заменяет isAdmin, postsOf, teachesHere, managesHere, rewardsHere,
   homePage, postsLabel, applyRole, showPage (переадресации) из static/js/teacher.js (строки 214–289, 2826–2831),
   canDesk из desk.js (36–40), canManageCheckins из checkin.js (9–11). Сервер проверяет права сам —
   панель лишь прячет то, что всё равно недоступно. */
import type { PanelState, Prize, School, SchoolClass, Staff } from "../data/types";
import { sortedClasses } from "../lib/time";

export const POSTS: Record<string, string> = {
  director: "Директор", head_primary: "Завуч начальной школы", head_secondary: "Завуч средней школы", teacher: "Учитель",
};
export const POSTS_SHORT: Record<string, string> = {
  director: "директор", head_primary: "завуч нач.", head_secondary: "завуч сред.", teacher: "учитель",
};
export const ADMIN_POSTS = ["director", "head_primary", "head_secondary"];

/** Разделы, которых нет в школе без системы наград («Уроки» есть — с посещаемостью). */
export const REWARD_PAGES = ["prizes", "cards", "stats"];

export function isAdmin(me: Staff | null | undefined): boolean { return me?.role === "superadmin"; }

/** Суперадмин — главная учётка (у администраторов права те же, роль та же). */
export function isOwner(me: Staff | null | undefined): boolean { return isAdmin(me) && me?.owner === true; }

/** Менять учётку (имя, пароль, Telegram, фото, удаление): администратора — только суперадмин,
 *  сотрудника — любой администратор. Сервер проверяет сам. */
export function canManageStaff(me: Staff | null | undefined, target: Staff | null | undefined): boolean {
  if (!isAdmin(me) || !target) return false;
  return isAdmin(target) ? isOwner(me) : true;
}

/** Метка учётки с полными правами: «суперадмин» или «администратор». */
export function adminLabel(user: Staff | null | undefined): string { return user?.owner ? "суперадмин" : "администратор"; }

/** Должности сотрудника в школе. school = null — «Все школы»: должности во всех школах вместе (разделы не прячутся;
 *  права на правку сервер проверяет по школе класса или урока). */
export function postsOf(user: Staff | null | undefined, school: number | null): string[] {
  const posts = user?.posts || {};
  if (school === null || school === undefined) return [...new Set(Object.values(posts).flat())];
  return posts[String(school)] || [];
}

/** Раздел «Задачи» и «Сообщения»: руководство центра и тот, кто учит хотя бы в одной школе. */
export function canDesk(me: Staff | null | undefined): boolean {
  if (!me) return false;
  if (me.role === "superadmin") return true;
  return Object.values(me.posts || {}).some((posts) => (posts || []).includes("teacher"));
}

/** Что можно человеку в выбранной школе. */
export interface Perms {
  admin: boolean;
  /** Учит в школе: журнал и звёзды (администратору можно всё). */
  teaches: boolean;
  /** Руководство школы: директор или завуч (не администратор). */
  manages: boolean;
  /** Школа участвует в системе наград. */
  rewards: boolean;
  /** «Отметки» — только администратор. */
  checkin: boolean;
  desk: boolean;
}

/** Права в школе; school = null — «Все школы» (schools — все школы: награды есть, если хоть у одной). */
export function permsOf(me: Staff | null | undefined, school: School | null | undefined, schools: School[] = []): Perms {
  const admin = isAdmin(me);
  const posts = postsOf(me, school?.id ?? null);
  return {
    admin,
    teaches: admin || posts.includes("teacher"),
    manages: !admin && posts.some((p) => ADMIN_POSTS.includes(p)),
    rewards: school ? school.rewards !== false : !schools.length || schools.some((s) => s.rewards !== false),
    checkin: admin,
    desk: canDesk(me),
  };
}

/** Стартовый раздел: администратору и тому, кто учит, — «Главная»; руководству без уроков —
 *  статистика или расписание. */
export function homePage(p: Perms): string {
  return p.teaches ? "home" : p.rewards ? "stats" : "schedule";
}

/** Куда открыть раздел: того, которого у человека в этой школе нет, — на стартовый (showPage). */
export function allowedPage(name: string, p: Perms): string {
  if (name === "overview") name = "home";      // «Обзор» слит с «Главной»
  if (!p.rewards && REWARD_PAGES.includes(name)) name = homePage(p);
  if (!p.teaches && (name === "journal" || name === "home")) name = p.rewards ? "stats" : "schedule";
  if (!p.manages && name === "cards") name = homePage(p);
  if (!p.admin && (name === "users" || name === "schools")) name = homePage(p);
  if (!p.desk && (name === "tasks" || name === "chats")) name = homePage(p);
  return name;
}

/** Открытый раздел после смены прав (вход, смена школы): applyRole. */
export function stayOrLeave(current: string, p: Perms): string {
  if (!p.admin && ["users", "schools"].includes(current)) return homePage(p);
  if (!p.checkin && current === "checkin") return homePage(p);
  if (!p.teaches && ["journal", "home"].includes(current)) return homePage(p);
  if (!p.manages && current === "cards") return homePage(p);
  if (!p.rewards && REWARD_PAGES.includes(current)) return homePage(p);
  if (!p.desk && ["tasks", "chats"].includes(current)) return homePage(p);
  return current;
}

/** Классы на <body>: по ним CSS прячет .admin-only, .editor-only, .teacher-only, .sadmin-only, .checkin-only,
 *  .rewards-only / .no-rewards-only, .desk-only. */
export function bodyClasses(p: Perms): Record<string, boolean> {
  return {
    "is-admin": p.admin,
    "can-teach": p.teaches,
    "is-teacher": !p.admin && p.teaches && !p.manages,
    "is-sadmin": p.manages,
    "can-checkin": p.checkin,
    "no-rewards": !p.rewards,
    "can-desk": p.desk,
  };
}

/** «учитель · завуч нач.» — должности в школе; у администратора — «администратор». */
export function postsLabel(user: Staff | null | undefined, school: number | null): string {
  if (isAdmin(user)) return adminLabel(user);
  const posts = postsOf(user, school);
  if (posts.length) return posts.map((p) => POSTS_SHORT[p] || p).join(" · ");
  return school === null || school === undefined ? "без должности" : "нет должности в этой школе";
}

/** Все должности сотрудника по всем школам — для «Моего кабинета». */
export function allPosts(user: Staff): string {
  if (isAdmin(user)) return user.owner ? "суперадмин" : "администратор системы";
  const all = Object.keys(POSTS).filter((p) => Object.values(user.posts || {}).some((list) => list.includes(p))).map((p) => POSTS[p]);
  return all.join(" · ") || "Должностей пока нет";
}

export function isKindergarten(school: School | null | undefined): boolean { return school?.kind === "kindergarten"; }

/** Сотрудники: администратору приходит полный список, остальным — коллеги по школам. */
export function staffList(state: PanelState | undefined): Staff[] { return state?.users || state?.staff || []; }
export function staffName(state: PanelState | undefined, id: number | null | undefined): string {
  return staffList(state).find((u) => u.id === id)?.name || "";
}
export function staffById(state: PanelState | undefined, id: number | null | undefined): Staff | null {
  return staffList(state).find((u) => u.id === id) || (state?.me?.id === id ? state!.me : null);
}

/** Менять приз: администратор системы — любой, руководство школы — только призы своей школы. */
export function canEditPrize(me: Staff | null | undefined, prize: Prize | null | undefined): boolean {
  return isAdmin(me) || (Boolean(prize?.school_id) && managesIn(me, prize!.school_id!));
}

/** Учит в школе (администратору можно всё). */
export function teachesIn(me: Staff | null | undefined, school: number | null): boolean {
  return isAdmin(me) || postsOf(me, school).includes("teacher");
}
/** Руководит школой: директор или завуч (не администратор). */
export function managesIn(me: Staff | null | undefined, school: number | null): boolean {
  return !isAdmin(me) && postsOf(me, school).some((p) => ADMIN_POSTS.includes(p));
}

/* ── «Все школы» ──
   У кого больше одной школы, панель открывается без выбранной школы (school = null): разделы показывают всё по всем
   школам, школа в шапке только сужает показ. Заменяет multiSchool, allSchools, scopeSchools, scopeClasses,
   teachSchools, manageSchools из static/js/teacher.js. */

/** Школ больше одной — есть режим «Все школы». */
export function multiSchool(state: PanelState | undefined): boolean { return (state?.schools.length || 0) > 1; }
/** Сейчас «Все школы». */
export function allSchools(state: PanelState | undefined, school: number | null): boolean {
  return school === null && multiSchool(state);
}
/** Школы показа: выбранная или все — сначала школы, потом детские сады (как в меню). */
export function scopeSchools(state: PanelState | undefined, school: number | null): School[] {
  const list = school !== null ? (state?.schools || []).filter((s) => s.id === school) : state?.schools || [];
  return [...list.filter((s) => !isKindergarten(s)), ...list.filter(isKindergarten)];
}
/** Классы показа: по школам, внутри школы — по имени. */
export function scopeClasses(state: PanelState | undefined, school: number | null): SchoolClass[] {
  return scopeSchools(state, school).flatMap((s) => sortedClasses(state!.classes, s.id));
}
/** Права в выбранной школе, во «Всех школах» — по всем. */
export function scopePerms(state: PanelState | undefined, school: number | null): Perms {
  const one = school === null ? null : state?.schools.find((s) => s.id === school) || null;
  return permsOf(state?.me, one, state?.schools || []);
}
/** Школы, где я веду уроки (журнал, «Главная»): во «Всех школах» — все такие, иначе выбранная. */
export function teachSchools(state: PanelState | undefined, school: number | null): School[] {
  return scopeSchools(state, school).filter((s) => teachesIn(state?.me, s.id));
}
/** Школы, где я руковожу (карточки, призы школы); администратору — все. */
export function manageSchools(state: PanelState | undefined, school: number | null): School[] {
  return scopeSchools(state, school).filter((s) => isAdmin(state?.me) || managesIn(state?.me, s.id));
}
