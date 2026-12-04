/* Меню панели сбоку (на телефоне — строка сверху и панель снизу): бренд, школа, разделы по группам с числами,
   «Мой кабинет», «Выйти». Группы разделов и отдельная нижняя панель телефона — решение владельца 05.12.2026
   (docs/design/UX-AUDIT-2026-12-05.md); школы — renderSchoolMenu, профиль — renderMe
   из static/js/teacher.js (строки 314–335, 2481–2488). Окно «Оформление школы» — openTheme, renderThemeTiles,
   pickTheme (строки 869–915). */
import { create } from "zustand";
import { assetUrl, BASE } from "../../../shared/api/base";
import { initials, plural } from "../../../shared/lib/words";
import { applyMode, applyTheme, THEME_NAMES, THEMES, type Theme } from "../../../shared/theme/theme";
import { useMode, useTheme } from "../../../shared/theme/useTheme";
import { Icon } from "../../../shared/ui/Icon";
import { Modal } from "../../../shared/ui/Modal";
import { toast } from "../../../shared/ui/Toast";
import { api, go, patchState, useStateQuery } from "../data/api";
import type { School, Staff } from "../data/types";
import { sortedClasses } from "../lib/time";
import { badgeText, moreCount, useBadges, waitingOrders } from "./badges";
import {
  BAR_PAGES, closeMenus, openSchoolCard, schoolOf, selectSchool, switchPage, toggleNavMore, toggleSchoolMenu, useNav,
} from "./nav";
import { allSchools, isKindergarten, multiSchool, postsLabel, scopeClasses, scopePerms, type Perms } from "./roles";

/** Аватар сотрудника: своё фото или кружок с инициалами (staffAvatar). */
export function StaffAvatar({ user, className = "" }: { user: Staff; className?: string }) {
  const photo = user.avatar?.type === "photo" && user.avatar.value;
  return photo
    ? <img className={`av-staff ${className}`} src={assetUrl(photo)} alt="" loading="lazy" />
    : <span className={`av-staff av-ini ${className}`} aria-hidden="true">{initials(user.name)}</span>;
}

/* ── Оформление школы ── */

const useThemeModal = create<{ open: boolean }>(() => ({ open: false }));

export function openTheme() {
  closeMenus();
  useThemeModal.setState({ open: true });
}

async function pickTheme(school: School, theme: Theme) {
  if (school.theme === theme) return;
  try {
    await api(`/api/schools/${school.id}/theme`, { method: "PUT", json: { theme } });
    patchState((s) => ({ ...s, schools: s.schools.map((x) => (x.id === school.id ? { ...x, theme } : x)) }));
    applyTheme(theme);
    toast(`Тема «${THEME_NAMES[theme]}» — для всей школы`, "success");
  } catch (error) {
    toast((error as Error).message, "error");
  }
}

function ThemeModal({ school }: { school: School | null }) {
  const open = useThemeModal((s) => s.open);
  const current = useTheme();
  const mode = useMode();
  const close = () => useThemeModal.setState({ open: false });
  const chosen = school?.theme || current;
  return (
    <Modal open={open && Boolean(school)} onClose={close} id="modalTheme" style={{ maxWidth: 760 }} labelledBy="themeTitle">
      <div>
        <div className="modal-title" id="themeTitle">Оформление школы</div>
        <p className="modal-sub">{"Тему увидят ученики школы "}<b id="themeSchool">{school?.name || "—"}</b>{" в своём кабинете, учителя — в журнале, а также печатные карточки."}</p>
      </div>
      <div className="theme-grid" id="themeGrid" role="radiogroup" aria-label="Тема">
        {THEMES.map((t) => (
          <button key={t} type="button" className="theme-tile" data-theme={t} role="radio" aria-checked={t === chosen}
                  onClick={() => school && void pickTheme(school, t)}>
            <span className="tt-hero" data-night="">
              <span className="tt-title">Иванов Артём</span>
              <span className="tt-bal"><Icon name="star" />39<small>звёзд</small></span>
            </span>
            <span className="tt-body">
              <span className="tt-btn">Покажу учителю</span>
              <span className="pill-star"><Icon name="star" /><b>12</b></span>
            </span>
            <span className="tt-name">{THEME_NAMES[t]}{t === chosen ? <Icon name="check-circle" /> : null}</span>
          </button>
        ))}
      </div>
      <div className="theme-mode only-clear-flex">
        <span className="field-label">На этом компьютере</span>
        <div className="seg" role="radiogroup" aria-label="Светлая или тёмная" id="modeSeg">
          {([["auto", "Как в системе"], ["light", "Светлая"], ["dark", "Тёмная"]] as const).map(([value, label]) => (
            <button key={value} type="button" role="radio" data-mode={value} aria-checked={mode === value} onClick={() => applyMode(value)}>{label}</button>
          ))}
        </div>
      </div>
      <div className="modal-actions">
        <button className="btn" onClick={close}>Готово</button>
      </div>
    </Modal>
  );
}

/* ── Школа ── */

function SchoolMenu() {
  const { data: state } = useStateQuery();
  const schoolId = useNav((s) => s.school);
  const open = useNav((s) => s.openWrap === "schoolMenu");
  const school = schoolOf(state, schoolId);
  const admin = state?.me.role === "superadmin";
  const all = allSchools(state, schoolId);
  const count = !state ? 0 : all ? scopeClasses(state, null).length : sortedClasses(state.classes, schoolId).length;
  const item = (s: School) => {
    const on = s.id === schoolId;
    return (
      <button key={s.id} role="menuitemradio" aria-checked={on} className={on ? "checked" : ""} onClick={() => selectSchool(s.id)}>
        <span>{s.name}</span>{on ? <Icon name="check" className="ic ic-sm" /> : null}
      </button>
    );
  };
  const schools = state?.schools || [];
  const gardens = schools.filter(isKindergarten);
  return (
    <div className={`menu-wrap side-school${open ? " open" : ""}`} id="schoolMenu">
      <button className="chip-btn" onClick={(e) => { e.stopPropagation(); toggleSchoolMenu(); }} aria-haspopup="menu"
              aria-expanded={open} title="Школа" aria-label="Школа">
        <Icon name="school" className="ic ic-sm" decorative={false} />
        <span className="chip-text">
          <span className="chip-main" id="schoolLabel">{state ? (all ? "Все школы" : school?.name || "Нет школы") : "—"}</span>
          <span className="chip-dim" id="schoolCount">{school || all ? `${count} ${plural(count, "класс", "класса", "классов")}` : ""}</span>
        </span>
        <Icon name="chevron-down" className="ic ic-sm chev" decorative={false} />
      </button>
      <div className="menu" role="menu" id="schoolMenuList">
        {state ? <>
          {/* «Все школы» — первым пунктом, у кого школ больше одной */}
          {multiSchool(state) ? <>
            <button role="menuitemradio" aria-checked={all} className={all ? "checked" : ""} onClick={() => selectSchool(null)}>
              <span>Все школы</span>{all ? <Icon name="check" className="ic ic-sm" /> : null}</button>
            <div className="menu-sep" />
          </> : null}
          {schools.filter((s) => !isKindergarten(s)).map(item)}
          {gardens.length ? <><div className="menu-caption" role="presentation">Детские сады</div>{gardens.map(item)}</> : null}
          {schools.length && (school || admin) ? <div className="menu-sep" /> : null}
          {school ? <button role="menuitem" onClick={openTheme}><Icon name="palette" className="ic ic-sm" />Оформление школы…</button> : null}
          {admin ? <>
            {school ? <button role="menuitem" onClick={() => { closeMenus(); openSchoolCard(school.id); }}><Icon name="school" className="ic ic-sm" />Карточка школы…</button> : null}
            <button role="menuitem" onClick={() => { closeMenus(); switchPage("schools"); }}><Icon name="grid" className="ic ic-sm" />Раздел «Школы»</button>
          </> : null}
        </> : null}
      </div>
    </div>
  );
}

/* ── Разделы ── */

interface NavItem { page: string; icon: string; label: string; cls?: string; title?: string; count?: string; bar?: boolean }
interface NavGroup { id: string; caption: string; items: NavItem[] }

/** Меню по группам: что делаю каждый день → занятия → награды → команда. bar — раздел есть в нижней панели телефона. */
export const NAV_GROUPS: NavGroup[] = [
  { id: "top", caption: "", items: [
    { page: "home", icon: "home", label: "Главная", cls: "editor-only", bar: true },
  ] },
  { id: "lessons", caption: "Занятия", items: [
    { page: "journal", icon: "book", label: "Журнал", cls: "editor-only", bar: true },
    { page: "schedule", icon: "clock", label: "Расписание", bar: true },
    { page: "lessons", icon: "calendar", label: "Уроки", title: "Уроки: история проведённых" },
    { page: "monitor", icon: "activity", label: "Мониторинг", cls: "editor-only", title: "Мониторинг: опросы на уроке" },
  ] },
  { id: "rewards", caption: "Награды", items: [
    { page: "prizes", icon: "gift", label: "Призы", cls: "rewards-only", count: "prizesNavCount", bar: true },
    { page: "cards", icon: "printer", label: "Карточки", cls: "sadmin-only rewards-only", title: "Карточки учеников", bar: true },
    { page: "stats", icon: "chart", label: "Статистика", cls: "rewards-only" },
  ] },
  { id: "team", caption: "Команда", items: [
    { page: "tasks", icon: "clipboard", label: "Задачи", cls: "desk-only", count: "tasksNavCount" },
    { page: "chats", icon: "message", label: "Сообщения", cls: "desk-only", count: "chatsNavCount" },
    { page: "checkin", icon: "check-circle", label: "Отметки", cls: "checkin-only", count: "checkinNavCount", title: "Отметки преподавателей и табель" },
    { page: "users", icon: "users", label: "Сотрудники", cls: "admin-only" },
    { page: "schools", icon: "school", label: "Школы", cls: "admin-only" },
  ] },
];

/** Виден ли пункт при этих правах — то же, что классы .admin-only, .editor-only… в CSS (по ним прячется сам пункт);
 *  здесь — чтобы не показывать подпись группы, в которой никого не осталось. */
export function navItemShown(item: NavItem, p: Perms): boolean {
  const need: Record<string, boolean> = {
    "admin-only": p.admin, "editor-only": p.teaches, "sadmin-only": p.manages, "rewards-only": p.rewards,
    "desk-only": p.desk, "checkin-only": p.checkin,
  };
  return (item.cls || "").split(" ").filter(Boolean).every((cls) => need[cls] !== false);
}

function Count({ id, value }: { id: string; value: number }) {
  const extra = id === "tasksNavCount" ? { "data-desk-count": "" } : id === "chatsNavCount" ? { "data-chat-count": "" } : {};
  return <span className="nav-count" id={id} {...extra} hidden={!value}>{value ? badgeText(value) : null}</span>;
}

/** Выход: сессия на сервере закрывается, вход через Telegram заново не предлагаем. */
export async function logout() {
  await fetch(`${BASE}/api/auth/teacher/logout`, { method: "POST" });
  try { sessionStorage.removeItem("zv_tg"); } catch { /* приватный режим */ }
  go.to(`${BASE}/login`);
}

export function Side() {
  const { data: state } = useStateQuery();
  const page = useNav((s) => s.page);
  const schoolId = useNav((s) => s.school);
  const navMore = useNav((s) => s.navMore);
  const counts = useBadges();
  const me = state?.me;
  const perms = scopePerms(state, schoolId);
  const values: Record<string, number> = {
    prizesNavCount: waitingOrders(state, schoolId, perms), tasksNavCount: counts.desk,
    chatsNavCount: counts.chats, checkinNavCount: counts.checkin,
  };
  const more = moreCount(counts, perms);
  const current = (name: string) => (page === name ? "page" as const : undefined);
  const bar = NAV_GROUPS.flatMap((g) => g.items).filter((item) => item.bar);
  return (
    <aside className="side" id="side">
      <div className="brand">
        <span className="brand-mark"><Icon name="star" decorative={false} /></span>
        <span className="brand-text">
          <span className="brand-title">Журнал звёзд</span>
        </span>
      </div>

      <SchoolMenu />

      {/* Все разделы по группам; на телефоне этот список — лист «Ещё» (разделы нижней панели в нём скрыты) */}
      <nav className={`nav${navMore ? " open" : ""}`} id="navAll" aria-label="Разделы">
        {NAV_GROUPS.map((group) => {
          const shown = group.items.some((item) => navItemShown(item, perms));
          return [
            group.caption && shown ? <span key={group.id} className="nav-cap" role="presentation">{group.caption}</span> : null,
            ...group.items.map((item) => (
              <button key={item.page} data-page={item.page} className={[item.cls, item.bar ? "in-bar" : ""].filter(Boolean).join(" ") || undefined}
                      aria-current={current(item.page)} title={item.title || item.label} onClick={() => switchPage(item.page)}>
                <Icon name={item.icon} decorative={false} /><span>{item.label}</span>
                {item.count ? <Count id={item.count} value={values[item.count]} /> : null}
              </button>
            )),
          ];
        })}
        <span className="nav-gap" />
        <div className="nav-foot">
          <button className="nav-act me-btn" id="meBtn" data-page="me" aria-current={current("me")}
                  title={me ? `${me.name} — мой кабинет` : "Мой кабинет"} onClick={() => { closeMenus(); switchPage("me"); }}>
            <span className="me-av" id="meAvatar">{me ? <StaffAvatar user={me} /> : null}</span>
            <span className="me-text"><b id="meName">{me?.name}</b><small id="meRole">{me ? postsLabel(me, schoolId) : null}</small></span>
          </button>
          <button className="nav-act" title="Выйти" onClick={() => void logout()}>
            <Icon name="logout" decorative={false} /><span>Выйти</span>
          </button>
        </div>
      </nav>

      {/* Телефон: четыре главных раздела и «Ещё» */}
      <nav className="tabbar" id="tabbar" aria-label="Главные разделы">
        {bar.map((item) => (
          <button key={item.page} data-page={item.page} className={item.cls} aria-current={current(item.page)} onClick={() => switchPage(item.page)}>
            <Icon name={item.icon} decorative={false} /><span>{item.label}</span>
            {item.count && values[item.count] ? <span className="nav-count">{badgeText(values[item.count])}</span> : null}
          </button>
        ))}
        <button className={`nav-more${BAR_PAGES.includes(page) ? "" : " on"}`} id="navMore"
                onClick={(e) => { e.stopPropagation(); toggleNavMore(); }} aria-haspopup="menu" aria-expanded={navMore} aria-controls="navAll">
          <Icon name="more" decorative={false} /><span>Ещё</span><span className="nav-count" id="navMoreCount" hidden={!more}>{more ? badgeText(more) : null}</span>
        </button>
      </nav>
    </aside>
  );
}

/** Окна каркаса, которым нужна выбранная школа. */
export function ShellModals() {
  const { data: state } = useStateQuery();
  const schoolId = useNav((s) => s.school);
  return <ThemeModal school={schoolOf(state, schoolId)} />;
}
