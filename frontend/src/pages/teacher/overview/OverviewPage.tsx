/* «Обзор» — стартовая страница администратора: кто из учителей сейчас на занятии и табель за месяц.
   Заменяет renderOverview, renderOverviewNow, overviewNow, ovWhere, ovHoursLine, ovMarkChip, tickOverview,
   openOverviewQueue, ovCells, ovWeekCell, ovTotalCell, renderOverviewSheet, openSheetDay, openSheetLesson,
   openOverviewDay, startOverviewClock из static/js/overview.js (строки 217–425, 527–530, 577–601). */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { BASE } from "../../../shared/api/base";
import { formatDay } from "../../../shared/lib/dates";
import { plural } from "../../../shared/lib/words";
import { Icon } from "../../../shared/ui/Icon";
import { leftText } from "../bell/bell";
import { openCheckinLesson, showCheckin } from "../checkin/store";
import { stateNow, useStateQuery } from "../data/api";
import type { PanelState, Staff } from "../data/types";
import { monthLabel } from "../lib/checkin";
import { clockMinutes, daySeconds, dotted, isoDate } from "../lib/time";
import { useBadges } from "../shell/badges";
import { showInfo, useDialogs } from "../shell/dialogs";
import { links } from "../shell/links";
import { switchPage, useNav } from "../shell/nav";
import { isKindergarten } from "../shell/roles";
import { StaffAvatar } from "../shell/Shell";
import { lessonWhere, presenceOf, usePresence, type Presence, type PresenceDay } from "../users/presence";
import {
  holidayFor, holidayTitle, OV_IN_MONTH, OV_WEEKDAYS, ovAll, ovCellKind, ovCellTitle, ovMonthHours, ovNum,
  type Cell, type Holiday, type Hours, type SheetDay, type SheetRow, type Timesheet,
} from "./logic";
import {
  buildSheet, loadOverview, openSheetAction, openSheetHoliday, overviewSheet, ovThisMonth, ovToday, ovWeekHours,
  shiftOverviewMonth, useOverview,
} from "./store";

/* ── Сейчас на занятии ── */

interface NowItem { user: Staff; p: Presence; row: SheetRow }
type Groups = Record<"lesson" | "break" | "before" | "done" | "none", NowItem[]>;

/** Сотрудники по тому, что у них сейчас: lesson, break, before, done, none. */
function overviewNow(state: PanelState, presence: PresenceDay | null, sheet: Timesheet, now: Date): Groups {
  const day = isoDate(now), minutes = now.getHours() * 60 + now.getMinutes();
  const groups: Groups = { lesson: [], break: [], before: [], done: [], none: [] };
  for (const row of sheet.rows) {
    const user = (state.users || []).find((u) => u.id === row.user_id);
    if (!user) continue;
    const p = presenceOf(state, presence, user, day, minutes);
    groups[p.moment.kind].push({ user, p, row });
  }
  const byTime = (field: "start" | "end") => (a: NowItem, b: NowItem) =>
    clockMinutes(a.p.moment.lesson![field]) - clockMinutes(b.p.moment.lesson![field]);
  groups.lesson.sort(byTime("end"));
  groups.break.sort(byTime("start"));
  groups.before.sort(byTime("start"));
  return groups;
}

function hoursLine(row: SheetRow): string {
  const { hours } = ovMonthHours(row);
  return `${ovNum(hours)} ч в ${OV_IN_MONTH[Number(ovToday().slice(5, 7)) - 1]}`;
}

/** Отметка по каждой школе дня: пропуск во второй школе не прячется за отметкой в первой. */
function MarkChips({ item }: { item: NowItem }) {
  if (item.p.marks.length) return <>{item.p.marks.map((m, i) => <span key={i} className={`ck-chip ${m.cls}`}>{m.text}</span>)}</>;
  return item.user.checkin_tracked ? null : <span className="ck-chip">не отмечается в боте</span>;
}

function Fold({ title, items, line }: { title: string; items: NowItem[]; line: (item: NowItem) => string }) {
  if (!items.length) return null;
  return (
    <details className="ov-fold"><summary>{`${title} · ${items.length}`}</summary>
      <div className="ov-mini">{items.map((item) => (
        <div key={item.user.id} className="ov-mini-row"><b>{item.user.name}</b><span>{line(item)}</span></div>
      ))}</div>
    </details>
  );
}

function Tiles({ state, groups, sheet }: { state: PanelState; groups: Groups; sheet: Timesheet }) {
  const queue = useBadges((s) => s.checkin);
  const g = groups;
  const teachers = g.lesson.length + g.break.length + g.before.length + g.done.length + g.none.length;
  const schoolsNow = new Set(g.lesson.map((item) => item.p.moment.lesson!.school)).size;
  const waiting = (state.orders || []).filter((o) => o.status === "waiting").length;
  const grand = sheet.grand;
  return (
    <div className="tiles stat-tiles" id="ovTiles">
      <div className="tile"><span>Сейчас на уроках</span><b>{g.lesson.length}</b>
        <small>{`из ${teachers} ${plural(teachers, "учителя", "учителей", "учителей")}${schoolsNow ? ` · ${schoolsNow} ${plural(schoolsNow, "школа", "школы", "школ")}` : ""}`}</small></div>
      <button type="button" className={`tile tile-btn ${queue ? "warn" : ""}`} onClick={() => showCheckin("queue")}>
        <span>Ждут решения</span><b>{queue}</b>
        <small>{queue ? "нет отметки или спорные — открыть" : "очередь пуста"}</small></button>
      <div className="tile"><span>Часов за месяц</span><b>{ovNum(grand.done)}</b>
        <small>{grand.ahead || grand.bad ? `засчитано; впереди и без отметки — ещё ${ovNum(grand.ahead + grand.bad)}` : "засчитано"}</small></div>
      <button type="button" className="tile tile-btn" onClick={() => switchPage("prizes")}><span>Призы ждут выдачи</span><b>{waiting}</b>
        <small>{waiting ? "ученики купили сами" : "покупок нет"}</small></button>
    </div>
  );
}

function NowBlock({ groups, sec }: { groups: Groups; sec: number }) {
  const g = groups;
  const next = [...g.break, ...g.before][0];
  return (
    <div id="ovNow">
      {g.lesson.length ? (
        <div className="card ov-list">{g.lesson.map((item) => {
          const lesson = item.p.moment.lesson!;
          const left = clockMinutes(lesson.end) * 60 - sec;
          return (
            <div key={item.user.id} className="ov-row">
              <StaffAvatar user={item.user} />
              <span className="ov-who"><button type="button" className="link" onClick={() => links.openStaffPage(item.user.id)}>{item.user.name}</button>
                <small>{hoursLine(item.row)}</small></span>
              <span className="ov-where">{lessonWhere(lesson)}</span>
              <span className="ov-mark"><MarkChips item={item} /></span>
              <span className="ov-end"><span>{`до ${lesson.end}`}</span><b className="ov-left" data-end={lesson.end}>{left > 0 ? leftText(left) : ""}</b></span>
            </div>
          );
        })}</div>
      ) : (
        <div className="j-empty"><Icon name="clock" /><span>{`Сейчас уроков нет${next
          ? `. Ближайший — в ${next.p.moment.lesson!.start}: ${next.user.name}, ${lessonWhere(next.p.moment.lesson!)}` : "."}`}</span></div>
      )}
      <Fold title="На перемене" items={g.break} line={(item) => `следующий в ${item.p.moment.lesson!.start} · ${lessonWhere(item.p.moment.lesson!)}`} />
      <Fold title="Начнут позже" items={g.before} line={(item) => `в ${item.p.moment.lesson!.start} · ${lessonWhere(item.p.moment.lesson!)}`} />
      <Fold title="Уроки закончились" items={g.done} line={(item) => `последний до ${item.p.moment.lesson!.end} · ${hoursLine(item.row)}`} />
      {g.none.length ? <details className="ov-fold"><summary>{`Сегодня без уроков · ${g.none.length}`}</summary>
        <p className="ov-names">{g.none.map((item) => item.user.name).join(", ")}</p></details> : null}
    </div>
  );
}

/* ── Табель ── */

/** schoolIds — школы строки: клетка заштрихована, если каникулы касаются их всех (null — по шапке дня). */
function Cells({ cells, days, holidays, userId = null, schoolIds = null }: {
  cells: Cell[]; days: SheetDay[]; holidays: Holiday[] | undefined; userId?: number | null; schoolIds?: number[] | null;
}) {
  const state = stateNow();
  const garden = (id: number) => isKindergarten(state?.schools.find((s) => s.id === id));
  return <>{cells.map((cell, i) => {
    const day = days[i];
    const kind = ovCellKind(cell);
    const hol = Boolean(day.hol) && (!schoolIds || (schoolIds.length > 0 && schoolIds.every((id) => holidayFor(holidays, day.iso, id, garden(id)))));
    const cls = ["c", kind, day.today ? "today" : "", day.wd >= 6 ? "we" : "", hol ? "hol" : ""].filter(Boolean).join(" ");
    if (!kind) return <td key={day.iso} className={cls} />;
    const text = ovNum(ovAll(cell));
    const title = ovCellTitle(cell, day);
    return userId === null
      ? <td key={day.iso} className={cls} title={title}>{text}</td>
      : <td key={day.iso} className={cls}><button type="button" title={title} onClick={() => openSheetDay(userId, day.iso)}>{text}</button></td>;
  })}</>;
}

function WeekCell({ hours, strong }: { hours: number; strong: boolean }) {
  const text = hours ? `${ovNum(hours)} ч` : "—";
  return <td className="ov-week">{strong && hours ? <b>{text}</b> : text}</td>;
}

function TotalCell({ total, strong }: { total: Hours; strong: boolean }) {
  const rest = total.ahead + total.bad + total.soft;
  const main = total.done || !rest ? `${ovNum(total.done)}` : `≈ ${ovNum(rest)}`;
  return (
    <td className="ov-sum">{strong ? <b>{`${main} ч`}</b> : main}
      {total.done && rest ? <small>{`ещё ${ovNum(rest)}`}</small> : null}</td>
  );
}

function Sheet({ month, sheet }: { month: string; sheet: Timesheet }) {
  const holidays = useOverview((s) => s.holidays[month]);
  const weekly = useOverview((s) => s.weekly[month]);
  const wrapRef = useRef<HTMLDivElement>(null);
  // Каникулы и праздники — день отмечен в шапке и бледной колонкой; часы в эти дни не считаются
  const days = useMemo(() => sheet.days.map((day) => ({ ...day, hol: holidayTitle(holidays, day.iso) })), [sheet, holidays]);
  // К сегодняшнему дню: он не должен прятаться за закреплённой колонкой с именами; в другом месяце — с первого дня
  // (старая страница рисовала таблицу заново, и прокрутка начиналась сначала)
  useLayoutEffect(() => {
    const wrap = wrapRef.current;
    const today = wrap?.querySelector<HTMLElement>("th.d.today"), name = wrap?.querySelector<HTMLElement>("th.ov-name");
    if (!wrap) return;
    wrap.scrollLeft = today && name ? Math.max(0, today.offsetLeft - name.offsetWidth - today.offsetWidth * 3) : 0;
  }, [days, weekly]);
  if (!sheet.rows.length) {
    return <div id="ovSheet"><div className="card empty"><Icon name="users" className="ic ic-xl" /><b>Учителей пока нет</b>Добавьте сотрудников в разделе «Школы».</div></div>;
  }
  const label = monthLabel(month);
  return (
    <div id="ovSheet">
      <div className="card ov-sheet-wrap" id="ovSheetWrap" tabIndex={0} role="region" aria-label={`Табель за ${label}`} ref={wrapRef}>
        <table className="ov-sheet">
          <thead><tr><th className="ov-name" scope="col">Преподаватель</th>
            {days.map((day) => (
              <th key={day.iso} className={["d", day.today ? "today" : "", day.wd >= 6 ? "we" : "", day.hol ? "hol" : ""].filter(Boolean).join(" ")}
                  scope="col" title={day.hol || undefined}>
                <span>{OV_WEEKDAYS[day.wd - 1]}</span><b>{day.d}</b>{day.hol ? <i className="hol-mark" aria-label={day.hol} /> : null}</th>
            ))}
            <th className="ov-week" scope="col" title="Часов в учебную неделю по расписанию — по ним считается зарплата" aria-label="В неделю">
              <span className="ov-wide">В неделю</span><span className="ov-narrow" aria-hidden="true">Нед.</span></th>
            <th className="ov-sum" scope="col">Итого</th></tr></thead>
          <tbody>{sheet.rows.map((row) => {
            const single = row.schools.length === 1 && !row.subs ? row.schools[0].name : "";
            const note = [single, row.tracked ? "" : "по расписанию"].filter(Boolean).join(" · ");
            return [
              <tr key={row.user_id} className="ov-t">
                <th className="ov-name" scope="row"><b><button type="button" className="link ov-person" onClick={() => links.openStaffPage(row.user_id)}>{row.name}</button></b>
                  {note ? <small>{note}</small> : null}</th>
                <Cells cells={row.cells} days={days} holidays={holidays} userId={row.user_id} schoolIds={row.schools.map((s) => s.school_id)} />
                <WeekCell hours={ovWeekHours(weekly, row.user_id)} strong />
                <TotalCell total={row.total} strong />
              </tr>,
              ...(single ? [] : row.schools.map((s) => (
                <tr key={`${row.user_id}:${s.school_id}`} className="ov-s"><th className="ov-name" scope="row">{s.name}</th>
                  <Cells cells={s.cells} days={days} holidays={holidays} schoolIds={[s.school_id]} />
                  <WeekCell hours={ovWeekHours(weekly, row.user_id, s.school_id)} strong={false} />
                  <TotalCell total={s.total} strong={false} /></tr>
              ))),
              ...(row.subs ? [
                <tr key={`${row.user_id}:sub`} className="ov-s sub"><th className="ov-name" scope="row">замена</th>
                  <Cells cells={row.subs.cells} days={days} holidays={holidays} />
                  <td className="ov-week" />
                  <TotalCell total={row.subs.total} strong={false} /></tr>,
              ] : []),
            ];
          })}</tbody>
          <tfoot><tr><th className="ov-name" scope="row">Всего за день</th>
            <Cells cells={sheet.totals} days={days} holidays={holidays} />
            <WeekCell hours={(weekly || []).reduce((sum, w) => sum + w.hours, 0)} strong />
            <TotalCell total={sheet.grand} strong /></tr></tfoot>
        </table>
      </div>
    </div>
  );
}

function legendNote(state: PanelState, asHour: boolean, since: string): string {
  // Занятия, записанные на администратора (старое умолчание расписания), в часах не считаются
  const admins = new Set((state.users || []).filter((u) => u.role === "superadmin").map((u) => u.id));
  const today = ovToday();
  const onAdmin = (state.schedule || []).filter((e) => admins.has(e.user_id!) && !(e.valid_to && e.valid_to < today)).length;
  return `В клетке — часы за день: ${asHour ? "урок = час" : "по длительности уроков"}.`
    + " «В неделю» — часы в учебную неделю по действующему расписанию: по ним считается зарплата."
    + (since ? ` До ${dotted(since)} — по действующему расписанию, с этого дня — по отметкам в боте.` : "")
    + " Кто в боте не отмечается — по расписанию. Нажмите на клетку — уроки этого дня."
    + (onAdmin ? ` В расписании ${onAdmin} ${plural(onAdmin, "занятие записано", "занятия записаны", "занятий записано")}`
      + " на администратора — они не считаются: поставьте учителя в «Расписании»." : "");
}

/* ── Окно дня табеля ── */

const CHIP: Record<string, string> = { done: "ok", bad: "missing", ahead: "", soft: "" };

/** Уроки учителя за день — по нажатию на клетку: передать урок другому, убрать, подробнее. */
export function openSheetDay(userId: number, iso: string) {
  const sheet = overviewSheet(iso.slice(0, 7));
  const row = sheet.rows.find((r) => r.user_id === userId);
  const cell = row?.cells[Number(iso.slice(8, 10)) - 1];
  if (!row || !cell) return;
  const lessons = cell.lessons.slice().sort((a, b) => clockMinutes(a.start) - clockMinutes(b.start));
  const closeInfo = () => useDialogs.setState({ info: null });
  showInfo(`${row.name} · ${formatDay(iso, { weekday: true, year: false })}`, <>
    <div className="ov-day">{lessons.map((l, i) => (
      <div key={i} className="ov-day-row">
        <span className="ov-day-time">{`${l.start}–${l.end}`}</span>
        <span className="ov-day-what"><b>{l.cls || "Урок"}</b><small>{`${l.school}${l.sub ? ` · замена за: ${l.sub}` : ""}`}</small></span>
        <span className={`ck-chip ${CHIP[l.kind]}`}>{l.label || "по плану"}</span>
        <span className="ov-day-h">{`${ovNum(l.hours)} ч`}</span>
        <span className="ov-day-acts">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => openSheetAction("transfer", l, row.name)}>
            <Icon name="users" className="ic ic-sm" />Передать…</button>
          <button type="button" className="btn btn-danger-quiet btn-sm" onClick={() => openSheetAction("void", l, row.name)}>
            <Icon name="trash" className="ic ic-sm" />Убрать</button>
          {/* Окно урока из «Отметок» — поверх, а не под окном дня */}
          {l.id ? <button type="button" className="btn btn-link btn-sm" onClick={() => { closeInfo(); void openCheckinLesson(l.id!); }}>Подробнее</button> : null}
        </span>
      </div>
    ))}</div>
    <p className="field-hint">{"«Передать» — урок провёл другой учитель, час уходит ему. «Убрать» — урок не считается. "
      + (lessons.some((l) => l.source === "schedule") ? "Уроки «по расписанию» — без отметки в боте." : "")}</p>
    <button className="btn btn-ghost btn-sm" onClick={() => { closeInfo(); showCheckin("today", iso); }}>
      <Icon name="check-circle" className="ic ic-sm" />Открыть этот день в «Отметках»</button>
  </>);
}

/* ── Страница ── */

export function OverviewPage({ active }: { active: boolean }) {
  const { data: state } = useStateQuery();
  const visit = useNav((s) => s.visits.overview || 0);
  const presence = usePresence((s) => s.day);
  const { reports, asHour, since } = useOverview();
  const monthPicked = useOverview((s) => s.month);
  const [now, setNow] = useState(() => new Date());
  const [sec, setSec] = useState(() => daySeconds(new Date()));

  const ready = Boolean(state);
  useEffect(() => {
    if (!active || !ready) return;
    setNow(new Date());
    setSec(daySeconds(new Date()));
    void loadOverview();
  }, [active, visit, ready]);

  const month = monthPicked || ovThisMonth();
  const current = ovThisMonth();
  // Табели пересчитываются при новом снимке панели и новом отчёте (renderAll сбрасывает ovSheets)
  const sheet = useMemo(() => (state ? buildSheet(state, reports, asHour, month) : null), [state, reports, asHour, month]);
  const nowSheet = useMemo(() => (state ? buildSheet(state, reports, asHour, current) : null),
                           [state, reports, asHour, current]);
  const groups = useMemo(() => (state && nowSheet ? overviewNow(state, presence, nowSheet, now) : null),
    [state, presence, nowSheet, now]);

  // Раз в секунду — «осталось 12:40»; урок кончился или прошло полминуты — кто где заново; раз в две минуты — данные
  const ends = useRef<string[]>([]);
  ends.current = groups?.lesson.map((item) => item.p.moment.lesson!.end) || [];
  useEffect(() => {
    if (!active) return;
    let ticks = 0;
    const timer = setInterval(() => {
      if (document.hidden || !stateNow()?.me) return;
      ticks += 1;
      const at = new Date();
      const s = daySeconds(at);
      setSec(s);
      const over = ends.current.some((end) => clockMinutes(end) * 60 - s <= 0);
      if (Date.now() - useOverview.getState().loadedAt > 120000) { setNow(at); void loadOverview(); }
      else if (over || ticks % 30 === 0) setNow(at);
    }, 1000);
    return () => clearInterval(timer);
  }, [active]);

  return (
    <main className={`page${active ? " active" : ""}`} id="page-overview">
      <div className="page-head">
        <div>
          <h1 className="page-title">Обзор</h1>
          <p className="page-sub" id="ovSub">{state ? `${formatDay(isoDate(now), { weekday: true })} · все школы` : ""}</p>
        </div>
      </div>
      {state && groups && nowSheet ? <Tiles state={state} groups={groups} sheet={nowSheet} /> : <div className="tiles stat-tiles" id="ovTiles" />}

      <section className="ov-sec" aria-labelledby="ovNowTitle">
        <h2 className="caps j-sec-title" id="ovNowTitle">Сейчас на занятии</h2>
        {groups ? <NowBlock groups={groups} sec={sec} /> : <div id="ovNow" />}
      </section>

      <section className="ov-sec" aria-labelledby="ovSheetTitle">
        <div className="ov-head">
          <h2 className="caps j-sec-title" id="ovSheetTitle">Табель</h2>
          <div className="week-nav" role="group" aria-label="Месяц">
            <button className="icon-btn boxed" onClick={() => void shiftOverviewMonth(-1)} title="Предыдущий месяц" aria-label="Предыдущий месяц">
              <Icon name="chevron-left" className="ic ic-sm" decorative={false} /></button>
            <button className="btn btn-ghost btn-sm" id="ovMonthLabel" onClick={() => void shiftOverviewMonth(0)} title="К текущему месяцу">
              {state ? monthLabel(month) : "—"}</button>
            <button className="icon-btn boxed" onClick={() => void shiftOverviewMonth(1)} title="Следующий месяц" aria-label="Следующий месяц">
              <Icon name="chevron-right" className="ic ic-sm" decorative={false} /></button>
          </div>
          <span className="grow" />
          <button className="btn btn-ghost btn-sm" onClick={openSheetHoliday} title="Дни без уроков: каникулы, праздники — часы не считаются">
            <Icon name="calendar" className="ic ic-sm" decorative={false} />Каникулы…</button>
          <a className="btn btn-ghost btn-sm" id="ovExcel" href={state ? `${BASE}/api/checkin/report.xlsx?month=${month}` : "#"}
             title="Отчёт по часам из раздела «Отметки»">
            <Icon name="export" className="ic ic-sm" decorative={false} />Скачать Excel</a>
        </div>
        {sheet ? <Sheet month={month} sheet={sheet} /> : <div id="ovSheet" />}
        <p className="ov-legend" aria-label="Обозначения">
          <span><i className="lg done" />засчитано</span>
          <span><i className="lg bad" />нет отметки или на проверке</span>
          <span><i className="lg ahead" />впереди по плану</span>
          <span><i className="lg hol" />каникулы — часы не считаются</span>
          <span className="muted" id="ovLegendNote">{state ? legendNote(state, asHour, since)
            : "В клетке — часы за день: урок = час. Нажмите на клетку — уроки этого дня."}</span>
        </p>
      </section>
    </main>
  );
}
