/* «Школы» (#schools, только администратор): плитки школ и детских садов, карточка школы #schools/<id> — сотрудники
   с должностями, место на карте, время уроков, система наград, оформление, правила отметок. Заменяет
   renderSchoolsPage, staffRows, renderSchoolCard из static/js/schools.js (строки 45–183) и разметку
   static/teacher.html (635–652). Карточка открывается со школой, выбранной на время (окна «Оформление», «Время уроков»
   и «Место на карте» работают с выбранной школой); «← Все школы» возвращает прежний выбор. */
import { useEffect, useState } from "react";
import { BASE } from "../../../shared/api/base";
import { fmt } from "../../../shared/lib/words";
import { THEME_NAMES, type Theme } from "../../../shared/theme/theme";
import { Icon } from "../../../shared/ui/Icon";
import { downloadSchoolCards } from "../cards/CardsPage";
import { useStateQuery } from "../data/api";
import type { PanelState, School, Staff } from "../data/types";
import { formatCoords } from "../lib/checkin";
import { MapBox } from "../map/MapBox";
import { openSchoolLocation } from "../map/LocationModal";
import { schoolMap } from "../map/map";
import { openBells } from "../schedule/actions";
import { links } from "../shell/links";
import { openSchoolCard, useNav } from "../shell/nav";
import { ADMIN_POSTS, isKindergarten, POSTS, POSTS_SHORT, postsOf } from "../shell/roles";
import { openTheme, StaffAvatar } from "../shell/Shell";
import { CheckinBadges } from "../users/bits";
import { openUser } from "../users/store";
import {
  bellsSummary, closeSchoolCard, countsLine, dropFromSchool, hasPoint, loadCheckinRules, openCheckinRules, openSchool,
  openSchoolStaff, removeSchool, schoolStaff, setSchoolRewards, useSchools,
} from "./store";

function Tile({ state, school }: { state: PanelState; school: School }) {
  const directors = schoolStaff(state, school.id).filter((u) => postsOf(u, school.id).includes("director")).map((u) => u.name);
  const point = hasPoint(school);
  return (
    <button type="button" className="school-tile" onClick={() => openSchoolCard(school.id)} aria-label={`${school.name}: открыть школу`}>
      <span className="st-top"><span className="st-swatch" data-theme={school.theme || "notebook"} aria-hidden="true" />
        <b>{school.name}</b></span>
      <span className="st-meta">{countsLine(state, school.id)}</span>
      <span className="st-meta">{directors.length ? `Директор: ${directors.join(", ")}` : "Директор не назначен"}</span>
      <span className="st-flags">
        <span className={`st-flag ${point ? "ok" : ""}`}><Icon name={point ? "pin" : "warning"} className="ic ic-xs" />
          {point ? "Место на карте задано" : "Место на карте не задано"}</span>
        {school.rewards === false ? <span className="st-flag off"><Icon name="star-line" className="ic ic-xs" />Без системы наград</span> : null}
      </span>
    </button>
  );
}

function Tiles({ state }: { state: PanelState }) {
  // Детские сады — отдельным разделом: уроки по 30 минут, на школьные каникулы не уходят
  const gardens = state.schools.filter(isKindergarten);
  const schools = state.schools.filter((s) => !isKindergarten(s));
  return (
    <div id="schoolTiles">
      <div className="school-grid">{schools.map((s) => <Tile key={s.id} state={state} school={s} />)}
        <button type="button" className="school-tile add" onClick={() => openSchool()}><Icon name="plus" /><span>Добавить школу</span></button></div>
      <h2 className="sc-section">{"Детские сады "}<span>{gardens.length ? fmt(gardens.length) : ""}</span></h2>
      <div className="school-grid">{gardens.map((s) => <Tile key={s.id} state={state} school={s} />)}
        <button type="button" className="school-tile add" onClick={() => openSchool(null, "kindergarten")}><Icon name="plus" /><span>Добавить детский сад</span></button></div>
    </div>
  );
}

function StaffRows({ users, schoolId }: { users: Staff[]; schoolId: number }) {
  return <>{users.map((user) => (
    <div key={user.id} className="sc-row">
      <button type="button" className="sc-av-open" onClick={() => links.openStaffPage(user.id)} aria-label={`Страница сотрудника: ${user.name}`}>
        <StaffAvatar user={user} /></button>
      <span className="sc-name"><b>{user.name}</b><span className="sc-login">{user.login}</span></span>
      <span className="tag-row sc-posts">{postsOf(user, schoolId).map((p) => (
        <span key={p} className={`tag ${ADMIN_POSTS.includes(p) ? "tag-accent" : ""}`} title={POSTS[p]}>{POSTS_SHORT[p]}</span>
      ))}<CheckinBadges user={user} /></span>
      <span className="acts">
        <button className="icon-btn boxed" title="Должности в этой школе" aria-label={`Должности: ${user.name}`}
                onClick={() => openSchoolStaff(user.id)}><Icon name="pencil" className="ic ic-sm" /></button>
        <button className="icon-btn boxed danger" title="Убрать из школы" aria-label={`Убрать из школы: ${user.name}`}
                onClick={() => dropFromSchool(user.id)}><Icon name="close" className="ic ic-sm" /></button>
      </span>
    </div>
  ))}</>;
}

/** Галочка «Система наград»: пока запрос идёт — недоступна; ошибка — возвращается как была. */
function RewardsCheck({ school, field, checked, disabled, title, text }: {
  school: School; field: "rewards" | "self_buy"; checked: boolean; disabled: boolean; title: string; text: string;
}) {
  const [busy, setBusy] = useState<boolean | null>(null);
  return (
    <label className="check ck-setting"><input type="checkbox" checked={busy ?? checked} disabled={disabled || busy !== null}
      onChange={async (e) => {
        const on = e.target.checked;
        setBusy(on);
        await setSchoolRewards(school.id, { [field]: on });
        setBusy(null);
      }} />
      <span><b>{title}</b>
        <small>{text}</small></span></label>
  );
}

function Card({ state, school }: { state: PanelState; school: School }) {
  const rules = useSchools((s) => s.rules);
  const staff = schoolStaff(state, school.id).sort((a, b) => a.name.localeCompare(b.name, "ru"));
  const lead = staff.filter((u) => postsOf(u, school.id).some((p) => ADMIN_POSTS.includes(p)));
  const teachers = staff.filter((u) => !lead.includes(u));
  const point = hasPoint(school);
  const radius = school.radius_m || 150;
  return (
    <div id="schoolCard">
      <div className="j-head sc-top">
        <div className="j-title">
          <button className="btn btn-ghost btn-md j-back" onClick={closeSchoolCard} title="Все школы">
            <Icon name="arrow-left" className="ic ic-sm" /><span>Все школы</span></button>
          <div className="j-title-text">
            <h1 className="page-title" title={school.name}>{school.name}</h1>
            <p className="page-sub">{`${isKindergarten(school) ? "Детский сад · " : ""}${countsLine(state, school.id)}`}</p>
          </div>
        </div>
        <button className="btn btn-ghost" onClick={() => openSchool(school.id)}><Icon name="pencil" className="ic ic-sm" />Название и вид</button>
      </div>
      <div className="sc-grid">
        <section className="card sc-staff" aria-labelledby="scStaffTitle">
          <div className="sc-head">
            <h2 className="sc-title" id="scStaffTitle">Сотрудники школы</h2>
            <div className="sc-acts">
              <button className="btn btn-ghost btn-sm" onClick={() => openSchoolStaff()}><Icon name="users" className="ic ic-sm" />Добавить из сотрудников</button>
              <button className="btn btn-sm" onClick={() => openUser(null, { school: school.id, post: "teacher" })}><Icon name="plus" className="ic ic-sm" />Новый сотрудник</button>
              <a className="btn btn-ghost btn-sm" href={`${BASE}/cards/school/${school.id}/staff`} target="_blank" rel="noopener"
                 title="Код для бота, QR и вход в панель — как у учеников"><Icon name="printer" className="ic ic-sm" />Карточки сотрудников</a>
              {school.rewards === false ? null : <button className="btn btn-ghost btn-sm cards-zip-btn" onClick={() => void downloadSchoolCards(school.id)}
                 title="Архив: по PDF на каждый класс, листы А4 по 8 карточек"><Icon name="export" className="ic ic-sm" />Карточки учеников (PDF)</button>}
            </div>
          </div>
          <h3 className="sc-group">{"Руководство "}<span>директор и завучи: оформление, призы школы, карточки, расписание</span></h3>
          {lead.length ? <StaffRows users={lead} schoolId={school.id} /> : <p className="sc-empty">Директор и завучи пока не назначены.</p>}
          <h3 className="sc-group">{"Учителя "}<span>ведут журнал и выдают звёзды</span></h3>
          {teachers.length ? <StaffRows users={teachers} schoolId={school.id} />
            : <p className="sc-empty">Учителей пока нет — добавьте из сотрудников или создайте нового.</p>}
        </section>
        <div className="sc-side">
          <section className="card sc-block">
            <h2 className="sc-title"><Icon name="pin" className="ic ic-sm" />Место на карте</h2>
            {point ? <>
              <MapBox key={`${school.lat},${school.lon},${radius}`} className="ck-mapbox sc-map" id="scMapBox" label="Карта: точка школы и радиус"
                      build={(el) => schoolMap(el, { lat: school.lat, lon: school.lon, radius }).then((c) => c.map)} />
              <p>{school.address ? <>{school.address}<br /></> : null}<span className="mono">{formatCoords(school.lat, school.lon)}</span>
                {` · радиус ${fmt(radius)} м`}</p>
            </> : <p className="sc-warn"><Icon name="warning" className="ic ic-xs" />Не задано: без точки отметки учителей уходят на проверку.</p>}
            <button className="btn btn-ghost btn-sm" onClick={() => openSchoolLocation(school.id)}>{point ? "Изменить" : "Задать место"}</button>
          </section>
          <section className="card sc-block">
            <h2 className="sc-title"><Icon name="clock" className="ic ic-sm" />Время уроков</h2>
            <p>{bellsSummary(school)}</p>
            <button className="btn btn-ghost btn-sm" onClick={openBells}>Изменить</button>
          </section>
          <section className="card sc-block" aria-labelledby="scRewardsTitle">
            <h2 className="sc-title" id="scRewardsTitle"><Icon name="star" className="ic ic-sm" />Система наград</h2>
            <RewardsCheck key={`r${school.id}:${school.rewards}`} school={school} field="rewards" checked={school.rewards !== false} disabled={false}
              title="Школа участвует в системе наград"
              text="Звёзды за уроки, призы, рейтинг, карточки с QR и кабинет ученика. Без неё — расписание, ученики списком, опросы без звёзд и отметки." />
            <RewardsCheck key={`b${school.id}:${school.rewards}:${school.self_buy}`} school={school} field="self_buy"
              checked={school.self_buy === true && school.rewards !== false} disabled={school.rewards === false}
              title="Ученики покупают призы сами"
              text="Звёзды списываются сразу, приз ждёт выдачи у учителя: он отмечает «Выдан» или отменяет покупку — звёзды вернутся." />
          </section>
          <section className="card sc-block">
            <h2 className="sc-title"><Icon name="palette" className="ic ic-sm" />Оформление</h2>
            <p className="sc-theme"><span className="st-swatch" data-theme={school.theme || "notebook"} aria-hidden="true" />{THEME_NAMES[school.theme as Theme] || ""}</p>
            <button className="btn btn-ghost btn-sm" onClick={openTheme}>Изменить</button>
          </section>
          <section className="card sc-block">
            <h2 className="sc-title"><Icon name="check-circle" className="ic ic-sm" />Правила отметок</h2>
            <p>{rules ? <>{"Приход засчитывается за "}<b>{`${rules.before} мин`}</b>{" до начала урока, опоздание — позже "}
              <b>{`${rules.grace} мин`}</b>{` после начала. ${rules.wholeDay ? "Одна отметка — на все уроки дня в школе." : "Одна отметка — на уроки подряд."}`}</>
              : "Приход и опоздание считаются по урокам расписания."}</p>
            <p className="sc-note">Общие для всех школ.</p>
            <button className="btn btn-ghost btn-sm" onClick={openCheckinRules}>Изменить</button>
          </section>
          <button className="btn btn-danger-quiet btn-sm sc-delete" onClick={removeSchool}><Icon name="trash" className="ic ic-sm" />Удалить школу…</button>
        </div>
      </div>
    </div>
  );
}

export function SchoolsPage({ active }: { active: boolean }) {
  const { data: state } = useStateQuery();
  const arg = useNav((s) => s.args.schools || "");
  const visit = useNav((s) => s.visits.schools || 0);
  const school = state && arg ? state.schools.find((s) => s.id === Number(arg)) || null : null;
  const open = school !== null;
  // Карточка — правила отметок (один раз; после «Изменить» в «Отметках» — заново)
  useEffect(() => { if (active && open) void loadCheckinRules(); }, [active, open, visit]);
  return (
    <main className={`page${active ? " active" : ""}`} id="page-schools">
      <div id="schoolsHome" hidden={open}>
        {open ? null : <>
          <div className="page-head">
            <div>
              <h1 className="page-title">Школы</h1>
              <p className="page-sub">Школы и детские сады: у каждого — свои сотрудники и должности, место на карте для отметок
                учителей, время уроков и оформление.</p>
            </div>
            <button className="btn" onClick={() => openSchool()}>
              <Icon name="plus" decorative={false} />Добавить школу
            </button>
          </div>
          {state ? <Tiles state={state} /> : <div id="schoolTiles" />}
        </>}
      </div>
      {open && state ? <Card state={state} school={school} /> : <div id="schoolCard" hidden />}
    </main>
  );
}
