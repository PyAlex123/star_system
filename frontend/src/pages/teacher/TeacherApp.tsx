/* Панель учителя на React (/teacher). Каркас: меню сбоку, разделы, окна, уведомления, таймеры: загрузка снимка,
   переадресация по правам, адрес, Esc, щелчок мимо меню, «Назад» в браузере, закрытие вкладки с черновиком, счётчики
   меню. Разделы монтируются при первом заходе (SECTIONS). */
import { useEffect, useRef, type ReactNode } from "react";
import { modalOpen } from "../../shared/ui/Modal";
import { toast, ToastHost } from "../../shared/ui/Toast";
import { takeSwitchedLogin, useStateQuery } from "./data/api";
import type { PanelState } from "./data/types";
import { JournalPage } from "./journal/JournalPage";
import { JournalModals } from "./journal/Modals";
import { SidePanel } from "./journal/SidePanel";
import { wireJournal } from "./journal/wiring";
import { MePage } from "./me/MePage";
import { MonitorPage } from "./monitor/MonitorPage";
import { openLiveFromAddress, wireMonitor } from "./monitor/store";
import { CardsPage } from "./cards/CardsPage";
import { HomePage } from "./home/HomePage";
import { LessonsPage } from "./lessons/LessonsPage";
import { PrizesPage } from "./prizes/PrizesPage";
import { StatsPage } from "./stats/StatsPage";
import { SchedulePage } from "./schedule/SchedulePage";
import { wireSchedule } from "./schedule/wiring";
import { CheckinPage } from "./checkin/CheckinPage";
import { CheckinModals } from "./checkin/Modals";
import { openCheckinFromHash } from "./checkin/store";
import { LocationModal } from "./map/LocationModal";
import { ChatsPage } from "./chats/ChatsPage";
import { DeskPage } from "./desk/DeskPage";
import { DeskModals } from "./desk/Modals";
import { wireDesk } from "./desk/store";
import { OverviewPage } from "./overview/OverviewPage";
import { OverviewModals } from "./overview/Modals";
import { BellsModal } from "./schedule/Modals";
import { SchoolsPage } from "./schools/SchoolsPage";
import { SchoolsModals } from "./schools/Modals";
import { UsersPage } from "./users/UsersPage";
import { UserModal } from "./users/UserModal";
import {
  chatTickSlow, pollOrders, refreshChatBadge, refreshCheckinBadge, refreshDeskBadge,
} from "./shell/badges";
import { Dialogs, showInfo } from "./shell/dialogs";
import {
  anyMenuOpen, applyRole, applyRoute, closeMenus, escapeSections, hasDraft, onHistoryMove, PAGES, resolveSchool, setRoute,
  showPage, syncSchoolTheme, useNav,
} from "./shell/nav";
import { bodyClasses, isAdmin, scopePerms } from "./shell/roles";
import { logout, ShellModals, Side } from "./shell/Shell";

/** Разделы панели (имена — PAGES в shell/nav.ts). */
const SECTIONS: Record<string, (props: { active: boolean }) => ReactNode> = {
  home: HomePage,
  journal: JournalPage,
  prizes: PrizesPage,
  lessons: LessonsPage,
  cards: CardsPage,
  stats: StatsPage,
  schedule: SchedulePage,
  checkin: CheckinPage,
  tasks: DeskPage,
  chats: ChatsPage,
  me: MePage,
  monitor: MonitorPage,
  overview: OverviewPage,
  users: UsersPage,
  schools: SchoolsPage,
};

wireJournal();
wireSchedule();
wireMonitor();
wireDesk();
const NARROW = new Set(["lessons", "users"]);

function Pages() {
  const page = useNav((s) => s.page);
  const mounted = useNav((s) => s.mounted);
  return (
    <div className="shell-main">
      {PAGES.map((name) => {
        const Section = SECTIONS[name];
        const active = page === name;
        if (Section && mounted.includes(name)) return <Section key={name} active={active} />;
        return <main key={name} className={`page${NARROW.has(name) ? " narrow" : ""}${active ? " active" : ""}`} id={`page-${name}`} />;
      })}
    </div>
  );
}

/** Сообщение после перезагрузки из-за входа под другим логином в соседней вкладке. */
function reportSwitchedLogin() {
  const info = takeSwitchedLogin();
  if (!info) return;
  const was = info.was || "—";
  showInfo("Вы вошли под другим логином", <>
    <p>{"Эта вкладка была открыта как "}<b>{was}</b>{", но в этом окне браузера последний вход выполнен как "}<b>{info.now}</b>
      {". Вход один на все вкладки окна (и на все вкладки инкогнито), поэтому панель открыта под "}<b>{info.now}</b>{"."}</p>
    <p>{"Нужен "}<b>{info.was || "другой логин"}</b>{" — войдите заново. Чтобы держать открытыми администратора и учителя одновременно, одного из них откройте в обычном окне, другого — в инкогнито."}</p>
    <div className="row" style={{ marginTop: 14 }}><button className="btn btn-ghost" onClick={() => void logout()}>
      <svg className="ic ic-sm" aria-hidden="true"><use href="#i-logout" /></svg>Войти другим логином</button></div>
  </>);
}

/** Новый снимок: школа, тема, права, счётчики (renderAll). Первый — ещё и адрес. */
function useAfterState(state: PanelState | undefined) {
  const first = useRef(true);
  useEffect(() => {
    if (!state) return;
    resolveSchool(state);
    syncSchoolTheme();
    applyRole();
    if (useNav.getState().page !== "checkin") void refreshCheckinBadge();
    void refreshDeskBadge();
    if (!first.current) return;
    first.current = false;
    // Администратор без адреса раздела начинает с «Обзора»
    if (!window.location.hash.slice(1) && isAdmin(state.me)) showPage("overview");
    applyRoute();
    void refreshChatBadge();
    setRoute(true);
    reportSwitchedLogin();
    openCheckinFromHash();
    openLiveFromAddress();
  }, [state]);
}

/** Классы прав на <body>: по ним CSS прячет разделы и кнопки. */
function useBodyClasses(state: PanelState | undefined) {
  const school = useNav((s) => s.school);
  useEffect(() => {
    if (!state) return;
    for (const [name, on] of Object.entries(bodyClasses(scopePerms(state, school)))) {
      document.body.classList.toggle(name, on);
    }
  }, [state, school]);
}

/** Щелчок мимо меню, Esc, «Назад», закрытие вкладки, таймеры. */
function useGlobalHandlers() {
  useEffect(() => {
    // Путь события, а не target.closest(): нажатая кнопка к этому моменту может быть уже перерисована
    const inside = ".menu-wrap, #classMenu, .cell-login, .cell-act, .row-float, .sg-cell, #cellPop, #navRest, #navMore";
    const onClick = (e: MouseEvent) => {
      if (!e.composedPath().some((el) => (el as Element).matches?.(inside))) closeMenus();
    };
    // Esc — по слоям: окно (его закрывает само окно) → меню и окошки → разделы (панель ученика, журнал класса)
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || modalOpen()) return;
      if (anyMenuOpen()) closeMenus();
      else escapeSections(e);
    };
    const onVisible = () => {
      if (document.hidden) return;
      void refreshDeskBadge();
      chatTickSlow();
    };
    const onUnload = (e: BeforeUnloadEvent) => { if (hasDraft()) { e.preventDefault(); e.returnValue = ""; } };
    document.addEventListener("click", onClick);
    document.addEventListener("keydown", onKey);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("popstate", onHistoryMove);
    window.addEventListener("beforeunload", onUnload);
    // Кнопка «Открыть в панели» из группы «Отметки» ведёт на #checkin-lesson-<номер>
    window.addEventListener("hashchange", openCheckinFromHash);
    const timers = [
      setInterval(() => void pollOrders(), 60000),                                       // покупки учеников
      setInterval(() => { if (!document.hidden) void refreshDeskBadge(true); }, 60000),  // «Задачи»
      setInterval(chatTickSlow, 20000),                                                  // «Сообщения»
    ];
    return () => {
      document.removeEventListener("click", onClick);
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("popstate", onHistoryMove);
      window.removeEventListener("beforeunload", onUnload);
      window.removeEventListener("hashchange", openCheckinFromHash);
      timers.forEach(clearInterval);
    };
  }, []);
}

export function TeacherApp() {
  const { data: state, error } = useStateQuery();
  useAfterState(state);
  useBodyClasses(state);
  useGlobalHandlers();
  useEffect(() => { if (error) toast(error.message, "error"); }, [error]);
  return <>
    <Side />
    <Pages />
    <SidePanel />
    <ShellModals />
    <JournalModals />
    <CheckinModals />
    <LocationModal />
    <DeskModals />
    {/* «Время уроков» открывают «Расписание» и карточка школы */}
    {state ? <BellsModal state={state} /> : null}
    <OverviewModals />
    <UserModal />
    <SchoolsModals />
    <Dialogs />
    <ToastHost duration={3400} />
  </>;
}
