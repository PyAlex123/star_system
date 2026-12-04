/* «Расписание» (#schedule, #schedule/plan, #schedule/teachers): таблица «дни × уроки» школы с окошком ячейки,
   занятия в другое время, «Моя неделя» и «Учителя» (неделя колонками по всем школам), «План занятий». Виды — одна
   страница с data-view: чужие виды скрыты стилями, а их разметка остаётся такой, какой её нарисовали в последний раз.
   Заменяет renderSchedule, scheduleCell, scheduleCard, renderWeekViews, renderCellPop и placeCellPop из
   static/js/schedule.js и разметку static/teacher.html (363–422). */
import { useEffect, useLayoutEffect, useRef, type CSSProperties } from "react";
import { plural } from "../../../shared/lib/words";
import { Icon } from "../../../shared/ui/Icon";
import { useStateQuery } from "../data/api";
import { loadPlans } from "../data/side";
import type { PanelState, ScheduleEntry, Staff } from "../data/types";
import { TagChip } from "../journal/bits";
import { popTopEdge } from "../journal/Rows";
import { cellEntries, entriesName, lessonLabel, lessonTags, tagById, uniqueClasses } from "../lib/schedule";
import { bellRows, combinedName, dotted, isoDate, sortedClasses } from "../lib/time";
import { staffWeek, teachersWeek, thisWeekDates, WEEKDAYS, WEEKDAYS_FULL, weekDayCount, weekRangeLabel } from "../lib/week";
import { links } from "../shell/links";
import { closeMenus, schoolOf, toggleMenu, useNav } from "../shell/nav";
import { allSchools, isAdmin, managesIn, multiSchool, scopeClasses, scopeSchools, staffById, staffName, teachesIn } from "../shell/roles";
import { StaffAvatar } from "../shell/Shell";
import {
  applyPopFocus, currentCellEntries, editCellEntry, openBells, openCell, openScheduleEntry, pickCellClass, pickCellTag,
  saveCellCombo, startCombine, toggleCellClass, toggleCellTeacher,
} from "./actions";
import {
  bellOf, cellTeacherIds, currentView, entryAuthor, entryBoundsLabel, entryState, lessonTeachers, onAdmin, sameIds,
  scheduleTeacherIds, scheduleViews, schoolTeachers, visibleDays, weekSchedule,
} from "./logic";
import { LessonTagsModal, ScheduleEntryModal, ScheduleLogModal } from "./Modals";
import { PlanModal, PlansView } from "./Plans";
import {
  closeCellPop, currentPlansKey, markRendered, openLessonTags, openScheduleLog, pickClass, pickTag, pickTeacher,
  setScheduleView, shiftWeek, useSchedule, type CellPick, type ScheduleView,
} from "./store";
import { WeekColumns } from "./WeekColumns";

/** Подсказка под заголовком — у открытого вида. */
function hintText(state: PanelState, school: number | null, view: ScheduleView, teacher: number | null): string {
  if (view === "plan") return "Сколько уроков должно пройти у класса за период и успеваем ли.";
  if (view === "table") return "Нажмите на клетку, чтобы поставить класс на урок.";
  const me = state.me;
  const change = isAdmin(me) || teachesIn(me, null) || managesIn(me, null) ? " Чтобы изменить расписание, выберите школу в шапке." : "";
  if (view === "mine") {
    return multiSchool(state) ? `Ваши уроки во всех школах — одно расписание.${allSchools(state, school) ? change : ""}` : "Ваши уроки на неделе.";
  }
  if (teacher) return `Уроки учителя во всех школах — одно расписание.${change}`;
  return `У каждого учителя — строка на неделю. Нажмите на имя — его неделя колонками.${change}`;
}

/* ── Таблица школы ── */

function GridCell({ state, school, weekday, lesson, all, date, today, cls, tag, open }: {
  state: PanelState; school: number | null; weekday: number; lesson: number; all: ScheduleEntry[]; date: string; today: string;
  cls: number | null; tag: string | null; open: boolean;
}) {
  const entries = cellEntries(state, school, weekday, lesson, all);
  const where = `${WEEKDAYS_FULL[weekday - 1]}, ${lessonLabel(schoolOf(state, school), lesson)}`;
  const tagId = entries[0]?.tag || null;
  const dim = (cls !== null && !entries.some((e) => e.class_id === cls)) || (tag !== null && tagId !== tag);
  let inner = null;
  let label: string;
  if (entries.length) {
    const name = entriesName(state, entries);
    const classes = uniqueClasses(entries);
    const full = classes.map((e) => state.classes.find((c) => c.id === e.class_id)?.name || "").join(", ");
    // Объединённый урок проведён, когда отмечены все его классы
    const states = classes.map((e) => entryState(state, e, date, today));
    const done = states.every((s) => s.done);
    const missed = !done && states.some((s) => s.missed);
    const room = entries.find((e) => e.room)?.room || "";
    const teachers = [...new Set(entries.map((e) => staffName(state, e.user_id)).filter(Boolean))].join(", ");
    const meta = [room ? `каб. ${room}` : "", teachers].filter(Boolean).join(" · ");
    const bounds = entries.map((e) => entryBoundsLabel(e, today)).find(Boolean) || "";
    inner = (
      <span className={`sg-fill ${done ? "done" : ""}`}>
        <b className={`sg-class ${classes.length > 1 ? "joint" : ""}`} title={full}>{name}</b>
        <TagChip state={state} id={tagId} />
        {meta ? <span className="sg-meta">{meta}</span> : null}
        {bounds ? <span className="sg-valid">{bounds}</span> : null}
        {done ? <span className="sg-state ok"><Icon name="check" className="ic ic-xs" />проведён</span>
          : missed ? <span className="sg-state">не отмечен</span> : null}
      </span>
    );
    const tagName = tagById(state, tagId)?.name || "";
    label = `${where}: ${classes.length > 1 ? "вместе " : ""}${full}${tagName ? `, ${tagName}` : ""}${teachers ? `, ${teachers}` : ""}`
      + `${bounds ? `, ${bounds}` : ""}${done ? ", проведён" : ""}`;
  } else {
    inner = <span className="sg-add"><Icon name="plus" className="ic ic-sm" /></span>;
    label = `${where}: свободно`;
  }
  return (
    <div className={`sg-slot ${date === today ? "today" : ""}`} role="cell">
      <button type="button" className={`sg-cell ${dim ? "dim" : ""}`} data-cell={`${weekday}-${lesson}`} aria-label={label}
              aria-haspopup="dialog" aria-expanded={open} onClick={() => openCell(weekday, lesson)}>{inner}</button>
    </div>
  );
}

function WeekGrid({ state, school, week, cls, tag, cell }: {
  state: PanelState; school: number | null; week: number; cls: number | null; tag: string | null; cell: CellPick | null;
}) {
  const own = schoolOf(state, school);
  if (!school) {
    return (
      <div className="card sched sched-table-only" id="weekGrid" role="table" aria-label="Расписание по урокам">
        <div className="empty"><Icon name="school" className="ic ic-xl" /><b>Школ пока нет</b></div>
      </div>
    );
  }
  const dates = thisWeekDates(week);
  const all = weekSchedule(state, school, dates);
  const days = visibleDays(own?.days, all);
  const today = isoDate(new Date());
  return (
    <div className="card sched sched-table-only" id="weekGrid" role="table" aria-label="Расписание по урокам"
         style={{ "--days": days } as CSSProperties}>
      <div className="sg-row sg-head" role="row">
        <div className="sg-corner" role="columnheader"><span className="caps">Урок</span></div>
        {Array.from({ length: days }, (_, i) => {
          const [, m, d] = dates[i].split("-");
          return (
            <div key={i} className={`sg-day ${dates[i] === today ? "today" : ""}`} role="columnheader" aria-label={WEEKDAYS_FULL[i]}>
              <b>{WEEKDAYS[i]}</b><span>{`${d}.${m}`}</span></div>
          );
        })}
      </div>
      {/* Уроки второго времени (детский сад) — своими строками между обычными, по времени */}
      {bellRows(own).map((row) => (
        <div key={row.lesson} className={`sg-row ${row.set ? "sg-second" : ""}`} role="row">
          <div className="sg-num" role="rowheader" aria-label={row.set ? `${lessonLabel(own, row.lesson)}, ${row.start}–${row.end}` : undefined}>
            <b>{row.n}</b><span>{row.start}<span className="sg-end">{`–${row.end}`}</span></span>
            {row.set ? <span className="sg-set" title={row.set}>{row.set}</span> : null}</div>
          {Array.from({ length: days }, (_, d) => (
            <GridCell key={d} state={state} school={school} weekday={d + 1} lesson={row.lesson} all={all} date={dates[d]} today={today}
                      cls={cls} tag={tag} open={cell?.weekday === d + 1 && cell?.lesson === row.lesson} />
          ))}
        </div>
      ))}
    </div>
  );
}

function ExtraCard({ state, entry, date, today }: { state: PanelState; entry: ScheduleEntry; date: string; today: string }) {
  const cls = state.classes.find((c) => c.id === entry.class_id);
  const { done, missed } = entryState(state, entry, date, today);
  const teacher = lessonTeachers(state, entry).map((id) => staffName(state, id)).filter(Boolean).join(", ");
  const bounds = entryBoundsLabel(entry, today);
  return (
    <button className={`sch-card ${done ? "done" : ""}`} onClick={() => openScheduleEntry(entry.id)} title="Изменить занятие">
      <span className="sch-time">{`${WEEKDAYS[entry.weekday - 1]} · ${entry.start}–${entry.end}`}{bounds ? <span className="sch-valid">{bounds}</span> : null}</span>
      <span className="sch-class">{cls?.name || ""}<TagChip state={state} id={entry.tag} full /></span>
      <span className="sch-meta">{`${entry.room ? `каб. ${entry.room}` : ""}${entry.room && teacher ? " · " : ""}${teacher}`}</span>
      {done ? <span className="sch-state ok"><Icon name="check" className="ic ic-xs" />проведён</span>
        : missed ? <span className="sch-state">не отмечен</span> : null}
    </button>
  );
}

/** Занятия не по звонкам; урок вдвоём — одна карточка (учителя через запятую). */
function ExtraList({ state, school, week, cls }: { state: PanelState; school: number | null; week: number; cls: number | null }) {
  const dates = thisWeekDates(week);
  const today = isoDate(new Date());
  const seen = new Set<string>();
  const extra = weekSchedule(state, school, dates).filter((e) => !e.lesson && (cls === null || e.class_id === cls))
    .filter((e) => {
      const key = [e.class_id, e.weekday, e.start, e.end, e.valid_from || "", e.valid_to || ""].join("|");
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  return <>{extra.length
    ? extra.map((e) => <ExtraCard key={e.id} state={state} entry={e} date={dates[e.weekday - 1]} today={today} />)
    : <p className="sched-extra-empty">Если занятие не совпадает со временем уроков школы, добавьте его здесь.</p>}</>;
}

/* ── Окошко ячейки ── */

function CellPop({ state, cell }: { state: PanelState; cell: CellPick | null }) {
  const ref = useRef<HTMLDivElement>(null);
  const school = useNav((s) => s.school);
  const week = useSchedule((s) => s.week);
  const own = schoolOf(state, school);
  const bell = cell ? bellOf(own, cell.lesson) : null;

  // Окошко — у нажатой ячейки: снизу, а если не помещается — сверху; в пределах экрана
  useLayoutEffect(() => {
    const pop = ref.current;
    if (!cell) return;
    if (!bell || !pop) { closeCellPop(); return; }
    const anchor = document.querySelector(`#weekGrid [data-cell="${cell.weekday}-${cell.lesson}"]`);
    const a = anchor?.getBoundingClientRect();
    if (!a || !a.width) { closeCellPop(); return; }
    const gap = 6;
    const top0 = popTopEdge() + gap;
    const h = pop.offsetHeight;
    const w = pop.offsetWidth;
    let top = a.bottom + gap;
    if (top + h > window.innerHeight - gap && a.top - gap - h >= top0) top = a.top - gap - h;
    top = Math.max(top0, Math.min(top, window.innerHeight - gap - h));
    const left = Math.max(gap, Math.min(a.left, window.innerWidth - gap - w));
    pop.style.top = `${top}px`;
    pop.style.left = `${left}px`;
    applyPopFocus();
  });

  if (!cell || !bell) return <div className="cell-pop" id="cellPop" role="dialog" aria-labelledby="cellPopTitle" hidden ref={ref} />;
  const { weekday, lesson, combine, draft } = cell;
  const entries = currentCellEntries(state, school, weekday, lesson);
  const entry = entries[0] || null;
  const together = new Set(entries.map((e) => e.class_id)).size > 1;
  const teachers = schoolTeachers(state, school);
  const picks = cell.teachers;
  const classes = sortedClasses(state.classes, school);
  const picked = classes.filter((c) => draft.has(c.id)).map((c) => c.name);
  const changed = combine && (!sameIds(draft, entries.map((e) => e.class_id))
    || (entries.length > 0 && !sameIds(picks, cellTeacherIds(state, school, entries)))
    || (entries.length > 0 && (cell.tag || null) !== (entry!.tag || null)));
  const admin = onAdmin(state, entries);
  const author = entry ? entryAuthor(entry) : "";
  return (
    <div className="cell-pop" id="cellPop" role="dialog" aria-labelledby="cellPopTitle" ref={ref}>
      <div className="cp-head"><b id="cellPopTitle">{`${WEEKDAYS[weekday - 1]} · ${lessonLabel(own, lesson)}`}</b>
        <span>{`${bell.start}–${bell.end}`}</span></div>
      {cell.date > isoDate(new Date()) && week > 0
        ? <p className="cp-hint">{`Правка действует с ${dotted(cell.date)}; прошлые недели не меняются.`}</p> : null}
      <div className="cp-classes" role={combine ? "group" : "radiogroup"} aria-label={combine ? "Классы урока" : "Класс"}>
        {classes.map((c) => (combine
          ? <button key={c.id} type="button" role="checkbox" aria-checked={draft.has(c.id)} data-class={c.id} title={c.name}
                    onClick={() => toggleCellClass(c.id)}>{c.name}</button>
          : <button key={c.id} type="button" role="radio" aria-checked={entry?.class_id === c.id} data-class={c.id} title={c.name}
                    onClick={() => void pickCellClass(c.id)}>{c.name}</button>))}
      </div>
      {combine ? (
        <div className="cp-combo">
          <span className="cp-hint">{picked.length > 1 ? <>Вместе: <b>{combinedName(picked)}</b></>
            : picked.length ? "Отметьте ещё класс, который занимается вместе с этим." : "Отметьте классы, которые занимаются вместе."}</span>
          <button type="button" className="btn btn-sm" onClick={() => void saveCellCombo()} disabled={!changed}>
            <Icon name="check" className="ic ic-sm" />Сохранить</button>
        </div>
      ) : classes.length > 1 ? (
        <button type="button" className="btn btn-link btn-sm cp-join" onClick={startCombine}><Icon name="users" className="ic ic-sm" />Объединить классы</button>
      ) : null}
      <div className="field">
        <span className="cp-label" id="cpTeachersLabel">{`${picks.size > 1 ? "Учителя — ведут вместе" : "Учитель"}${together ? " (у классов общие)" : ""}`}</span>
        <div className="cp-teachers" role="group" aria-labelledby="cpTeachersLabel">
          {teachers.map((u) => (
            <button key={u.id} type="button" role="checkbox" aria-checked={picks.has(u.id)} data-teacher={u.id}
                    onClick={() => void toggleCellTeacher(u.id)}><Icon name="check" className="ic ic-sm" /><span>{u.name}</span></button>
          ))}
        </div>
        {admin ? <p className="cp-hint"><b>Урок записан на администратора</b> — он уроков не ведёт, часы не считаются. Отметьте учителя.</p> : null}
        {teachers.length ? (picks.size || admin ? null : <p className="cp-hint">Без учителя: урок не попадёт в отметки и табель.</p>)
          : <p className="cp-hint">В школе пока нет учителей — назначьте их в разделе «Сотрудники».</p>}
      </div>
      <div className="field">
        <span className="cp-label" id="cpTagLabel">Метка урока</span>
        <div className="cp-tags" role="radiogroup" aria-labelledby="cpTagLabel">
          {lessonTags(state).map((t) => (
            <button key={t.id} type="button" role="radio" aria-checked={cell.tag === t.id} data-tag={t.id} title={t.name}
                    onClick={() => void pickCellTag(t.id)}><i className="tag-dot" aria-hidden="true" /><span>{t.name}</span></button>
          ))}
        </div>
        {cell.tag === undefined ? <p className="cp-hint">Не выбрана — как у других уроков класса.</p> : null}
      </div>
      {entry && author ? <p className="cp-author"><Icon name="history" className="ic ic-xs" />{author}</p> : null}
      {entry ? (
        <div className="cp-foot">
          <button type="button" className="btn btn-link btn-sm" onClick={() => editCellEntry(entry.id)}><Icon name="pencil" className="ic ic-sm" />Кабинет и другое…</button>
          <button type="button" className="btn btn-danger-quiet btn-sm" onClick={() => void pickCellClass(null)}><Icon name="trash" className="ic ic-sm" />Убрать</button>
        </div>
      ) : combine ? null : <p className="cp-hint">Выберите класс — урок сохранится сразу.</p>}
    </div>
  );
}

/* ── «Моя неделя» и «Учителя» ── */

function TeachersWeek({ state, school, week, teacher }: { state: PanelState; school: number | null; week: number; teacher: number | null }) {
  const dates = thisWeekDates(week);
  const today = isoDate(new Date());
  const classes = scopeClasses(state, school);
  const schools = scopeSchools(state, school);
  if (teacher) {
    const user = staffById(state, teacher);
    const name = user?.name || staffName(state, teacher) || "Сотрудник";
    const known = (state.users || []).some((u) => u.id === teacher);
    return <>
      <div className="tw-person">
        <button className="btn btn-ghost btn-md j-back" onClick={() => pickTeacher(null)}><Icon name="arrow-left" className="ic ic-sm" /><span>Все учителя</span></button>
        <StaffAvatar user={user || ({ id: teacher, name: staffName(state, teacher) } as Staff)} />
        <b className="tw-person-name">{name}</b>
        {isAdmin(state.me) && known
          ? <button className="btn btn-ghost btn-sm" onClick={() => links.openStaffPage(teacher)}><Icon name="users" className="ic ic-sm" />Страница сотрудника</button> : null}
      </div>
      <WeekColumns state={state} week={staffWeek(state.schedule, teacher, dates[0], classes, state.schools)} dates={dates} today={today}
                   empty="На этой неделе у учителя нет уроков по расписанию." schools={schools} />
    </>;
  }
  const rows = teachersWeek(state.schedule, scheduleTeacherIds(state, school), dates[0], classes, state.schools);
  if (!rows.length) return <p className="me-empty">На этой неделе уроков по расписанию нет.</p>;
  const count = weekDayCount(rows.map((r) => r.days), schools);
  return (
    <div className="card tw-wrap">
      <table className="tw-table">
        <thead><tr><th scope="col" className="tw-name">Учитель</th>{Array.from({ length: count }, (_, i) => {
          const [, m, d] = dates[i].split("-");
          return <th key={i} scope="col" className={`tw-d ${dates[i] === today ? "today" : ""}`}><span>{WEEKDAYS[i]}</span><b>{`${d}.${m}`}</b></th>;
        })}</tr></thead>
        <tbody>{rows.map((row) => {
          const user = staffById(state, row.user_id);
          const name = user?.name || staffName(state, row.user_id) || "Сотрудник";
          const byDay = new Map(row.days.map((d) => [d.weekday, d]));
          return (
            <tr key={row.user_id}>
              <th scope="row" className="tw-name">
                <button type="button" className="tw-who" onClick={() => pickTeacher(row.user_id)} title="Неделя учителя колонками">
                  <StaffAvatar user={user || ({ id: row.user_id, name } as Staff)} className="sm" />
                  <span><b>{name}</b><small>{`${row.lessons} ${plural(row.lessons, "урок", "урока", "уроков")}`}</small></span>
                </button>
              </th>
              {Array.from({ length: count }, (_, i) => {
                const day = byDay.get(i + 1);
                return (
                  <td key={i} className={dates[i] === today ? "today" : ""}>{day ? day.lessons.map((l, k) => (
                    <span className="tw-l" key={k}><b>{l.start}</b>{` ${combinedName(l.classes)}`}<small>{l.school}</small></span>
                  )) : null}</td>
                );
              })}
            </tr>
          );
        })}</tbody>
      </table>
    </div>
  );
}

/* ── Страница ── */

export function SchedulePage({ active }: { active: boolean }) {
  const { data: state, dataUpdatedAt } = useStateQuery();
  const school = useNav((s) => s.school);
  const visits = useNav((s) => s.visits.schedule || 0);
  const sched = useSchedule();
  const view = currentView(state, school, sched.view);

  // Открытый вид нарисован; план — свежий (раз в минуту), как у renderPlans при каждой перерисовке
  useEffect(() => { markRendered(); }, [view, active, visits, school]);
  useEffect(() => { if (view === "plan") void loadPlans(currentPlansKey()); }, [view, dataUpdatedAt, school, visits]);

  if (!state) return <main className={`page${active ? " active" : ""}`} id="page-schedule" />;
  const drawn = (v: ScheduleView) => v === view || sched.rendered.includes(v);
  // Таблица нарисована последней в этой школе (во «Всех школах» она остаётся от школы, где была открыта)
  const tableSchool = view === "table" ? school : sched.tableSchool;
  const tableDrawn = drawn("table");
  const classes = sortedClasses(state.classes, tableSchool);
  const cls = sched.cls !== null && classes.some((c) => c.id === sched.cls) ? sched.cls : null;
  // Подпись недели — у видов с неделей (таблица школы, «Моя неделя», «Учителя»)
  const labelled = (tableDrawn && tableSchool !== null) || drawn("mine") || drawn("teachers");
  const dates = thisWeekDates(sched.week);
  const range = weekRangeLabel(dates);
  const teacher = sched.teacher && scheduleTeacherIds(state, school).includes(sched.teacher) ? sched.teacher : null;
  const cell = view === "table" && sched.cell?.school === school ? sched.cell : null;
  const setupOpen = useNav((n) => n.openWrap === "schedSetupMenu");

  return (
    <main className={`page${active ? " active" : ""}`} id="page-schedule" data-view={view}>
      <div className="page-head">
        <div>
          <h1 className="page-title">Расписание</h1>
          <p className="page-sub" id="scheduleHint">{hintText(state, school, view, teacher)}</p>
        </div>
        <div className="seg sched-views" id="scheduleViews" role="radiogroup" aria-label="Вид">
          {scheduleViews(state, school).map(([key, name]) => (
            <button key={key} type="button" role="radio" data-view={key} aria-checked={key === view} onClick={() => setScheduleView(key)}>{name}</button>
          ))}
        </div>
        <div className="week-nav sched-weeks" role="group" aria-label="Неделя">
          <button className="icon-btn boxed" onClick={() => shiftWeek(-1)} title="Предыдущая неделя" aria-label="Предыдущая неделя">
            <Icon name="chevron-left" className="ic ic-sm" decorative={false} /></button>
          <button className="btn btn-ghost btn-sm" id="weekLabel" onClick={() => shiftWeek(0)} title="К этой неделе"
                  aria-current={labelled ? String(sched.week === 0) as "true" | "false" : undefined}>
            {labelled ? (sched.week === 0 ? `Эта неделя · ${range}` : range) : "Эта неделя"}</button>
          <button className="icon-btn boxed" onClick={() => shiftWeek(1)} title="Следующая неделя" aria-label="Следующая неделя">
            <Icon name="chevron-right" className="ic ic-sm" decorative={false} /></button>
        </div>
      </div>
      {/* Таблица школы: фильтры по классу и метке — слева, редкие настройки — в меню справа */}
      <div className="sched-bar sched-table-only">
        <div className="seg class-seg" id="scheduleClasses" role="tablist" aria-label="Класс"
             hidden={tableDrawn ? classes.length < 2 : undefined}>
          {tableDrawn ? <>
            <button role="tab" aria-selected={cls === null} onClick={() => pickClass(null)}>Все классы</button>
            {classes.map((c) => <button key={c.id} role="tab" aria-selected={c.id === cls} onClick={() => pickClass(c.id)}>{c.name}</button>)}
          </> : null}
        </div>
        <div className="seg tag-seg" id="scheduleTags" role="radiogroup" aria-label="Метка урока">
          {tableDrawn ? <>
            <button type="button" role="radio" aria-checked={sched.tag === null} onClick={() => pickTag(null)}>Все метки</button>
            {lessonTags(state).map((t) => (
              <button type="button" key={t.id} role="radio" aria-checked={sched.tag === t.id} data-tag={t.id} title={t.name}
                      onClick={() => pickTag(t.id)}><i className="tag-dot" aria-hidden="true" />{t.short}</button>
            ))}
          </> : null}
        </div>
        <span className="grow" />
        <div className={`menu-wrap${setupOpen ? " open" : ""}`} id="schedSetupMenu">
          <button type="button" className="btn btn-ghost btn-sm" aria-haspopup="menu" aria-expanded={setupOpen}
                  onClick={(e) => { e.stopPropagation(); toggleMenu("schedSetupMenu"); }}>
            <Icon name="settings" className="ic ic-sm" />Настроить<Icon name="chevron-down" className="ic ic-sm" /></button>
          <div className="menu right wide" role="menu">
            <button type="button" role="menuitem" className="rich" onClick={() => { closeMenus(); openBells(); }}>
              <Icon name="clock" className="ic ic-sm" /><span><b>Время уроков</b><small>звонки и число уроков в день</small></span></button>
            <button type="button" role="menuitem" className="rich admin-only" onClick={() => { closeMenus(); openLessonTags(); }}>
              <Icon name="pencil" className="ic ic-sm" /><span><b>Названия меток</b><small>цветные метки занятий</small></span></button>
            <button type="button" role="menuitem" className="rich" onClick={() => { closeMenus(); openScheduleLog(); }}>
              <Icon name="history" className="ic ic-sm" /><span><b>Изменения</b><small>кто и когда менял расписание</small></span></button>
          </div>
        </div>
      </div>
      <PlansView state={state} drawn={drawn("plan")} />
      {tableDrawn
        ? <WeekGrid state={state} school={tableSchool} week={sched.week} cls={cls} tag={sched.tag} cell={cell} />
        : <div className="card sched sched-table-only" id="weekGrid" role="table" aria-label="Расписание по урокам" />}
      <div className="sched-mine-only" id="myWeek">
        {drawn("mine") ? <WeekColumns state={state} week={staffWeek(state.schedule, state.me?.id, dates[0], state.classes, state.schools)}
                                      dates={dates} today={isoDate(new Date())} empty="На этой неделе у вас нет уроков по расписанию."
                                      withSchool={multiSchool(state)} schools={state.schools} /> : null}
      </div>
      <div className="sched-teachers-only" id="teachersWeekHost">
        {drawn("teachers") ? <TeachersWeek state={state} school={school} week={sched.week} teacher={teacher} /> : null}
      </div>
      <section className="sched-extra sched-table-only" id="schedExtra" hidden={tableDrawn && tableSchool === null}>
        <div className="sched-extra-head">
          <h2 className="sched-extra-title">Занятия в другое время</h2>
          <button className="btn btn-ghost btn-sm" onClick={() => openScheduleEntry()}><Icon name="plus" className="ic ic-sm" decorative={false} />Занятие</button>
        </div>
        <div className="sched-extra-list" id="extraList">
          {tableDrawn && tableSchool !== null ? <ExtraList state={state} school={tableSchool} week={sched.week} cls={cls} /> : null}
        </div>
      </section>
      <CellPop state={state} cell={cell} />
      <ScheduleEntryModal state={state} />
      <LessonTagsModal state={state} />
      <ScheduleLogModal state={state} />
      <PlanModal state={state} />
    </main>
  );
}
