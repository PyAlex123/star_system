/* «Сотрудники» (#users, только администратор): список сотрудников всех школ с паролями, должностями и школами, кто
   сейчас на работе; страница сотрудника — #users/<id> (StaffPage). Заменяет renderUsers из static/js/teacher.js
   (строки 2804–2844), renderPresence из static/js/bell.js (строки 341–383) и разметку static/teacher.html (549–565). */
import { useEffect, useState } from "react";
import { PhoneLink } from "../../../shared/ui/PhoneLink";
import { Icon } from "../../../shared/ui/Icon";
import { useStateQuery } from "../data/api";
import type { PanelState, Staff } from "../data/types";
import { clockText, isoDate } from "../lib/time";
import { links } from "../shell/links";
import { useNav } from "../shell/nav";
import { ADMIN_POSTS, adminLabel, canManageStaff, isAdmin, staffById } from "../shell/roles";
import { StaffAvatar } from "../shell/Shell";
import {
  CheckinBadges, hasCheckinBadges, hasSchoolTags, PostTags, presenceParts, removeUser, resetUserPassword, SchoolTags,
  StaffPassword,
} from "./bits";
import { loadPresence, presenceOf, PRESENCE_STALE_MS, usePresence, type Presence } from "./presence";
import { StaffPage } from "./StaffPage";
import { loadStaffPage, openUser, resetStaffPage, setUsersFilter, useUsers } from "./store";

function UserRow({ state, user, p, hidden }: { state: PanelState; user: Staff; p: Presence; hidden: boolean }) {
  const admin = isAdmin(user);
  const self = user.id === state.me?.id;
  // Администратора меняет только суперадмин: у его строки у других администраторов — без кнопок
  const manage = !self && canManageStaff(state.me, user);
  const now = presenceParts(user, p);
  const posts = Object.values(user.posts || {}).flat();
  return (
    <div className="user-row" hidden={hidden}
         onClick={(e) => { if (!(e.target as Element).closest("button, a, input")) links.openStaffPage(user.id); }}>
      <span className="n"><StaffAvatar user={user} /><span className="n-text">
        <span><button type="button" className="link user-open" onClick={() => links.openStaffPage(user.id)}>{user.name}</button>
          {self ? <>{" "}<span className="muted">(вы)</span></> : null}</span>
        {hasCheckinBadges(user) ? <span className="user-sub"><CheckinBadges user={user} /></span> : null}
        <span className="user-now" data-user={user.id} hidden={!now.length}>{now}</span></span></span>
      <span className="login-cell"><span className="code-chip" title={user.login}>{user.login}</span><PhoneLink phone={user.phone} className="user-phone" /></span>
      <span><StaffPassword user={user} manage={canManageStaff(state.me, user)} /></span>
      <span className="tag-row">{admin ? <span className="tag tag-star">{adminLabel(user)}</span>
        : posts.length ? <PostTags user={user} /> : <span className="muted">—</span>}</span>
      <span className="tag-row">{admin ? <span className="muted">все школы</span>
        : hasSchoolTags(state, user) ? <SchoolTags state={state} user={user} /> : <span className="muted">нет школ</span>}</span>
      <span className="acts">
        <button className="icon-btn boxed" title="Страница сотрудника: настройки, работа, отметки" aria-label="Открыть"
                onClick={() => links.openStaffPage(user.id)}><Icon name="pencil" className="ic ic-sm" /></button>
        {manage ? <button className="icon-btn boxed" title="Выдать новый пароль" aria-label="Новый пароль"
                          onClick={() => resetUserPassword(user.id)}><Icon name="key" className="ic ic-sm" /></button> : null}
        {manage && !user.owner ? <button className="icon-btn boxed danger" title="Удалить" aria-label="Удалить"
                                         onClick={() => removeUser(user.id)}><Icon name="trash" className="ic ic-sm" /></button> : null}
      </span>
    </div>
  );
}

function UsersList({ state, now }: { state: PanelState; now: Date }) {
  const presence = usePresence((s) => s.day);
  const filter = useUsers((s) => s.filter);
  const day = isoDate(now), minutes = now.getHours() * 60 + now.getMinutes();
  // Суперадмин, администраторы, руководство школ, учителя
  const rank = (u: Staff) => (u.owner && isAdmin(u) ? 0 : isAdmin(u) ? 1
    : Object.values(u.posts || {}).flat().some((p) => ADMIN_POSTS.includes(p)) ? 2 : 3);
  const users = (state.users || []).slice().sort((a, b) => (rank(a) - rank(b)) || a.name.localeCompare(b.name, "ru"));
  const count = { lesson: 0, pause: 0, work: 0, tracked: 0, came: 0, missing: 0 };
  const bySchool = new Map<string, number>();
  const rows = users.map((user) => {
    const p = presenceOf(state, presence, user, day, minutes);
    if (p.moment.kind === "lesson") count.lesson++;
    if (p.moment.kind === "break") count.pause++;
    if (p.atWork) {
      count.work++;
      const school = p.moment.lesson?.school;
      if (school) bySchool.set(school, (bySchool.get(school) || 0) + 1);
    }
    if (p.tracked) {
      count.tracked++;
      if (p.mark?.came) count.came++;
      if (p.mark?.cls === "missing") count.missing++;
    }
    return <UserRow key={user.id} state={state} user={user} p={p} hidden={filter === "work" && !p.atWork} />;
  });
  const marks = count.tracked
    ? ` · отметки: ${count.came} из ${count.tracked}${count.missing ? `, нет отметки — ${count.missing}` : ""}` : "";
  return <>
    <div className="users-now" id="usersNow">
      <p className="un-sum"><span><b>{`Сейчас ${clockText(minutes)}`}</b>{` — на уроках ${count.lesson}, на перемене ${count.pause}${marks}`}</span>
        {bySchool.size > 1 ? <span className="un-schools">{[...bySchool].map(([name, n]) => `${name} — ${n}`).join(" · ")}</span> : null}</p>
      <div className="seg" role="radiogroup" aria-label="Кого показать">
        <button role="radio" aria-checked={filter === "all"} onClick={() => setUsersFilter("all")}>Все</button>
        <button role="radio" aria-checked={filter === "work"} onClick={() => setUsersFilter("work")}>{`Сейчас на работе · ${count.work}`}</button>
      </div>
    </div>
    <div className="card users" id="userList">
      <div className="users-head"><span>Имя</span><span>Логин</span><span>Пароль</span><span>Должности</span><span>Школы</span><span /></div>
      {rows}
      <p className="users-empty" id="usersEmpty" hidden={!(filter === "work" && !count.work)}>Сейчас на работе никого нет — ни уроков, ни отметок.</p>
    </div>
  </>;
}

export function UsersPage({ active }: { active: boolean }) {
  const { data: state } = useStateQuery();
  const visit = useNav((s) => s.visits.users || 0);
  const arg = useNav((s) => s.args.users || "");
  const person = state && arg ? staffById(state, Number(arg)) : null;
  const personId = person && (state?.users || []).some((u) => u.id === person.id) ? person.id : null;
  const [now, setNow] = useState(() => new Date());

  // Заход в раздел: кто где сейчас; страница сотрудника — его работа за месяц (с текущего месяца)
  const ready = Boolean(state);
  useEffect(() => {
    if (!active || !ready) return;
    setNow(new Date());
    void loadPresence();
    if (personId) { resetStaffPage(); void loadStaffPage(); }
  }, [active, visit, ready, personId]);

  // Раз в полминуты — кто где; уроки дня из «Отметок» — не чаще раза в две минуты
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      if (document.hidden) return;
      const day = usePresence.getState().day;
      if (!day || Date.now() - day.at > PRESENCE_STALE_MS) void loadPresence();
      setNow(new Date());
    }, 30000);
    return () => clearInterval(timer);
  }, [active]);

  const shown = personId !== null;
  return (
    <main className={`page${active ? " active" : ""}`} id="page-users">
      <div id="usersHome" hidden={shown}>
        {shown ? null : <>
          <div className="page-head">
            <div>
              <h1 className="page-title">Сотрудники</h1>
              <p className="page-sub">Сотрудники всех школ. Нажмите на строку — должности, пароль и работа за месяц.</p>
            </div>
            <button className="btn" onClick={() => openUser()}>
              <Icon name="plus" decorative={false} />Добавить сотрудника
            </button>
          </div>
          {state ? <UsersList state={state} now={now} /> : <><div className="users-now" id="usersNow" /><div className="card users" id="userList" /></>}
        </>}
      </div>
      <div id="staffPage" hidden={!shown}>
        {shown && state ? <StaffPage state={state} user={(state.users || []).find((u) => u.id === personId)!} now={now} /> : null}
      </div>
    </main>
  );
}
