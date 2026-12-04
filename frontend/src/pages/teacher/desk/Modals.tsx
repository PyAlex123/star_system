/* Окна «Задач»: задача или просьба целиком (#modalDeskView), новая задача или правка (#modalDeskTask), просьба учителя
   (#modalDeskRequest). Заменяют renderDeskView, fillDeskLinks, deskLinksValue, onDeskLinks, openDeskNew, editDeskTask,
   renderDeskPick, toggleDeskPick, saveDeskTask, openDeskRequest, saveDeskRequest (static/js/desk.js, строки 375–447,
   529–683) и разметку static/teacher.html (строки 950–1040). Окна живут в каркасе: задачу открывают и с «Главной». */
import { useRef, useState, type ReactNode } from "react";
import { Icon } from "../../../shared/ui/Icon";
import { Modal } from "../../../shared/ui/Modal";
import { toast } from "../../../shared/ui/Toast";
import { api, useStateQuery } from "../data/api";
import type { PanelState } from "../data/types";
import {
  DESK_STATUS_TAG, deskDueText, deskDueValue, deskDueWhen, deskLinksText, deskStamp, deskStatusText, deskTeachers,
  type DeskTask,
} from "../lib/desk";
import { sortedClasses } from "../lib/time";
import { classStudents } from "../journal/store";
import {
  answerDeskRequest, closeDeskRequestModal, closeDeskTaskModal, closeDeskView, deleteDeskTask, deskJournalTarget,
  deskRequestSaved, deskTaskSaved, editDeskTask, finishDeskTask, openDeskJournal, reopenDeskTask, sendDeskComment,
  useDesk, type DeskLinks,
} from "./store";

/* ── Задача целиком ── */

function DeskView() {
  const { data: state } = useStateQuery();
  const open = useDesk((d) => d.viewOpen);
  const view = useDesk((d) => d.view);
  const seq = useDesk((d) => d.viewSeq);
  const comment = useRef<HTMLTextAreaElement>(null);
  const reply = useRef<HTMLTextAreaElement>(null);
  let body: ReactNode = null;
  if (view && state) {
    const { task, comments, can } = view;
    const now = new Date();
    const rows: Array<[string, ReactNode]> = [];
    if (task.kind === "task") {
      rows.push(["Исполнитель", task.assignee_name || "—"]);
      rows.push(["Поставил(а)", `${task.author_name || "—"} · ${deskStamp(task.created_at)}`]);
    } else {
      rows.push(["От", `${task.author_name || "—"} · ${deskStamp(task.created_at)}`]);
    }
    const links = deskLinksText(task);
    if (links) {
      // Пробел — в том же текстовом узле, что и место: отдельный узел « » сдвигает кнопку на доли пикселя
      rows.push(["Где", deskJournalTarget(task) ? <>{`${links} `}<button type="button" className="btn btn-link btn-sm desk-journal"
        onClick={openDeskJournal}>Открыть в журнале</button></> : links]);
    }
    if (task.kind === "task") {
      const due = task.open ? deskDueText(task.due, now) : null;
      const when = deskDueWhen(task.due);
      rows.push(["Срок", due?.late ? <>{`${when} · `}<span className="desk-late">{due.text}</span></> : when]);
    }
    if (!task.open && task.closed_at) {
      rows.push([task.status === "declined" ? "Отклонил(а)" : "Закрыл(а)", `${task.closed_by_name || "—"} · ${deskStamp(task.closed_at)}`]);
    }
    // Ответ на просьбу: виден всем; руководство меняет состояние и пишет ответ
    const replyHidden = task.kind !== "request" || (!task.reply && !can.answer);
    const answer = async (status: string | null) => {
      if (!(await answerDeskRequest(status, reply.current?.value.trim() || ""))) reply.current?.focus();
    };
    const send = async () => {
      const text = comment.current?.value.trim() || "";
      if (!text) { comment.current?.focus(); return; }
      if (await sendDeskComment(text) && comment.current) comment.current.value = "";
    };
    const finish = async () => {
      if (await finishDeskTask(comment.current?.value.trim() || "") && comment.current) comment.current.value = "";
    };
    body = <>
      <div className="desk-view-head">
        <span className="caps" id="deskViewKind">{task.kind === "task" ? "Задача" : "Просьба"}</span>
        <span className={`tag ${DESK_STATUS_TAG[task.status] || ""}`} id="deskViewStatus">{deskStatusText(task)}</span>
      </div>
      <div className="modal-title desk-view-title" id="deskViewTitle">{task.title}</div>
      <dl className="desk-meta" id="deskViewMeta">{rows.map(([k, v]) => [<dt key={`t${k}`}>{k}</dt>, <dd key={`d${k}`}>{v}</dd>])}</dl>
      <p className="desk-text" id="deskViewBody" hidden={!task.body}>{task.body || ""}</p>
      <div className="desk-reply-box" id="deskViewReply" hidden={replyHidden}>
        {replyHidden ? null : can.answer ? <>
          <div className="field"><label htmlFor="deskReply">Ответ учителю</label>
            <textarea key={seq} ref={reply} id="deskReply" rows={2} maxLength={1000} placeholder="Например: привезём в понедельник"
                      defaultValue={task.reply || ""} />
            <p className="field-hint">Учитель увидит ответ здесь и в Telegram. Чтобы отклонить, напишите почему.</p></div>
          <div className="row desk-answer">
            {task.status === "new" ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => void answer("in_work")}>Взять в работу</button> : null}
            {task.status !== "done" ? <button type="button" className="btn btn-sm" onClick={() => void answer("done")}><Icon name="check" className="ic ic-sm" />Выполнена</button> : null}
            {task.status !== "declined" ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => void answer("declined")}>Отклонить</button> : null}
            {!task.open ? null : <button type="button" className="btn btn-ghost btn-sm" onClick={() => void answer(null)}>Сохранить ответ</button>}
          </div>
        </> : <><span className="field-label">Ответ руководства</span><p className="desk-reply">{task.reply}</p></>}
      </div>
      <div className="desk-feed">
        <span className="field-label">Комментарии</span>
        <ul className="desk-comments-list" id="deskViewComments">
          {comments.length ? comments.map((c) => (
            <li key={c.id} className={`desk-comment ${c.author_id === state.me?.id ? "mine" : ""}`}>
              <span className="desk-comment-head"><b>{c.author_name || "—"}</b><small>{deskStamp(c.created_at)}</small></span>
              <span className="desk-comment-body">{c.body}</span></li>
          )) : <li className="desk-comment-empty">Комментариев пока нет</li>}
        </ul>
        <div className="desk-comment-box" id="deskCommentBox" hidden={!can.comment}>
          <textarea ref={comment} id="deskComment" rows={2} maxLength={1000} aria-label="Комментарий"
                    placeholder={can.finish ? "Комментарий — можно приложить к «Выполнено»" : "Комментарий"} />
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void send()}><Icon name="send" className="ic ic-sm" decorative={false} />Отправить</button>
        </div>
      </div>
      <div className="modal-actions desk-actions" id="deskViewActions">
        {can.delete ? <button type="button" className="btn btn-ghost desk-del" onClick={deleteDeskTask}><Icon name="trash" className="ic ic-sm" />Удалить</button> : null}
        <span className="desk-gap" />
        {can.edit ? <button type="button" className="btn btn-ghost" onClick={editDeskTask}><Icon name="pencil" className="ic ic-sm" />Изменить</button> : null}
        {can.reopen ? <button type="button" className="btn btn-ghost" onClick={() => void reopenDeskTask()}><Icon name="undo" className="ic ic-sm" />Вернуть в работу</button> : null}
        {can.finish ? <button type="button" className="btn" onClick={() => void finish()}><Icon name="check" className="ic ic-sm" />Выполнено</button>
          : <button type="button" className="btn btn-ghost" onClick={closeDeskView}>Закрыть</button>}
      </div>
    </>;
  }
  return (
    <Modal open={open && Boolean(view)} onClose={closeDeskView} id="modalDeskView" className="desk-modal" focus="dialog" labelledBy="deskViewTitle">
      {body}
    </Modal>
  );
}

/* ── Школа → класс → ученик ── */

/** Сменили школу или класс — нижние списки заново. */
function nextLinks(links: DeskLinks, level: "school" | "class" | "student", value: string): DeskLinks {
  const id = value ? Number(value) : null;
  if (level === "school") return { school_id: id, class_id: null, student_id: null };
  if (level === "class") return { ...links, class_id: id, student_id: null };
  return { ...links, student_id: id };
}

function LinkFields({ prefix, state, links, onChange }: {
  prefix: "deskTask" | "deskReq"; state: PanelState; links: DeskLinks; onChange: (links: DeskLinks) => void;
}) {
  const classes = links.school_id ? sortedClasses(state.classes, links.school_id) : [];
  const students = links.class_id ? classStudents(state, links.class_id) : [];
  const value = (id: number | null) => (id === null ? "" : String(id));
  return (
    <div className="desk-links">
      <div className="field"><label htmlFor={`${prefix}School`}>Школа</label>
        <select id={`${prefix}School`} value={value(links.school_id)} onChange={(e) => onChange(nextLinks(links, "school", e.target.value))}>
          <option value="">Не указана</option>
          {state.schools.map((s) => <option key={s.id} value={String(s.id)}>{s.name}</option>)}
        </select></div>
      <div className="field"><label htmlFor={`${prefix}Class`}>Класс</label>
        <select id={`${prefix}Class`} value={value(links.class_id)} disabled={!links.school_id}
                onChange={(e) => onChange(nextLinks(links, "class", e.target.value))}>
          <option value="">{links.school_id ? "Не указан" : "Сначала школа"}</option>
          {classes.map((c) => <option key={c.id} value={String(c.id)}>{c.name}</option>)}
        </select></div>
      <div className="field"><label htmlFor={`${prefix}Student`}>Ученик</label>
        <select id={`${prefix}Student`} value={value(links.student_id)} disabled={!links.class_id}
                onChange={(e) => onChange(nextLinks(links, "student", e.target.value))}>
          <option value="">{links.class_id ? "Не указан" : "Сначала класс"}</option>
          {students.map((s) => <option key={s.id} value={String(s.id)}>{s.name}</option>)}
        </select></div>
    </div>
  );
}

/* ── Новая задача или правка ── */

function TaskForm({ state, edit }: { state: PanelState; edit: DeskTask | null }) {
  const single = edit !== null;
  const [name, setName] = useState(edit?.title || "");
  const [text, setText] = useState(edit?.body || "");
  const [needle, setNeedle] = useState("");
  const [picked, setPicked] = useState<Set<number>>(() => new Set(edit?.assignee_id ? [edit.assignee_id] : []));
  const [day0 = "", time0 = ""] = (edit?.due || "").split("T");
  const [day, setDay] = useState(day0);
  const [time, setTime] = useState(time0 === "23:59" ? "" : time0);
  const [links, setLinks] = useState<DeskLinks>({
    school_id: edit?.school_id ?? null, class_id: edit?.class_id ?? null, student_id: edit?.student_id ?? null,
  });
  const [busy, setBusy] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const pickRef = useRef<HTMLInputElement>(null);
  const dayRef = useRef<HTMLInputElement>(null);

  // Исполнители: поиск по имени; в новой задаче — несколько, в правке — один
  const query = needle.trim().toLowerCase();
  const people = deskTeachers(state.users);
  const shown = people.filter((u) => !query || String(u.name).toLowerCase().includes(query) || picked.has(u.id));
  const toggle = (id: number, on: boolean) => {
    const next = new Set(single ? [] : picked);
    if (on) next.add(id); else next.delete(id);
    setPicked(next);
  };
  const n = picked.size;

  async function save() {
    const title = name.trim();
    if (!title) { toast("Напишите, что нужно сделать", "error"); nameRef.current?.focus(); return; }
    if (!picked.size) { toast("Выберите исполнителя", "error"); pickRef.current?.focus(); return; }
    if (time && !day) { toast("Укажите день срока", "error"); dayRef.current?.focus(); return; }
    const json = { title, body: text.trim(), ...links, due: deskDueValue(day, time) };
    setBusy(true);
    try {
      if (edit === null) {
        const data = await api<{ tasks: unknown[] }>("/api/desk/tasks", { method: "POST", json: { ...json, assignee_ids: [...picked] } });
        const count = data.tasks.length;
        toast(count > 1 ? `Поставлено задач: ${count}` : "Задача поставлена", "success", "check");
      } else {
        await api(`/api/desk/tasks/${edit.id}`, { method: "PATCH", json: { ...json, assignee_id: [...picked][0] } });
        toast("Задача сохранена", "success", "check");
      }
      deskTaskSaved(edit === null);
    } catch (error) {
      toast((error as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  return <>
    <div>
      <div className="modal-title" id="deskTaskTitle">{single ? "Изменить задачу" : "Новая задача"}</div>
      <p className="modal-sub">Исполнитель увидит её в разделе «Задачи», а если привязан Telegram — получит сообщение.</p>
    </div>
    <div className="field">
      <label htmlFor="deskTaskName">Что сделать</label>
      <input type="text" id="deskTaskName" ref={nameRef} maxLength={140} placeholder="Проверить тетради 5-А" autoComplete="off"
             value={name} onChange={(e) => setName(e.target.value)} />
    </div>
    <div className="field">
      <label htmlFor="deskTaskBody">Описание</label>
      <textarea id="deskTaskBody" rows={3} maxLength={2000} placeholder="Подробности — необязательно" value={text} onChange={(e) => setText(e.target.value)} />
    </div>
    <div className="field">
      <label htmlFor="deskPickQuery">Исполнители</label>
      <input type="search" id="deskPickQuery" ref={pickRef} placeholder="Найти учителя" autoComplete="off" value={needle}
             onChange={(e) => setNeedle(e.target.value)} />
      <div className="check-list desk-pick-list" id="deskPickList" role="group" aria-label="Исполнители">
        {shown.length ? shown.map((u) => {
          const schools = Object.entries(u.posts || {}).filter(([, p]) => (p || []).includes("teacher"))
            .map(([id]) => state.schools.find((s) => s.id === Number(id))?.name).filter(Boolean).join(", ");
          return (
            <label key={u.id} className="check desk-pick">
              <input type={single ? "radio" : "checkbox"} name="deskPick" value={u.id} checked={picked.has(u.id)}
                     onChange={(e) => toggle(u.id, e.target.checked)} />
              <span className="desk-pick-name"><b>{u.name}</b>{schools ? <small>{schools}</small> : null}</span>
            </label>
          );
        }) : <p className="field-hint">{people.length ? "Никого не нашли" : "Учителей пока нет — добавьте их в «Сотрудниках»"}</p>}
      </div>
      <p className="field-hint" id="deskPickHint">{single ? "Исполнитель — один. Чтобы поручить ещё кому-то, поставьте новую задачу."
        : n > 1 ? `Выбрано: ${n} — каждому своя задача` : "Можно выбрать нескольких — каждому своя задача"}</p>
    </div>
    <LinkFields prefix="deskTask" state={state} links={links} onChange={setLinks} />
    <div className="desk-due-row">
      <div className="field"><label htmlFor="deskDueDate">Срок: день</label>
        <input type="date" id="deskDueDate" ref={dayRef} value={day} onChange={(e) => setDay(e.target.value)} /></div>
      <div className="field"><label htmlFor="deskDueTime">время</label>
        <input type="time" id="deskDueTime" value={time} onChange={(e) => setTime(e.target.value)} /></div>
    </div>
    <p className="field-hint desk-due-hint">Пусто — без срока. Без времени — до конца дня.</p>
    <div className="modal-actions">
      <button className="btn btn-ghost" onClick={closeDeskTaskModal}>Отмена</button>
      <button className="btn" id="deskTaskSave" disabled={busy} onClick={() => void save()}>{single ? "Сохранить" : "Поставить задачу"}</button>
    </div>
  </>;
}

function DeskTaskModal() {
  const { data: state } = useStateQuery();
  const modal = useDesk((d) => d.taskModal);
  return (
    <Modal open={Boolean(modal && state)} onClose={closeDeskTaskModal} id="modalDeskTask" className="desk-modal" labelledBy="deskTaskTitle">
      {modal && state ? <TaskForm key={modal.seq} state={state} edit={modal.edit} /> : null}
    </Modal>
  );
}

/* ── Просьба руководству центра ── */

function RequestForm({ state, start }: { state: PanelState; start: DeskLinks }) {
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const [links, setLinks] = useState(start);
  const [busy, setBusy] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);

  async function save() {
    const title = name.trim();
    if (!title) { toast("Напишите, о чём просите", "error"); nameRef.current?.focus(); return; }
    setBusy(true);
    try {
      await api("/api/desk/requests", { method: "POST", json: { title, body: text.trim(), ...links } });
      toast("Просьба отправлена руководству центра", "success", "send");
      deskRequestSaved();
    } catch (error) {
      toast((error as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  return <>
    <div>
      <div className="modal-title" id="deskReqTitle">Просьба руководству центра</div>
      <p className="modal-sub">Ответ придёт сюда, в «Мои просьбы», и в Telegram, если он привязан.</p>
    </div>
    <div className="field">
      <label htmlFor="deskReqName">О чём просите</label>
      <input type="text" id="deskReqName" ref={nameRef} maxLength={140} placeholder="Нужны карточки для 5-Б" autoComplete="off"
             value={name} onChange={(e) => setName(e.target.value)} />
    </div>
    <div className="field">
      <label htmlFor="deskReqBody">Подробности</label>
      <textarea id="deskReqBody" rows={3} maxLength={2000} placeholder="Необязательно" value={text} onChange={(e) => setText(e.target.value)} />
    </div>
    <LinkFields prefix="deskReq" state={state} links={links} onChange={setLinks} />
    <div className="modal-actions">
      <button className="btn btn-ghost" onClick={closeDeskRequestModal}>Отмена</button>
      <button className="btn" id="deskReqSave" disabled={busy} onClick={() => void save()}>Отправить</button>
    </div>
  </>;
}

function DeskRequestModal() {
  const { data: state } = useStateQuery();
  const modal = useDesk((d) => d.requestModal);
  return (
    <Modal open={Boolean(modal && state)} onClose={closeDeskRequestModal} id="modalDeskRequest" className="desk-modal" labelledBy="deskReqTitle">
      {modal && state ? <RequestForm key={modal.seq} state={state} start={modal.links} /> : null}
    </Modal>
  );
}

export function DeskModals() {
  return <>
    <DeskView />
    <DeskTaskModal />
    <DeskRequestModal />
  </>;
}
