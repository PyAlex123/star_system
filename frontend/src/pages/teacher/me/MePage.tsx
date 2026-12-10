/* «Мой кабинет» (#me) — страница сотрудника: фото, телефон, пароль, школы и должности, отметки через бота, уроки
   сегодня и за месяц со статусом отметки, часы, опоздания и журнал за месяц. Денег здесь нет — их видит только
   администратор в «Отметках». Заменяет static/js/cabinet.js целиком, static/teacher.html (строки 564–620, окна
   1469–1510), uploadMyPhoto, dropMyPhoto, monthWork, openMyPassword, saveMyPassword из static/js/teacher.js
   (строки 2493–2529, 2794–2811) и staffCodeBlock из checkin.js (строки 296–305). */
import { useEffect, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { BASE } from "../../../shared/api/base";
import { formatDay } from "../../../shared/lib/dates";
import { fmt, plural } from "../../../shared/lib/words";
import { Icon } from "../../../shared/ui/Icon";
import { Modal } from "../../../shared/ui/Modal";
import { PhoneLink } from "../../../shared/ui/PhoneLink";
import { toast } from "../../../shared/ui/Toast";
import { api, reloadState, useStateQuery } from "../data/api";
import type { PanelState, Staff } from "../data/types";
import { Bell } from "../bell/BellWidget";
import { ckHours, codeText, monthLabel, shiftMonth, thisMonth } from "../lib/checkin";
import { dotted, isoDate } from "../lib/time";
import { staffWeek, thisWeekDates } from "../lib/week";
import { WeekColumns } from "../schedule/WeekColumns";
import { openMyWeek } from "../schedule/store";
import { schoolOf, useNav } from "../shell/nav";
import { ADMIN_POSTS, allPosts, isAdmin, multiSchool, POSTS } from "../shell/roles";
import { StaffAvatar } from "../shell/Shell";
import { cabinetState, monthWork, rulesText, weeklyNote, type CabinetData, type CabinetLesson } from "./cabinet";

/* ── Шапка: фото, телефон, пароль ── */

function Head({ me }: { me: Staff }) {
  const photo = me.avatar?.type === "photo";
  const [phoneOpen, setPhoneOpen] = useState(false);
  const [passOpen, setPassOpen] = useState(false);

  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const form = new FormData();
    form.append("file", file);
    try {
      await api("/api/auth/teacher/photo", { method: "POST", body: form });
      await reloadState();
      toast("Фото обновлено", "success");
    } catch (error) {
      toast((error as Error).message, "error");
    }
  }

  async function drop() {
    try {
      await api("/api/auth/teacher/photo", { method: "DELETE" });
      await reloadState();
      toast("Фото убрано — снова инициалы", "success");
    } catch (error) {
      toast((error as Error).message, "error");
    }
  }

  return (
    <section className="card me-head">
      <span className="profile-av" id="profileAvatar"><StaffAvatar user={me} className="xl" /></span>
      <div className="profile-who">
        <h1 className="page-title" id="profileName">{me.name}</h1>
        <p className="page-sub" id="profileRole">{allPosts(me)}</p>
        <p className="me-login">{"Логин "}<span className="mono" id="profileLogin">{me.login || "—"}</span></p>
        <p className="me-login me-phone">{"Телефон "}<span id="profilePhone">{me.phone ? <PhoneLink phone={me.phone} /> : <span className="muted">не указан</span>}</span>
          {" "}<button className="btn btn-link btn-sm" onClick={() => setPhoneOpen(true)}>Изменить</button></p>
      </div>
      <div className="me-acts">
        <label className="btn btn-ghost btn-sm">
          <Icon name="camera" className="ic ic-sm" decorative={false} /><span id="profilePhotoLabel">{photo ? "Другое фото" : "Загрузить фото"}</span>
          <input type="file" id="profilePhoto" accept="image/*" hidden onChange={(e) => void upload(e)} />
        </label>
        <button className="btn btn-quiet btn-sm" id="profileDrop" onClick={() => void drop()} hidden={!photo}>Убрать фото</button>
        <button className="btn btn-ghost btn-sm" onClick={() => setPassOpen(true)}>
          <Icon name="key" className="ic ic-sm" decorative={false} />Сменить пароль</button>
      </div>
      <PhoneModal open={phoneOpen} onClose={() => setPhoneOpen(false)} me={me} />
      <PasswordModal open={passOpen} onClose={() => setPassOpen(false)} />
    </section>
  );
}

/** Свой телефон: видят сам сотрудник и администратор. Пусто — убрать. */
function PhoneModal({ open, onClose, me }: { open: boolean; onClose: () => void; me: Staff }) {
  const field = useRef<HTMLInputElement>(null);
  async function save() {
    try {
      const result = await api<{ phone?: string | null }>("/api/auth/teacher/profile",
        { method: "PUT", json: { phone: field.current!.value.trim() } });
      onClose();
      await reloadState();
      toast(result.phone ? "Телефон сохранён" : "Телефон убран", "success");
    } catch (error) {
      toast((error as Error).message, "error");
    }
  }
  return (
    <Modal open={open} onClose={onClose} id="modalMyPhone" style={{ maxWidth: 420 }} labelledBy="myPhoneTitle">
      <div>
        <div className="modal-title" id="myPhoneTitle">Мой телефон</div>
        <p className="modal-sub">Его видят только администратор и вы.</p>
      </div>
      <div className="field">
        <label htmlFor="myPhone">Телефон</label>
        <input type="tel" id="myPhone" placeholder="+998 90 123-45-67" maxLength={30} autoComplete="tel" ref={field}
               defaultValue={me.phone || ""} onKeyDown={(e) => { if (e.key === "Enter") void save(); }} />
        <p className="field-hint">Пусто — убрать телефон.</p>
      </div>
      <div className="modal-actions">
        <button className="btn btn-ghost" onClick={onClose}>Отмена</button>
        <button className="btn" onClick={() => void save()}>Сохранить</button>
      </div>
    </Modal>
  );
}

function PasswordModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const current = useRef<HTMLInputElement>(null);
  const fresh = useRef<HTMLInputElement>(null);
  const repeat = useRef<HTMLInputElement>(null);
  async function save() {
    const now = current.current!.value;
    const next = fresh.current!.value;
    if (!now || !next) { toast("Заполните все поля", "error"); return; }
    if (next !== repeat.current!.value) { toast("Новые пароли не совпадают", "error"); return; }
    try {
      await api("/api/auth/teacher/password", { method: "POST", json: { current: now, new: next } });
      onClose();
      toast("Пароль изменён", "success");
    } catch (error) {
      toast((error as Error).message, "error");
    }
  }
  return (
    <Modal open={open} onClose={onClose} id="modalMyPassword" style={{ maxWidth: 420 }} role={null}>
      <div>
        <div className="modal-title">Сменить пароль</div>
        <p className="modal-sub">Другие входы под вашим логином завершатся.</p>
      </div>
      <div className="field">
        <label htmlFor="myCurrent">Текущий пароль</label>
        <input type="password" id="myCurrent" autoComplete="current-password" ref={current} />
      </div>
      <div className="field">
        <label htmlFor="myNew">Новый пароль, от 8 символов</label>
        <input type="password" id="myNew" autoComplete="new-password" ref={fresh} />
      </div>
      <div className="field">
        <label htmlFor="myRepeat">Ещё раз</label>
        <input type="password" id="myRepeat" autoComplete="new-password" ref={repeat} />
      </div>
      <div className="modal-actions">
        <button className="btn btn-ghost" onClick={onClose}>Отмена</button>
        <button className="btn" onClick={() => void save()}>Сохранить</button>
      </div>
    </Modal>
  );
}

/* ── Школы и бот ── */

function Schools({ state }: { state: PanelState }) {
  const me = state.me;
  if (isAdmin(me)) return <div className="me-schools" id="meSchools"><p className="me-p">{`Все школы — вы ${me.owner ? "суперадмин" : "администратор системы"}.`}</p></div>;
  const rows = Object.entries(me.posts || {}).map(([id, posts]) => {
    const school = schoolOf(state, Number(id));
    if (!school) return null;
    return (
      <div className="me-school" key={id}>
        <b>{school.name}</b>
        <span className="tag-row">{posts.map((p) => <span key={p} className={`tag ${ADMIN_POSTS.includes(p) ? "tag-accent" : ""}`}>{POSTS[p]}</span>)}</span>
      </div>
    );
  }).filter(Boolean);
  return (
    <div className="me-schools" id="meSchools">
      {rows.length ? rows : <p className="me-p muted">Вам пока не открыта ни одна школа — обратитесь к администратору.</p>}
    </div>
  );
}

/** QR и код для бота — как на карточке сотрудника. */
export function StaffCodeBlock({ code, src, name }: { code: string; src: string; name: string }) {
  return (
    <div className="tg-card">
      <img className="tg-qr" src={src} alt={`QR-код для бота: ${name}`} width="120" height="120" />
      <div className="tg-info">
        <span className="caps">Код для бота</span>
        <b className="staff-code">{codeText(code)}</b>
        <span className="tg-hint">Наведите камеру телефона на QR — откроется бот. Или отправьте боту этот код.</span>
      </div>
    </div>
  );
}

function Bot({ me, cabinet }: { me: Staff; cabinet: CabinetState }) {
  const data = cabinet.data;
  let body: ReactNode;
  if (!data) {
    body = <p className="me-p muted">{cabinet.error || "Загружаем…"}</p>;
  } else {
    const tg = data.telegram;
    const off = data.tracked ? null : <p className="me-p muted">Отметки для вас пока не включены — их включает администратор.</p>;
    if (tg.bound && tg.blocked) {
      body = (
        <p className="me-p sc-warn"><Icon name="warning" className="ic ic-xs" />Вы остановили бота — отметки не приходят. Откройте бот в Telegram и нажмите «Старт».</p>
      );
    } else if (tg.bound) {
      body = <>
        <p className="me-p"><span className="tag tag-ok"><Icon name="check" className="ic ic-xs" />{`Telegram привязан${tg.username ? ` · @${tg.username}` : ""}`}</span></p>
        {data.tracked ? (
          <p className="me-p">{`Приехав на урок, откройте бот${data.bot?.username ? " " : ""}`}{data.bot?.username ? <b>{`@${data.bot.username}`}</b> : null}
            {`, нажмите «Я на месте» и запишите кругляшок 5 секунд.${tg.consent ? "" : " Сначала бот попросит согласие."}`}</p>
        ) : off}
      </>;
    } else if (data.code) {
      // Как на карточке сотрудника: QR с экрана — телефоном, или код боту текстом
      body = <>
        <StaffCodeBlock code={data.code} src={`${BASE}/api/checkin/my/qr.png?size=6`} name={me.name} />
        {data.link
          ? <a className="btn btn-sm" href={data.link} target="_blank" rel="noopener"><Icon name="send" className="ic ic-sm" />Открыть в Telegram</a>
          : <p className="me-p muted">Telegram-бот пока не подключён к сайту — код заработает, когда его подключат.</p>}
        {off}
      </>;
    } else {
      body = <><p className="me-p">Telegram-бот пока не подключён к сайту.</p>{off}</>;
    }
  }
  return (
    <section className="card sc-block" id="meBotBlock" aria-labelledby="meBotTitle" hidden={isAdmin(me)}>
      <h2 className="sc-title" id="meBotTitle"><Icon name="send" className="ic ic-sm" decorative={false} />Отметки через бота</h2>
      <div className="me-bot" id="meBot">{isAdmin(me) ? null : body}</div>
    </section>
  );
}

/* ── Уроки ── */

function LessonRow({ lesson, tracked }: { lesson: CabinetLesson; tracked: boolean }) {
  const where = [lesson.class, lesson.school, lesson.room ? `каб. ${lesson.room}` : ""].filter(Boolean).join(" · ");
  return (
    <div className={`ck-row ${lesson.state === "cancelled" ? "is-cancelled" : ""}`}>
      <span className="ck-time"><span>{`${lesson.start}–${lesson.end}`}</span></span>
      <span className="ck-who"><b>{where}</b></span>
      <span className="ck-meta">
        {lesson.minutes ? <span className="tag">{`${ckHours(lesson.hours)} ч`}</span> : null}
        {(lesson.flag_labels || []).map((f, i) => <span key={i} className="tag tag-star">{f}</span>)}
      </span>
      <span className={`ck-chip ${lesson.state}`}>{cabinetState(lesson, tracked)}</span>
    </div>
  );
}

function Month({ state, month, cabinet, onShift }: {
  state: PanelState; month: string; cabinet: CabinetState; onShift: (step: number) => void;
}) {
  const me = state.me;
  const [y, m] = month.split("-").map(Number);
  const work = monthWork(state.lessons, me.id, new Date(y, m - 1, 1));
  const data = cabinet.data;
  const s = data?.summary;
  const showCheckins = Boolean(data && (data.tracked || s!.planned > 0));
  const days = new Map<string, CabinetLesson[]>();
  for (const lesson of (showCheckins && data?.lessons) || []) {
    if (!days.has(lesson.date)) days.set(lesson.date, []);
    days.get(lesson.date)!.push(lesson);
  }
  const tile = (label: string, value: ReactNode, kind: string) => (
    <div key={label} className={`tile ck-tile ${kind}`}><span>{label}</span><b>{value}</b></div>
  );
  const rules = !data ? cabinet.error || "Загружаем…"
    : !showCheckins
      ? (isAdmin(me) ? "Часы и опоздания всех преподавателей — в разделе «Отметки»."
        : "Часы по отметкам появятся здесь, когда администратор включит вам отметки в боте.")
      : rulesText(data.rules);
  return (
    <section className="me-section">
      <div className="me-month-head">
        <h2 className="me-h2">Месяц</h2>
        <div className="week-nav" role="group" aria-label="Месяц">
          <button className="icon-btn boxed" onClick={() => onShift(-1)} title="Предыдущий месяц" aria-label="Предыдущий месяц">
            <Icon name="chevron-left" className="ic ic-sm" decorative={false} /></button>
          <button className="btn btn-ghost btn-sm" id="meMonthLabel" onClick={() => onShift(0)} title="К текущему месяцу">{monthLabel(month)}</button>
          <button className="icon-btn boxed" onClick={() => onShift(1)} title="Следующий месяц" aria-label="Следующий месяц">
            <Icon name="chevron-right" className="ic ic-sm" decorative={false} /></button>
        </div>
      </div>
      <div className="tiles stat-tiles me-tiles" id="meTiles">
        {showCheckins && s ? [
          tile("По расписанию", fmt(s.planned), ""),
          tile("Засчитано", fmt(s.confirmed), "ok"),
          tile("Часы", ckHours(s.hours), "ok"),
          tile("В неделю", <>{ckHours(data!.weekly?.hours || 0)}<small>ч</small></>, ""),
          tile("Опоздания", s.late ? <>{fmt(s.late)}<small>{`${fmt(s.late_minutes)} мин`}</small></> : "0", s.late ? "late" : ""),
          tile("Ждут решения", fmt(s.pending), s.pending ? "review" : ""),
          tile("Не засчитано", fmt(s.rejected), s.rejected ? "missing" : ""),
        ] : null}
      </div>
      <p className="field-hint me-rules" id="meWeekly">{showCheckins ? weeklyNote(data!.weekly, dotted) : null}</p>
      <p className="field-hint me-rules" id="meRules">{rules}</p>
      {/* Журнал звёзд — только если хоть одна из школ участвует в системе наград */}
      <p className="me-journal" id="meJournal" hidden={!state.schools.some((x) => x.rewards !== false)}>
        <Icon name="book" className="ic ic-sm" />
        <span>{"Журнал: "}<b>{fmt(work.lessons)}</b>{` ${plural(work.lessons, "урок", "урока", "уроков")}, выдано `}
          <b className="nw">{`${fmt(work.stars)} `}<Icon name="star" className="ic ic-xs me-star" /></b>{", "}
          <b>{fmt(work.classes)}</b>{` ${plural(work.classes, "класс", "класса", "классов")}`}</span>
      </p>
      <div className="card ck-list" id="meLessons" hidden={!showCheckins}>
        {showCheckins ? (days.size ? [...days].map(([day, list]) => [
          <div className="me-day" key={day}>{formatDay(day, { weekday: true, year: false })}</div>,
          ...list.map((l, i) => <LessonRow key={`${day}-${i}`} lesson={l} tracked={Boolean(data!.tracked)} />),
        ]) : <p className="me-p muted me-empty">{`За ${monthLabel(month)} уроков с отметками нет.`}</p>) : null}
      </div>
    </section>
  );
}

/* ── Моя неделя ── */

/** «Моя неделя»: одно расписание по всем моим школам — эта неделя колонками (renderCabinetWeek). */
function MyWeek({ state }: { state: PanelState }) {
  const mine = (state.schedule || []).some((e) => e.user_id === state.me?.id);
  const dates = thisWeekDates(0);
  return (
    <section className="me-section" id="meWeekBlock" hidden={!mine}>
      <div className="me-month-head">
        <h2 className="me-h2">Моя неделя</h2>
        <button className="btn btn-ghost btn-sm" onClick={openMyWeek}><Icon name="clock" className="ic ic-sm" decorative={false} />Открыть в «Расписании»</button>
      </div>
      <div id="meWeek">
        {mine ? <WeekColumns state={state} week={staffWeek(state.schedule, state.me.id, dates[0], state.classes, state.schools)}
                             dates={dates} today={isoDate(new Date())} empty="На этой неделе у вас нет уроков по расписанию."
                             withSchool={multiSchool(state)} schools={state.schools} /> : null}
      </div>
    </section>
  );
}

/* ── Страница ── */

interface CabinetState { month: string; data: CabinetData | null; error: string }

export function MePage({ active }: { active: boolean }) {
  const { data: state } = useStateQuery();
  const school = useNav((s) => s.school);
  const visit = useNav((s) => s.visits.me || 0);
  const [month, setMonth] = useState(() => thisMonth());
  const [cabinet, setCabinet] = useState<CabinetState>({ month: "", data: null, error: "" });

  // Каждый заход на страницу и смена месяца — свежие данные; ответ на старый месяц отбрасывается
  const want = useRef(month);
  useEffect(() => {
    want.current = month;
    setCabinet((c) => (c.month === month ? c : { month, data: null, error: "" }));
    api<CabinetData>(`/api/checkin/my?month=${month}`)
      .then((data) => { if (want.current === month) setCabinet({ month, data, error: "" }); })
      .catch((error: Error) => { if (want.current === month) setCabinet({ month, data: null, error: error.message }); });
  }, [month, visit]);

  if (!state) return <main className={`page${active ? " active" : ""}`} id="page-me" />;
  const me = state.me;
  const today = cabinet.data?.today_lessons || [];
  return (
    <main className={`page${active ? " active" : ""}`} id="page-me">
      <Head me={me} />
      <Bell id="meBell" state={state} school={{ scope: school }} />
      <div className="me-grid">
        <section className="card sc-block" aria-labelledby="meSchoolsTitle">
          <h2 className="sc-title" id="meSchoolsTitle"><Icon name="school" className="ic ic-sm" decorative={false} />Мои школы</h2>
          <Schools state={state} />
        </section>
        <Bot me={me} cabinet={cabinet} />
      </div>
      <MyWeek state={state} />
      <section className="me-section" id="meTodayBlock" hidden={!today.length}>
        <h2 className="me-h2">Мои уроки сегодня</h2>
        <div className="card ck-list" id="meToday">
          {today.map((l, i) => <LessonRow key={i} lesson={l} tracked={Boolean(cabinet.data!.tracked)} />)}
        </div>
      </section>
      <Month state={state} month={month} cabinet={cabinet}
             onShift={(step) => setMonth(step === 0 ? thisMonth() : shiftMonth(month, step))} />
    </main>
  );
}
