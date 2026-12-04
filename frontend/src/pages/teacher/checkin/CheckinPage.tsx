/* Раздел «Отметки преподавателей» (#checkin, только администратор): вкладки «Сегодня», «Очередь», «Лента», «Табель»
   (бывший блок «Обзора»), «Отчёт»; в меню «Ещё» — «Календарь», «Журнал», «Настройки». Заменяет разметку static/teacher.html (строки 455–471) и отрисовку
   static/js/checkin-page.js: loadCheckin, readinessHtml, ckDayToolbar, renderCheckinToday, ckFeedWhere, ckFeedClosing,
   ckFeedItem, renderCheckinFeed, renderCheckinQueue, updateCheckinBulk, renderCheckinReport, renderCheckinCalendar,
   auditRow, auditHtml, renderCheckinSettings, saveCheckinSettings (строки 156–176, 310–393, 427–515, 516–548,
   687–746, 770–792, 909–1003). Окна раздела — checkin/Modals.tsx. */
import { useEffect, useRef, type ReactNode } from "react";
import { BASE } from "../../../shared/api/base";
import { formatDay } from "../../../shared/lib/dates";
import { fmt, plural } from "../../../shared/lib/words";
import { Icon } from "../../../shared/ui/Icon";
import { useStateQuery } from "../data/api";
import type { PanelState } from "../data/types";
import {
  auditSummary, ckDayGroups, ckGroupState, ckHours, ckMoney, ckStateLabel, CK_KIND_NAMES, exceptionScope, formatStamp,
  mapLink, monthLabel, tgMessageLink, type AuditItem, type AuditNames, type CheckinException, type CheckinTab,
} from "../lib/checkin";
import { WEEKDAYS } from "../lib/week";
import { badgeText, useBadges } from "../shell/badges";
import { links } from "../shell/links";
import { closeMenus, schoolOf, switchPage, toggleMenu, useNav } from "../shell/nav";
import { isAdmin, POSTS_SHORT } from "../shell/roles";
import { CheckinMapBox } from "../map/MapBox";
import { SheetSection } from "../overview/Blocks";
import { ClosingPhotos, GroupRow, LessonRow, NoteVideo } from "./bits";
import {
  loadCheckin, moreCheckinAudit, openCheckinDecide, openCheckinException, openCheckinLesson, openCheckinOneOff,
  openCheckinSchoolLocation, pickAllCheckin, pickCheckinSchool, removeCheckinException, saveCheckinSettings, setCheckinTab,
  shiftCheckinDay, shiftCheckinMonth, toggleCheckinGroup, toggleCheckinPick, useCheckin,
  type CheckinOverview, type DayData, type FeedData, type FeedItem, type Report, type SettingsView,
} from "./store";

/** Вкладки на виду — то, что нужно каждый день и раз в месяц. */
const TABS: Array<[CheckinTab, string]> = [
  ["today", "Сегодня"], ["queue", "Очередь"], ["feed", "Лента"], ["sheet", "Табель"], ["report", "Отчёт"],
];
/** Редкое — в меню «Ещё»: название и что внутри. */
const MORE_TABS: Array<[CheckinTab, string, string, string]> = [
  ["calendar", "Календарь", "каникулы, отмены и замены", "calendar"],
  ["audit", "Журнал", "кто и что правил вручную", "history"],
  ["settings", "Настройки", "правила отметок и Telegram", "settings"],
];

/** Названия школ и должностей для журнала правок. */
export function auditNames(state: PanelState | undefined): AuditNames {
  return { school: (id) => schoolOf(state, id)?.name, post: (post) => POSTS_SHORT[post] };
}

function downloadFile(path: string) {
  closeMenus();
  const link = document.createElement("a");
  link.href = BASE + path;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
}

function Empty({ icon, title, children }: { icon: string; title: string; children?: ReactNode }) {
  return <div className="card empty"><Icon name={icon} className="ic ic-xl" /><b>{title}</b>{children}</div>;
}

/* ── Что мешает отметкам ── */

function Readiness({ overview, state }: { overview: CheckinOverview | null; state: PanelState | undefined }) {
  if (!overview) return null;
  const ready = overview.readiness;
  const items: ReactNode[] = [];
  if (!overview.bot.enabled) {
    items.push(<li key="bot"><span>Telegram-бот не подключён — преподаватели пока не могут отмечаться. Обратитесь к тому, кто настраивал сайт.</span></li>);
  }
  if (!overview.chat_connected) {
    items.push(<li key="chat"><span>Группа «Отметки» в Telegram не подключена — копии отметок никуда не приходят.</span>
      <button className="btn btn-ghost btn-sm" onClick={() => setCheckinTab("settings")}>Как подключить</button></li>);
  }
  for (const school of ready.schools_without_coords) {
    items.push(<li key={`s${school.id}`}><span>{`У школы «${school.name}» нет точки на карте — все отметки там уйдут на проверку.`}</span>
      {schoolOf(state, school.id) ? <button className="btn btn-ghost btn-sm" onClick={() => openCheckinSchoolLocation(school.id)}>
        <Icon name="pin" className="ic ic-sm" />Место на карте</button> : null}</li>);
  }
  for (const user of ready.tracked_without_telegram) {
    items.push(<li key={`t${user.id}`}><span>{`${user.name} отмечается, но Telegram не привязан — выдайте карточку сотрудника с QR.`}</span>
      {isAdmin(state?.me) ? <button className="btn btn-ghost btn-sm" onClick={() => links.openStaffPage(user.id)}>Сотрудник</button> : null}</li>);
  }
  for (const user of ready.tracked_without_lessons || []) {
    items.push(<li key={`l${user.id}`}><span>{`${user.name} отмечается, но в расписании нет его занятий.`}</span>
      <button className="btn btn-ghost btn-sm" onClick={() => switchPage("schedule")}>Расписание</button></li>);
  }
  for (const user of ready.blocked_bot || []) {
    items.push(<li key={`b${user.id}`}><span>{`${user.name} заблокировал бота — сообщения не доходят.`}</span></li>);
  }
  const loose = ready.entries_without_tracked_teacher;
  if (loose.length) {
    const sample = loose.slice(0, 3).map((e) => `${e.class} ${WEEKDAYS[e.weekday - 1]} ${e.start}`).join(", ");
    items.push(<li key="loose"><span>{`${loose.length} ${plural(loose.length, "занятие", "занятия", "занятий")} без отмечающегося учителя (${sample}${loose.length > 3 ? "…" : ""}) — их уроки не проверяются.`}</span>
      <button className="btn btn-ghost btn-sm" onClick={() => switchPage("schedule")}>Расписание</button></li>);
  }
  if (!items.length) return null;
  // Свёрнуто: на виду — день, а не настройка; число замечаний видно сразу
  return (
    <details className="card ck-ready">
      <summary><Icon name="warning" className="ic ic-sm" /><b>Что мешает отметкам</b>
        <span className="muted">{`${items.length} ${plural(items.length, "замечание", "замечания", "замечаний")}`}</span></summary>
      <ul>{items}</ul>
    </details>
  );
}

/* ── День и школа над списком — «Сегодня» и «Лента» ── */

function DayToolbar({ data, schools, children }: { data: { date: string; today: string }; schools: Array<[number, string]>; children?: ReactNode }) {
  const school = useCheckin((s) => s.school);
  return (
    <div className="ck-toolbar">
      <div className="week-nav" role="group" aria-label="День">
        <button className="icon-btn boxed" onClick={() => shiftCheckinDay(-1)} title="Предыдущий день" aria-label="Предыдущий день">
          <Icon name="chevron-left" className="ic ic-sm" /></button>
        <button className="btn btn-ghost btn-sm" onClick={() => shiftCheckinDay(0)} title="К сегодняшнему дню">
          {`${data.date === data.today ? "Сегодня · " : ""}${formatDay(data.date, { weekday: true })}`}</button>
        <button className="icon-btn boxed" onClick={() => shiftCheckinDay(1)} title="Следующий день" aria-label="Следующий день">
          <Icon name="chevron-right" className="ic ic-sm" /></button>
      </div>
      {schools.length > 1 ? (
        <select className="ck-select" value={school} onChange={(e) => pickCheckinSchool(e.target.value)} aria-label="Школа">
          <option value="">Все школы</option>
          {schools.map(([id, name]) => <option key={id} value={String(id)}>{name}</option>)}
        </select>
      ) : null}
      <span className="grow" />
      {children}
    </div>
  );
}

const byName = (a: [number, string], b: [number, string]) => a[1].localeCompare(b[1], "ru");

function TodayView({ data, overview, state }: { data: DayData; overview: CheckinOverview | null; state: PanelState | undefined }) {
  const school = useCheckin((s) => s.school);
  const openGroups = useCheckin((s) => s.openGroups);
  const schools = [...new Map(data.lessons.map((l) => [l.school_id, l.school] as [number, string])).entries()].sort(byName);
  const lessons = data.lessons.filter((l) => !school || String(l.school_id) === school);
  // Плитки — по учителям (строкам), а не по урокам: одна отметка — один учитель на месте
  const groups = ckDayGroups(lessons);
  const counts: Record<string, number> = {};
  for (const group of groups) {
    const groupState = ckGroupState(group.lessons);
    counts[groupState] = (counts[groupState] || 0) + 1;
  }
  const tiles = ["ok", "late", "missing", "review", "now", "ahead", "cancelled"].filter((s) => counts[s]);
  return <>
    <Readiness overview={overview} state={state} />
    <DayToolbar data={data} schools={schools}>
      <button className="btn btn-ghost btn-sm" onClick={() => void openCheckinOneOff()}><Icon name="plus" className="ic ic-sm" />Разовый урок</button>
    </DayToolbar>
    {tiles.length ? <div className="tiles stat-tiles">{tiles.map((s) => (
      <div key={s} className={`tile ck-tile ${s}`}><span>{ckStateLabel(s)}</span><b>{counts[s]}</b></div>
    ))}</div> : null}
    {lessons.length
      ? <section className="card ck-list">{groups.map((g) => (
          <GroupRow key={g.key} group={g} open={openGroups.includes(g.key)} onToggle={toggleCheckinGroup} />
        ))}</section>
      : <Empty icon="calendar" title="Уроков нет">{overview && !overview.counts.tracked
          ? "Пока никто не отмечается: включите сотрудникам «Отмечается в боте» в разделе «Сотрудники»."
          : "В этот день по расписанию отмечающихся уроков нет."}</Empty>}
  </>;
}

/* ── Лента: что присылали преподаватели ── */

const CK_FEED_CHIPS: Record<string, string> = { accepted: "ok", no_video: "review", no_lesson: "missing", replaced: "cancelled", await_video: "now" };
const CK_CLOSING_CHIPS: Record<string, string> = { received: "ok", missed: "missing", await_photo: "now" };

/** Где была точка: «Бек · 23 м от школы · радиус 300 м» или ближайшая школа для «нет урока». */
export function feedWhere(item: FeedItem): string {
  const accuracy = item.accuracy_m ? ` · точность ±${fmt(Math.round(item.accuracy_m))} м` : "";
  if (!item.school) {
    return item.nearest
      ? `Урока не было. Ближе всего школа «${item.nearest.name}» — ${fmt(item.nearest.distance_m)} м${accuracy}`
      : `Урока не было${accuracy}`;
  }
  const distance = item.geo === "ok" ? `${fmt(item.distance_m)} м от школы`
    : item.geo === "far" ? `далеко от школы: ${fmt(item.distance_m)} м`
    : "у школы нет точки на карте";
  return `${item.school.name} · ${distance} · радиус ${fmt(item.school.radius_m)} м${accuracy}`;
}

function FeedClosing({ item }: { item: FeedItem }) {
  return (
    <article className="card ck-feed-item ck-feed-cab">
      <div className="ck-note-box empty"><Icon name="camera" className="ic ic-lg" /></div>
      <div className="ck-feed-body">
        <div className="ck-feed-head"><b>{`${item.at} · ${item.teacher}`}</b>
          <span className={`ck-chip ${CK_CLOSING_CHIPS[item.status] || "ahead"}`}>{item.status_label}</span></div>
        <span>{`${item.school?.name} · уроки до ${item.until}${item.status === "await_photo" ? ` · ждём до ${item.deadline}` : ""}`}</span>
        <small className="muted">После последнего урока: выключить технику, закрыть окна, убрать мусор — и фото пустого кабинета.</small>
      </div>
      {item.photos ? <div className="ck-cab-photos"><ClosingPhotos closing={item} /></div> : null}
    </article>
  );
}

export function FeedEntry({ item }: { item: FeedItem }) {
  if (item.kind === "closing") return <FeedClosing item={item} />;
  const hasPoint = item.lat !== null && item.lat !== undefined;
  const group = tgMessageLink(item.report_chat_id, item.report_message_id);
  const links: ReactNode[] = [];
  if (hasPoint) links.push(<a key="map" href={mapLink(item.lat, item.lon)} target="_blank" rel="noopener">точка на openstreetmap.org</a>);
  if (group) links.push(<a key="tg" href={group} target="_blank" rel="noopener">в группе «Отметки»</a>);
  return (
    <article className="card ck-feed-item">
      {item.video ? <NoteVideo checkinId={item.id} label={`Кругляшок: ${item.teacher}, ${item.at}`} />
        : <div className="ck-note-box empty">{item.status === "await_video" ? "ждём кругляшок" : "без кругляшка"}</div>}
      <div className="ck-feed-body">
        <div className="ck-feed-head"><b>{`${item.at} · ${item.teacher}`}</b>
          <span className={`ck-chip ${CK_FEED_CHIPS[item.status] || "ahead"}`}>{item.status_label}</span></div>
        <span>{feedWhere(item)}</span>
        {item.lessons.length ? <ul className="ck-feed-lessons">{item.lessons.map((l, i) => (
          <li key={i}><b>{`${l.start}–${l.end}`}</b>{` ${l.class} — ${l.status_label}${l.flag_labels.length ? `: ${l.flag_labels.join(", ")}` : ""}`}</li>
        ))}</ul> : null}
        {links.length ? <small className="muted">{links.flatMap((link, i) => (i ? [" · ", link] : [link]))}</small> : null}
      </div>
      {hasPoint ? <CheckinMapBox lazy dataMap={String(item.id)} school={item.school} geo={item.geo}
                                 point={{ lat: item.lat!, lon: item.lon!, accuracy: item.accuracy_m }} /> : null}
    </article>
  );
}

function FeedView({ data }: { data: FeedData }) {
  const school = useCheckin((s) => s.school);
  const schools = [...new Map(data.items.filter((i) => i.school).map((i) => [i.school!.id, i.school!.name] as [number, string])).entries()]
    .sort(byName);
  const items = data.items.filter((i) => !school || String(i.school?.id) === school);
  return <>
    <DayToolbar data={data} schools={schools} />
    <p className="ck-note muted">Каждая присланная точка: где она на карте относительно круга школы, какие уроки закрыла, и сам кругляшок — нажмите, чтобы посмотреть.</p>
    {items.length
      ? <div className="ck-feed">{items.map((item) => <FeedEntry key={`${item.kind}:${item.id}`} item={item} />)}</div>
      : <Empty icon="pin" title="Отметок нет">В этот день преподаватели не присылали геолокацию.</Empty>}
  </>;
}

/* ── Очередь ── */

function QueueView() {
  const queue = useCheckin((s) => s.queue);
  const picked = useCheckin((s) => s.picked);
  if (!queue.length) {
    return <Empty icon="check-circle" title="Очередь пуста">Сюда попадают уроки без отметки и спорные отметки: далеко от школы, без кругляшка, после конца урока.</Empty>;
  }
  const n = picked.length;
  return <>
    <div className="ck-toolbar ck-bulk">
      <label className="check"><input type="checkbox" id="ckPickAll" checked={n === queue.length && queue.length > 0}
        onChange={(e) => pickAllCheckin(e.target.checked)} />Выбрать все</label>
      <span className="muted" id="ckPickedLabel">{n ? `Выбрано: ${n}` : "Отметьте уроки"}</span>
      <span className="grow" />
      <button className="btn btn-sm" id="ckBulkApprove" disabled={!n} onClick={() => openCheckinDecide([...picked], "approve")}>
        <Icon name="check" className="ic ic-sm" />Засчитать</button>
      <button className="btn btn-ghost btn-sm" id="ckBulkReject" disabled={!n} onClick={() => openCheckinDecide([...picked], "reject")}>
        <Icon name="close" className="ic ic-sm" />Не засчитывать</button>
    </div>
    <section className="card ck-list">{queue.map((l) => (
      <LessonRow key={l.id} lesson={l} pick picked={picked.includes(l.id!)} onPick={toggleCheckinPick} />
    ))}</section>
  </>;
}

/* ── Отчёт ── */

function ReportView({ report }: { report: Report }) {
  const t = report.totals;
  const tiles: Array<[string, string]> = [
    ["Уроков по плану", fmt(t.lessons)], ["Подтверждено", fmt(t.confirmed)], ["Опозданий", fmt(t.late)],
    ["Ждут решения", fmt(t.pending)], ["Часы", ckHours(t.hours)], ["К выплате", t.amount === null ? "—" : fmt(t.amount)],
  ];
  return <>
    <div className="ck-toolbar">
      <div className="week-nav" role="group" aria-label="Месяц">
        <button className="icon-btn boxed" onClick={() => shiftCheckinMonth(-1)} title="Предыдущий месяц" aria-label="Предыдущий месяц">
          <Icon name="chevron-left" className="ic ic-sm" /></button>
        <button className="btn btn-ghost btn-sm" onClick={() => shiftCheckinMonth(0)} title="К текущему месяцу">{monthLabel(report.month)}</button>
        <button className="icon-btn boxed" onClick={() => shiftCheckinMonth(1)} title="Следующий месяц" aria-label="Следующий месяц">
          <Icon name="chevron-right" className="ic ic-sm" /></button>
      </div>
      <span className="grow" />
      <button className="btn btn-sm" onClick={() => downloadFile(`/api/checkin/report.xlsx?month=${report.month}`)}>
        <Icon name="export" className="ic ic-sm" />Скачать Excel</button>
    </div>
    <div className="tiles stat-tiles">{tiles.map(([label, value]) => <div key={label} className="tile"><span>{label}</span><b>{value}</b></div>)}</div>
    {report.teachers.length ? <>
      <section className="card stat-card">
        <h2 className="eyebrow">Преподаватели</h2>
        <div className="st-table ck-report">
          <div className="st-row st-headrow"><span>Преподаватель</span><span className="r">Подтв. / план</span><span className="r">Опоздания</span>
            <span className="r">Не засч.</span><span className="r">Часы</span><span className="r">Ставка</span><span className="r">Сумма</span></div>
          {report.teachers.map((row, i) => (
            <div key={i} className="st-row">
              <span>{`${row.name}${row.pending ? " " : ""}`}{row.pending
                ? <span className="tag">{`ждут решения: ${row.pending}`}</span> : null}</span>
              <span className="r num">{`${row.confirmed} / ${row.planned}`}</span>
              <span className="r num">{row.late ? <>{`${row.late} `}<small>{`(${row.late_minutes} мин)`}</small></> : "—"}</span>
              <span className="r num">{row.rejected || "—"}</span>
              <span className="r num"><b>{ckHours(row.hours)}</b></span>
              <span className="r num">{row.rate === null || row.rate === undefined ? "—" : fmt(row.rate)}</span>
              <span className="r num"><b>{ckMoney(row.amount)}</b></span>
            </div>
          ))}
        </div>
        {t.pending ? <p className="muted st-note">Уроки, которые ждут решения, войдут в часы, когда их засчитают.</p> : null}
      </section>
      <section className="card stat-card">
        <h2 className="eyebrow">Школы — часы для счёта</h2>
        <div className="st-table">{report.schools.length ? report.schools.map((school, i) => [
          <div key={`g${i}`} className="st-group">{`${school.name} — ${ckHours(school.hours)} ч, ${school.lessons} ${plural(school.lessons, "урок", "урока", "уроков")}`}</div>,
          ...school.teachers.map((tch, j) => (
            <div key={`r${i}:${j}`} className="st-row"><span>{tch.name}</span><span className="r num">{`${ckHours(tch.hours)} ч`}</span></div>
          )),
        ]) : <p className="muted">Засчитанных уроков пока нет.</p>}</div>
      </section>
    </> : <Empty icon="chart" title={`За ${monthLabel(report.month)} уроков нет`} />}
  </>;
}

/* ── Календарь ── */

function CalendarView({ items }: { items: CheckinException[] }) {
  return <>
    <div className="ck-toolbar">
      <p className="muted ck-note">Праздники, отмены и замены сразу меняют уроки на эти даты. Уже начавшиеся и решённые уроки не трогаются.</p>
      <span className="grow" />
      <button className="btn btn-ghost btn-sm" onClick={() => void openCheckinOneOff()}><Icon name="plus" className="ic ic-sm" />Разовый урок</button>
      <button className="btn btn-sm" onClick={() => void openCheckinException()}><Icon name="calendar" className="ic ic-sm" />Добавить</button>
    </div>
    {items.length ? <section className="card ck-list">{items.map((item) => {
      const dates = item.date_from === item.date_to ? formatDay(item.date_from)
        : `${formatDay(item.date_from)} — ${formatDay(item.date_to)}`;
      const tag = item.kind === "substitute" ? "tag tag-accent" : item.kind === "holiday" ? "tag tag-star" : "tag";
      return (
        <div key={item.id} className="ck-ex">
          <span className={tag}>{CK_KIND_NAMES[item.kind]}</span>
          <div className="ck-ex-main"><b>{dates}</b><small>{exceptionScope(item)}</small>
            <small>{`«${item.reason}»${item.author ? ` — ${item.author}` : ""}`}</small></div>
          <button className="icon-btn boxed danger" onClick={() => removeCheckinException(item.id)} title="Убрать" aria-label="Убрать">
            <Icon name="trash" className="ic ic-sm" /></button>
        </div>
      );
    })}</section> : <Empty icon="calendar" title="Календарь пуст">Добавьте праздник, каникулы, отмену или замену.</Empty>}
  </>;
}

/* ── Журнал правок ── */

export function AuditRow({ item, names }: { item: AuditItem; names: AuditNames }) {
  const { what, changes } = auditSummary(item, names);
  const lesson = item.entity === "lesson" && item.entity_id ? item.entity_id : null;
  // Текст и пробел перед ссылкой — одним куском, как в старой разметке: Chromium раскладывает буквы по кускам текста,
  // и на отдельном пробеле ссылка встаёт на долю пикселя иначе (так и в окне урока, отчёте и строке урока).
  return (
    <div className="ck-audit">
      <span className="muted ck-when">{formatStamp(item.created_at)}</span>
      <div><b>{item.user_name || "—"}</b>{` ${what}${lesson ? " " : ""}`}{lesson
        ? <button className="link" onClick={() => void openCheckinLesson(lesson)}>{`урок №${lesson}`}</button> : null}
        {changes.length ? <small>{changes.join("; ")}</small> : null}
        {item.reason ? <small>{`«${item.reason}»`}</small> : null}</div>
    </div>
  );
}

function AuditView({ state }: { state: PanelState | undefined }) {
  const audit = useCheckin((s) => s.audit);
  const more = useCheckin((s) => s.auditMore);
  if (!audit.length) {
    return <Empty icon="history" title="Правок пока нет">Здесь появится каждое ручное решение: кто, когда, что и почему.</Empty>;
  }
  const names = auditNames(state);
  return <>
    <section className="card ck-list">{audit.map((item, i) => <AuditRow key={item.id ?? i} item={item} names={names} />)}</section>
    {more ? <div className="ck-more"><button className="btn btn-ghost btn-sm" onClick={() => void moreCheckinAudit()}>Показать ещё</button></div> : null}
  </>;
}

/* ── Настройки ── */

function SettingsView({ settings, overview }: { settings: SettingsView; overview: CheckinOverview | null }) {
  const form = useRef<HTMLDivElement>(null);
  const save = () => {
    const values: Record<string, number | boolean | string> = {};
    for (const input of form.current!.querySelectorAll<HTMLInputElement>("[data-key]")) {
      values[input.dataset.key!] = input.type === "checkbox" ? input.checked
        : input.type === "date" ? input.value : Number(input.value);
    }
    void saveCheckinSettings(values);
  };
  const bot = overview?.bot;
  return (
    <div className="stat-cols">
      <section className="card stat-card">
        <h2 className="eyebrow">Правила</h2>
        <div className="ck-settings" id="ckSettingsForm" ref={form}>{settings.fields.map((field) => field.type === "bool" ? (
          <label key={field.key} className="check ck-setting"><input type="checkbox" data-key={field.key} defaultChecked={Boolean(settings.values[field.key])} />
            <span><b>{field.label}</b><small>{field.description}</small></span></label>
        ) : field.type === "date" ? (
          <div key={field.key} className="field ck-setting">
            <label htmlFor={`ckSet_${field.key}`}>{field.label}</label>
            <input type="date" id={`ckSet_${field.key}`} data-key={field.key} defaultValue={String(settings.values[field.key] || "")} />
            <p className="field-hint">{field.description}</p>
          </div>
        ) : (
          <div key={field.key} className="field ck-setting">
            <label htmlFor={`ckSet_${field.key}`}>{field.label}</label>
            <input type="number" id={`ckSet_${field.key}`} data-key={field.key} min={field.min} max={field.max} step="1"
                   defaultValue={String(settings.values[field.key])} inputMode="numeric" />
            <p className="field-hint">{`${field.description} От ${field.min} до ${field.max}.`}</p>
          </div>
        ))}</div>
        <div className="modal-actions"><button className="btn" onClick={save}>Сохранить</button></div>
      </section>
      <section className="card stat-card">
        <h2 className="eyebrow">Telegram</h2>
        <p className="ck-note">{bot?.enabled
          ? <>{`Telegram-бот подключён${bot.username ? ": " : ""}`}{bot.username ? <b>{`@${bot.username}`}</b> : null}{" — в нём и ученики входят в кабинет, и преподаватели отмечаются."}</>
          : "Telegram-бот не подключён — его подключает тот, кто обслуживает сервер. Без бота преподаватели не могут отмечаться."}</p>
        <p className="ck-note">{overview?.chat_connected
          ? "Группа «Отметки» подключена: туда приходят копии отметок и карточки уроков с кнопками."
          : <>{"Группа «Отметки» не подключена. Создайте закрытую группу, добавьте в неё бота и отправьте там "}<b>/setchat</b>{". Команду примет только администратор или ответственный за отметки с привязанным Telegram."}</>}</p>
        <p className="ck-note muted">Преподаватель подключается кодом с карточки сотрудника («Сотрудники» → сотрудник → «Карточка»): сканирует QR или присылает боту код, выбирает язык, соглашается на отметки — и в меню бота появляется кнопка «Я на месте».</p>
      </section>
    </div>
  );
}

/* ── Раздел ── */

function Host({ state }: { state: PanelState | undefined }) {
  const view = useCheckin((s) => s.view);
  const overview = useCheckin((s) => s.overview);
  if (!view) return <div className="card empty">Загружаем…</div>;
  switch (view.tab) {
    case "today": return <TodayView data={view.data} overview={overview} state={state} />;
    case "feed": return <FeedView data={view.data} />;
    case "queue": return <QueueView />;
    case "sheet": return <SheetSection />;
    case "report": return <ReportView report={view.report} />;
    case "calendar": return <CalendarView items={view.items} />;
    case "audit": return <AuditView state={state} />;
    case "settings": return <SettingsView key={view.seq} settings={view.settings} overview={overview} />;
    default: return <Empty icon="warning" title="Не загрузилось">{view.message}</Empty>;
  }
}

export function CheckinPage({ active }: { active: boolean }) {
  const { data: state } = useStateQuery();
  const visit = useNav((s) => s.visits.checkin || 0);
  const school = useNav((s) => s.school);
  const tab = useCheckin((s) => s.tab);
  const queue = useBadges((s) => s.checkin);
  const moreOpen = useNav((s) => s.openWrap === "ckMoreMenu");
  const moreTab = MORE_TABS.find(([name]) => name === tab);
  // Раздел перечитывается при каждом заходе, при новом снимке панели и при смене школы, пока открыт (renderAll → loadCheckin)
  useEffect(() => { if (active && state) void loadCheckin(); }, [active, visit, state, school]);
  return (
    <main className={`page${active ? " active" : ""}`} id="page-checkin">
      <div className="page-head">
        <div>
          <h1 className="page-title">Отметки преподавателей</h1>
          <p className="page-sub">Кто приехал на урок и вовремя ли, часы за месяц.</p>
        </div>
        <div className="ck-tabs-wrap">
          <div className="seg ck-tabs" role="tablist" aria-label="Раздел отметок" id="checkinTabs">
            {TABS.map(([name, label]) => (
              <button key={name} role="tab" data-tab={name} aria-selected={tab === name} onClick={() => setCheckinTab(name)}>
                {label}{name === "queue" ? <span className="nav-count" id="checkinQueueCount" hidden={!queue}>{queue ? badgeText(queue) : null}</span> : null}
              </button>
            ))}
          </div>
          <div className={`menu-wrap${moreOpen ? " open" : ""}`} id="ckMoreMenu">
            <button type="button" className={`btn btn-ghost btn-sm ck-more${moreTab ? " on" : ""}`} aria-haspopup="menu" aria-expanded={moreOpen}
                    onClick={(e) => { e.stopPropagation(); toggleMenu("ckMoreMenu"); }}>
              {moreTab ? moreTab[1] : "Ещё"}<Icon name="chevron-down" className="ic ic-sm" /></button>
            <div className="menu right wide" role="menu">
              {MORE_TABS.map(([name, label, hint, icon]) => (
                <button key={name} type="button" role="menuitem" data-tab={name} className={`rich${tab === name ? " checked" : ""}`}
                        onClick={() => { closeMenus(); setCheckinTab(name); }}>
                  <Icon name={icon} className="ic ic-sm" /><span><b>{label}</b><small>{hint}</small></span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
      <div id="checkinHost"><Host state={state} /></div>
    </main>
  );
}
