/* «План занятий» (#schedule/plan) — вид страницы «Расписание»: сколько уроков должно пройти у класса за период и
   хватает ли расписания. Читают все, у кого есть должность в школе; задаёт, меняет и удаляет — руководство центра.
   Во «Всех школах» — планы всех школ, по школам. Заменяет renderPlans, planEmptyHtml, planCardHtml, окно «Задать план»
   (openPlanNew … savePlan) и removePlan из static/js/plans.js (115–400), разметку static/teacher.html (392–405, 1045–1082). */
import { Fragment, useEffect, useRef, useState } from "react";
import { groupByParallel, parallelOf } from "../../../shared/lib/classes";
import { plural, quoted } from "../../../shared/lib/words";
import { Icon } from "../../../shared/ui/Icon";
import { Modal } from "../../../shared/ui/Modal";
import { toast } from "../../../shared/ui/Toast";
import { api, useStateQuery } from "../data/api";
import { loadPlans, useSide } from "../data/side";
import type { PanelState } from "../data/types";
import { SchoolGroupHead } from "../journal/Home";
import { localToday } from "../journal/logic";
import { planDates, planGroupsByTeacher, planProgressText, planStateLabel, type Plan } from "../lib/plans";
import { sortedClasses } from "../lib/time";
import { confirmAction, showInfo } from "../shell/dialogs";
import { closeMenus, schoolOf, toggleMenu, useNav } from "../shell/nav";
import { allSchools, isAdmin, scopeClasses, scopeSchools, staffById, staffName } from "../shell/roles";
import { StaffAvatar } from "../shell/Shell";
import { closeModal, currentPlansKey, openModal, useSchedule } from "./store";

/** Планы выбранной школы (во «Всех школах» — всех), если уже загружены. */
function usePlans(): { plans: Plan[] | null; today: string; error: string } {
  const key = currentPlansKey();
  const data = useSide((s) => s.plans);
  const error = useSide((s) => s.plansError);
  const fresh = data && data.school === key ? data : null;
  return { plans: fresh ? fresh.plans : null, today: fresh?.today || "", error: error && error.school === key ? error.message : "" };
}

function plansOf(): Plan[] | null {
  const data = useSide.getState().plans;
  return data && data.school === currentPlansKey() ? data.plans : null;
}

/* ── Окно «Задать план» ── */

export function openPlanNew(classId: number | null = null) {
  openModal({ kind: "plan", id: null, classId });
}

function openPlanEdit(id: number) {
  if (!plansOf()?.some((p) => p.id === id)) return;
  openModal({ kind: "plan", id, classId: null });
}

function removePlan(id: number) {
  const plan = plansOf()?.find((p) => p.id === id);
  if (!plan) return;
  confirmAction("Удалить план?",
    `План ${plan.class_name}${plan.note ? ` ${quoted(plan.note)}` : ""} на ${planDates(plan.date_from, plan.date_to)}
     исчезнет. Уроки в журнале останутся.`,
    async () => {
      await api(`/api/plans/${id}`, { method: "DELETE" });
      toast("План удалён", "success", "trash");
      await loadPlans(currentPlansKey(), true);
    }, "Удалить");
}

/** Подсказка числа уроков переживает окно, как поле старой страницы: «по расписанию выйдет N» — в placeholder. */
let lessonsPlaceholder = "16";

export function PlanModal({ state }: { state: PanelState }) {
  const modal = useSchedule((s) => s.modal);
  const open = modal?.kind === "plan";
  const school = useNav((s) => s.school);
  const [editId, setEditId] = useState<number | null>(null);
  const [planSchool, setPlanSchool] = useState<number | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [lessons, setLessons] = useState("");
  const [note, setNote] = useState("");
  const [className, setClassName] = useState("");
  const [hint, setHint] = useState("");
  const [placeholder, setPlaceholder] = useState(lessonsPlaceholder);
  const [busy, setBusy] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fromRef = useRef<HTMLInputElement>(null);
  const toRef = useRef<HTMLInputElement>(null);
  const lessonsRef = useRef<HTMLInputElement>(null);
  const schools = scopeSchools(state, school);

  /** Подсказка под числом уроков — по первому выбранному классу (расписание, праздники вычтены). */
  function updateHint(next: { school: number | null; picked: Set<number>; from: string; to: string; lessons: string }) {
    if (timer.current) clearTimeout(timer.current);
    const first = sortedClasses(state.classes, next.school).find((c) => next.picked.has(c.id));
    if (!first || !next.from || !next.to || next.to < next.from) {
      setHint("Сколько уроков должно пройти за период — от 1 до 400.");
      return;
    }
    setHint("Считаем по расписанию…");
    timer.current = setTimeout(async () => {
      try {
        const data = await api<{ scheduled: number }>(`/api/plans/preview?class_id=${first.id}&date_from=${next.from}&date_to=${next.to}`);
        const n = data.scheduled;
        setHint(`По расписанию ${first.name} за этот период выйдет ${n} ${plural(n, "урок", "урока", "уроков")}`
          + (next.picked.size > 1 ? " (по первому выбранному классу)." : "."));
        if (!lessonsRef.current?.value && n) { lessonsPlaceholder = String(n); setPlaceholder(lessonsPlaceholder); }
      } catch (error) {
        setHint((error as Error).message);
      }
    }, 300);
  }

  useEffect(() => {
    if (!open) return;
    if (modal.id === null) {
      const classId = modal.classId;
      // Классы плана — одной школы: класса из кнопки, выбранной или (во «Всех школах») первой — с выбором в окне
      const own = state.classes.find((c) => c.id === classId)?.school_id ?? school ?? schools[0]?.id ?? null;
      const pick = new Set(classId ? [classId] : []);
      setEditId(null); setPlanSchool(own); setPicked(pick); setFrom(""); setTo(""); setLessons(""); setNote("");
      updateHint({ school: own, picked: pick, from: "", to: "", lessons: "" });
    } else {
      const plan = plansOf()?.find((p) => p.id === modal.id);
      if (!plan) return;
      const pick = new Set([plan.class_id!]);
      const own = state.classes.find((c) => c.id === plan.class_id)?.school_id ?? school;
      setEditId(plan.id); setPlanSchool(own); setPicked(pick); setClassName(`Класс ${plan.class_name}`);
      setFrom(plan.date_from); setTo(plan.date_to); setLessons(String(plan.lessons ?? "")); setNote(plan.note || "");
      updateHint({ school: own, picked: pick, from: plan.date_from, to: plan.date_to, lessons: String(plan.lessons ?? "") });
    }
    setPlaceholder(lessonsPlaceholder);
  }, [modal]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const classes = sortedClasses(state.classes, planSchool);
  const all = classes.length > 0 && classes.every((c) => picked.has(c.id));
  const n = picked.size;
  const values = { school: planSchool, picked, from, to, lessons };

  function changePicked(next: Set<number>) {
    setPicked(next);
    updateHint({ ...values, picked: next });
  }
  function toggleClass(id: number) {
    const next = new Set(picked);
    if (next.has(id)) next.delete(id); else next.add(id);
    changePicked(next);
  }
  function toggleParallel(parallel: number | null) {
    const list = classes.filter((c) => parallelOf(c.name) === parallel);
    const whole = list.every((c) => picked.has(c.id));
    const next = new Set(picked);
    for (const c of list) { if (whole) next.delete(c.id); else next.add(c.id); }
    changePicked(next);
  }
  function toggleSchool() {
    changePicked(all ? new Set() : new Set(classes.map((c) => c.id)));
  }
  function pickSchool(value: string) {
    const id = Number(value) || null;
    setPlanSchool(id);
    setPicked(new Set());
    updateHint({ ...values, school: id, picked: new Set() });
  }

  async function save() {
    const body = { date_from: from, date_to: to, lessons: Number(lessons), note: note.trim() };
    if (!picked.size) { toast("Отметьте хотя бы один класс", "error"); return; }
    if (!body.date_from || !body.date_to) {
      toast("Укажите начало и конец периода", "error");
      (body.date_from ? toRef : fromRef).current?.focus();
      return;
    }
    if (!Number.isInteger(body.lessons) || body.lessons < 1 || body.lessons > 400) {
      toast("Число уроков — от 1 до 400", "error");
      lessonsRef.current?.focus();
      return;
    }
    setBusy(true);
    try {
      if (editId === null) {
        const data = await api<{ created: unknown[]; skipped: Array<{ reason: string }> }>("/api/plans",
          { method: "POST", json: { ...body, class_ids: [...picked] } });
        closeModal();
        const count = data.created.length;
        toast(count > 1 ? `Задано планов: ${count}` : "План задан", "success", "check");
        if (data.skipped.length) {
          showInfo("Не всем классам задан план", <>
            <p>Эти классы пропущены — период пересекается с их планом:</p>
            <ul>{data.skipped.map((s, i) => <li key={i}>{s.reason}</li>)}</ul>
          </>);
        }
      } else {
        await api(`/api/plans/${editId}`, { method: "PATCH", json: body });
        closeModal();
        toast("План сохранён", "success", "check");
      }
      await loadPlans(currentPlansKey(), true);
    } catch (error) {
      toast((error as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  const isNew = editId === null;
  return (
    <Modal open={open} onClose={closeModal} id="modalPlan" className="plan-modal" labelledBy="planModalTitle">
      <div>
        <div className="modal-title" id="planModalTitle">{isNew ? "Задать план" : "Изменить план"}</div>
        <p className="modal-sub">Сколько уроков должно пройти у класса за период. Темы не нужны — только число.</p>
      </div>
      <div className="field" id="planSchoolField" hidden={!isNew || !allSchools(state, school)}>
        <label htmlFor="planSchool">Школа</label>
        <select id="planSchool" value={planSchool ? String(planSchool) : ""} onChange={(e) => pickSchool(e.target.value)}>
          {schools.map((s) => <option key={s.id} value={String(s.id)}>{s.name}</option>)}
        </select>
      </div>
      <div className="field" id="planClassesField" hidden={!isNew}>
        <div className="plan-pick-top">
          <span className="field-label">Классы</span>
          <button type="button" className="btn btn-ghost btn-sm" id="planAllBtn" aria-pressed={Boolean(all)} onClick={toggleSchool}>Вся школа</button>
        </div>
        <div className="plan-pick" id="planPickList">
          {classes.length ? groupByParallel(classes).map(({ parallel, classes: list }) => {
            const whole = list.every((c) => picked.has(c.id));
            return (
              <div className="plan-pick-row" key={parallel ?? "other"}>
                <button type="button" className="plan-par" aria-pressed={whole} onClick={() => toggleParallel(parallel)}
                        title="Вся параллель">{parallel === null ? "Другие" : `${parallel} кл.`}</button>
                <div className="plan-pick-cells">{list.map((c) => (
                  <button key={c.id} type="button" className={`grid-cell ${picked.has(c.id) ? "picked" : ""}`}
                          aria-pressed={picked.has(c.id)} onClick={() => toggleClass(c.id)}>{c.name}</button>
                ))}</div>
              </div>
            );
          }) : <p className="field-hint">В школе пока нет классов</p>}
        </div>
        <p className="field-hint" id="planPickHint">{n > 1 ? `Выбрано классов: ${n} — каждому свой план с одинаковым числом уроков`
          : n === 1 ? "Выбран 1 класс" : "Отметьте классы — каждому будет свой план"}</p>
      </div>
      <p className="plan-class-name" id="planClassName" hidden={isNew}>{isNew ? "" : className}</p>
      <div className="desk-due-row">
        <div className="field"><label htmlFor="planFrom">С</label>
          <input type="date" id="planFrom" ref={fromRef} value={from}
                 onChange={(e) => { setFrom(e.target.value); updateHint({ ...values, from: e.target.value }); }} /></div>
        <div className="field"><label htmlFor="planTo">по</label>
          <input type="date" id="planTo" ref={toRef} value={to}
                 onChange={(e) => { setTo(e.target.value); updateHint({ ...values, to: e.target.value }); }} /></div>
      </div>
      <div className="field">
        <label htmlFor="planLessons">Уроков по плану</label>
        <input type="number" id="planLessons" ref={lessonsRef} min="1" max="400" step="1" inputMode="numeric" placeholder={placeholder}
               value={lessons} onChange={(e) => setLessons(e.target.value)} />
        <p className="field-hint" id="planLessonsHint">{hint}</p>
      </div>
      <div className="field">
        <label htmlFor="planNote">Название</label>
        <input type="text" id="planNote" maxLength={80} placeholder="1-я четверть, курс «Электроника»" autoComplete="off"
               value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
      <div className="modal-actions">
        <button className="btn btn-ghost" onClick={closeModal}>Отмена</button>
        <button className="btn" id="planSave" disabled={busy} onClick={() => void save()}>{isNew ? "Задать план" : "Сохранить"}</button>
      </div>
    </Modal>
  );
}

/* ── Вид «План занятий» ── */

function PlanCard({ state, plan, today, withClass }: { state: PanelState; plan: Plan; today: string; withClass: boolean }) {
  const school = useNav((s) => s.school);
  const menuId = `planMenu${plan.id}`;
  const open = useNav((s) => s.openWrap === menuId);
  // У старой страницы кнопка меню получает aria-expanded только после первого открытия (и «false» — после закрытия)
  const [touched, setTouched] = useState(false);
  const s = plan.status;
  const label = planStateLabel(s);
  const progress = planProgressText(plan, today);
  const share = s.planned ? Math.min(100, Math.round((s.held / s.planned) * 100)) : 0;
  const where = withClass && allSchools(state, school) ? schoolOf(state, plan.school_id ?? null)?.name || "" : "";
  const title = [withClass ? plan.class_name : "", where, plan.note || (withClass ? "" : "План занятий")].filter(Boolean).join(" · ");
  return (
    <article className="plan-card">
      <div className="plan-head">
        <div className="plan-title"><b>{title}</b><small>{planDates(plan.date_from, plan.date_to)}</small></div>
        {isAdmin(state.me) ? (
          <div className={`menu-wrap${open ? " open" : ""}`} id={menuId}>
            <button className="icon-btn" title="Ещё" aria-label="Действия с планом" aria-expanded={touched || open ? open : undefined}
                    onClick={(e) => { e.stopPropagation(); setTouched(true); toggleMenu(menuId); }}>
              <Icon name="more" className="ic ic-sm" />
            </button>
            <div className="menu right" role="menu">
              <button role="menuitem" onClick={() => { closeMenus(); openPlanEdit(plan.id); }}><Icon name="pencil" className="ic ic-sm" />Изменить</button>
              <div className="menu-sep" />
              <button role="menuitem" className="danger" onClick={() => { closeMenus(); removePlan(plan.id); }}><Icon name="trash" className="ic ic-sm" />Удалить…</button>
            </div>
          </div>
        ) : null}
      </div>
      <span className={`tag ${label.cls} plan-state`}>{label.text}</span>
      <p className="plan-nums">{"В плане "}<b>{s.planned}</b>{" · в расписании "}<b>{s.scheduled}</b>{" · проведено "}<b>{s.held}</b></p>
      <span className="meter" role="img" aria-label={`Проведено ${s.held} из ${s.planned}`}><i style={{ width: `${share}%` }} /></span>
      <p className={`plan-foot ${progress.late ? "late" : ""}`}>{progress.late ? <Icon name="warning" className="ic ic-sm" /> : null}{progress.text}</p>
    </article>
  );
}

function PlanEmpty({ state, searching }: { state: PanelState; searching: boolean }) {
  return (
    <div className="empty"><Icon name="calendar" className="ic ic-xl" /><b>{searching ? "Ничего не нашлось" : "Планов пока нет"}</b>
      {searching ? null : isAdmin(state.me) ? "Задайте, сколько уроков должно пройти у класса за четверть или курс." : "Их задаёт руководство центра."}</div>
  );
}

function PlanHost({ state }: { state: PanelState }) {
  const school = useNav((s) => s.school);
  const view = useSchedule((s) => s.plansView);
  const plansClass = useSchedule((s) => s.plansClass);
  const query = useSchedule((s) => s.plansQuery);
  const { plans, today: serverToday, error } = usePlans();
  // Старая страница перерисовывает карточки целиком (снимок, план, фильтры, заход в раздел) — меню карточек сначала
  const at = useSide((s) => s.plans?.at || 0);
  const { dataUpdatedAt } = useStateQuery();
  const visits = useNav((s) => s.visits.schedule || 0);
  const admin = isAdmin(state.me);
  const multi = allSchools(state, school);
  const classes = scopeClasses(state, school);
  const cls = plansClass && classes.some((c) => String(c.id) === plansClass) ? plansClass : "";
  const epoch = `${at}.${dataUpdatedAt}.${visits}.${school}.${view}.${cls}.${query}`;
  if (!currentPlansKey()) return <div id="planHost"><div className="empty"><Icon name="school" className="ic ic-xl" /><b>Школ пока нет</b></div></div>;
  if (!plans) {
    return <div id="planHost">{error ? <p className="home-empty"><Icon name="warning" />{error}</p> : <p className="home-empty">Загружаем…</p>}</div>;
  }
  const today = serverToday || localToday();
  const needle = query.trim().toLowerCase();
  const teacherNames = (plan: Plan) => plan.teachers.map((id) => staffName(state, id)).filter(Boolean).join(" ");
  const matches = (plan: Plan) => !needle || [plan.class_name, plan.note, teacherNames(plan)].join(" ").toLowerCase().includes(needle);
  const shownClasses = classes.filter((c) => !cls || String(c.id) === cls);
  const shownIds = new Set(shownClasses.map((c) => c.id));
  const list = plans.filter((p) => shownIds.has(p.class_id!) && matches(p));

  if (view === "teacher") {
    const groups = planGroupsByTeacher(list)
      .sort((a, b) => Number(a.teacher === null) - Number(b.teacher === null)
        || staffName(state, a.teacher).localeCompare(staffName(state, b.teacher), "ru"));
    return (
      <div id="planHost">
        {groups.length ? groups.map((g) => {
          const user = staffById(state, g.teacher);
          return (
            <section className="plan-group" key={g.teacher ?? "none"}>
              <div className="plan-group-head">{g.teacher === null ? <h2>Учитель не назначен</h2> : <>
                {user ? <StaffAvatar user={user} className="plan-av" /> : <span className="av-staff av-ini plan-av" aria-hidden="true" />}
                <h2>{staffName(state, g.teacher) || "Сотрудник"}</h2></>}
                <small>{`${g.plans.length} ${plural(g.plans.length, "план", "плана", "планов")}`}</small></div>
              <div className="plan-cards">{g.plans.map((p) => <PlanCard key={`${epoch}-${p.id}`} state={state} plan={p} today={today} withClass />)}</div>
            </section>
          );
        }) : <PlanEmpty state={state} searching={Boolean(needle)} />}
      </div>
    );
  }

  let lastSchool: number | null = null;
  const blocks = shownClasses.map((c) => {
    const mine = list.filter((p) => p.class_id === c.id);
    if (needle && !mine.length && !c.name.toLowerCase().includes(needle)) return null;
    // Во «Всех школах» — только классы с планами (иначе длинный список «План не задан»), по школам
    if (multi && !mine.length && !cls) return null;
    const own = schoolOf(state, c.school_id);
    const head = multi && c.school_id !== lastSchool && own ? <SchoolGroupHead state={state} school={own} /> : null;
    lastSchool = c.school_id;
    const teachers = [...new Set(plans.filter((p) => p.class_id === c.id).flatMap((p) => p.teachers))]
      .map((id) => staffName(state, id)).filter(Boolean);
    return (
      <Fragment key={c.id}>
        {head}
        <section className="plan-group">
          <div className="plan-group-head"><h2>{c.name}</h2>{teachers.length ? <small>{teachers.join(", ")}</small> : null}</div>
          <div className="plan-cards">{mine.length ? mine.map((p) => <PlanCard key={`${epoch}-${p.id}`} state={state} plan={p} today={today} withClass={false} />)
            : <div className="plan-none"><span>План не задан</span>{admin
              ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => openPlanNew(c.id)}><Icon name="plus" className="ic ic-sm" />Задать</button> : null}</div>}
          </div>
        </section>
      </Fragment>
    );
  }).filter(Boolean);
  return <div id="planHost">{blocks.length ? blocks : <PlanEmpty state={state} searching={Boolean(needle)} />}</div>;
}

/** Фильтры и карточки. drawn — вид уже рисовался (у старой страницы до первого показа здесь пусто). */
export function PlansView({ state, drawn }: { state: PanelState; drawn: boolean }) {
  const school = useNav((s) => s.school);
  const view = useSchedule((s) => s.plansView);
  const plansClass = useSchedule((s) => s.plansClass);
  const query = useSchedule((s) => s.plansQuery);
  const multi = allSchools(state, school);
  const classes = scopeClasses(state, school);
  const cls = plansClass && classes.some((c) => String(c.id) === plansClass) ? plansClass : "";
  const option = (c: { id: number; name: string }) => <option key={c.id} value={String(c.id)}>{c.name}</option>;
  const onFilter = (patch: Partial<{ plansClass: string; plansQuery: string }>) => useSchedule.setState(patch);
  return (
    <div className="sched-plan-only">
      <div className="plan-filters">
        <select id="planClassFilter" className="input-sm" aria-label="Класс" value={drawn ? cls : ""}
                onChange={(e) => onFilter({ plansClass: e.target.value })}>
          {drawn ? <>
            <option value="">Все классы</option>
            {multi ? scopeSchools(state, school).map((s) => (
              <optgroup key={s.id} label={s.name}>{sortedClasses(state.classes, s.id).map(option)}</optgroup>
            )) : classes.map(option)}
          </> : null}
        </select>
        <div className="seg" id="planViewSeg" role="radiogroup" aria-label="Группировка">
          <button type="button" role="radio" data-view="class" aria-checked={view === "class"} onClick={() => useSchedule.setState({ plansView: "class" })}>По классам</button>
          <button type="button" role="radio" data-view="teacher" aria-checked={view === "teacher"} onClick={() => useSchedule.setState({ plansView: "teacher" })}>По учителям</button>
        </div>
        <input type="search" id="planQuery" placeholder="Класс, учитель, название" autoComplete="off" aria-label="Поиск"
               value={query} onChange={(e) => onFilter({ plansQuery: e.target.value })} />
        <button className="btn" id="planAdd" onClick={() => openPlanNew()} hidden={!drawn || !isAdmin(state.me)}>
          <Icon name="plus" decorative={false} />Задать план
        </button>
      </div>
      {drawn ? <PlanHost state={state} /> : <div id="planHost" />}
    </div>
  );
}
