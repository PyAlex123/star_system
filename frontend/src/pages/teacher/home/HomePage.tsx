/* «Главная» (#home) — одна стартовая страница для всех, кто учит, и для администратора: приветствие, звонок,
   «Требует внимания» (в каждой строке одно действие), «Сейчас на занятии» (администратору — блок бывшего «Обзора»),
   уроки сегодня и в следующий учебный день, итоги месяца плитками-ссылками, активность учителя за 16 недель.
   «Обзор» слит с «Главной», повторы меню и отдельный список задач убраны — решение владельца 05.12.2026
   (docs/design/UX-AUDIT-2026-12-05.md). Основа — static/js/home.js (строки 165–439), homeDeskTodo (desk.js 307–354),
   homePlans, homePlanTile, homePlanTodo (plans.js 376–409). */
import { useEffect, useState } from "react";
import { formatDay } from "../../../shared/lib/dates";
import { fmt, plural } from "../../../shared/lib/words";
import { Icon } from "../../../shared/ui/Icon";
import { Bell, useNow } from "../bell/BellWidget";
import { bellSchool, bellView } from "../bell/bell";
import { useStateQuery } from "../data/api";
import { loadDeskHome, loadPlans, plansKey, useSide } from "../data/side";
import type { PanelState, School } from "../data/types";
import { averageAttendance } from "../lib/attendance";
import { monthLabel } from "../lib/checkin";
import { deskDueText, deskLinksText, deskWho } from "../lib/desk";
import { schoolOrders } from "../lib/orders";
import { planDates, planSummary, type Plan } from "../lib/plans";
import { entriesName, lessonLabel, lessonTileState, schoolSchedule, tagById, type TileState } from "../lib/schedule";
import { isoDate, lessonRoom, shiftDay, sortedClasses, weekMonday } from "../lib/time";
import { classStudents, openJournalAt } from "../journal/store";
import { monthWork } from "../me/cabinet";
import { showCheckin } from "../checkin/store";
import { NowSection, useOverviewNow } from "../overview/Blocks";
import { ovNum } from "../overview/logic";
import { useBadges } from "../shell/badges";
import { links } from "../shell/links";
import { schoolOf, switchPage, useNav } from "../shell/nav";
import { allSchools, canDesk, isAdmin, postsLabel, scopeClasses, scopePerms, staffName, teachSchools } from "../shell/roles";
import {
  activityGrid, HOME_ACTIVITY_WEEKS, HOME_MONTHS_SHORT, HOME_TODO_MAX, homeOccurrences, missedLessons, markStreak,
  nextSchoolDay, weekProgress, type Occurrence,
} from "./logic";

const TILE_STATE: Record<TileState, string> = { done: "проведён", now: "идёт сейчас", next: "следующий", past: "не отмечен", later: "", gone: "" };

const monthKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;

interface Ctx {
  state: PanelState;
  /** Школы «Главной»: выбранная или (во «Всех школах») все, где я веду уроки. */
  schools: School[];
  all: boolean;
  /** Ключ планов: id школы или "all". */
  key: number | "all" | null;
  admin: boolean;
  teaches: boolean;
  today: string;
  minutes: number;
  now: Date;
}

/* ── Что считать: мои занятия и уроки (руководству центра — всей школы) ── */

/** Занятия «Главной» в школе: мои; руководству центра — всех учителей. */
function homeEntries(c: Ctx, schoolId: number) {
  const all = schoolSchedule(c.state, schoolId);
  return c.admin ? all : all.filter((e) => e.user_id === c.state.me?.id);
}

/** Уроки по расписанию с from по to во всех школах «Главной». Номера уроков у школ свои — уроки считаются
 *  по школам, у каждого — school. */
function homeItems(c: Ctx, from: string, to: string): Occurrence[] {
  return c.schools
    .flatMap((s) => homeOccurrences(homeEntries(c, s.id), c.state.lessons, from, to).map((o) => ({ ...o, school: s.id })))
    .sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start));
}

/** Классы школ «Главной» — для записей журнала и итогов месяца. */
function homeClassIds(c: Ctx): Set<number> {
  return new Set(c.schools.flatMap((s) => sortedClasses(c.state.classes, s.id)).map((x) => x.id));
}

function schoolName(c: Ctx, id: number | undefined): string {
  return c.state.schools.find((s) => s.id === id)?.name || "";
}

function homeMarked(c: Ctx) {
  const ids = homeClassIds(c);
  return (c.state.lessons || []).filter((l) => ids.has(l.class_id) && (c.admin || l.user_id === c.state.me?.id));
}

/** Классы урока по порядку списка классов: «5-А + 5-Б». */
function homeClassNames(c: Ctx, item: Occurrence): string {
  const order = new Map(scopeClasses(c.state, c.all ? null : c.schools[0]?.id ?? null).map((x, i) => [x.id, i]));
  return entriesName(c.state, [...item.entries].sort((a, b) => (order.get(a.class_id) ?? 0) - (order.get(b.class_id) ?? 0)));
}

/** Подпись урока: школа (во «Всех школах»), метка, номер урока, кабинет, учитель (руководству центра). */
function homeLessonMeta(c: Ctx, item: Occurrence): string {
  const room = lessonRoom(item.entries, c.state.classes);
  const teachers = c.admin ? [...new Set(item.entries.map((e) => staffName(c.state, e.user_id)).filter(Boolean))] : [];
  const tag = tagById(c.state, item.entries[0]?.tag)?.name || "";
  const school = c.all ? schoolName(c, item.school) : "";      // во «Всех школах» — чей урок
  return [school, tag, item.lesson ? homeLessonLabel(c, item) : "", room ? `каб. ${room}` : "", ...teachers].filter(Boolean).join(" · ");
}

/** «2-й урок» (по звонкам школы урока) или время начала, если занятие не по звонкам. */
function homeLessonLabel(c: Ctx, item: Occurrence): string {
  const school = c.state.schools.find((s) => s.id === item.school) || c.schools[0] || null;
  return item.lesson ? lessonLabel(school, item.lesson) : item.start;
}

/** Мои планы: учителю — классы, где он ведёт занятия; руководству центра — все классы школы (во «Всех школах» —
 *  школ, где я веду уроки). */
function homePlans(c: Ctx, plans: Plan[] | null): Plan[] | null {
  if (!plans) return null;
  const schools = new Set(c.schools.map((s) => s.id));
  return plans.filter((p) => schools.has(p.school_id!) && (c.admin || p.teachers.includes(c.state.me?.id)));
}

/* ── Блоки ── */

/** Сколько просьб учителей показать строками; остальные — одной строкой «ещё N». */
const HOME_REQUESTS_MAX = 3;

/** «Каримова Д. Р.» — в сводной строке про неотмеченные уроки. */
function shortName(name: string): string {
  const [last, ...rest] = name.trim().split(/\s+/);
  return [last, ...rest.map((part) => `${part[0]}.`)].join(" ");
}

function Todo({ c, missed, waiting }: { c: Ctx; missed: Occurrence[]; waiting: number }) {
  const deskHome = useSide((s) => s.deskHome);
  const plansAll = useSide((s) => (s.plans && s.plans.school === c.key ? s.plans.plans : null));
  const queue = useBadges((s) => s.checkin);
  const [missedOpen, setMissedOpen] = useState(false);
  const rows: React.ReactNode[] = [];
  // Администратору: уроки учителей, которые ждут его решения в «Отметках»
  if (c.admin && queue) {
    rows.push(
      <div className="home-todo" key="queue">
        <span className="home-todo-ic late"><Icon name="check-circle" /></span>
        <span className="home-what"><b>{`${queue} ${plural(queue, "урок ждёт", "урока ждут", "уроков ждут")} вашего решения`}</b>
          <small>учитель не отметился на уроке или отметка спорная — засчитать урок или нет</small></span>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => showCheckin("queue")}>Решить</button>
      </div>,
    );
  }
  // Задачи на сегодня и просроченные (руководству — новые просьбы учителей)
  if (deskHome && canDesk(c.state.me)) {
    if (deskHome.kind === "request") {
      const fresh = deskHome.tasks.filter((t) => t.status === "new");
      for (const task of fresh.slice(0, HOME_REQUESTS_MAX)) {
        rows.push(
          <div className="home-todo" key={`r${task.id}`}>
            <span className="home-todo-ic"><Icon name="clipboard" /></span>
            <span className="home-what"><b>{task.title}</b>
              <small>{["просьба", deskWho(task, true), deskLinksText(task)].filter(Boolean).join(" · ")}</small></span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => links.openDeskTask(task.id)}>Ответить</button>
          </div>,
        );
      }
      const rest = fresh.length - HOME_REQUESTS_MAX;
      if (rest > 0) {
        rows.push(
          <div className="home-todo" key="desk">
            <span className="home-todo-ic"><Icon name="clipboard" /></span>
            <span className="home-what"><b>{`Ещё ${rest} ${plural(rest, "просьба", "просьбы", "просьб")} учителей`}</b><small>ждут ответа</small></span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => links.openDeskList("request")}>Все просьбы</button>
          </div>,
        );
      }
    } else {
      for (const task of deskHome.tasks.filter((t) => t.box === "overdue" || t.box === "today")) {
        const due = deskDueText(task.due, c.now);
        rows.push(
          <div className="home-todo" key={`t${task.id}`}>
            <span className={`home-todo-ic ${due.late ? "late" : ""}`}><Icon name="clipboard" /></span>
            <span className="home-what"><b>{task.title}</b>
              <small><span className={due.late ? "desk-late" : ""}>{due.text}</span>{` · ${deskWho(task, false)}`}</small></span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => links.openDeskTask(task.id)}>Открыть</button>
          </div>,
        );
      }
    }
  }
  // Где не успеваем по плану занятий
  const plans = homePlans(c, plansAll);
  if (plans) {
    for (const plan of planSummary(plans, c.today).behind) {
      const st = plan.status;
      rows.push(
        <div className="home-todo" key={`p${plan.id}`}>
          <span className="home-todo-ic late"><Icon name="calendar" /></span>
          <span className="home-what"><b>{`${plan.class_name} — не успеваем по плану на ${st.behind} ${plural(st.behind, "урок", "урока", "уроков")}`}</b>
            <small>{`${[plan.note, planDates(plan.date_from, plan.date_to)].filter(Boolean).join(" · ")} · проведено ${st.held} из ${st.planned}, впереди ${st.ahead}`}</small></span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => links.openPlans()}>Открыть план</button>
        </div>,
      );
    }
  }
  if (waiting) {
    rows.push(
      <div className="home-todo" key="prizes">
        <span className="home-todo-ic"><Icon name="gift" /></span>
        <span className="home-what"><b>{`${waiting} ${plural(waiting, "приз ждёт", "приза ждут", "призов ждут")} выдачи`}</b>
          <small>ученики купили сами — отдайте приз и отметьте выдачу</small></span>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => switchPage("prizes")}>Выдать</button>
      </div>,
    );
  }
  const missedRow = (item: Occurrence, sub: boolean) => {
    const [, m, d] = item.date.split("-");
    const ids = item.dueIds.length ? item.dueIds : item.classIds;
    const teacher = c.admin ? [...new Set(item.entries.map((e) => staffName(c.state, e.user_id)).filter(Boolean))].join(", ") : "";
    const where = c.all ? schoolName(c, item.school) : "";      // во «Всех школах» — чей урок
    return (
      <div className={`home-todo${sub ? " sub" : ""}`} key={`m${item.date}${item.start}${ids.join("+")}`}>
        <span className="home-todo-ic"><Icon name="book" /></span>
        <span className="home-what"><b>{`${homeClassNames(c, item)} · ${d}.${m} · ${homeLessonLabel(c, item)}`}</b>
          <small>{`${[where, teacher].filter(Boolean).map((t) => `${t} · `).join("")}урок не отмечен в журнале`}</small></span>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => openJournalAt(item.date, ids)}>{c.admin ? "Открыть журнал" : "Отметить урок"}</button>
      </div>
    );
  };
  // Учителю его неотмеченные уроки — строками. Администратору это дело учителей: одна строка, список — по кнопке
  let extra: React.ReactNode[] = [];
  if (c.admin && missed.length) {
    const byTeacher = new Map<string, number>();
    for (const item of missed) {
      for (const name of new Set(item.entries.map((e) => staffName(c.state, e.user_id)).filter(Boolean))) {
        byTeacher.set(name, (byTeacher.get(name) || 0) + 1);
      }
    }
    const who = [...byTeacher].map(([name, n]) => `${shortName(name)} — ${n}`).join(", ");
    rows.push(
      <div className="home-todo" key="missed">
        <span className="home-todo-ic"><Icon name="book" /></span>
        <span className="home-what"><b>{`${missed.length} ${plural(missed.length, "урок не отмечен", "урока не отмечены", "уроков не отмечены")} в журнале`}</b>
          <small>{who ? `учителя провели урок, но не отметили его: ${who}` : "уроки прошли, а в журнале их нет"}</small></span>
        <button type="button" className="btn btn-ghost btn-sm" aria-expanded={missedOpen} onClick={() => setMissedOpen(!missedOpen)}>
          {missedOpen ? "Свернуть" : "Показать"}</button>
      </div>,
    );
    if (missedOpen) extra = missed.map((item) => missedRow(item, true));
  } else {
    for (const item of missed) rows.push(missedRow(item, false));
  }
  const shown = rows.slice(0, HOME_TODO_MAX);
  const more = rows.length - shown.length;
  return (
    <div className="card home-list" id="homeTodo">
      {shown.length ? <>{shown}{extra}{more ? <p className="home-more">{`ещё ${more}`}</p> : null}</>
        : <p className="home-empty home-all-done"><Icon name="check-circle" />Сейчас ничего не требует внимания</p>}
    </div>
  );
}

function Day({ c, id, items, open }: { c: Ctx; id: string; items: Occurrence[]; open: boolean }) {
  if (!items.length) return <div className="card home-list" id={id}><p className="home-empty">Уроков нет</p></div>;
  return (
    <div className="card home-list" id={id}>
      {items.map((item, i) => {
        let kind = lessonTileState(item.start, item.end, item.date, c.today, c.minutes, item.held);
        if (kind === "past" && !item.dueIds.length) kind = "later";
        const label = TILE_STATE[kind] || "";
        const ids = item.dueIds.length ? item.dueIds : item.classIds;
        const meta = homeLessonMeta(c, item);
        const inner = <>
          <span className="home-time">{item.start}<small>{`–${item.end}`}</small></span>
          <span className="home-what"><b>{homeClassNames(c, item)}</b>{meta ? <small>{meta}</small> : null}</span>
          {label ? <span className={`home-state ${kind}`}>{label}</span> : <span />}
        </>;
        return open && c.teaches
          ? <button key={i} type="button" className="home-row" onClick={() => openJournalAt(item.date, ids)} title="Открыть журнал">{inner}</button>
          : <div key={i} className="home-row">{inner}</div>;
      })}
    </div>
  );
}

/** Плитка-ссылка: цифра ведёт в раздел, из которого она посчитана (стрелка — знак, что нажимается). */
function GoTile({ onClick, className = "", children }: { onClick: () => void; className?: string; children: React.ReactNode }) {
  return (
    <button type="button" className={`tile tile-btn ${className}`} onClick={onClick}>
      {children}<Icon name="chevron-right" className="ic ic-sm tile-go" />
    </button>
  );
}

/** Итоги месяца: 3–5 цифр по роли. hours — часы месяца по табелю (администратору). */
function Summary({ c, rewards, offset, setOffset, occurrences, hours }: {
  c: Ctx; rewards: boolean; offset: number; setOffset: (n: number) => void; occurrences: Occurrence[]; hours: number | null;
}) {
  const plansAll = useSide((s) => (s.plans && s.plans.school === c.key ? s.plans.plans : null));
  const month = new Date(c.now.getFullYear(), c.now.getMonth() + offset, 1);
  const work = monthWork(c.state.lessons, c.admin ? null : c.state.me?.id, month, homeClassIds(c));
  // Средняя посещаемость моих уроков за месяц (руководству — всех уроков школы)
  const key = monthKey(month);
  const sizes = Object.fromEntries([...homeClassIds(c)].map((id) => [id, classStudents(c.state, id).length]));
  const rate = averageAttendance(homeMarked(c).filter((l) => String(l.date).startsWith(key)), sizes);
  // План занятий — по действующим планам на сегодня (не зависит от выбранного месяца)
  const plans = homePlans(c, plansAll);
  const sum = plans ? planSummary(plans, isoDate(new Date())) : null;
  const share = sum?.planned ? Math.round((sum.held / sum.planned) * 100) : 0;
  const week = weekProgress(occurrences, c.today, c.minutes);
  const weekShare = week.due ? Math.round((week.done / week.due) * 100) : 0;
  const delta = week.delta > 0 ? `+${week.delta}` : week.delta < 0 ? `−${-week.delta}` : "0";
  return (
    <section className="j-sec" aria-labelledby="homeMonthTitle">
      <div className="home-sec-head">
        <h2 className="caps j-sec-title" id="homeMonthTitle">Итоги месяца</h2>
        <div className="seg" id="homeMonthSeg" role="radiogroup" aria-label="Месяц">
          <button type="button" role="radio" aria-checked={offset === 0} onClick={() => setOffset(0)}>Этот месяц</button>
          <button type="button" role="radio" aria-checked={offset === -1} onClick={() => setOffset(-1)}>Прошлый</button>
        </div>
      </div>
      <div className="tiles home-month" id="homeMonth">
        {/* Учителю — его неделя: сколько уроков из положенных уже отмечено */}
        {!c.admin && offset === 0 ? (
          <GoTile onClick={() => switchPage("journal")}>
            <span>Отмечено на этой неделе</span><b>{`${week.done} `}<span className="home-of">{`из ${week.due}`}</span></b>
            <span className="meter" role="img" aria-label={`Отмечено ${week.done} из ${week.due}`}><i style={{ width: `${weekShare}%` }} /></span>
            <small>{`к прошлой неделе ${delta}`}</small>
          </GoTile>
        ) : null}
        <GoTile onClick={() => switchPage("lessons")}>
          <span>Проведено уроков</span><b>{work.lessons}</b>
          <small>{`${monthLabel(key)}${work.classes ? ` · ${work.classes} ${plural(work.classes, "класс", "класса", "классов")}` : ""}`}</small>
        </GoTile>
        {c.admin && offset === 0 && hours !== null ? (
          <GoTile onClick={() => showCheckin("sheet")}>
            <span>Часов учителей</span><b>{ovNum(hours)}</b><small>засчитано за месяц — табель</small>
          </GoTile>
        ) : null}
        {rewards ? (
          <GoTile onClick={() => switchPage("stats")}>
            <span>Посещаемость</span><b>{rate === null ? "—" : `${rate}%`}</b><small>{c.admin ? "на уроках школы" : "на моих уроках"}</small>
          </GoTile>
        ) : (
          <div className="tile"><span>Посещаемость</span><b>{rate === null ? "—" : `${rate}%`}</b>
            <small>{c.admin ? "на уроках школы" : "на моих уроках"}</small></div>
        )}
        {rewards ? (
          <GoTile onClick={() => switchPage("stats")}>
            <span>Выдано звёзд</span><b className="nw">{`${fmt(work.stars)} ★`}</b><small>за отмеченные уроки</small>
          </GoTile>
        ) : null}
        {offset === 0 && sum && sum.count ? (
          <GoTile className="home-plan-tile" onClick={() => links.openPlans()}>
            <span>По плану проведено</span><b>{`${sum.held} `}<span className="home-of">{`из ${sum.planned}`}</span></b>
            <span className="meter" role="img" aria-label={`Проведено ${sum.held} из ${sum.planned}`}><i style={{ width: `${share}%` }} /></span>
            <small>{`${sum.count} ${plural(sum.count, "план", "плана", "планов")} · ${c.admin ? "все классы" : "мои классы"}`}</small>
          </GoTile>
        ) : null}
      </div>
    </section>
  );
}

function Activity({ c, streak }: { c: Ctx; streak: number }) {
  const grid = activityGrid(homeMarked(c), c.today, HOME_ACTIVITY_WEEKS);
  const dayNames = ["Пн", "", "Ср", "", "Пт", "", ""];
  const monthName = (ym: string) => HOME_MONTHS_SHORT[Number(ym.slice(5)) - 1];
  // На телефоне видны последние 8 недель — их первой колонке тоже нужна подпись месяца
  const phoneFirst = grid.columns.length - 8;
  return (
    <section className="j-sec" id="homeActivitySec" aria-labelledby="homeActivityTitle">
      <div className="home-sec-head">
        <h2 className="caps j-sec-title" id="homeActivityTitle">Активность</h2>
        {streak ? <span className="home-streak" id="homeStreak">{`${streak} ${plural(streak, "учебный день", "учебных дня", "учебных дней")} подряд отмечены все уроки`}</span> : null}
      </div>
      <div className="card home-activity" id="homeActivity">
        <div className="home-act" role="img" aria-label={`Отмечено уроков за ${HOME_ACTIVITY_WEEKS} недель: ${grid.total}`}>
          <span className="home-act-days" aria-hidden="true"><span />{dayNames.map((n, i) => <span key={i}>{n}</span>)}</span>
          <span className="home-act-weeks">
            {grid.columns.map((column, i) => (
              <span className="home-act-col" key={column.monday}>
                {column.month ? <span className="home-act-month">{monthName(column.month)}</span>
                  : i === phoneFirst ? <span className="home-act-month phone">{monthName(column.monday.slice(0, 7))}</span>
                  : <span className="home-act-month" />}
                {column.days.map((day) => (
                  <span key={day.date} className={`home-act-cell l${day.level}${day.future ? " future" : ""}`}
                        title={day.future ? undefined : `${formatDay(day.date, { year: false })}: ${day.count} ${plural(day.count, "урок", "урока", "уроков")}`} />
                ))}
              </span>
            ))}
          </span>
        </div>
        <div className="home-act-legend" aria-hidden="true">меньше
          {[0, 1, 2, 3, 4].map((l) => <span key={l} className={`home-act-cell l${l}`} />)}
          больше</div>
      </div>
    </section>
  );
}

/** Перерисовка при смене урока или перемены (как tickBells для #homeBell). */
function useBellKey(state: PanelState | undefined, schoolId: number | null): string {
  const now = useNow(1000);
  return state ? bellView(state, bellSchool(state, schoolId, now), now)?.key || "" : "";
}

export function HomePage({ active }: { active: boolean }) {
  const { data: state } = useStateQuery();
  const schoolId = useNav((s) => s.school);
  const visit = useNav((s) => s.visits.home || 0);
  const [offset, setOffset] = useState(0);
  const school = schoolOf(state, schoolId);
  const all = allSchools(state, schoolId);
  const key = plansKey(schoolId, all);
  useNow(60000);
  useBellKey(state, schoolId);
  // Администратору — кто сейчас на занятии и часы месяца (данные бывшего «Обзора»)
  const overview = useOverviewNow(active && visit > 0, visit);
  // Каждый заход: задачи и план занятий школы (у каждого — свой срок свежести). До первого захода «Главная»
  // только стоит в разметке: открыли панель на другом разделе — её данные не грузим
  useEffect(() => {
    if (!state || !active || !visit) return;
    void loadDeskHome();
    void loadPlans(key);
  }, [visit, active, key, Boolean(state)]); // eslint-disable-line react-hooks/exhaustive-deps

  const className = `page${active ? " active" : ""}`;
  if (!state) return <main className={className} id="page-home" />;
  const me = state.me;
  const now = new Date();
  const today = isoDate(now);
  const minutes = now.getHours() * 60 + now.getMinutes();
  const perms = scopePerms(state, schoolId);
  const schools = teachSchools(state, schoolId);
  const hello = (
    <section className="card home-hello" aria-labelledby="homeGreeting">
      <div className="home-hello-main">
        <span className="caps" id="homeDate">{formatDay(today, { weekday: true, year: false })}</span>
        <h1 className="page-title" id="homeGreeting">{me.name ? `Здравствуйте, ${me.name}` : "Здравствуйте"}</h1>
      </div>
      <div className="home-hello-side">
        <b id="homeSchool">{all ? `Все школы · ${schools.length} ${plural(schools.length, "школа", "школы", "школ")}` : school?.name || ""}</b>
        <span id="homePosts">{schools.length ? postsLabel(me, schoolId) : ""}</span>
      </div>
    </section>
  );
  if (!schools.length) {
    // Пустая панель: одно понятное первое действие
    return (
      <main className={className} id="page-home">
        {hello}
        <div className="card empty home-first" id="homeFirst">
          <Icon name="school" className="ic ic-xl" />
          {isAdmin(me) ? <>
            <b>Начните со школы</b>
            Добавьте первую школу — потом в неё сотрудников, классы и расписание.
            <button type="button" className="btn" onClick={() => switchPage("schools")}><Icon name="plus" className="ic ic-sm" />Добавить школу</button>
          </> : <>
            <b>Вам пока не открыта ни одна школа</b>
            Попросите администратора добавить вас в школу учителем.
          </>}
        </div>
      </main>
    );
  }
  const c: Ctx = { state, schools, all, key, admin: perms.admin, teaches: perms.teaches, today, minutes, now };
  // Уроки отмечаются в любой школе (без наград — посещаемостью); звёзды и призы — только с наградами
  const rewards = perms.rewards;
  // Следующий учебный день — по самой длинной неделе среди школ (у одной из них может быть суббота)
  const nextDay = nextSchoolDay(today, Math.max(...schools.map((s) => s.days || 5)));
  const from = shiftDay(weekMonday(today), -7 * (HOME_ACTIVITY_WEEKS - 1));
  const occurrences = homeItems(c, from, nextDay);
  const missed = missedLessons(occurrences, today, minutes);
  const waiting = rewards ? schoolOrders(state, schoolId, "waiting").length : 0;
  return (
    <main className={className} id="page-home">
      {hello}
      <Bell id="homeBell" state={state} school={{ scope: schoolId }} />

      <section className="j-sec" aria-labelledby="homeTodoTitle">
        <h2 className="caps j-sec-title" id="homeTodoTitle">Требует внимания</h2>
        <Todo c={c} missed={missed} waiting={waiting} />
      </section>

      {perms.admin ? <NowSection groups={overview.groups} sec={overview.sec} /> : null}

      <div className="home-grid">
        <section className="j-sec" aria-labelledby="homeTodayTitle">
          <h2 className="caps j-sec-title" id="homeTodayTitle">Уроки сегодня</h2>
          <Day c={c} id="homeToday" items={occurrences.filter((o) => o.date === today)} open />
        </section>
        <section className="j-sec" aria-labelledby="homeNextTitle">
          <h2 className="caps j-sec-title" id="homeNextTitle">{nextDay === shiftDay(today, 1)
            ? "Уроки завтра" : `Уроки ${formatDay(nextDay, { weekday: true, year: false })}`}</h2>
          <Day c={c} id="homeNext" items={occurrences.filter((o) => o.date === nextDay)} open={false} />
        </section>
      </div>

      <Summary c={c} rewards={rewards} offset={offset} setOffset={setOffset} occurrences={occurrences}
               hours={overview.sheet ? overview.sheet.grand.done : null} />
      {/* Личная сетка активности — учителю; администратору хватает итогов */}
      {perms.admin ? null : <Activity c={c} streak={markStreak(occurrences, today)} />}
    </main>
  );
}
