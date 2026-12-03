/* Окна «Расписания»: занятие (новое в другое время, правка, «новое время с даты», удаление), «Время уроков» с
   вторым временем, названия меток, изменения расписания. Заменяет окно занятия (renderDayPick … removeScheduleEntry),
   окно времени уроков (fillQuick … saveBells), openLessonTags / saveLessonTags и openScheduleLog из
   static/js/schedule.js и разметку static/teacher.html (1169–1225, 1346–1412). */
import { useEffect, useRef, useState } from "react";
import { Icon } from "../../../shared/ui/Icon";
import { Modal } from "../../../shared/ui/Modal";
import { toast } from "../../../shared/ui/Toast";
import { api, reloadState } from "../data/api";
import type { Bell, PanelState, ScheduleEntry } from "../data/types";
import { lessonDay, useJournal } from "../journal/store";
import { lessonTags, uniqueClasses } from "../lib/schedule";
import { BELLS2_FROM, clockMinutes, clockText, dotted, isoDate, isoWeekday, sortedClasses } from "../lib/time";
import { WEEKDAYS, WEEKDAYS_FULL } from "../lib/week";
import { confirmAction } from "../shell/dialogs";
import { schoolOf, useNav } from "../shell/nav";
import { staffName } from "../shell/roles";
import {
  AUTHOR_ROLES, bellsError, changedAt, classDefaultTag, dayBefore, entryAuthor, lessonEntries, lessonsInUse, lessonTeachers,
  makeBells, MAX_BELLS, nextWeekdayDate, schoolTeachers,
} from "./logic";
import { currentCellEntries } from "./actions";
import { closeModal, useSchedule } from "./store";

/* ── Окно занятия ── */

interface EntryForm {
  classId: string; days: Set<number>; start: string; end: string; room: string; teachers: Set<number>; tag: string | null;
  from: string; to: string; split: boolean;
}

export function ScheduleEntryModal({ state }: { state: PanelState }) {
  const modal = useSchedule((s) => s.modal);
  const open = modal?.kind === "entry";
  const school = useNav((s) => s.school);
  const [form, setForm] = useState<EntryForm | null>(null);
  const startRef = useRef<HTMLInputElement>(null);
  const targetId = open ? modal.id : null;
  const entry = targetId ? (state.schedule || []).find((e) => e.id === targetId) || null : null;
  const classes = sortedClasses(state.classes, school);
  const teachers = schoolTeachers(state, school);

  useEffect(() => {
    if (!open) { setForm(null); return; }
    const found = modal.id ? (state.schedule || []).find((e) => e.id === modal.id) || null : null;
    const sched = useSchedule.getState();
    const journalClass = useJournal.getState().classId;
    const want = found?.class_id || sched.cls || journalClass || classes[0]?.id;
    const classId = String(classes.some((c) => c.id === want) ? want : classes[0]?.id ?? "");
    const today = isoDate(new Date());
    setForm({
      classId, days: new Set(found ? [found.weekday] : [isoWeekday(lessonDay())]),
      start: found?.start || "14:00", end: found?.end || "14:45", room: found?.room || "",
      // Учителя урока: у нового — учителя школы, у существующего — кто его ведёт
      teachers: new Set(found ? lessonTeachers(state, found) : schoolTeachers(state, school).map((u) => u.id)),
      // Метка: у существующего — его, у нового — частая метка класса (меняется вместе с классом)
      tag: found ? found.tag || null : classDefaultTag(state, Number(classId), today),
      from: found?.valid_from || "", to: found?.valid_to || "", split: false,
    });
  }, [modal]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!open || !form) return <Modal open={false} onClose={closeModal}>{null}</Modal>;
  const patch = (p: Partial<EntryForm>) => setForm({ ...form, ...p });
  const together = entry?.lesson ? uniqueClasses(currentCellEntries(state, school, entry.weekday, entry.lesson)) : [];
  const pair = entry ? lessonTeachers(state, entry) : [];
  const author = entryAuthor(entry);
  // Занятие стоит в клетке таблицы — его учителей меняют там (у классов урока они общие)
  const inGrid = Boolean(entry?.lesson);
  const sub = form.split ? "Старое занятие будет действовать до этого дня, новое — с него. Прошедшие уроки и отметки не изменятся."
    : together.length > 1
      ? `Объединённый урок: ${together.map((e) => state.classes.find((c) => c.id === e.class_id)?.name || "").join(", ")}. Кабинет и учитель у классов общие.`
      : pair.length > 1 ? `Урок ведут вместе: ${pair.map((id) => staffName(state, id)).join(", ")}. Время и кабинет у них общие, учитель — у каждого свой.`
        : entry ? "Изменения увидят ученики класса в своём кабинете."
          : "Для уроков не по звонкам. Если время совпадёт с уроком школы, занятие встанет в таблицу.";
  const datesHint = form.split ? "«По» — если новое время тоже временное. Пусто — без конца."
    : entry && !entry.valid_from && entry.created_at ? `Пусто — с ${dotted(entry.created_at.slice(0, 10))}, когда занятие внесли, и без конца.`
      : "Пусто — с сегодняшнего дня и без конца.";
  const picked = teachers.map((u) => u.id).filter((id) => form.teachers.has(id));

  function toggleDay(day: number) {
    if (entry) { patch({ days: new Set([day]) }); return; }          // у существующего занятия день один
    const days = new Set(form!.days);
    if (days.has(day)) days.delete(day);
    else days.add(day);
    patch({ days });
  }
  function toggleTeacher(id: number) {
    const next = new Set(form!.teachers);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    patch({ teachers: next });
    setTimeout(() => document.querySelector<HTMLElement>(`#schTeachers [data-teacher="${id}"]`)?.focus(), 0);
  }
  function toggleTag(id: string) {
    patch({ tag: form!.tag === id ? null : id });
    setTimeout(() => document.querySelector<HTMLElement>(`#schTags [data-tag="${id}"]`)?.focus(), 0);
  }
  /** Окно переходит в «новое время с даты»: старое занятие закроется накануне, новое начнётся с даты. */
  function startSplit() {
    if (!entry) return;
    patch({ split: true, from: nextWeekdayDate(entry.weekday), to: "" });
    setTimeout(() => startRef.current?.focus(), 0);
  }

  async function split(fields: Record<string, unknown> & { valid_from: string | null }) {
    const old = entry!;
    if (!fields.valid_from) throw new Error("Укажите, с какого дня новое время");
    const oldFrom = old.valid_from || (old.created_at || "").slice(0, 10);
    if (oldFrom && fields.valid_from <= oldFrom) {
      throw new Error("Новое время должно начинаться позже, чем действует старое — или просто измените занятие");
    }
    const until = dayBefore(fields.valid_from);
    await api(`/api/schedule/${old.id}`, { method: "PATCH", json: { valid_to: until } });
    try {
      await api("/api/schedule", { method: "POST", json: { class_id: old.class_id, weekdays: [...form!.days], ...fields } });
    } catch (error) {
      await api(`/api/schedule/${old.id}`, { method: "PATCH", json: { valid_to: old.valid_to ?? null } }).catch(() => {});
      throw error;
    }
    toast(`Старое время — по ${dotted(until)}, новое — с ${dotted(fields.valid_from)}`, "success");
  }

  async function save() {
    const f = form!;
    const { start, end } = f;
    if (!f.days.size) { toast("Отметьте хотя бы один день недели", "error"); return; }
    if (!start || !end || end <= start) { toast("Конец занятия должен быть позже начала", "error"); return; }
    const validFrom = f.from || null;
    const validTo = f.to || null;
    if (validFrom && validTo && validTo < validFrom) { toast("«По» не может быть раньше «с»", "error"); return; }
    const room = f.room.trim();
    try {
      if (f.split) {
        await split({ start, end, room, user_ids: picked, tag: f.tag, valid_from: validFrom, valid_to: validTo });
      } else if (entry) {
        const fields: Record<string, unknown> = { weekday: [...f.days][0], start, end, room, tag: f.tag, valid_from: validFrom, valid_to: validTo };
        if (!inGrid) fields.user_ids = picked;
        await api(`/api/schedule/${entry.id}`, { method: "PATCH", json: fields });
      } else {
        await api("/api/schedule", { method: "POST", json: {
          class_id: parseInt(f.classId), weekdays: [...f.days], start, end, room, user_ids: picked, tag: f.tag,
          valid_from: validFrom, valid_to: validTo,
        } });
      }
      closeModal();
      await reloadState();
      if (!f.split) toast("Расписание сохранено", "success");
    } catch (error) {
      toast((error as Error).message, "error");
    }
  }

  function remove() {
    if (!entry) return;
    closeModal();
    confirmAction("Удалить занятие?",
      `${state.classes.find((c) => c.id === entry.class_id)?.name || ""}, ${WEEKDAYS_FULL[entry.weekday - 1]} ${entry.start}. `
      + "Проведённые уроки и звёзды останутся.",
      async () => {
        // Урок вдвоём — удаляются занятия обоих учителей
        for (const e of lessonEntries(state, entry)) await api(`/api/schedule/${e.id}`, { method: "DELETE" });
        await reloadState();
        toast("Занятие удалено", "success");
      }, "Удалить");
  }

  return (
    <Modal open onClose={closeModal} id="modalSchedule" style={{ maxWidth: 520 }} labelledBy="scheduleTitle">
      <div>
        <div className="modal-title" id="scheduleTitle">{f_title(form, entry)}</div>
        <p className="modal-sub" id="scheduleSub">{sub}</p>
        <p className="sch-author" id="scheduleAuthor" hidden={!author}>{author}</p>
      </div>
      <div className="field">
        <label htmlFor="schClass">Класс</label>
        <select id="schClass" value={form.classId} disabled={Boolean(entry)}
                onChange={(e) => patch({ classId: e.target.value, ...(entry ? {} : { tag: classDefaultTag(state, Number(e.target.value), isoDate(new Date())) }) })}>
          {classes.map((c) => <option key={c.id} value={String(c.id)}>{c.name}</option>)}
        </select>
      </div>
      <div className="field">
        <span className="field-label">Дни недели</span>
        <div className="day-pick" id="schDays" role="group" aria-label="Дни недели">
          {WEEKDAYS.map((name, i) => {
            const on = form.days.has(i + 1);
            return <button key={name} type="button" className={on ? "on" : ""} aria-pressed={on} onClick={() => toggleDay(i + 1)} title={WEEKDAYS_FULL[i]}>{name}</button>;
          })}
        </div>
      </div>
      <div className="sch-row">
        <div className="field"><label htmlFor="schStart">Начало</label>
          <input type="time" id="schStart" ref={startRef} value={form.start} onChange={(e) => patch({ start: e.target.value })} /></div>
        <div className="field"><label htmlFor="schEnd">Конец</label>
          <input type="time" id="schEnd" value={form.end} onChange={(e) => patch({ end: e.target.value })} /></div>
        <div className="field"><label htmlFor="schRoom">Кабинет</label>
          <input type="text" id="schRoom" maxLength={40} placeholder="12" value={form.room} onChange={(e) => patch({ room: e.target.value })} /></div>
      </div>
      <div className="field">
        <span className="cp-label" id="schTeachersLabel">{form.teachers.size > 1 ? "Учителя — ведут вместе" : "Учитель"}</span>
        <div className="cp-teachers" id="schTeachers" role="group" aria-labelledby="schTeachersLabel">
          {inGrid && !form.split
            ? <p className="cp-hint"><b>{[...form.teachers].map((id) => staffName(state, id)).filter(Boolean).join(", ") || "Без учителя"}</b>. Учителей урока меняют в клетке таблицы.</p>
            : teachers.length ? teachers.map((u) => (
              <button key={u.id} type="button" role="checkbox" aria-checked={form.teachers.has(u.id)} data-teacher={u.id} onClick={() => toggleTeacher(u.id)}>
                <Icon name="check" className="ic ic-sm" /><span>{u.name}</span></button>
            )) : <p className="cp-hint">В школе пока нет учителей.</p>}
        </div>
      </div>
      <div className="field">
        <span className="cp-label" id="schTagLabel">Метка урока</span>
        <div className="cp-tags" id="schTags" role="radiogroup" aria-labelledby="schTagLabel">
          {lessonTags(state).map((t) => (
            <button key={t.id} type="button" role="radio" aria-checked={form.tag === t.id} data-tag={t.id} onClick={() => toggleTag(t.id)}>
              <i className="tag-dot" aria-hidden="true" /><span>{t.name}</span></button>
          ))}
        </div>
      </div>
      <div className="sch-row two">
        <div className="field"><label htmlFor="schFrom" id="schFromLabel">{form.split ? "С какого дня" : "Действует с"}</label>
          <input type="date" id="schFrom" value={form.from} onChange={(e) => patch({ from: e.target.value })} /></div>
        <div className="field"><label htmlFor="schTo">по</label>
          <input type="date" id="schTo" value={form.to} onChange={(e) => patch({ to: e.target.value })} /></div>
      </div>
      <p className="field-hint" id="schDatesHint">{datesHint}</p>
      <button type="button" className="btn btn-ghost btn-sm sch-split" id="schSplit" onClick={startSplit} hidden={!entry || form.split}>
        <Icon name="calendar" className="ic ic-sm" decorative={false} />Новое время или учитель с даты…</button>
      <div className="modal-actions">
        <button className="btn btn-danger-quiet" id="schDelete" onClick={remove} hidden={!entry || form.split}>
          <Icon name="trash" className="ic ic-sm" decorative={false} />Удалить</button>
        <span className="grow" />
        <button className="btn btn-ghost" onClick={closeModal}>Отмена</button>
        <button className="btn" onClick={() => void save()}>Сохранить</button>
      </div>
    </Modal>
  );
}

function f_title(form: EntryForm, entry: ScheduleEntry | null): string {
  if (form.split) return "Новое время с даты";
  return entry ? "Занятие" : "Занятие в другое время";
}

/* ── Окно «Время уроков» ── */

/** Поля «Заполнить по порядку» — как у старой страницы, переживают окно (заполняются из времени школы, если оно есть). */
const quick: Record<1 | 2, { first: string; length: string; pause: string; count: string }> = {
  1: { first: "08:00", length: "45", pause: "10", count: "7" },
  2: { first: "09:30", length: "30", pause: "0", count: "5" },
};

function fillQuick(set: 1 | 2, bells: Bell[]) {
  if (!bells.length) return;
  const q = quick[set];
  q.first = bells[0].start;
  q.length = String(clockMinutes(bells[0].end) - clockMinutes(bells[0].start));
  if (bells.length > 1) q.pause = String(Math.max(0, clockMinutes(bells[1].start) - clockMinutes(bells[0].end)));
  q.count = String(bells.length);
}

interface BellsForm { bells: Bell[]; on: boolean; name: string; bells2: Bell[]; saturday: boolean }

const BELLS_UI = {
  1: { list: "bellsList", add: "bellsAdd", q: "bq", from: 0, label: "Уроки" },
  2: { list: "bells2List", add: "bells2Add", q: "bq2", from: BELLS2_FROM, label: "Уроки второго времени" },
} as const;

export function BellsModal({ state }: { state: PanelState }) {
  const open = useSchedule((s) => s.modal?.kind === "bells");
  const schoolId = useNav((s) => s.school);
  const school = schoolOf(state, schoolId);
  const [form, setForm] = useState<BellsForm | null>(null);
  const [q, setQ] = useState(quick);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open || !school) { setForm(null); return; }
    const second = school.bells2;
    const bells = (school.bells || []).map((b) => ({ ...b }));
    const bells2 = (second?.bells || []).map((b) => ({ ...b }));
    fillQuick(1, bells);
    fillQuick(2, bells2);
    setQ({ 1: { ...quick[1] }, 2: { ...quick[2] } });
    setForm({ bells, on: Boolean(second?.bells?.length), name: second?.name || "Детский сад", bells2, saturday: (school.days || 5) >= 6 });
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!open || !form || !school) return <Modal open={false} onClose={closeModal}>{null}</Modal>;
  const today = isoDate(new Date());
  const used = lessonsInUse(state, schoolId, today);
  const bellsOf = (set: 1 | 2) => (set === 2 ? form.bells2 : form.bells);
  const setBells = (set: 1 | 2, bells: Bell[]) => setForm({ ...form, ...(set === 2 ? { bells2: bells } : { bells }) });
  const setQuick = (set: 1 | 2, field: keyof typeof quick[1], value: string) => {
    quick[set][field] = value;
    setQ({ 1: { ...quick[1] }, 2: { ...quick[2] } });
  };

  function fill(set: 1 | 2, current: BellsForm): BellsForm | null {
    const v = quick[set];
    const first = v.first;
    const length = parseInt(v.length, 10);
    const pause = parseInt(v.pause, 10);
    const count = parseInt(v.count, 10);
    if (!first) { toast("Укажите начало первого урока", "error"); return null; }
    if (!(length >= 10 && length <= 180)) { toast("Длина урока — от 10 до 180 минут", "error"); return null; }
    if (!(pause >= 0 && pause <= 120)) { toast("Перемена — от 0 до 120 минут", "error"); return null; }
    if (!(count >= 1 && count <= MAX_BELLS)) { toast(`Уроков — от 1 до ${MAX_BELLS}`, "error"); return null; }
    const from = BELLS_UI[set].from;
    const busy = Math.max(0, ...[...used].filter((n) => (n > BELLS2_FROM) === (set === 2)).map((n) => n - from));
    if (count < busy) { toast(`На ${busy}-м уроке стоят занятия — уроков нужно не меньше ${busy}`, "error"); return null; }
    const bells = makeBells(first, length, pause, count);
    if (bells.length < count) { toast("Столько уроков не помещается до полуночи", "error"); return null; }
    return { ...current, ...(set === 2 ? { bells2: bells } : { bells }) };
  }

  function addBell(set: 1 | 2) {
    const bells = bellsOf(set);
    if (bells.length >= MAX_BELLS) return;
    const last = bells[bells.length - 1];
    const prev = bells[bells.length - 2];
    const length = last ? clockMinutes(last.end) - clockMinutes(last.start) : 45;
    const pause = last && prev ? clockMinutes(last.start) - clockMinutes(prev.end) : 10;
    const next = makeBells(last ? clockText(clockMinutes(last.end) + Math.max(0, pause)) : "08:00", length > 0 ? length : 45, 0, 1)[0];
    if (!next) { toast("Следующий урок уже не помещается в сутки", "error"); return; }
    setBells(set, [...bells, next]);
  }

  function removeBell(set: 1 | 2) {
    const bells = bellsOf(set);
    if (bells.length < 2) return;
    if (used.has(BELLS_UI[set].from + bells.length)) {
      toast(`На ${bells.length}-м уроке стоят занятия — сначала уберите их из таблицы`, "error");
      return;
    }
    setBells(set, bells.slice(0, -1));
  }

  /** Второе время уроков: включить (пусто — сразу заполняем по полям быстрого заполнения) или убрать. */
  function toggleSecond(on: boolean) {
    if (!on && [...used].some((n) => n > BELLS2_FROM)) {
      toast("На уроках второго времени стоят занятия — сначала уберите их из таблицы", "error");
      return;
    }
    let next: BellsForm | null = { ...form!, on };
    if (on && !next.bells2.length) next = fill(2, next) || next;
    setForm(next);
    if (on) setTimeout(() => nameRef.current?.focus(), 0);
  }

  async function save() {
    const f = form!;
    const error = bellsError(f.bells);
    if (error) { toast(error, "error"); return; }
    let bells2: { name: string; bells: Bell[] } | null = null;
    if (f.on) {
      const name = f.name.trim();
      if (!name) { toast("Назовите второе время уроков, например «Детский сад»", "error"); return; }
      const error2 = bellsError(f.bells2);
      if (error2) { toast(`${name}: ${error2.charAt(0).toLowerCase()}${error2.slice(1)}`, "error"); return; }
      const twin = f.bells2.find((b) => f.bells.some((m) => m.start === b.start && m.end === b.end));
      if (twin) { toast(`Урок ${twin.start}–${twin.end} есть и в основном времени, и в «${name}» — сдвиньте его хотя бы на минуту`, "error"); return; }
      bells2 = { name, bells: f.bells2 };
    }
    try {
      await api(`/api/schedule/bells/${schoolId}`, { method: "PUT", json: { bells: f.bells, days: f.saturday ? 6 : 5, bells2 } });
      closeModal();
      await reloadState();
      toast("Время уроков сохранено", "success");
    } catch (err) {
      toast((err as Error).message, "error");
    }
  }

  const quickBlock = (set: 1 | 2) => {
    const p = BELLS_UI[set].q;
    const v = q[set];
    return (
      <div className="bells-quick">
        <span className="field-label">Заполнить по порядку</span>
        <div className="bells-quick-row">
          <div className="field"><label htmlFor={`${p}First`}>Первый урок</label>
            <input type="time" id={`${p}First`} value={v.first} onChange={(e) => setQuick(set, "first", e.target.value)} /></div>
          <div className="field"><label htmlFor={`${p}Length`}>Урок, мин</label>
            <input type="number" id={`${p}Length`} min="10" max="180" value={v.length} inputMode="numeric" onChange={(e) => setQuick(set, "length", e.target.value)} /></div>
          <div className="field"><label htmlFor={`${p}Pause`}>Перемена, мин</label>
            <input type="number" id={`${p}Pause`} min="0" max="120" value={v.pause} inputMode="numeric" onChange={(e) => setQuick(set, "pause", e.target.value)} /></div>
          <div className="field"><label htmlFor={`${p}Count`}>Уроков</label>
            <input type="number" id={`${p}Count`} min="1" max="12" value={v.count} inputMode="numeric" onChange={(e) => setQuick(set, "count", e.target.value)} /></div>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => { const next = fill(set, form!); if (next) setForm(next); }}>
          <Icon name="refresh" className="ic ic-sm" decorative={false} />Заполнить</button>
      </div>
    );
  };

  const list = (set: 1 | 2) => {
    const ui = BELLS_UI[set];
    const bells = bellsOf(set);
    const last = bells.length - 1;
    const change = (i: number, field: keyof Bell, value: string) => setBells(set, bells.map((b, k) => (k === i ? { ...b, [field]: value } : b)));
    return (
      <div className="bells-list" id={ui.list} role="group" aria-label={ui.label}>
        {bells.map((b, i) => (
          <div className="bell-row" key={i}>
            <b className="bell-n">{i + 1}</b>
            <input type="time" value={b.start} aria-label={`${i + 1}-й урок: начало`} onChange={(e) => change(i, "start", e.target.value)} />
            <span className="bell-dash">–</span>
            <input type="time" value={b.end} aria-label={`${i + 1}-й урок: конец`} onChange={(e) => change(i, "end", e.target.value)} />
            {i === last && last > 0
              ? <button type="button" className="icon-btn" onClick={() => removeBell(set)} title={used.has(ui.from + i + 1) ? "На этом уроке стоят занятия" : "Убрать урок"}
                        aria-label={`Убрать ${i + 1}-й урок`}><Icon name="trash" className="ic ic-sm" /></button>
              : <span />}
          </div>
        ))}
      </div>
    );
  };

  return (
    <Modal open onClose={closeModal} id="modalBells" style={{ maxWidth: 520 }} labelledBy="bellsTitle">
      <div>
        <div className="modal-title" id="bellsTitle">Время уроков</div>
        <p className="modal-sub">{"Школа "}<b id="bellsSchool">{school.name}</b>{". Одинаковое во все учебные дни. Занятия в таблице переедут на новое время своего урока."}</p>
      </div>
      {quickBlock(1)}
      {list(1)}
      <div className="bells-more">
        <button type="button" className="btn btn-ghost btn-sm" id="bellsAdd" onClick={() => addBell(1)} disabled={form.bells.length >= MAX_BELLS}>
          <Icon name="plus" className="ic ic-sm" decorative={false} />Урок</button>
        <label className="check"><input type="checkbox" id="bellsSaturday" checked={form.saturday} onChange={(e) => setForm({ ...form, saturday: e.target.checked })} />Суббота — учебный день</label>
      </div>
      <div className="bells-second">
        <label className="check"><input type="checkbox" id="bells2On" checked={form.on} onChange={(e) => toggleSecond(e.target.checked)} />Второе время уроков</label>
        <p className="field-hint">Например, детский сад: занятия по 30 минут без перемен. Его уроки встанут в ту же таблицу, строками по времени.</p>
        <div id="bells2Box" hidden={!form.on}>
          <div className="field"><label htmlFor="bells2Name">Название</label>
            <input type="text" id="bells2Name" ref={nameRef} maxLength={40} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
          {quickBlock(2)}
          {list(2)}
          <div className="bells-more">
            <button type="button" className="btn btn-ghost btn-sm" id="bells2Add" onClick={() => addBell(2)} disabled={form.bells2.length >= MAX_BELLS}>
              <Icon name="plus" className="ic ic-sm" decorative={false} />Урок</button>
          </div>
        </div>
      </div>
      <div className="modal-actions ruled">
        <button className="btn btn-ghost" onClick={closeModal}>Отмена</button>
        <button className="btn" onClick={() => void save()}>Сохранить</button>
      </div>
    </Modal>
  );
}

/* ── Названия меток (администратор) ── */

export function LessonTagsModal({ state }: { state: PanelState }) {
  const open = useSchedule((s) => s.modal?.kind === "tags");
  const [rows, setRows] = useState<Array<{ id: string; name: string; short: string }>>([]);
  useEffect(() => { if (open) setRows(lessonTags(state).map((t) => ({ ...t }))); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  async function save() {
    const tags = rows.map((t) => ({ id: t.id, name: t.name.trim(), short: t.short.trim() }));
    if (tags.some((t) => !t.name || !t.short)) { toast("У каждой метки нужны название и короткая подпись", "error"); return; }
    try {
      await api("/api/schedule/tags", { method: "PUT", json: { tags } });
      closeModal();
      await reloadState();
      toast("Названия меток сохранены", "success");
    } catch (error) {
      toast((error as Error).message, "error");
    }
  }

  const change = (i: number, field: "name" | "short", value: string) => setRows(rows.map((t, k) => (k === i ? { ...t, [field]: value } : t)));
  return (
    <Modal open={open && rows.length > 0} onClose={closeModal} id="modalLessonTags" style={{ maxWidth: 460 }} labelledBy="lessonTagsTitle">
      <div>
        <div className="modal-title" id="lessonTagsTitle">Метки уроков</div>
        <p className="modal-sub">Названия для всех школ. Короткая подпись видна в клетке таблицы.</p>
      </div>
      <div className="tag-names" id="lessonTagsList">
        {rows.map((t, i) => (
          <div className="tag-name-row" data-tag={t.id} key={t.id}>
            <i className="tag-dot" aria-hidden="true" />
            <div className="field"><label htmlFor={`tagName${i}`}>Название</label>
              <input type="text" id={`tagName${i}`} maxLength={30} value={t.name} onChange={(e) => change(i, "name", e.target.value)} /></div>
            <div className="field"><label htmlFor={`tagShort${i}`}>Коротко</label>
              <input type="text" id={`tagShort${i}`} maxLength={8} value={t.short} onChange={(e) => change(i, "short", e.target.value)} /></div>
          </div>
        ))}
      </div>
      <div className="modal-actions ruled">
        <button className="btn btn-ghost" onClick={closeModal}>Отмена</button>
        <button className="btn" onClick={() => void save()}>Сохранить</button>
      </div>
    </Modal>
  );
}

/* ── Изменения расписания ── */

export function ScheduleLogModal({ state }: { state: PanelState }) {
  const open = useSchedule((s) => s.modal?.kind === "log");
  const schoolId = useNav((s) => s.school);
  const school = schoolOf(state, schoolId);
  const rows = (state.schedule_log || []).filter((r) => r.school_id === schoolId);
  return (
    <Modal open={open} onClose={closeModal} id="modalScheduleLog" style={{ maxWidth: 600 }} labelledBy="schedLogTitle">
      <div>
        <div className="modal-title" id="schedLogTitle">Изменения расписания</div>
        <p className="modal-sub" id="schedLogSub">{`${school?.name || ""} · последние изменения, новые сверху. Кто, когда и что было → что стало.`}</p>
      </div>
      <div className="sched-log" id="schedLogList">
        {rows.length ? rows.map((r, i) => (
          <div className="sched-log-row" key={i}>
            <span className="sl-when">{changedAt(r.at)}</span>
            <span className="sl-text">{r.text}</span>
            <span className="sl-who">{`${r.user_name}${AUTHOR_ROLES[r.role || ""] ? ` · ${AUTHOR_ROLES[r.role || ""]}` : ""}`}</span>
          </div>
        )) : <p className="muted">Изменений пока нет. Здесь появится каждая правка: кто поставил, заменил или убрал урок.</p>}
      </div>
      <div className="modal-actions">
        <button className="btn" onClick={closeModal}>Закрыть</button>
      </div>
    </Modal>
  );
}
