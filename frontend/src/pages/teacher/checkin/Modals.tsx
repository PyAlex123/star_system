/* Окна «Отметок»: урок (#modalCheckinLesson), решение с причиной (#modalCheckinDecide), праздник/отмена/замена
   (#modalCheckinException), разовый урок (#modalCheckinOneOff). Заменяет разметку static/teacher.html (строки 1227–1345)
   и renderCheckinLesson, openCheckinDecide, openCheckinException, pickCheckinExKind, renderCheckinEntryOptions,
   saveCheckinException, openCheckinOneOff, saveCheckinOneOff из static/js/checkin-page.js (строки 562–638, 648–681,
   797–905). Окно урока открывает и страница сотрудника (этап 8) — openCheckinLesson(id) из ./store. */
import { useState, type ReactNode } from "react";
import { fmt, plural } from "../../../shared/lib/words";
import { formatDay } from "../../../shared/lib/dates";
import { Modal } from "../../../shared/ui/Modal";
import { useStateQuery } from "../data/api";
import type { PanelState } from "../data/types";
import {
  auditSummary, ckHours, CK_ACTIONS, CK_KIND_HINTS, formatStamp, mapLink, tgMessageLink, type CheckinAction,
  type CheckinLesson,
} from "../lib/checkin";
import { isoDate, sortedClasses } from "../lib/time";
import { WEEKDAYS } from "../lib/week";
import { staffName } from "../shell/roles";
import { CheckinMapBox } from "../map/MapBox";
import { ClosingPhotos, NoteVideo } from "./bits";
import { auditNames } from "./CheckinPage";
import {
  closeCheckinDecide, closeCheckinException, closeCheckinLesson, closeCheckinOneOff, openCheckinDecide,
  saveCheckinException, saveCheckinOneOff, submitCheckinDecision, useCheckin, type CheckinTeacher,
} from "./store";

/* ── Урок ── */

const ACTION_LABELS: Record<CheckinAction, string> = {
  approve: "Засчитать", reject: "Не засчитывать", hours: "Часы вручную", cancel: "Отменить урок", reopen: "Вернуть урок",
};

function lessonFacts(lesson: CheckinLesson): Array<[string, ReactNode]> {
  const facts: Array<[string, ReactNode]> = [
    ["Статус", <span className={`ck-chip ${lesson.state}`}>{lesson.status_label}</span>],
    ["Часы", `${ckHours(lesson.hours)} ч${lesson.hours_override !== null && lesson.hours_override !== undefined
      ? " (вручную)" : ` · урок ${lesson.duration_minutes} мин`}`],
  ];
  if (lesson.late_minutes) facts.push(["Опоздание", `${lesson.late_minutes} мин`]);
  const flags = lesson.flag_labels || [];
  if (flags.length) facts.push(["На проверке", flags.join(", ")]);
  const checkin = lesson.checkin;
  if (checkin) {
    const hasPoint = checkin.lat !== undefined && checkin.lat !== null;
    facts.push(["Отметка", <>
      {`в ${checkin.at}${checkin.distance_m !== null && checkin.distance_m !== undefined ? `, ${fmt(checkin.distance_m)} м от школы` : ""}${hasPoint ? " · " : ""}`}
      {hasPoint ? <a href={mapLink(checkin.lat, checkin.lon)} target="_blank" rel="noopener">точка на карте</a> : null}
    </>]);
    if (checkin.accuracy_m) facts.push(["Точность", `±${fmt(Math.round(checkin.accuracy_m))} м`]);
    const link = tgMessageLink(checkin.report_chat_id, checkin.report_message_id);
    facts.push(["Кругляшок", checkin.video
      ? (link ? <>{"получен · "}<a href={link} target="_blank" rel="noopener">в группе «Отметки»</a></> : "получен")
      : "не прислан"]);
  } else if (lesson.status !== "planned" && lesson.status !== "cancelled") {
    facts.push(["Отметка", "нет"]);
  }
  if (lesson.closing) {
    const closing = lesson.closing;
    facts.push(["Кабинет", closing.status === "received" ? `фото${closing.received_at ? ` в ${closing.received_at}` : ""}`
      : closing.status === "missed" ? "нет фото после уроков" : `ждём фото до ${closing.deadline}`]);
  }
  if (lesson.stars_given) facts.push(["Журнал звёзд", "урок с начислениями в этот день есть"]);
  if (lesson.note) facts.push(["Примечание", lesson.note]);
  if (lesson.reviewed_by) facts.push(["Решение", lesson.reviewed_by]);
  return facts;
}

function LessonBody({ lesson, seq, state }: { lesson: CheckinLesson; seq: number; state: PanelState | undefined }) {
  const checkin = lesson.checkin;
  const hasPoint = Boolean(checkin && checkin.lat !== null && checkin.lat !== undefined);
  const names = auditNames(state);
  const history = (lesson.history || []).slice().reverse();
  return (
    <div id="ckLessonBody">
      <div className="ck-facts">{lessonFacts(lesson).map(([k, v]) => [<span key={`k${k}`}>{k}</span>, <div key={`v${k}`}>{v}</div>])}</div>
      {/* Сам кругляшок и точка на карте рядом с кругом школы */}
      {checkin ? <div className="ck-lesson-media">
        {checkin.video ? <NoteVideo key={`v${seq}`} checkinId={checkin.id} label={`Кругляшок: ${lesson.teacher}, ${checkin.at}`} />
          : <div className="ck-note-box empty">без кругляшка</div>}
        {hasPoint ? <CheckinMapBox key={`m${seq}`} id="ckLessonMap" school={checkin.school} geo={checkin.geo}
                                   point={{ lat: checkin.lat!, lon: checkin.lon!, accuracy: checkin.accuracy_m }} /> : null}
      </div> : null}
      {lesson.closing && lesson.closing.photos ? <>
        <h3 className="eyebrow ck-h">Кабинет после уроков</h3>
        <div className="ck-cab-photos"><ClosingPhotos key={seq} closing={lesson.closing} /></div>
      </> : null}
      {history.length ? <>
        <h3 className="eyebrow ck-h">История правок</h3>
        <ul className="ck-history">{history.map((item, i) => {
          const { what, changes } = auditSummary(item, names);
          return (
            <li key={item.id ?? i}><span className="muted">{formatStamp(item.created_at)}</span>{" "}
              <b>{item.user_name || "—"}</b>{` ${what}${changes.length ? `: ${changes.join("; ")}` : ""}`}
              {item.reason ? <small>{`«${item.reason}»`}</small> : null}</li>
          );
        })}</ul>
      </> : null}
    </div>
  );
}

function LessonModal({ state }: { state: PanelState | undefined }) {
  const open = useCheckin((s) => s.lessonOpen);
  const current = useCheckin((s) => s.lesson);
  const lesson = current?.data;
  const button = (action: CheckinAction, className: string) => (
    <button className={className} onClick={() => openCheckinDecide([lesson!.id!], action)}>{ACTION_LABELS[action]}</button>
  );
  return (
    <Modal open={open && Boolean(lesson)} onClose={closeCheckinLesson} id="modalCheckinLesson" style={{ maxWidth: 560 }} labelledBy="ckLessonTitle">
      {lesson ? <>
        <div>
          <div className="modal-title" id="ckLessonTitle">{`${lesson.start}–${lesson.end} · ${formatDay(lesson.date)}`}</div>
          <p className="modal-sub" id="ckLessonSub">{`${lesson.teacher}${lesson.original_teacher ? ` (замена за ${lesson.original_teacher})` : ""}`
            + ` — ${lesson.school}, ${lesson.class}${lesson.room ? `, каб. ${lesson.room}` : ""}`}</p>
        </div>
        <LessonBody lesson={lesson} seq={current!.seq} state={state} />
        <div className="modal-actions ck-lesson-actions" id="ckLessonActions">
          {lesson.status === "cancelled" ? <>
            <span className="grow" />
            {lesson.cancel_source === "admin" ? button("reopen", "btn") : null}
          </> : <>
            {button("cancel", "btn btn-danger-quiet")}
            <span className="grow" />
            {button("hours", "btn btn-ghost")}
            {lesson.status !== "rejected" ? button("reject", "btn btn-ghost") : null}
            {lesson.status !== "approved" ? button("approve", "btn") : null}
          </>}
          <button className="btn btn-ghost" onClick={closeCheckinLesson}>Закрыть</button>
        </div>
      </> : null}
    </Modal>
  );
}

/* ── Решение с причиной ── */

function DecideForm({ ids, action }: { ids: number[]; action: CheckinAction }) {
  const [hours, setHours] = useState("");
  const [reason, setReason] = useState("");
  const info = CK_ACTIONS[action];
  const many = ids.length > 1 ? ` — ${ids.length} ${plural(ids.length, "урок", "урока", "уроков")}` : "";
  return <>
    <div>
      <div className="modal-title" id="ckDecideTitle">{info.title + many}</div>
      <p className="modal-sub" id="ckDecideSub">{info.sub}</p>
    </div>
    <div className="field" id="ckDecideHoursField" hidden={action !== "hours"}>
      <label htmlFor="ckDecideHours">Часы за урок</label>
      <input type="number" id="ckDecideHours" min="0" max="12" step="0.25" inputMode="decimal" value={hours}
             onChange={(e) => setHours(e.target.value)} />
      <p className="field-hint">Пусто — часы по расписанию. Шаг — четверть часа.</p>
    </div>
    <div className="field">
      <label htmlFor="ckDecideReason">Причина</label>
      {/* Часы — фокус в поле часов (его найдёт окно); иначе — сразу в причину */}
      <textarea id="ckDecideReason" rows={3} maxLength={300} placeholder="Например: директор подтвердил, что урок был"
                autoFocus={action !== "hours"} value={reason} onChange={(e) => setReason(e.target.value)} />
      <p className="field-hint">Попадёт в журнал правок вместе с вашим именем.</p>
    </div>
    <div className="modal-actions">
      <button className="btn btn-ghost" onClick={closeCheckinDecide}>Отмена</button>
      <button className={action === "cancel" || action === "reject" ? "btn btn-danger" : "btn"} id="ckDecideSubmit"
              onClick={() => void submitCheckinDecision(reason.trim(), hours)}>{info.button}</button>
    </div>
  </>;
}

function DecideModal() {
  const decision = useCheckin((s) => s.decision);
  return (
    <Modal open={Boolean(decision)} onClose={closeCheckinDecide} id="modalCheckinDecide" style={{ maxWidth: 460 }} labelledBy="ckDecideTitle">
      {decision ? <DecideForm key={`${decision.action}:${decision.ids.join(",")}`} ids={decision.ids} action={decision.action} /> : null}
    </Modal>
  );
}

/* ── Праздник, отмена или замена ── */

const KINDS: Array<[string, string]> = [["holiday", "Праздник"], ["cancel", "Отмена"], ["substitute", "Замена"]];

function ExceptionForm({ state, teachers, today }: { state: PanelState | undefined; teachers: CheckinTeacher[]; today: string }) {
  const [kind, setKind] = useState("holiday");
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [scope, setScope] = useState("school");
  const [school, setSchool] = useState("");
  const [teacher, setTeacher] = useState("");
  const [entry, setEntry] = useState("");
  const [sub, setSub] = useState("");
  const [reason, setReason] = useState("");
  const tracked = teachers.filter((u) => u.checkin_tracked);
  const classes = state?.classes || [];
  const classOf = (id: number) => classes.find((c) => c.id === id);
  const schoolId = parseInt(school, 10) || null;
  const teacherId = parseInt(teacher, 10) || null;
  const entries = (state?.schedule || []).filter((e) => {
    const cls = classOf(e.class_id);
    return cls && (!schoolId || cls.school_id === schoolId) && (!teacherId || e.user_id === teacherId);
  }).sort((a, b) => a.weekday - b.weekday || a.start.localeCompare(b.start));
  // Список занятий строится заново — выбор сбрасывается на «Все занятия»
  const pickKind = (next: string) => { setKind(next); setEntry(""); };
  const num = (value: string) => parseInt(value, 10) || null;
  const save = () => {
    void saveCheckinException({
      kind, date_from: from, date_to: to || null, school_id: num(school), reason: reason.trim(),
      scope: kind === "holiday" ? scope : "",
      user_id: kind === "holiday" ? null : num(teacher),
      entry_id: kind === "holiday" ? null : num(entry),
      substitute_user_id: kind === "substitute" ? num(sub) : null,
    });
  };
  return <>
    <div>
      <div className="modal-title" id="ckExTitle">Праздник, отмена или замена</div>
      <p className="modal-sub">Уроки на эти даты пересчитаются сразу. Уже начавшиеся и решённые не меняются.</p>
    </div>
    <div className="seg seg-fill" role="radiogroup" aria-label="Что случилось" id="ckExKind">
      {KINDS.map(([value, label]) => (
        <button key={value} type="button" role="radio" data-kind={value} aria-checked={kind === value} onClick={() => pickKind(value)}>{label}</button>
      ))}
    </div>
    <p className="field-hint" id="ckExHint">{CK_KIND_HINTS[kind]}</p>
    <div className="sch-row two">
      <div className="field"><label htmlFor="ckExFrom">С</label><input type="date" id="ckExFrom" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
      <div className="field"><label htmlFor="ckExTo">По</label><input type="date" id="ckExTo" value={to} onChange={(e) => setTo(e.target.value)} /></div>
    </div>
    <div className="field" id="ckExScopeField" hidden={kind !== "holiday"}>
      <label htmlFor="ckExScope">Для кого</label>
      <select id="ckExScope" value={scope} onChange={(e) => setScope(e.target.value)}>
        <option value="school">Школьные классы</option>
        <option value="kindergarten">Детские сады и группы</option>
        <option value="">Все</option>
      </select>
    </div>
    <div className="field" id="ckExSchoolField">
      <label htmlFor="ckExSchool">Школа</label>
      <select id="ckExSchool" value={school} onChange={(e) => { setSchool(e.target.value); setEntry(""); }}>
        <option value="">Все школы</option>
        {(state?.schools || []).map((s) => <option key={s.id} value={String(s.id)}>{s.name}</option>)}
      </select>
    </div>
    <div className="field" id="ckExTeacherField" hidden={kind === "holiday"}>
      <label htmlFor="ckExTeacher" id="ckExTeacherLabel">{kind === "substitute" ? "Кого заменяют" : "Преподаватель"}</label>
      <select id="ckExTeacher" value={teacher} onChange={(e) => { setTeacher(e.target.value); setEntry(""); }}>
        <option value="">Любой</option>
        {tracked.map((u) => <option key={u.id} value={String(u.id)}>{u.name}</option>)}
      </select>
    </div>
    <div className="field" id="ckExEntryField" hidden={kind === "holiday"}>
      <label htmlFor="ckExEntry">Занятие</label>
      <select id="ckExEntry" value={entry} onChange={(e) => setEntry(e.target.value)}>
        <option value="">Все занятия</option>
        {entries.map((e) => {
          const who = staffName(state, e.user_id) || teachers.find((u) => u.id === e.user_id)?.name || "";
          return <option key={e.id} value={String(e.id)}>
            {`${classOf(e.class_id)?.name || ""}, ${WEEKDAYS[e.weekday - 1]} ${e.start}–${e.end}${who ? ` — ${who}` : ""}`}</option>;
        })}
      </select>
    </div>
    <div className="field" id="ckExSubField" hidden={kind !== "substitute"}>
      <label htmlFor="ckExSub">Кто заменяет</label>
      <select id="ckExSub" value={sub} onChange={(e) => setSub(e.target.value)}>
        <option value="">Выберите</option>
        {tracked.map((u) => <option key={u.id} value={String(u.id)}>{u.name}</option>)}
      </select>
    </div>
    <div className="field">
      <label htmlFor="ckExReason">Причина</label>
      <input type="text" id="ckExReason" maxLength={300} placeholder="Навруз, карантин, болеет…" value={reason}
             onChange={(e) => setReason(e.target.value)} />
    </div>
    <div className="modal-actions">
      <button className="btn btn-ghost" onClick={closeCheckinException}>Отмена</button>
      <button className="btn" onClick={save}>Сохранить</button>
    </div>
  </>;
}

function ExceptionModal({ state }: { state: PanelState | undefined }) {
  const open = useCheckin((s) => s.exceptionOpen);
  const teachers = useCheckin((s) => s.teachers);
  const overview = useCheckin((s) => s.overview);
  return (
    <Modal open={open && Boolean(teachers)} onClose={closeCheckinException} id="modalCheckinException" style={{ maxWidth: 520 }} labelledBy="ckExTitle">
      {open && teachers ? <ExceptionForm state={state} teachers={teachers} today={overview?.today || isoDate(new Date())} /> : null}
    </Modal>
  );
}

/* ── Разовый урок ── */

/** Время разового урока остаётся от прошлого раза (как значение поля в старой панели). */
const oneOffTime = { start: "14:00", end: "14:45" };

function OneOffForm({ state, teachers, day }: { state: PanelState | undefined; teachers: CheckinTeacher[]; day: string }) {
  const tracked = teachers.filter((u) => u.checkin_tracked);
  const schools = state?.schools || [];
  const classes = state?.classes || [];
  const firstClass = schools.map((s) => sortedClasses(classes, s.id)[0]).find(Boolean);
  const [teacher, setTeacher] = useState(String(tracked[0]?.id ?? ""));
  const [cls, setCls] = useState(firstClass ? String(firstClass.id) : "");
  const [date, setDate] = useState(day);
  const [start, setStart] = useState(oneOffTime.start);
  const [end, setEnd] = useState(oneOffTime.end);
  const [room, setRoom] = useState("");
  const [reason, setReason] = useState("");
  const save = () => {
    void saveCheckinOneOff({
      user_id: parseInt(teacher, 10), class_id: parseInt(cls, 10), date, start, end, room: room.trim(), reason: reason.trim(),
    });
  };
  return <>
    <div>
      <div className="modal-title" id="ckOneTitle">Разовый урок</div>
      <p className="modal-sub">Перенос или дополнительное занятие вне расписания. Преподаватель отметится на него в боте как обычно.</p>
    </div>
    <div className="field">
      <label htmlFor="ckOneTeacher">Преподаватель</label>
      <select id="ckOneTeacher" value={teacher} onChange={(e) => setTeacher(e.target.value)}>
        {tracked.map((u) => <option key={u.id} value={String(u.id)}>{u.name}</option>)}
      </select>
    </div>
    <div className="field">
      <label htmlFor="ckOneClass">Класс</label>
      <select id="ckOneClass" value={cls} onChange={(e) => setCls(e.target.value)}>
        {schools.map((s) => (
          <optgroup key={s.id} label={s.name}>
            {sortedClasses(classes, s.id).map((c) => <option key={c.id} value={String(c.id)}>{c.name}</option>)}
          </optgroup>
        ))}
      </select>
    </div>
    <div className="sch-row">
      <div className="field"><label htmlFor="ckOneDate">Дата</label><input type="date" id="ckOneDate" value={date} onChange={(e) => setDate(e.target.value)} /></div>
      <div className="field"><label htmlFor="ckOneStart">Начало</label><input type="time" id="ckOneStart" value={start}
        onChange={(e) => { setStart(e.target.value); oneOffTime.start = e.target.value; }} /></div>
      <div className="field"><label htmlFor="ckOneEnd">Конец</label><input type="time" id="ckOneEnd" value={end}
        onChange={(e) => { setEnd(e.target.value); oneOffTime.end = e.target.value; }} /></div>
    </div>
    <div className="field">
      <label htmlFor="ckOneRoom">Кабинет <span className="muted">— по желанию</span></label>
      <input type="text" id="ckOneRoom" maxLength={40} value={room} onChange={(e) => setRoom(e.target.value)} />
    </div>
    <div className="field">
      <label htmlFor="ckOneReason">Причина</label>
      <input type="text" id="ckOneReason" maxLength={300} placeholder="Перенос с пятницы" value={reason}
             onChange={(e) => setReason(e.target.value)} />
    </div>
    <div className="modal-actions">
      <button className="btn btn-ghost" onClick={closeCheckinOneOff}>Отмена</button>
      <button className="btn" onClick={save}>Добавить урок</button>
    </div>
  </>;
}

function OneOffModal({ state }: { state: PanelState | undefined }) {
  const open = useCheckin((s) => s.oneOffOpen);
  const teachers = useCheckin((s) => s.teachers);
  const day = useCheckin((s) => s.day);
  const overview = useCheckin((s) => s.overview);
  return (
    <Modal open={open && Boolean(teachers)} onClose={closeCheckinOneOff} id="modalCheckinOneOff" style={{ maxWidth: 500 }} labelledBy="ckOneTitle">
      {open && teachers ? <OneOffForm state={state} teachers={teachers} day={day || overview?.today || isoDate(new Date())} /> : null}
    </Modal>
  );
}

/** Окна раздела «Отметки» — в каркасе панели. */
export function CheckinModals() {
  const { data: state } = useStateQuery();
  return <>
    <LessonModal state={state} />
    <DecideModal />
    <ExceptionModal state={state} />
    <OneOffModal state={state} />
  </>;
}
