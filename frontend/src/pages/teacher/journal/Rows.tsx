/* Строки журнала класса: звёзды за урок (звёздочки или 0–5 у «Ясно и быстро»), Н · О · У, оценка 1–5, баланс, вход без Telegram,
   действия; окошки «Вход» и «⋯» выносятся поверх страницы. Школа без наград — строка-список (только посещаемость).
   Заменяет rowHtml, rosterRowHtml, passwordCell, credGrid, floatRowPop, previewStars, rowKey, numInput
   из static/js/teacher.js (строки 990–1360). */
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { BASE } from "../../../shared/api/base";
import { Icon } from "../../../shared/ui/Icon";
import type { Student } from "../data/types";
import { isAway, MARKS } from "../lib/attendance";
import { dotted } from "../lib/time";
import { GradeButtons, MarkButtons, StarSvg } from "./bits";
import { avatarUrl, IDLE_LESSONS, MAX_STUDENT_STARS, starWord, studentGotOn } from "./logic";
import {
  hasPanel, openModal, openPanel, passwordVisible, setDraft, setGrade, setMark, showLoginFor, togglePassword, togglePop, useJournal,
} from "./store";
import { openActivity, previewCabinet, removeStudent, resetAvatar, resetToken, toggleRating } from "./actions";

export const isLoggedIn = (s: Student) => Boolean(s.tg_id || s.last_login);

function PasswordCell({ student }: { student: Student }) {
  useJournal((s) => s.showPasswords);
  useJournal((s) => s.flipped);
  if (!student.password_shown) return <><i>свой пароль</i><span /></>;
  const visible = passwordVisible(student.id);
  const label = visible ? "Скрыть пароль" : "Показать пароль";
  return <>
    <span className={`mono ${visible ? "" : "masked"}`}>{visible ? student.password_shown : "•••••••••"}</span>
    <button className="icon-btn" type="button" title={label} aria-label={label} onClick={() => togglePassword(student.id)}>
      <Icon name={visible ? "eye-off" : "eye"} /></button>
  </>;
}

/** Адрес, логин и пароль для входа без Telegram (с кодом карточки — в панели ученика). */
export function CredGrid({ student, withCode = false }: { student: Student; withCode?: boolean }) {
  const site = `${window.location.host}${BASE}/enter`;
  return (
    <div className="cred-grid">
      {withCode ? <><span className="muted">Код</span><span><span className="code-chip">{student.token || "—"}</span></span><span /></> : null}
      <span className="muted">Адрес</span><span className="mono">{site}</span><span />
      <span className="muted">Логин</span><span className="mono">{student.login || "—"}</span><span />
      <span className="muted">Пароль</span><PasswordCell student={student} />
    </div>
  );
}

/** Верхний край для всплывающих окошек: на телефоне сверху липкая строка с названием (popTopEdge). */
export function popTopEdge(): number {
  if (!window.matchMedia("(max-width: 700px)").matches) return 0;
  const side = document.getElementById("side");
  return side ? Math.max(0, side.getBoundingClientRect().bottom) : 0;
}

/** Окошко строки поверх страницы: вниз от кнопки, если снизу мало места — вверх; по горизонтали — в пределах экрана.
 *  Кнопка скрыта темой — окошко не показываем. */
function Floating({ rowId, kind, className, children }: { rowId: number; kind: "code" | "more"; className: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [hidden, setHidden] = useState(false);
  useLayoutEffect(() => {
    const pop = ref.current;
    if (!pop) return;
    const row = document.querySelector(`#tableHost .jt-row[data-id="${rowId}"]`);
    const a = row?.querySelector(kind === "more" ? ".act-btn.more" : ".code-btn")?.getBoundingClientRect();
    if (!a || !a.width) { setHidden(true); return; }
    if (kind === "more") pop.style.display = "block";
    const gap = 6;
    const top0 = popTopEdge() + gap;
    const h = pop.offsetHeight;
    const w = pop.offsetWidth;
    let top = a.bottom + gap;
    if (top + h > window.innerHeight - gap && a.top - gap - h >= top0) top = a.top - gap - h;
    top = Math.max(top0, Math.min(top, window.innerHeight - gap - h));
    let left = kind === "more" ? a.right - w : a.left;
    left = Math.max(gap, Math.min(left, window.innerWidth - gap - w));
    pop.style.top = `${top}px`;
    pop.style.left = `${left}px`;
    pop.style.maxHeight = `${window.innerHeight - top0 - gap}px`;
  });
  if (hidden) return null;
  const props = kind === "code"
    ? { role: "dialog", "aria-label": "Вход без Telegram" }
    : { role: "menu" };
  return createPortal(
    <div ref={ref} className={`${className} row-float`} {...props} onClick={(e) => e.stopPropagation()}>{children}</div>,
    document.body,
  );
}

function CodePop({ student }: { student: Student }) {
  return (
    <Floating rowId={student.id} kind="code" className="pop">
      <span className="caps">Вход без Telegram</span>
      <CredGrid student={student} />
      <div className="pop-foot">
        <button className="btn btn-link btn-sm" onClick={() => resetToken(student.id)}><Icon name="refresh" className="ic ic-sm" />Перевыпустить вход</button>
        <small>старая карточка перестанет работать</small>
      </div>
    </Floating>
  );
}

function MoreMenu({ student }: { student: Student }) {
  const hidden = student.rating_hidden;
  const id = student.id;
  return (
    <Floating rowId={id} kind="more" className="menu right">
      <button role="menuitem" onClick={() => openModal({ kind: "give", id })}><Icon name="gift" className="ic ic-sm" />Выдать приз…</button>
      <button role="menuitem" onClick={() => showLoginFor(id)}><Icon name="eye" className="ic ic-sm" />Показать логин и пароль</button>
      <button role="menuitem" onClick={() => openModal({ kind: "qr", id })}><Icon name="qr" className="ic ic-sm" />QR и данные для входа…</button>
      <button role="menuitem" onClick={() => resetToken(id)}><Icon name="refresh" className="ic ic-sm" />Перевыпустить вход</button>
      <button role="menuitem" onClick={() => void openActivity(id)}><Icon name="chart" className="ic ic-sm" />Активность</button>
      <button role="menuitem" onClick={() => previewCabinet(id)}><Icon name="user" className="ic ic-sm" />Кабинет глазами ученика</button>
      <button role="menuitem" onClick={() => openModal({ kind: "deduct", id })}><Icon name="minus-circle" className="ic ic-sm" />Списать звёзды…</button>
      <button role="menuitem" onClick={() => void resetAvatar(id)}><Icon name="image" className="ic ic-sm" />Сбросить аватар</button>
      <button role="menuitem" onClick={() => void toggleRating(id)}><Icon name={hidden ? "eye" : "eye-off"} className="ic ic-sm" />{hidden ? "Вернуть в рейтинг" : "Скрыть из рейтинга"}</button>
      <div className="menu-sep" />
      <button role="menuitem" className="danger" onClick={() => removeStudent(id)}><Icon name="trash" className="ic ic-sm" />Удалить ученика…</button>
    </Floating>
  );
}

/** Клавиатура учителя: 0–5 ставят звёзды, ↑/↓ и Enter — соседний ученик, Space — карточка ученика. */
function rowKey(event: KeyboardEvent<HTMLDivElement>, studentId: number, index: number) {
  const target = event.target as HTMLElement;
  const inInput = target.tagName === "INPUT";
  if (/^[0-5]$/.test(event.key) && !inInput && !event.ctrlKey && !event.metaKey && !event.altKey) {
    event.preventDefault();
    setDraft(studentId, parseInt(event.key));
    return;
  }
  if (event.key === " " && !inInput && target.classList.contains("jt-row") && hasPanel()) {
    event.preventDefault();
    openPanel(studentId);
    return;
  }
  const down = event.key === "ArrowDown" || (event.key === "Enter" && !event.ctrlKey && !event.metaKey && target.classList.contains("jt-row"));
  if (down || event.key === "ArrowUp") {
    const next = document.querySelector<HTMLElement>(`#tableHost .jt-row[data-row="${index + (down ? 1 : -1)}"]`);
    if (next) {
      event.preventDefault();
      if (inInput) target.dispatchEvent(new Event("change"));
      next.focus();
    }
  }
}

/** Число звёзд вручную: последняя цифра (событие change — когда ввод закончен). */
function StarNumber({ student, current, away, got, day }: { student: Student; current: number; away: boolean; got: number; day: string }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const input = ref.current!;
    const onChange = () => setDraft(student.id, parseInt(String(input.value).replace(/\D/g, "").slice(-1) || "0", 10));
    input.addEventListener("change", onChange);
    return () => input.removeEventListener("change", onChange);
  }, [student.id]);
  useEffect(() => { if (ref.current) ref.current.value = String(current); }, [current]);
  return (
    <input ref={ref} className={`star-num ${current ? "set" : ""}`} defaultValue={String(current)} inputMode="numeric" maxLength={2}
           disabled={away} aria-label={`Звёзды за урок, число: ${student.name}`}
           title={got ? `За этот урок. Раньше за ${dotted(day)} уже ${got}` : "За этот урок"} onFocus={(e) => e.currentTarget.select()} />
  );
}

export function StudentRow({ student, index, day, bankLeftNow, idle, botLogin }: {
  student: Student; index: number; day: string; bankLeftNow: number; idle: boolean; botLogin: boolean;
}) {
  const current = useJournal((s) => s.draft[student.id] || 0);
  const mark = useJournal((s) => s.marks[student.id]);
  const grade = useJournal((s) => s.grades[student.id]);
  const picked = useJournal((s) => s.panelId === student.id);
  const rowPop = useJournal((s) => (s.rowPop?.id === student.id ? s.rowPop.kind : null));
  const [preview, setPreview] = useState(0);
  const name = student.name;
  const got = Math.min(MAX_STUDENT_STARS, studentGotOn(student, day));
  const cap = MAX_STUDENT_STARS - got;
  const room = current + bankLeftNow;
  const isIn = isLoggedIn(student);
  const status = isIn ? "вошёл" : "ждёт входа";
  const away = isAway(mark);
  const awayTitle = `${(mark && MARKS[mark]?.title) || ""} — звёзд за этот урок нет`;
  const total = student.total_stars || 0;

  return (
    <div className={`jt-row ${picked ? "picked" : ""} ${rowPop ? "menu-open" : ""} ${away ? "away" : ""}`} role="row" tabIndex={0}
         data-row={index} data-id={student.id} onKeyDown={(e) => rowKey(e, student.id, index)}>
      <span className="cell-num" role="cell">{index + 1}</span>
      <span className="cell-name" role="cell">
        <img className="av-sm" src={avatarUrl(student)} alt="" loading="lazy" />
        <span className="st-name" title={name} onClick={() => openPanel(student.id)}>{name}</span>
        <span className={`st-dot only-clear ${isIn ? "in" : ""}`} role="img" aria-label={status} title={status} />
        {student.rating_hidden ? <span className="tag tag-hidden" title="Скрыт из рейтинга"><Icon name="eye-off" />вне рейтинга</span> : null}
        {idle ? <button className="tag tag-idle" onClick={() => void openActivity(student.id)}
                        title={`${IDLE_LESSONS} урока подряд без звёзд — посмотреть активность`}>давно без звёзд</button> : null}
      </span>
      <span className="cell-att" role="cell"><MarkButtons status={mark} name={name} onMark={(m) => setMark(student.id, m)} /></span>
      <span className="cell-stars" role="cell">
        <span className="star-row not-clear-flex" role="radiogroup" aria-label={`Звёзды за урок: ${name}`}>
          {Array.from({ length: MAX_STUDENT_STARS }, (_, i) => {
            const k = i + 1;
            if (k <= got) {
              return <button key={k} className="star-btn given" tabIndex={-1} disabled title={`Уже начислено за ${dotted(day)}`}><StarSvg /></button>;
            }
            const value = k - got;
            const label = `${value} ${starWord(value)} — ${name}`;
            const on = value <= current;
            return (
              <button key={k} className={`star-btn ${on ? "on" : ""}${!on && preview && value <= preview ? " preview" : ""}`} tabIndex={-1}
                      data-v={value} aria-label={label} title={away ? awayTitle : label} disabled={away}
                      onMouseEnter={() => setPreview(value)} onMouseLeave={() => setPreview(0)}
                      onClick={() => setDraft(student.id, value === current ? 0 : value)}><StarSvg /></button>
            );
          })}
        </span>
        <span className="seg-stars only-clear-flex" role="radiogroup" aria-label={`Звёзды за урок: ${name}`}>
          {Array.from({ length: MAX_STUDENT_STARS + 1 }, (_, k) => {
            const off = away ? k > 0 : k > cap || k > room;
            const label = `${k} ${starWord(k)} — ${name}`;
            return (
              <button key={k} tabIndex={-1} role="radio" aria-checked={k === current} aria-label={label}
                      title={off ? (away ? awayTitle : k > cap ? `За эту дату уже ${got}` : "Банк дня исчерпан") : label}
                      disabled={off} onClick={() => setDraft(student.id, k)}>{k}</button>
            );
          })}
        </span>
        <StarNumber student={student} current={current} away={away} got={got} day={day} />
      </span>
      <span className="cell-grade" role="cell">
        <GradeButtons grade={grade} name={name} disabled={away} onGrade={(g) => setGrade(student.id, g)} />
      </span>
      <span className="cell-bal" role="cell">
        <span className="pill-star"><Icon name="star" /><b>{total}</b></span>
        {current ? <span className="after">{`→ ${total + current}`}</span> : null}
      </span>
      <span className="cell-login not-clear-flex" role="cell">
        <button className="code-chip code-btn" onClick={(e) => { e.stopPropagation(); togglePop("code", student.id); }} aria-haspopup="dialog"
                aria-expanded={rowPop === "code"} title={botLogin ? "Логин и пароль для входа без Telegram" : "Логин и пароль для входа на сайте"}>
          {(botLogin ? student.token : student.login) || "—"}<Icon name="chevron-down" /></button>
        <span className={`login-status ${isIn ? "in" : ""}`}><Icon name={isIn ? "check-circle" : "dash-circle"} />{status}</span>
        {rowPop === "code" ? <CodePop student={student} /> : null}
      </span>
      <span className="cell-act" role="cell">
        <button className="act-btn" onClick={() => openModal({ kind: "qr", id: student.id })} aria-label={`Карточка с QR-кодом: ${name}`} title="Карточка с QR-кодом">
          <Icon name="qr" className="ic ic-sm" /><span className="act-label">QR</span></button>
        <button className="act-btn" onClick={() => openModal({ kind: "give", id: student.id })} aria-label={`Выдать приз: ${name}`} title="Выдать приз">
          <Icon name="gift" className="ic ic-sm" /><span className="act-label">Выдать приз</span></button>
        <button className="act-btn more" onClick={(e) => { e.stopPropagation(); togglePop("more", student.id); }} aria-haspopup="menu"
                aria-expanded={rowPop === "more"} aria-label={`Ещё действия: ${name}`} title="Ещё действия">
          <Icon name="more" className="ic ic-sm" /></button>
        {rowPop === "more" ? <MoreMenu student={student} /> : null}
      </span>
    </div>
  );
}

/** Строка ученика в школе без системы наград: только посещаемость урока. */
export function RosterRow({ student, index }: { student: Student; index: number }) {
  const mark = useJournal((s) => s.marks[student.id]);
  const grade = useJournal((s) => s.grades[student.id]);
  const name = student.name;
  return (
    <div className={`jt-row ${isAway(mark) ? "away" : ""}`} role="row" data-row={index} data-id={student.id}>
      <span className="cell-num" role="cell">{index + 1}</span>
      <span className="cell-name" role="cell">
        <img className="av-sm" src={avatarUrl(student)} alt="" loading="lazy" />
        <span className="st-name" title={name}>{name}</span>
      </span>
      <span className="cell-att" role="cell"><MarkButtons status={mark} name={name} onMark={(m) => setMark(student.id, m)} /></span>
      <span className="cell-grade" role="cell">
        <GradeButtons grade={grade} name={name} disabled={isAway(mark)} onGrade={(g) => setGrade(student.id, g)} />
      </span>
      <span className="cell-act" role="cell">
        <button className="act-btn" onClick={() => removeStudent(student.id)} aria-label={`Удалить ученика: ${name}`} title="Удалить ученика">
          <Icon name="trash" className="ic ic-sm" /><span className="act-label">Удалить</span></button>
      </span>
    </div>
  );
}

