/* «Главная» (#home) — рабочий стол учителя: приветствие, звонок, быстрые переходы, счётчики, «Что осталось сделать»,
   задачи (или просьбы учителей), уроки сегодня и в следующий учебный день, итоги месяца, активность за 16 недель.
   Заменяет static/js/home.js (строки 165–439), homeDeskTodo и renderHomeTasks (desk.js 307–354), homePlans,
   homePlanTile, homePlanTodo (plans.js 376–409) и разметку static/teacher.html (строки 142–198). */
import { useEffect, useState } from "react";
import { formatDay } from "../../../shared/lib/dates";
import { fmt, plural } from "../../../shared/lib/words";
import { Icon } from "../../../shared/ui/Icon";
import { Bell, useNow } from "../bell/BellWidget";
import { bellSchool, bellView } from "../bell/bell";
import { useStateQuery } from "../data/api";
import { loadCheckinMonth, loadDeskHome, loadPlans, plansKey, useSide } from "../data/side";
import type { PanelState, School } from "../data/types";
import { averageAttendance } from "../lib/attendance";
import { ckHours, monthLabel } from "../lib/checkin";
import { DESK_HOME_MAX, DESK_STATUS_TAG, deskDueText, deskLinksText, deskStatusText, deskWho } from "../lib/desk";
import { schoolOrders } from "../lib/orders";
import { planDates, planSummary, type Plan } from "../lib/plans";
import { entriesName, lessonLabel, lessonTileState, schoolSchedule, tagById, type TileState } from "../lib/schedule";
import { isoDate, lessonRoom, shiftDay, sortedClasses, weekMonday } from "../lib/time";
import { classStudents, openJournalAt } from "../journal/store";
import { monthWork } from "../me/cabinet";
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

function Quick({ c, waiting, rewards }: { c: Ctx; waiting: number; rewards: boolean }) {
  const tiles = [
    { page: "journal", icon: "book", title: "Журнал", hint: rewards ? "звёзды и ученики" : "посещаемость и ученики", alert: false },
    { page: "schedule", icon: "clock", title: "Расписание", hint: "уроки по дням", alert: false },
    { page: "monitor", icon: "activity", title: "Опросы", hint: "мониторинг на уроке", alert: false },
  ];
  if (rewards) {
    tiles.push({ page: "prizes", icon: "gift", title: "Призы", alert: waiting > 0,
                 hint: waiting ? `${waiting} ${plural(waiting, "ждёт", "ждут", "ждут")} выдачи` : "витрина школы" });
  }
  void c;
  return (
    <nav className="home-quick" id="homeQuick" aria-label="Быстрый переход">
      {tiles.map((t) => (
        <button key={t.page} type="button" className={`home-quick-btn ${t.alert ? "alert" : ""}`} onClick={() => switchPage(t.page)}>
          <Icon name={t.icon} /><span><b>{t.title}</b><small>{t.hint}</small></span>
        </button>
      ))}
    </nav>
  );
}

function Counters({ c, occurrences, missed }: { c: Ctx; occurrences: Occurrence[]; missed: Occurrence[] }) {
  const checkin = useSide((s) => s.checkin);
  const week = weekProgress(occurrences, c.today, c.minutes);
  const share = week.due ? Math.round((week.done / week.due) * 100) : 0;
  const delta = week.delta > 0 ? `+${week.delta}` : week.delta < 0 ? `−${-week.delta}` : "0";
  const streak = markStreak(occurrences, c.today);
  // Часы за месяц — по отметкам в боте; кто не отмечается (или ответа нет) — уроки по журналу
  const data = checkin && !checkin.error && checkin.month === monthKey(c.now) ? checkin.data : null;
  const work = monthWork(c.state.lessons, c.admin ? null : c.state.me?.id, c.now, homeClassIds(c));
  return (
    <div className="tiles stat-tiles home-counters" id="homeCounters">
      <div className="tile">
        <span>Не отмечены</span><b>{missed.length}</b>
        {missed.length ? <small>проведены, но не отмечены в журнале</small> : <small className="home-ok">всё отмечено</small>}
      </div>
      <div className="tile">
        <span>На этой неделе</span><b>{`${week.done} `}<span className="home-of">{`из ${week.due}`}</span></b>
        <span className="meter" role="img" aria-label={`Отмечено ${week.done} из ${week.due}`}><i style={{ width: `${share}%` }} /></span>
        <small>{`к прошлой неделе ${delta}`}</small>
      </div>
      <div className="tile">
        <span>Дней подряд</span><b>{streak}</b>
        <small>{streak ? "учебные дни, когда отмечены все уроки" : "отметьте все уроки дня"}</small>
      </div>
      {data && data.tracked && data.summary ? (
        <div className="tile">
          <span>Часы за месяц</span><b>{`${ckHours(data.summary.hours)} ч`}</b>
          <small>{`опозданий: ${data.summary.late || 0}`}</small>
        </div>
      ) : (
        <div className="tile">
          <span>Уроков за месяц</span><b>{work.lessons}</b>
          <small>{work.classes ? `${work.classes} ${plural(work.classes, "класс", "класса", "классов")}` : "по журналу"}</small>
        </div>
      )}
    </div>
  );
}

function Todo({ c, missed, waiting }: { c: Ctx; missed: Occurrence[]; waiting: number }) {
  const deskHome = useSide((s) => s.deskHome);
  const plansAll = useSide((s) => (s.plans && s.plans.school === c.key ? s.plans.plans : null));
  const rows: React.ReactNode[] = [];
  // Задачи на сегодня и просроченные (руководству — новые просьбы)
  if (deskHome && canDesk(c.state.me)) {
    if (deskHome.kind === "request") {
      const fresh = deskHome.tasks.filter((t) => t.status === "new").length;
      if (fresh) {
        rows.push(
          <div className="home-todo" key="desk">
            <span className="home-todo-ic"><Icon name="clipboard" /></span>
            <span className="home-what"><b>{`Новых просьб: ${fresh}`}</b><small>учителя ждут ответа</small></span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => links.openDeskList("request")}>Просьбы</button>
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
      const s = plan.status;
      rows.push(
        <div className="home-todo" key={`p${plan.id}`}>
          <span className="home-todo-ic late"><Icon name="calendar" /></span>
          <span className="home-what"><b>{`${plan.class_name} — не успеваем по плану на ${s.behind} ${plural(s.behind, "урок", "урока", "уроков")}`}</b>
            <small>{`${[plan.note, planDates(plan.date_from, plan.date_to)].filter(Boolean).join(" · ")} · проведено ${s.held} из ${s.planned}, впереди ${s.ahead}`}</small></span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => links.openPlans()}>План</button>
        </div>,
      );
    }
  }
  if (waiting) {
    rows.push(
      <div className="home-todo" key="prizes">
        <span className="home-todo-ic"><Icon name="gift" /></span>
        <span className="home-what"><b>{`${waiting} ${plural(waiting, "приз ждёт", "приза ждут", "призов ждут")} выдачи`}</b>
          <small>ученики купили сами — отдайте и отметьте выдачу</small></span>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => switchPage("prizes")}>Призы</button>
      </div>,
    );
  }
  for (const item of missed) {
    const [, m, d] = item.date.split("-");
    const ids = item.dueIds.length ? item.dueIds : item.classIds;
    const teacher = c.admin ? [...new Set(item.entries.map((e) => staffName(c.state, e.user_id)).filter(Boolean))].join(", ") : "";
    const where = c.all ? schoolName(c, item.school) : "";      // во «Всех школах» — чей урок
    rows.push(
      <div className="home-todo" key={`m${item.date}${item.start}${ids.join("+")}`}>
        <span className="home-todo-ic"><Icon name="book" /></span>
        <span className="home-what"><b>{`${homeClassNames(c, item)} · ${d}.${m} · ${homeLessonLabel(c, item)}`}</b>
          <small>{`${[where, teacher].filter(Boolean).map((t) => `${t} · `).join("")}урок не отмечен в журнале`}</small></span>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => openJournalAt(item.date, ids)}>Открыть журнал</button>
      </div>,
    );
  }
  const shown = rows.slice(0, HOME_TODO_MAX);
  const more = rows.length - shown.length;
  return (
    <div className="card home-list" id="homeTodo">
      {shown.length ? <>{shown}{more ? <p className="home-more">{`ещё ${more}`}</p> : null}</>
        : <p className="home-empty home-all-done"><Icon name="check-circle" />Всё сделано</p>}
    </div>
  );
}

function Tasks({ state }: { state: PanelState }) {
  const deskHome = useSide((s) => s.deskHome);
  const admin = isAdmin(state.me);
  const hidden = !canDesk(state.me);
  const now = new Date();
  let body: React.ReactNode = null;
  if (!hidden) {
    if (!deskHome) body = <p className="home-empty">Загружаем…</p>;
    else if (!deskHome.tasks.length) {
      body = <p className="home-empty home-all-done"><Icon name="check-circle" />{admin ? "Новых просьб нет" : "Открытых задач нет — всё выполнено"}</p>;
    } else {
      const items = deskHome.tasks.slice(0, DESK_HOME_MAX);
      const more = deskHome.tasks.length - items.length;
      body = <>
        {items.map((task) => {
          const due = deskDueText(task.due, now);
          const meta = [admin ? deskWho(task, true) : due.text, deskLinksText(task)].filter(Boolean).join(" · ");
          return (
            <button key={task.id} type="button" className="home-row desk-home-row" onClick={() => links.openDeskTask(task.id)}>
              <span className="home-what"><b>{task.title}</b><small className={!admin && due.late ? "desk-late" : ""}>{meta}</small></span>
              <span className={`tag ${DESK_STATUS_TAG[task.status] || ""}`}>{deskStatusText(task)}</span>
            </button>
          );
        })}
        {more ? <p className="home-more">{`ещё ${more}`}</p> : null}
      </>;
    }
  }
  return (
    <section className="j-sec desk-only" id="homeTasksSec" aria-labelledby="homeTasksTitle" hidden={hidden}>
      <div className="home-sec-head">
        <h2 className="caps j-sec-title" id="homeTasksTitle">{admin ? "Просьбы учителей" : "Задачи"}</h2>
        <button type="button" className="btn btn-link btn-sm" onClick={() => links.openDeskList()}>Все задачи<Icon name="chevron-right" className="ic ic-sm" decorative={false} /></button>
      </div>
      <div className="card home-list" id="homeTasks">{body}</div>
    </section>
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

function Month({ c, rewards, offset, setOffset }: { c: Ctx; rewards: boolean; offset: number; setOffset: (n: number) => void }) {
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
        <div className="tile"><span>Проведено уроков</span><b>{work.lessons}</b><small>{monthLabel(key)}</small></div>
        <div className="tile"><span>Классов</span><b>{work.classes}</b><small>с отмеченными уроками</small></div>
        <div className="tile"><span>Посещаемость</span><b>{rate === null ? "—" : `${rate}%`}</b>
          <small>{c.admin ? "на уроках школы" : "на моих уроках"}</small></div>
        {rewards ? <div className="tile"><span>Выдано звёзд</span><b className="nw">{`${fmt(work.stars)} ★`}</b>
          <small>за отмеченные уроки</small></div> : null}
        {offset === 0 && sum && sum.count ? (
          <button type="button" className="tile tile-btn home-plan-tile" onClick={() => links.openPlans()}>
            <span>По плану проведено</span><b>{`${sum.held} `}<span className="home-of">{`из ${sum.planned}`}</span></b>
            <span className="meter" role="img" aria-label={`Проведено ${sum.held} из ${sum.planned}`}><i style={{ width: `${share}%` }} /></span>
            <small>{`${sum.count} ${plural(sum.count, "план", "плана", "планов")} · ${c.admin ? "все классы" : "мои классы"}`}</small>
          </button>
        ) : null}
      </div>
    </section>
  );
}

function Activity({ c }: { c: Ctx }) {
  const grid = activityGrid(homeMarked(c), c.today, HOME_ACTIVITY_WEEKS);
  const dayNames = ["Пн", "", "Ср", "", "Пт", "", ""];
  const monthName = (ym: string) => HOME_MONTHS_SHORT[Number(ym.slice(5)) - 1];
  // На телефоне видны последние 8 недель — их первой колонке тоже нужна подпись месяца
  const phoneFirst = grid.columns.length - 8;
  return (
    <section className="j-sec" id="homeActivitySec" aria-labelledby="homeActivityTitle">
      <div className="home-sec-head"><h2 className="caps j-sec-title" id="homeActivityTitle">Активность</h2></div>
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
  // Каждый заход: задачи, план занятий школы, отметки за месяц (у каждого — свой срок свежести). До первого
  // захода «Главная» только стоит в разметке: открыли панель на другом разделе — её данные не грузим
  useEffect(() => {
    if (!state || !active || !visit) return;
    void loadDeskHome();
    void loadPlans(key);
    void loadCheckinMonth(monthKey(new Date()));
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
    return (
      <main className={className} id="page-home">
        {hello}
        <Bell id="homeBell" state={state} school={{ scope: schoolId }} />
        <nav className="home-quick" id="homeQuick" aria-label="Быстрый переход" />
        <div className="tiles stat-tiles home-counters" id="homeCounters">
          <div className="tile home-note">{isAdmin(me) ? "Школ пока нет — добавьте первую в меню «Школа»." : "Вам пока не открыта ни одна школа."}</div>
        </div>
        <section className="j-sec" aria-labelledby="homeTodoTitle">
          <h2 className="caps j-sec-title" id="homeTodoTitle">Что осталось сделать</h2>
          <div className="card home-list" id="homeTodo" />
        </section>
        <Tasks state={state} />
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
      <Quick c={c} waiting={waiting} rewards={rewards} />
      <Counters c={c} occurrences={occurrences} missed={missed} />

      <section className="j-sec" aria-labelledby="homeTodoTitle">
        <h2 className="caps j-sec-title" id="homeTodoTitle">Что осталось сделать</h2>
        <Todo c={c} missed={missed} waiting={waiting} />
      </section>

      <Tasks state={state} />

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

      <div className="home-grid">
        <Month c={c} rewards={rewards} offset={offset} setOffset={setOffset} />
        <Activity c={c} />
      </div>
    </main>
  );
}
