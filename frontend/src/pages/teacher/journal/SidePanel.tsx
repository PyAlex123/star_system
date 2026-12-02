/* Боковая панель ученика (темы sky, clear, sticker): баланс, посещаемость за 30 дней, вход без Telegram, история,
   действия. Заменяет renderPanel и historyTitle из static/js/teacher.js (строки 1401–1482). */
import { formatDay } from "../../../shared/lib/dates";
import { fmt, plural } from "../../../shared/lib/words";
import { useTheme } from "../../../shared/theme/useTheme";
import { Icon } from "../../../shared/ui/Icon";
import { useStateQuery } from "../data/api";
import type { PanelState, Student } from "../data/types";
import { studentAttendance } from "../lib/attendance";
import { isoDate } from "../lib/time";
import { schoolOf, useNav } from "../shell/nav";
import { permsOf } from "../shell/roles";
import { openActivity, previewCabinet, removeStudent, resetAvatar, resetToken, toggleRating } from "./actions";
import { avatarUrl, localToday, PANEL_THEMES } from "./logic";
import { CredGrid, isLoggedIn } from "./Rows";
import { closePanel, openModal, useJournal } from "./store";

function historyTitle(state: PanelState, entry: { reason?: string | null; delta: number }, student: Student): string {
  if ((entry.reason || "").startsWith("Урок (")) return `Урок · ${state.classes.find((c) => c.id === student.class_id)?.name || ""}`;
  return entry.reason || (entry.delta > 0 ? "Начисление" : "Списание");
}

function shiftDay(iso: string, step: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  return isoDate(new Date(y, m - 1, d + step));
}

export function SidePanel() {
  const { data: state } = useStateQuery();
  const theme = useTheme();
  const page = useNav((s) => s.page);
  const school = useNav((s) => s.school);
  const panelId = useJournal((s) => s.panelId);
  const current = useJournal((s) => (panelId ? s.draft[panelId] || 0 : 0));
  const student = state?.students.find((s) => s.id === panelId);
  const open = Boolean(state && student && PANEL_THEMES.includes(theme) && page === "journal" && permsOf(state.me, schoolOf(state, school)).rewards);
  if (!open || !state || !student) {
    return <aside className="side-panel" id="sidePanel" role="dialog" aria-label="Карточка ученика" hidden />;
  }
  const isIn = isLoggedIn(student);
  const hist = (student.history || []).slice(0, 12);
  const today = localToday();
  const visits = studentAttendance(state.lessons, student, shiftDay(today, -29), today);
  const total = student.total_stars || 0;
  return (
    <aside className="side-panel" id="sidePanel" role="dialog" aria-label="Карточка ученика">
      <div className="sp-top">
        <span className="caps">{`Ученик · ${state.classes.find((c) => c.id === student.class_id)?.name || ""}`}</span>
        <button className="icon-btn" onClick={closePanel} aria-label="Закрыть панель" title="Закрыть"><Icon name="close" /></button>
      </div>
      <div className="sp-body">
        <div className="sp-who">
          <img src={avatarUrl(student)} alt="" />
          <div><div className="sp-name">{student.name}</div>
            <div className={`sp-status ${isIn ? "in" : ""}`}>{isIn ? "вошёл в кабинет" : "ждёт первого входа"}</div></div>
        </div>
        <div className="sp-bal">
          <span className="caps">Баланс</span>
          <span className="sp-bal-num">{fmt(total)}<Icon name="star" className="ic ic-lg ic-star" /></span>
          {current ? <span className="sp-bal-after">{`→ ${fmt(total + current)}`}</span> : null}
        </div>
        <div className="sp-btns">
          <button className="btn" onClick={() => openModal({ kind: "give", id: student.id })}><Icon name="gift" className="ic ic-sm" />Выдать приз</button>
          <button className="btn btn-ghost" onClick={() => openModal({ kind: "qr", id: student.id })}><Icon name="qr" className="ic ic-sm" />Карточка с QR</button>
        </div>
        <section className="sp-sec">
          <h3 className="caps">Посещаемость · 30 дней</h3>
          {visits.lessons
            ? <p className="sp-att"><b>{`${visits.rate}%`}</b>{` — ${visits.lessons} ${plural(visits.lessons, "урок", "урока", "уроков")}, пропусков ${visits.missed}${visits.late ? `, опозданий ${visits.late}` : ""}`}</p>
            : <p className="sp-att muted">Уроков за 30 дней ещё не было</p>}
        </section>
        <section className="sp-sec">
          <h3 className="caps">Вход без Telegram</h3>
          <CredGrid student={student} withCode />
          <button className="btn btn-link btn-sm" style={{ alignSelf: "flex-start", marginLeft: -10 }} onClick={() => resetToken(student.id)}>
            <Icon name="refresh" className="ic ic-sm" />Перевыпустить вход</button>
        </section>
        <section className="sp-sec">
          <h3 className="caps">История</h3>
          <div className="sp-hist">{hist.length ? hist.map((e, i) => (
            <div className="sp-hist-row" key={i}>
              <span className="d">{formatDay(e.date, { year: false })}</span>
              <span className="t" title={historyTitle(state, e, student)}>{historyTitle(state, e, student)}</span>
              <span className={`a ${e.delta < 0 ? "minus" : ""}`}>{`${e.delta > 0 ? "+" + e.delta : "−" + Math.abs(e.delta)} ★`}</span>
            </div>
          )) : <div className="sp-hist-row"><span className="muted">Пока без начислений</span></div>}</div>
        </section>
        <section className="sp-sec">
          <h3 className="caps">Ещё</h3>
          <div className="row">
            <button className="btn btn-ghost btn-sm" onClick={() => void openActivity(student.id)}><Icon name="chart" className="ic ic-sm" />Активность</button>
            <button className="btn btn-ghost btn-sm" onClick={() => previewCabinet(student.id)}><Icon name="user" className="ic ic-sm" />Кабинет глазами ученика</button>
            <button className="btn btn-ghost btn-sm" onClick={() => openModal({ kind: "deduct", id: student.id })}><Icon name="minus-circle" className="ic ic-sm" />Списать звёзды…</button>
            <button className="btn btn-ghost btn-sm" onClick={() => void resetAvatar(student.id)}><Icon name="image" className="ic ic-sm" />Сбросить аватар</button>
          </div>
        </section>
        <section className="sp-sec sp-danger">
          <h3 className="caps">Опасная зона</h3>
          <div className="row">
            <button className="btn btn-ghost btn-sm" onClick={() => void toggleRating(student.id)}>
              <Icon name={student.rating_hidden ? "eye" : "eye-off"} className="ic ic-sm" />{student.rating_hidden ? "Вернуть в рейтинг" : "Скрыть из рейтинга"}</button>
            <button className="btn btn-danger-quiet btn-sm" onClick={() => removeStudent(student.id)}><Icon name="trash" className="ic ic-sm" />Удалить ученика…</button>
          </div>
        </section>
      </div>
    </aside>
  );
}
