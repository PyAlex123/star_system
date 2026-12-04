/* Окна «Обзора»: «Каникулы и праздники» (#modalSheetHoliday) и «Передать / Убрать урок» (#modalSheetAction).
   Заменяют renderSheetHolidays, openSheetHoliday, openSheetAction и разметку окон из static/js/overview.js
   (строки 447–468, 538–556) и static/teacher.html. */
import { useState } from "react";
import { formatDay } from "../../../shared/lib/dates";
import { Icon } from "../../../shared/ui/Icon";
import { Modal } from "../../../shared/ui/Modal";
import { useStateQuery } from "../data/api";
import { dotted } from "../lib/time";
import { OV_IN_MONTH, OV_SCOPES } from "./logic";
import {
  closeSheetAction, closeSheetHoliday, deleteSheetHoliday, ovMonth, saveSheetAction, saveSheetHoliday, sheetTeachers,
  useOverview,
} from "./store";

function HolidayBody() {
  const { data: state } = useStateQuery();
  const month = ovMonth();
  const holidays = useOverview((s) => s.holidays[month]);
  const [name, setName] = useState("Каникулы");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [scope, setScope] = useState("school");
  const [school, setSchool] = useState("");
  const list = (holidays || []).slice().sort((a, b) => a.date_from.localeCompare(b.date_from));
  async function save() {
    if (await saveSheetHoliday({ from, to, reason: name, school, scope })) { setFrom(""); setTo(""); }
  }
  return <>
    <div>
      <div className="modal-title" id="sheetHolTitle">Каникулы и праздники</div>
      <p className="modal-sub">Уроков в эти дни нет — часы не считаются ни по расписанию, ни по отметкам.</p>
    </div>
    <div className="ov-hol-list" id="sheetHolList">
      {list.length ? list.map((h) => (
        <div key={h.id} className="ov-hol-row">
          <span><b>{h.reason || "Каникулы"}</b>
            <small>{`${dotted(h.date_from)}${h.date_to !== h.date_from ? `–${dotted(h.date_to)}` : ""} · ${h.school || "все школы"} · ${OV_SCOPES[h.scope || ""] || "для всех"}`}</small></span>
          <button type="button" className="btn btn-danger-quiet btn-sm" onClick={() => void deleteSheetHoliday(h.id)}>
            <Icon name="trash" className="ic ic-sm" />Убрать</button>
        </div>
      )) : <p className="cp-hint">{`В ${OV_IN_MONTH[Number(month.slice(5, 7)) - 1]} каникул нет.`}</p>}
    </div>
    <div className="field">
      <label htmlFor="sheetHolName">Название</label>
      <input type="text" id="sheetHolName" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
    </div>
    <div className="sch-row two">
      <div className="field"><label htmlFor="sheetHolFrom">С</label>
        <input type="date" id="sheetHolFrom" min={`${month}-01`} value={from} onChange={(e) => setFrom(e.target.value)} /></div>
      <div className="field"><label htmlFor="sheetHolTo">По</label>
        <input type="date" id="sheetHolTo" value={to} onChange={(e) => setTo(e.target.value)} /></div>
    </div>
    <div className="sch-row two">
      <div className="field">
        <label htmlFor="sheetHolScope">Для кого</label>
        <select id="sheetHolScope" value={scope} onChange={(e) => setScope(e.target.value)}>
          <option value="school">Школьные классы</option>
          <option value="kindergarten">Детские сады и группы</option>
          <option value="">Все</option>
        </select>
      </div>
      <div className="field">
        <label htmlFor="sheetHolSchool">Где</label>
        <select id="sheetHolSchool" value={school} onChange={(e) => setSchool(e.target.value)}>
          <option value="">Все школы и сады</option>
          {(state?.schools || []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </div>
    </div>
    <p className="field-hint">Детский сад на школьные каникулы не уходит: «Школьные классы» его уроки не снимают.
      Праздник для всех (Навруз) — «Все».</p>
    <div className="modal-actions ruled">
      <button className="btn btn-ghost" onClick={closeSheetHoliday}>Закрыть</button>
      <button className="btn" onClick={() => void save()}>Добавить</button>
    </div>
  </>;
}

function ActionBody() {
  const action = useOverview((s) => s.action)!;
  const { kind, lesson, name } = action;
  const teachers = sheetTeachers(lesson.user_id);
  const [teacher, setTeacher] = useState(() => String(teachers[0]?.id ?? ""));
  const [reason, setReason] = useState("");
  const transfer = kind === "transfer";
  const what = `${name}, ${formatDay(lesson.date, { weekday: true, year: false })} ${lesson.start}–${lesson.end} · ${lesson.cls || "урок"} · ${lesson.school}`;
  return <>
    <div>
      <div className="modal-title" id="sheetActTitle">{transfer ? "Передать урок другому учителю" : "Убрать урок из табеля"}</div>
      <p className="modal-sub" id="sheetActSub">{transfer
        ? `${what}. Сейчас урок записан на: ${name}. Час уйдёт выбранному учителю.`
        : `${what}. Урок не будет считаться; вернуть — в «Отметках».`}</p>
    </div>
    <div className="field" id="sheetActTeacherField" hidden={!transfer}>
      <label htmlFor="sheetActTeacher">Кто провёл урок</label>
      <select id="sheetActTeacher" value={teacher} onChange={(e) => setTeacher(e.target.value)}>
        {teachers.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
      </select>
    </div>
    <div className="field">
      <label htmlFor="sheetActReason">Причина</label>
      <textarea id="sheetActReason" rows={2} maxLength={500} placeholder="Например: заменял(а) — болезнь" value={reason}
                onChange={(e) => setReason(e.target.value)} />
      <p className="field-hint">Попадёт в историю правок урока.</p>
    </div>
    <div className="modal-actions ruled">
      <button className="btn btn-ghost" onClick={closeSheetAction}>Отмена</button>
      <button className={transfer ? "btn" : "btn btn-danger"} id="sheetActSave"
              onClick={() => void saveSheetAction(reason, teacher)}>{transfer ? "Передать" : "Убрать"}</button>
    </div>
  </>;
}

export function OverviewModals() {
  const holidayOpen = useOverview((s) => s.holidayOpen);
  const action = useOverview((s) => s.action);
  return <>
    <Modal open={holidayOpen} onClose={closeSheetHoliday} id="modalSheetHoliday" style={{ maxWidth: 480 }} labelledBy="sheetHolTitle">
      <HolidayBody />
    </Modal>
    <Modal open={Boolean(action)} onClose={closeSheetAction} id="modalSheetAction" style={{ maxWidth: 480 }} labelledBy="sheetActTitle">
      {action ? <ActionBody key={`${action.kind}:${action.lesson.date}:${action.lesson.start}:${action.lesson.id}`} /> : null}
    </Modal>
  </>;
}
