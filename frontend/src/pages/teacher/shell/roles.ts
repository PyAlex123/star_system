/* Права в панели — по должностям в выбранной школе. Заменяет isAdmin, postsOf, teachesHere, managesHere, rewardsHere,
   homePage, postsLabel, applyRole, showPage (переадресации) из static/js/teacher.js (строки 214–289, 2826–2831),
   canDesk из desk.js (36–40), canManageCheckins из checkin.js (9–11). Сервер проверяет права сам —
   панель лишь прячет то, что всё равно недоступно. */
import type { PanelState, Prize, School, Staff } from "../data/types";

export const POSTS: Record<string, string> = {
  director: "Директор", head_primary: "Завуч начальной школы", head_secondary: "Завуч средней школы", teacher: "Учитель",
};
const POSTS_SHORT: Record<string, string> = {
  director: "директор", head_primary: "завуч нач.", head_secondary: "завуч сред.", teacher: "учитель",
};
export const ADMIN_POSTS = ["director", "head_primary", "head_secondary"];

/** Разделы, которых нет в школе без системы наград («Уроки» есть — с посещаемостью). */
export const REWARD_PAGES = ["prizes", "cards", "stats"];

export function isAdmin(me: Staff | null | undefined): boolean { return me?.role === "superadmin"; }

/** Должности сотрудника в школе. */
export function postsOf(user: Staff | null | undefined, school: number | null): string[] {
  return (user?.posts || {})[String(school)] || [];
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

export function permsOf(me: Staff | null | undefined, school: School | null | undefined): Perms {
  const admin = isAdmin(me);
  const posts = postsOf(me, school?.id ?? null);
  return {
    admin,
    teaches: admin || posts.includes("teacher"),
    manages: !admin && posts.some((p) => ADMIN_POSTS.includes(p)),
    rewards: school?.rewards !== false,
    checkin: admin,
    desk: canDesk(me),
  };
}

/** Стартовый раздел: администратору — «Обзор»; тому, кто учит, — «Главная»; руководству без уроков —
 *  статистика или расписание. */
export function homePage(p: Perms): string {
  return p.admin ? "overview" : p.teaches ? "home" : p.rewards ? "stats" : "schedule";
}

/** Куда открыть раздел: того, которого у человека в этой школе нет, — на стартовый (showPage). */
export function allowedPage(name: string, p: Perms): string {
  if (!p.rewards && REWARD_PAGES.includes(name)) name = homePage(p);
  if (!p.teaches && (name === "journal" || name === "home")) name = p.rewards ? "stats" : "schedule";
  if (!p.manages && name === "cards") name = homePage(p);
  if (!p.admin && (name === "users" || name === "schools" || name === "overview")) name = homePage(p);
  if (!p.desk && (name === "tasks" || name === "chats")) name = homePage(p);
  return name;
}

/** Открытый раздел после смены прав (вход, смена школы): applyRole. */
export function stayOrLeave(current: string, p: Perms): string {
  if (!p.admin && ["users", "schools", "overview"].includes(current)) return homePage(p);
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
  if (user?.role === "superadmin") return "администратор";
  const posts = postsOf(user, school);
  return posts.length ? posts.map((p) => POSTS_SHORT[p] || p).join(" · ") : "нет должности в этой школе";
}

/** Все должности сотрудника по всем школам — для «Моего кабинета». */
export function allPosts(user: Staff): string {
  if (isAdmin(user)) return "администратор системы";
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
export function canEditPrize(p: Perms, prize: Prize | null | undefined): boolean {
  return p.admin || (p.manages && Boolean(prize?.school_id));
}
