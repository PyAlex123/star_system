/* Страница сотрудника — #users/<id>, только администратор. Шапка (кто, должности, где сейчас) и две колонки: работа
   за месяц, расписание недели, отметки и кругляшки, история правок — и сбоку заметка администратора, настройки, вход
   в панель, Telegram. Заменяет renderStaffPage, renderStaffNow, staffWorkHtml, staffWeekHtml, staffCheckinsHtml,
   staffHistoryHtml из static/js/staff.js (строки 103–281). */
import { useState, type ReactNode } from "react";
import { BASE } from "../../../shared/api/base";
import { formatDay } from "../../../shared/lib/dates";
import { fmt } from "../../../shared/lib/words";
import { Icon } from "../../../shared/ui/Icon";
import { PhoneLink } from "../../../shared/ui/PhoneLink";
import { LessonRow } from "../checkin/bits";
import { AuditRow, auditNames, FeedEntry } from "../checkin/CheckinPage";
import type { PanelState, Staff } from "../data/types";
import { TagChip } from "../journal/bits";
import { ckHours, ckMoney, monthLabel } from "../lib/checkin";
import { dotted, isoDate } from "../lib/time";
import { WEEKDAYS, staffWeek } from "../lib/week";
import { weeklyNote } from "../me/cabinet";
import { adminLabel, canDesk, canManageStaff } from "../shell/roles";
import { StaffAvatar } from "../shell/Shell";
import {
  CheckinBadges, dropUserPhoto, hasSchoolTags, PostTags, presenceParts, removeUser, resetUserPassword, SchoolTags,
  StaffPasswordBox, UserTelegram,
} from "./bits";
import { presenceOf, usePresence } from "./presence";
import {
  closeStaffPage, saveStaffNote, saveStaffSettings, shiftStaffMonth, staffMonth, staffTasks, staffWrite, togglePost,
  useUsers, type StaffData,
} from "./store";
import { PostsEditor } from "./UserModal";

function Title({ icon, children }: { icon: string; children: ReactNode }) {
  return <h2 className="sc-title"><Icon name={icon} className="ic ic-sm" />{children}</h2>;
}

function Loading() { return <p className="muted">Загружаем…</p>; }

function Work({ data, error }: { data: StaffData | null; error: string | null }) {
  const month = staffMonth();
  const head = (
    <div className="sp-sec-head">
      <Title icon="clock">Работа за месяц</Title>
      <div className="week-nav" role="group" aria-label="Месяц">
        <button className="icon-btn boxed" onClick={() => shiftStaffMonth(-1)} title="Предыдущий месяц" aria-label="Предыдущий месяц"><Icon name="chevron-left" className="ic ic-sm" /></button>
        <button className="btn btn-ghost btn-sm" onClick={() => shiftStaffMonth(0)} title="К текущему месяцу">{monthLabel(month)}</button>
        <button className="icon-btn boxed" onClick={() => shiftStaffMonth(1)} title="Следующий месяц" aria-label="Следующий месяц"><Icon name="chevron-right" className="ic ic-sm" /></button>
      </div>
    </div>
  );
  if (error) return <div className="empty"><Icon name="warning" className="ic ic-xl" /><b>Не загрузилось</b>{error}</div>;
  if (!data) return <>{head}<Loading /></>;
  const s = data.summary;
  const tiles: Array<[string, ReactNode, string]> = [
    ["Засчитано", <>{ckHours(s.hours)}<small>ч</small></>, "ok"],
    ["В неделю", <>{ckHours(data.weekly?.hours || 0)}<small>ч</small></>, ""],
    ["Опоздания", s.late ? <>{fmt(s.late)}<small>{`${fmt(s.late_minutes)} мин`}</small></> : "0", s.late ? "late" : ""],
    ["Ждут решения", fmt(s.pending), s.pending ? "review" : ""],
    ["Не засчитано", fmt(s.rejected), s.rejected ? "missing" : ""],
    ["К выплате", s.amount !== null && s.amount !== undefined ? ckMoney(s.amount) : "—", ""],
  ];
  const rate = s.rate !== null && s.rate !== undefined ? `Ставка ${fmt(s.rate)} сум в час.` : "Ставка не задана — сумма не считается.";
  // Уроки по дням — что уже было и сегодня; дни впереди не показываем, как в табеле
  const days = new Map<string, StaffData["lessons"]>();
  for (const lesson of data.lessons.filter((l) => l.date <= data.today)) {
    if (!days.has(lesson.date)) days.set(lesson.date, []);
    days.get(lesson.date)!.push(lesson);
  }
  return <>
    {head}
    <div className="tiles stat-tiles me-tiles">{tiles.map(([label, value, kind]) => (
      <div key={label} className={`tile ck-tile ${kind}`}><span>{label}</span><b>{value}</b></div>
    ))}</div>
    <p className="field-hint me-rules">{`${rate} ${weeklyNote(data.weekly, dotted)}`}</p>
    {days.size ? [...days].sort((a, b) => b[0].localeCompare(a[0])).flatMap(([day, lessons]) => [
      <div key={`d${day}`} className="me-day">{formatDay(day, { weekday: true, year: false })}</div>,
      <div key={`l${day}`} className="ck-list sp-lessons">{lessons.map((l, i) => <LessonRow key={l.id ?? `s${i}`} lesson={l} person />)}</div>,
    ]) : <p className="me-empty">В этом месяце уроков ещё не было.</p>}
  </>;
}

function Week({ state, user, data, now }: { state: PanelState; user: Staff; data: StaffData | null; now: Date }) {
  const week = staffWeek(state.schedule || [], user.id, isoDate(now), state.classes || [], state.schools || []);
  const hours = data?.weekly?.hours;
  const head = <Title icon="calendar">{hours ? "Расписание недели " : "Расписание недели"}{hours ? <span className="sp-count">{`${ckHours(hours)} ч в неделю`}</span> : null}</Title>;
  if (!week.length) return <>{head}<p className="me-empty">В расписании этой недели занятий нет.</p></>;
  return <>{head}{week.map((day) => (
    <div key={day.weekday} className="sp-wday">
      <b className="sp-wname">{WEEKDAYS[day.weekday - 1]}</b>
      <div className="sp-wlessons">{day.lessons.map((l, i) => (
        <div key={i} className="sp-wl"><span className="sp-wtime">{`${l.start}–${l.end}`}</span>
          <span>{`${l.school} · ${l.classes.join(", ")}${l.room ? ` · каб. ${l.room}` : ""}`}</span>
          {l.tag ? <TagChip state={state} id={l.tag} /> : null}</div>
      ))}</div>
    </div>
  ))}</>;
}

function Checkins({ data }: { data: StaffData | null }) {
  const head = <Title icon="pin">Отметки и кругляшки</Title>;
  if (!data) return <>{head}<Loading /></>;
  const items = data.checkins || [];
  if (!items.length) return <>{head}<p className="me-empty">В этом месяце отметок нет.</p></>;
  const days = new Map<string, typeof items>();
  for (const item of items) {
    if (!days.has(item.date)) days.set(item.date, []);
    days.get(item.date)!.push(item);
  }
  return <>{head}{[...days].flatMap(([day, list]) => [
    <div key={`d${day}`} className="me-day">{formatDay(day, { weekday: true, year: false })}</div>,
    <div key={`f${day}`} className="ck-feed">{list.map((item) => <FeedEntry key={`${item.kind}:${item.id}`} item={item} />)}</div>,
  ])}</>;
}

function History({ state, data }: { state: PanelState; data: StaffData | null }) {
  const head = <Title icon="history">История правок</Title>;
  if (!data) return <>{head}<Loading /></>;
  const items = data.history || [];
  const names = auditNames(state);
  return items.length
    ? <>{head}<div className="sp-history">{items.map((item, i) => <AuditRow key={item.id ?? i} item={item} names={names} />)}</div></>
    : <>{head}<p className="me-empty">Правок пока нет.</p></>;
}

/** Заметка, настройки — поля сбрасываются к сохранённому, когда меняется сам сотрудник (новый снимок). */
function Note({ user }: { user: Staff }) {
  const [note, setNote] = useState(user.note || "");
  return (
    <section className="card sc-block">
      <Title icon="pencil">Заметка</Title>
      <textarea id="staffNote" className="sp-note" rows={5} maxLength={2000}
                placeholder="Что ведёт, договорённости, контакты…" value={note} onChange={(e) => setNote(e.target.value)} />
      <p className="sc-note">Видит только администратор.</p>
      <button className="btn btn-ghost btn-sm" onClick={() => void saveStaffNote(user.id, note)}>Сохранить заметку</button>
    </section>
  );
}

function Settings({ state, user }: { state: PanelState; user: Staff }) {
  const admin = user.role === "superadmin";
  const [name, setName] = useState(user.name);
  const [phone, setPhone] = useState(user.phone || "");
  const [posts, setPosts] = useState<Record<string, string[]>>(() => ({ ...user.posts }));
  const [tracked, setTracked] = useState(Boolean(user.checkin_tracked));
  const [rate, setRate] = useState(String(user.hourly_rate ?? ""));
  const teaches = Object.values(posts).some((list) => list.includes("teacher"));
  return (
    <section className="card sc-block">
      <Title icon="user">Настройки</Title>
      <div className="field"><label htmlFor="staffName">Имя</label>
        <input type="text" id="staffName" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} /></div>
      <div className="field"><label htmlFor="staffPhone">Телефон</label>
        <input type="tel" id="staffPhone" maxLength={30} autoComplete="off" placeholder="+998 90 123-45-67"
               value={phone} onChange={(e) => setPhone(e.target.value)} /></div>
      {admin ? null : <div className="field"><span className="field-label">Должности в школах</span>
        <PostsEditor id="staffPosts" state={state} posts={posts} onToggle={(school, post) => setPosts(togglePost(posts, school, post))} /></div>}
      <div className="user-checkin" id="staffCheckinField" hidden={!admin && !teaches}>
        <span className="field-label">Отметки в Telegram</span>
        <label className="check"><input type="checkbox" id="staffTracked" checked={tracked} onChange={(e) => setTracked(e.target.checked)} />
          <span>{"Отмечается в боте "}<span className="muted">— геолокация и кругляшок на уроках</span></span></label>
        <div className="field"><label htmlFor="staffRate">Ставка, сум в час</label>
          <input type="text" id="staffRate" inputMode="numeric" autoComplete="off" placeholder="пусто — в отчёте только часы"
                 value={rate} onChange={(e) => setRate(e.target.value)} /></div>
      </div>
      <button className="btn btn-sm" onClick={() => void saveStaffSettings(user, { name, phone, posts, tracked, rate })}>Сохранить</button>
    </section>
  );
}

export function StaffPage({ state, user, now }: { state: PanelState; user: Staff; now: Date }) {
  const data = useUsers((s) => s.data);
  const error = useUsers((s) => s.error);
  const presence = usePresence((s) => s.day);
  const admin = user.role === "superadmin";
  const self = user.id === state.me?.id;
  // Администратора меняет только суперадмин; другой администратор его страницу только смотрит
  const manage = canManageStaff(state.me, user);
  const teaches = Object.values(user.posts || {}).flat().includes("teacher");
  const nowParts = presenceParts(user, presenceOf(state, presence, user, isoDate(now), now.getHours() * 60 + now.getMinutes()));
  const shown = data && data.user_id === user.id ? data : null;
  const version = JSON.stringify([user.name, user.phone, user.note, user.posts, user.checkin_tracked, user.hourly_rate]);
  return <>
    <div className="j-head sc-top">
      <div className="j-title">
        <button className="btn btn-ghost btn-md j-back" onClick={closeStaffPage} title="Все сотрудники">
          <Icon name="arrow-left" className="ic ic-sm" /><span>Сотрудники</span></button>
      </div>
      <div className="sp-acts">
        {canDesk(user) && !self ? <button className="btn btn-ghost btn-sm" onClick={() => staffWrite(user.id)}><Icon name="message" className="ic ic-sm" />Написать</button> : null}
        {teaches ? <button className="btn btn-ghost btn-sm" onClick={() => staffTasks(user.id)}><Icon name="clipboard" className="ic ic-sm" />Задачи</button> : null}
        {manage || self ? <a className="btn btn-ghost btn-sm" href={`${BASE}/cards/staff/${user.id}`} target="_blank" rel="noopener"><Icon name="printer" className="ic ic-sm" />Карточка</a> : null}
        {self || !manage || user.owner ? null : <button className="btn btn-danger-quiet btn-sm" onClick={() => removeUser(user.id)}><Icon name="trash" className="ic ic-sm" />Удалить…</button>}
      </div>
    </div>
    <section className="card sp-head">
      <StaffAvatar user={user} className="xl" />
      <div className="sp-who">
        <h1 className="page-title">{self ? `${user.name} ` : user.name}{self ? <span className="muted">(вы)</span> : null}</h1>
        <div className="tag-row">{admin ? null : <PostTags user={user} />}
          {admin ? <><span className="tag tag-star">{adminLabel(user)}</span><span className="muted">все школы</span></>
            : hasSchoolTags(state, user) ? <SchoolTags state={state} user={user} /> : <span className="muted">нет школ</span>}
          <CheckinBadges user={user} /></div>
        <p className="sp-meta">{"Логин "}<span className="code-chip">{user.login}</span>{user.phone ? <>{" · "}<PhoneLink phone={user.phone} /></> : null}</p>
        <div className="sp-now" id="staffNow" hidden={!nowParts.length}>{nowParts}</div>
      </div>
    </section>
    <div className="sc-grid sp-grid">
      <div className="sp-main">
        <section className="card sc-block" id="staffWork"><Work data={shown} error={error} /></section>
        <section className="card sc-block"><Week state={state} user={user} data={shown} now={now} /></section>
        <section className="card sc-block" id="staffCheckins"><Checkins data={shown} /></section>
        <section className="card sc-block"><History state={state} data={shown} /></section>
      </div>
      <div className="sc-side">
        {manage ? <>
          <Note key={`n${version}`} user={user} />
          <Settings key={`s${version}`} state={state} user={user} />
        </> : null}
        <section className="card sc-block">
          <Title icon="key">Вход в панель</Title>
          <p className="sp-meta">{"Логин "}<span className="code-chip">{user.login}</span></p>
          {manage ? <>
            {user.owner ? null : <StaffPasswordBox user={user} />}
            <div className="sp-row">
              {self ? null : <button className="btn btn-ghost btn-sm" onClick={() => resetUserPassword(user.id)}><Icon name="key" className="ic ic-sm" />Новый пароль</button>}
              {user.avatar?.type === "photo" && !self ? <button className="btn btn-ghost btn-sm" onClick={() => void dropUserPhoto(user.id)}>Убрать фото</button> : null}
            </div>
          </> : <p className="sc-note" id="staffLocked">{self ? "Свои пароль, телефон и Telegram — в «Моём кабинете»."
            : "Администратора меняет только суперадмин."}</p>}
        </section>
        {manage ? <section className="card sc-block user-tg" id="staffTelegram"><UserTelegram user={user} bot={state.bot_username} /></section> : null}
      </div>
    </div>
  </>;
}
