/* «Задачи» (#tasks): задачи руководства центра учителям и просьбы учителей руководству. Учитель видит то, что поручили
   ему, и свои просьбы; руководство центра — всё. Заменяет renderDeskHead, renderDesk, deskRowHtml (static/js/desk.js,
   строки 200–280) и разметку static/teacher.html (строки 475–494). */
import { useEffect, useRef, useState } from "react";
import { Icon } from "../../../shared/ui/Icon";
import { useStateQuery } from "../data/api";
import {
  DESK_BOXES, DESK_REQUEST_BOXES, DESK_STATUS_TAG, deskDueText, deskLinksText, deskStamp, deskStatusText, deskTeachers,
  deskWho, type DeskTask,
} from "../lib/desk";
import { badgeText, useBadges } from "../shell/badges";
import { useNav } from "../shell/nav";
import { canDesk, isAdmin } from "../shell/roles";
import {
  loadDesk, openDeskNew, openDeskTask, setDeskBox, setDeskFilter, setDeskKind, setDeskQuery, setDeskState, useDesk,
  type DeskKind,
} from "./store";

function DeskRow({ task, now, admin }: { task: DeskTask; now: Date; admin: boolean }) {
  // Срок — у задачи; у просьбы — когда написана; у закрытой — когда закрыта
  const due = !task.open ? { text: `закрыта ${deskStamp(task.closed_at)}`, late: false }
    : task.kind === "request" ? { text: `написана ${deskStamp(task.created_at)}`, late: false }
    : deskDueText(task.due, now);
  const meta = [deskWho(task, admin), deskLinksText(task)].filter(Boolean).join(" · ");
  return (
    <button type="button" className={`desk-row ${task.unseen ? "unseen" : ""}`} onClick={() => void openDeskTask(task.id)}>
      <span className="desk-dot" aria-hidden="true" />
      <span className="home-what"><b>{task.title}</b><small>{meta}</small></span>
      <span className={`desk-due ${due.late ? "late" : ""}`}><Icon name={due.late ? "warning" : "clock"} className="ic ic-sm" />{due.text}</span>
      <span className="desk-comments">{task.comments
        ? <><Icon name="message" className="ic ic-sm" /><span aria-label={`Комментариев: ${task.comments}`}>{task.comments}</span></> : null}</span>
      <span className={`tag ${DESK_STATUS_TAG[task.status] || ""}`}>{deskStatusText(task)}</span>
      {task.unseen ? <span className="sr-only">новое</span> : null}
    </button>
  );
}

/** Поиск: ввод ждёт 250 мс, потом список заново. */
/** С какого числа строк показывать поиск и отборы: для пяти задач они только мешают. */
const DESK_FILTERS_FROM = 8;

function DeskSearch({ admin }: { admin: boolean }) {
  const query = useDesk((d) => d.query);
  const [value, setValue] = useState(query);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <input type="search" id="deskQuery" placeholder={admin ? "Название, учитель, ученик" : "Название, ученик, класс"} autoComplete="off"
           aria-label="Поиск" value={value} onChange={(e) => {
             const text = e.target.value;
             setValue(text);
             clearTimeout(timer.current);
             timer.current = setTimeout(() => setDeskQuery(text), 250);
           }} />
  );
}

export function DeskPage({ active }: { active: boolean }) {
  const { data: state } = useStateQuery();
  const visit = useNav((s) => s.visits.tasks || 0);
  const d = useDesk();
  const count = useBadges((b) => b.desk);
  useEffect(() => { if (active && state) void loadDesk(); }, [active, visit, Boolean(state)]);   // каждый заход в раздел
  const className = `page${active ? " active" : ""}`;
  if (!state) return <main className={className} id="page-tasks" />;
  const admin = isAdmin(state.me);
  const kinds: Array<[DeskKind, string, boolean]> = admin
    ? [["task", "Задачи учителям", false], ["request", "Просьбы учителей", true]]
    : [["task", "Мне поручили", true], ["request", "Мои просьбы", false]];
  const requests = d.kind === "request";
  const data = d.data || { tasks: [], counts: { all: 0, overdue: 0, today: 0, later: 0 } };
  let tasks = data.tasks;
  let counts: Record<string, number> = data.counts;
  if (requests) {
    if (d.status === "open" && d.box !== "all") tasks = tasks.filter((t) => t.status === d.box);
    counts = d.requestCounts;
  }
  const boxes = requests ? DESK_REQUEST_BOXES : DESK_BOXES;
  const now = new Date();
  // Поиск и отбор по школе и человеку нужны, когда список длинный или отбор уже включён
  const filtering = Boolean(d.query.trim() || d.school || d.person);
  const many = filtering || (d.data?.tasks.length || 0) >= DESK_FILTERS_FROM;

  let list;
  if (d.error) {
    list = <p className="home-empty"><Icon name="warning" />{d.error}</p>;
  } else if (!d.data) {
    list = <p className="home-empty">Загружаем…</p>;
  } else if (!tasks.length) {
    const searching = Boolean(d.query.trim() || (admin && (d.school || d.person)));
    const what = d.kind === "task" ? "задач" : "просьб";
    const text = searching ? "Ничего не нашлось — попробуйте другой запрос"
      : d.status === "closed" ? (d.kind === "task" ? "Выполненных задач пока нет" : "Закрытых просьб пока нет")
      : d.box !== "all" ? `В этой группе открытых ${what} нет`
      : d.kind === "task" ? "Открытых задач нет — всё выполнено" : "Открытых просьб нет";
    list = <p className={`home-empty ${searching ? "" : "home-all-done"}`}><Icon name={searching ? "info" : "check-circle"} />{text}</p>;
  } else {
    list = tasks.map((task) => <DeskRow key={task.id} task={task} now={now} admin={admin} />);
  }

  return (
    <main className={className} id="page-tasks">
      <div className="page-head">
        <div>
          <h1 className="page-title">Задачи</h1>
          <p className="page-sub" id="deskSub">{admin ? "Задачи учителям и их просьбы" : "Что вам поручили и о чём вы просили"}</p>
        </div>
        <button className="btn" id="deskAdd" onClick={openDeskNew}><Icon name="plus" />{admin ? "Поставить задачу" : "Написать просьбу"}</button>
      </div>
      <div className="seg desk-kinds" id="deskKinds" role="radiogroup" aria-label="Что показать">
        {kinds.map(([kind, label, counted]) => (
          <button key={kind} type="button" role="radio" aria-checked={kind === d.kind} onClick={() => setDeskKind(kind)}>{label}
            {counted ? <span className="nav-count" data-desk-count="" hidden={!count}>{badgeText(count)}</span> : null}</button>
        ))}
      </div>
      <div className={`tiles desk-tiles${requests ? " three" : ""}`} id="deskTiles" role="group" aria-label="Срок">
        {boxes.map(([box, label]) => {
          const n = counts[box] || 0;
          const on = d.status === "open" && d.box === box;
          const warn = n && (box === "overdue" || (box === "new" && admin));   // новые просьбы ждут руководство
          return (
            <button key={box} type="button" className={`tile tile-btn desk-tile ${warn ? "warn" : ""}`} aria-pressed={on}
                    onClick={() => setDeskBox(box)}><span>{label}</span><b>{n}</b></button>
          );
        })}
      </div>
      <div className="desk-filters">
        {many ? <DeskSearch admin={admin} /> : null}
        <div className="seg" id="deskStateSeg" role="radiogroup" aria-label="Открытые или выполненные">
          <button type="button" role="radio" data-state="open" aria-checked={d.status === "open"} onClick={() => setDeskState("open")}>Открытые</button>
          <button type="button" role="radio" data-state="closed" aria-checked={d.status === "closed"} onClick={() => setDeskState("closed")}>
            {requests ? "Закрытые" : "Выполненные"}</button>
        </div>
        <select id="deskSchoolFilter" className="admin-only input-sm" aria-label="Школа" value={d.school} hidden={!many}
                onChange={(e) => setDeskFilter(e.target.value, d.person)}>
          <option value="">Все школы</option>
          {state.schools.map((s) => <option key={s.id} value={String(s.id)}>{s.name}</option>)}
        </select>
        <select id="deskPersonFilter" className="admin-only input-sm" aria-label={d.kind === "task" ? "Исполнитель" : "Учитель"} value={d.person} hidden={!many}
                onChange={(e) => setDeskFilter(d.school, e.target.value)}>
          <option value="">{d.kind === "task" ? "Все исполнители" : "Все учителя"}</option>
          {deskTeachers(state.users).map((u) => <option key={u.id} value={String(u.id)}>{u.name}</option>)}
        </select>
      </div>
      <div className="card home-list desk-list" id="deskList">{canDesk(state.me) ? list : null}</div>
    </main>
  );
}
