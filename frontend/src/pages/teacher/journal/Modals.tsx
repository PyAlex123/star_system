/* Окна журнала: «Итог урока», «Выдать приз», «Списать звёзды», «Данные для входа» (QR), «Активность», «Добавить
   классы», «Изменить класс», «Общий урок», «Вставить строки»; меню «⋯» класса. Разметка — static/teacher.html
   (строки 646–714, 903–936, 1082–1098, 1397–1412, 1582–1614, 1627–1664); логика — openFinish, renderGive, openDeduct,
   showQr, renderAccessPassword, openActivity, attendanceFacts, openClassGrid, editClass, renderJointPicker,
   openPaste, openClassMenu из static/js/teacher.js. */
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { assetUrl, BASE } from "../../../shared/api/base";
import { formatDay } from "../../../shared/lib/dates";
import { fmt, plural } from "../../../shared/lib/words";
import { Icon } from "../../../shared/ui/Icon";
import { Modal } from "../../../shared/ui/Modal";
import { toast } from "../../../shared/ui/Toast";
import { WeekBars } from "../../../shared/ui/WeekBars";
import { useStateQuery } from "../data/api";
import type { PanelState, Student } from "../data/types";
import { countMarks, MARKS } from "../lib/attendance";
import { CATEGORY_NAMES, orderAgo } from "../lib/orders";
import { combinedName, dotted, sortedClasses } from "../lib/time";
import { closeMenus, schoolOf, useNav } from "../shell/nav";
import { isKindergarten, scopePerms } from "../shell/roles";
import {
  addPasted, clearClass, createClasses, deductStars, giveFromShowcase, issueOrder, removeClass, resetPassword, resetToken,
  saveClass, saveLogin, submitLesson,
} from "./actions";
import {
  avatarUrl, classKey, finishTitle, GRID_LETTERS, gridButtonText, gridNames, parseLines, usedBank,
} from "./logic";
import { closeModal, journalStudents, jointTitle, lessonDay, openJoint, openModal, useJournal, type ActivityData } from "./store";


/* ── Итог урока ── */

function FinishModal({ state }: { state: PanelState }) {
  const j = useJournal();
  const school = useNav((s) => s.school);
  const [busy, setBusy] = useState(false);
  const open = j.modal?.kind === "finish";
  const list = journalStudents(state, j);
  const given = list.filter((s) => (j.draft[s.id] || 0) > 0);
  const marked = list.filter((s) => j.marks[s.id]);
  const graded = list.filter((s) => j.grades[s.id]);
  const gradeChip = (s: Student) => (j.grades[s.id] ? <span className={`grade-tag g${j.grades[s.id]}`} title="Оценка за урок">{j.grades[s.id]}</span> : null);
  const sum = usedBank(j.draft, list);
  const day = lessonDay();
  const cls = state.classes.find((c) => c.id === j.classId);
  const title = j.joint ? jointTitle(state, j.joint) : cls?.name || "";
  const withStars = scopePerms(state, school).rewards;
  const counts = countMarks(j.marks, list.map((s) => s.id));
  const where = (s: Student) => (j.joint ? <span className="muted">{`· ${state.classes.find((c) => c.id === s.class_id)?.name || ""}`}</span> : null);
  const zero = list.length - given.length;
  async function confirm() {
    setBusy(true);
    try {
      await submitLesson();
    } catch (error) {
      toast((error as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open={open} onClose={closeModal} id="modalFinish" className="finish" labelledBy="finishTitle">
      <div className="finish-head">
        <div className="caps" id="finishCaps">{`Итог урока · ${dotted(day)} · ${title}`}</div>
        <div className="modal-title" id="finishTitle">
          {finishTitle({ title, day, withStars, sum, givenCount: given.length, counts, marked: marked.length, graded: graded.length })}</div>
      </div>
      <div className="finish-list" id="finishList">
        {given.map((s) => (
          <div className="finish-row" key={s.id}>
            <img src={avatarUrl(s)} alt="" />
            <span className="n">{`${s.name}${j.joint ? " " : ""}`}{where(s)}</span>
            {gradeChip(s)}
            <span className="v">{`+${j.draft[s.id]} ★`}</span>
            <span className="ft">{`${s.total_stars} → `}<b>{(s.total_stars || 0) + j.draft[s.id]}</b></span>
          </div>
        ))}
        {graded.filter((s) => !(j.draft[s.id] > 0)).map((s) => (
          <div className="finish-row grade-only" key={`g${s.id}`}>
            <img src={avatarUrl(s)} alt="" />
            <span className="n">{`${s.name}${j.joint ? " " : ""}`}{where(s)}</span>
            {gradeChip(s)}
            {j.marks[s.id] ? <span className={`att-tag ${j.marks[s.id]}`}>{MARKS[j.marks[s.id]].title.toLowerCase()}</span> : null}
          </div>
        ))}
        {marked.filter((s) => !(j.draft[s.id] > 0) && !j.grades[s.id]).map((s) => (
          <div className="finish-row mark" key={s.id}>
            <img src={avatarUrl(s)} alt="" />
            <span className="n">{`${s.name}${j.joint ? " " : ""}`}{where(s)}</span>
            <span className={`att-tag ${j.marks[s.id]}`}>{MARKS[j.marks[s.id]].title.toLowerCase()}</span>
          </div>
        ))}
      </div>
      <div className="finish-note">
        <Icon name="info" decorative={false} />
        <span id="finishNote">{(sum && zero ? `Остальным ${zero} — без звёзд за этот урок. ` : "")
          + "Урок сохранится во вкладке «Уроки» — там можно поправить посещаемость и оценки" + (sum ? " и отменить ошибку." : ".")}</span>
      </div>
      <div className="modal-actions finish-actions">
        <button className="btn btn-ghost" onClick={closeModal}>Отмена</button>
        <button className="btn" id="finishConfirm" onClick={() => void confirm()} disabled={busy}>
          {sum ? `Начислить ${sum} ★` : withStars ? "Отметить урок проведённым" : "Урок проведён"}</button>
      </div>
    </Modal>
  );
}

/* ── Выдать приз ── */

function GiveModal({ state }: { state: PanelState }) {
  const modal = useJournal((s) => s.modal);
  const id = modal?.kind === "give" ? modal.id : null;
  const [prizeId, setPrizeId] = useState<number | null>(null);
  useEffect(() => { setPrizeId(null); }, [id]);
  const student = state.students.find((s) => s.id === id);
  const bal = student?.total_stars || 0;
  const schoolId = state.classes.find((c) => c.id === student?.class_id)?.school_id;
  const prizes = (state.prizes || []).filter((p) => (!p.school_id || p.school_id === schoolId) && p.active !== false)
    .slice().sort((a, b) => a.cost - b.cost);
  // Купил сам и ждёт приза — сначала выдать купленное, чтобы не списать звёзды второй раз
  const bought = (state.orders || []).filter((o) => o.student_id === id && o.status === "waiting");
  const prize = prizes.find((p) => p.id === prizeId);
  return (
    <Modal open={Boolean(student)} onClose={closeModal} id="modalGive" className="give" role="dialog" label="Выдать приз">
      {student ? <>
        <div className="give-head">
          <img id="giveAvatar" src={avatarUrl(student)} alt="" />
          <div className="give-who">
            <div className="caps">Выдать приз</div>
            <div className="give-name" id="giveName">{student.name}</div>
          </div>
          <span className="pill-star big"><Icon name="star" decorative={false} /><b id="giveBal">{fmt(bal)}</b></span>
        </div>
        <div className="give-bought" id="giveBought" hidden={!bought.length}>
          {bought.length ? <>
            <span className="caps">Купил сам — звёзды уже списаны</span>
            {bought.map((o) => (
              <div className="give-item bought" key={o.id}>
                {o.prize_image ? <img src={assetUrl(o.prize_image)} alt="" loading="lazy" /> : <img alt="" />}
                <span className="gx"><span className="gn">{o.prize_name}</span><span className="gs">{orderAgo(o.created_at)}</span></span>
                <span className="gp">{`${o.cost} ★`}</span>
                <button className="btn btn-sm" onClick={() => void issueOrder(o.id)}><Icon name="check" className="ic ic-sm" />Выдан</button>
              </div>
            ))}
          </> : null}
        </div>
        <div className="give-list" role="radiogroup" aria-label="Приз" id="giveList">
          {prizes.length ? prizes.map((p) => {
            const ok = bal >= p.cost;
            const sel = prizeId === p.id;
            const sub = !ok ? `не хватает ${p.cost - bal} ★` : sel ? `останется ${bal - p.cost} ★` : CATEGORY_NAMES[p.category || ""] || "";
            return (
              <button key={p.id} type="button" className="give-item" role="radio" aria-checked={sel} aria-disabled={!ok}
                      onClick={ok ? () => setPrizeId(p.id) : undefined}>
                <span className="radio" />
                {p.image ? <img src={assetUrl(p.image)} alt="" loading="lazy" /> : <img alt="" />}
                <span className="gx"><span className="gn">{p.name}</span><span className="gs">{sub}</span></span>
                <span className="gp">{`${p.cost} ★`}</span>
              </button>
            );
          }) : <div className="empty">Призов на витрине пока нет.</div>}
        </div>
        <div className="give-sum">
          <span className="muted">Баланс</span>
          <span className="give-num" id="giveFrom">{`${fmt(bal)} ★`}</span>
          <Icon name="arrow-right" className="ic ic-sm muted" decorative={false} />
          <span className="give-num accent" id="giveTo">{`${fmt(prize ? bal - prize.cost : bal)} ★`}</span>
          <span className="grow" />
          <span className="muted">запишется в историю ученика</span>
        </div>
        <div className="modal-actions give-actions">
          <button className="btn btn-link btn-md" onClick={() => openModal({ kind: "deduct", id: student.id })}>Списать вручную…</button>
          <span className="grow" />
          <button className="btn btn-ghost" onClick={closeModal}>Отмена</button>
          <button className="btn" id="giveConfirm" onClick={() => prize && void giveFromShowcase(student.id, prize.id)} disabled={!prize}>
            <Icon name="gift" decorative={false} /><span id="giveBtnText">{prize ? `Выдать и списать ${prize.cost} ★` : "Выберите приз"}</span>
          </button>
        </div>
      </> : null}
    </Modal>
  );
}

/* ── Списать звёзды ── */

function DeductModal({ state }: { state: PanelState }) {
  const modal = useJournal((s) => s.modal);
  const student = state.students.find((s) => modal?.kind === "deduct" && s.id === modal.id);
  const amount = useRef<HTMLInputElement>(null);
  const reason = useRef<HTMLInputElement>(null);
  const total = student?.total_stars || 0;
  return (
    <Modal open={Boolean(student)} onClose={closeModal} id="modalDeduct" style={{ maxWidth: 440 }} role={null}>
      <div>
        <div className="modal-title">Списать звёзды</div>
        <p className="modal-sub"><span id="deductName">{student?.name}</span>{" · на балансе "}<b id="deductMax">{fmt(total)}</b>{" ★"}</p>
      </div>
      <div className="field">
        <label htmlFor="deductAmount">Сколько звёзд</label>
        <input type="number" id="deductAmount" min="1" defaultValue={String(Math.min(5, total) || 1)} inputMode="numeric" ref={amount} />
      </div>
      <div className="field">
        <label htmlFor="deductReason">Причина</label>
        <input type="text" id="deductReason" placeholder="Например: обмен на наклейку" ref={reason} />
      </div>
      <div className="modal-actions">
        <button className="btn btn-ghost" onClick={closeModal}>Отмена</button>
        <button className="btn" onClick={() => student && void deductStars(student.id, parseInt(amount.current!.value) || 0, reason.current!.value.trim())}>Списать</button>
      </div>
    </Modal>
  );
}

/* ── Данные для входа (QR) ── */

function QrModal({ state }: { state: PanelState }) {
  const modal = useJournal((s) => s.modal);
  const id = modal?.kind === "qr" ? modal.id : null;
  const student = state.students.find((s) => s.id === id);
  const schoolId = useNav((s) => s.school);
  const login = useRef<HTMLInputElement>(null);
  const [stamp] = useState(() => Date.now());
  const bot = state.telegram_login !== false;
  return (
    <Modal open={Boolean(student)} onClose={closeModal} id="modalQr" style={{ maxWidth: 460 }} role={null}>
      {student ? <>
        <div>
          <div className="modal-title" id="qrName">{student.name}</div>
          <p className="modal-sub" id="qrSub">{`${schoolOf(state, schoolId)?.name || ""} · ${state.classes.find((c) => c.id === student.class_id)?.name || "—"}`}</p>
        </div>
        <div className="access-qr">
          <img id="qrImage" alt="QR-код для входа" src={`${BASE}/api/students/${student.id}/qr.png?size=10&t=${stamp}`} />
          <div className="access-qr-note">
            <span className="caps" id="qrWayTitle">{bot ? "Через Telegram" : "QR — вход на сайте"}</span>
            <span id="qrWayText">{bot ? "Навести камеру на QR-код или отправить боту код" : "Камера откроет страницу входа с логином — останется ввести пароль"}</span>
            <span className="code-chip" id="qrCode" hidden={!bot}>{student.token || "—"}</span>
          </div>
        </div>
        <div className="caps" id="qrSiteTitle">{bot ? "Без Telegram — через сайт" : "Вход на сайте"}</div>
        <div className="access-grid">
          <span className="muted">Адрес</span><span className="mono" id="accessSite">{`${window.location.host}${BASE}/enter`}</span>
          <span className="muted">Логин</span>
          <span className="access-edit">
            <input type="text" id="accessLogin" className="input-sm input-mono" autoCapitalize="off" spellCheck={false} aria-label="Логин"
                   defaultValue={student.login || ""} ref={login} />
            <button className="btn btn-ghost btn-sm" onClick={async () => {
              const value = login.current!.value.trim().toLowerCase();
              if (await saveLogin(student.id, value)) login.current!.value = value;
            }}>Сохранить</button>
          </span>
          <span className="muted">Пароль</span>
          <span className="access-edit">
            <span className={`mono access-password${student.password_shown ? "" : " hidden-pass"}`} id="accessPassword">
              {student.password_shown || "ученик сменил пароль сам"}</span>
            <button className="btn btn-ghost btn-sm" onClick={() => void resetPassword(student.id)}>Новый пароль</button>
          </span>
        </div>
        <p className="field-hint" id="accessNote">{student.password_shown ? "Этот пароль напечатан на карточке ученика."
          : "Посмотреть его нельзя — пароль знает только ребёнок. Забыл? Выдайте новый."}</p>
        <div className="modal-actions">
          <button className="btn btn-link btn-md" onClick={() => { closeModal(); resetToken(student.id); }}>
            <Icon name="refresh" className="ic ic-sm" decorative={false} />Новый код карточки
          </button>
          <span className="grow" />
          <button className="btn" onClick={closeModal}>Закрыть</button>
        </div>
      </> : null}
    </Modal>
  );
}

/* ── Активность ученика ── */

const shortDay = (iso: string | null | undefined) => (iso ? formatDay(iso, { year: false }) : "—");

function ActivityModal() {
  const modal = useJournal((s) => s.modal);
  const data: ActivityData | null = modal?.kind === "activity" ? modal.data : null;
  const a = data?.activity;
  const s = data?.student;
  const line = (v: { lessons: number; rate: number | null; missed: number }) => (v.lessons ? `${v.rate}% · пропусков ${v.missed}` : "уроков не было");
  return (
    <Modal open={Boolean(data)} onClose={closeModal} id="modalActivity" style={{ maxWidth: 560 }} labelledBy="activityName">
      {data && a && s ? <>
        <div className="act-head">
          <img id="activityAvatar" alt="" src={avatarUrl(s as unknown as Student)} />
          <div>
            <div className="caps">Активность</div>
            <div className="modal-title" id="activityName">{s.name}</div>
            <div className="modal-sub" id="activitySub">{`${s.class_name} · на балансе ${fmt(s.total_stars)} ★ · заработано за всё время ${fmt(a.earned)} ★`}</div>
          </div>
        </div>
        <div id="activityBody">
          <div className="tiles">
            <div className="tile"><span>За неделю</span><b>{`${fmt(a.week)} ★`}</b></div>
            <div className="tile"><span>За 30 дней</span><b>{`${fmt(a.month)} ★`}</b></div>
            <div className="tile"><span>Серия уроков</span><b>{a.streak}</b></div>
            <div className="tile"><span>Призов</span><b>{a.prizes}</b></div>
          </div>
          <h3 className="caps act-caps">Звёзды по неделям</h3>
          <WeekBars weeks={a.weeks} />
          <div className="act-facts">
            <div><span>Уроки со звёздами за 30 дней</span><b>{a.lessons_30 ? `${a.lessons_30_with_stars} из ${a.lessons_30}` : "уроков не было"}</b></div>
            <div><span>Последняя звезда</span><b>{shortDay(a.last_star)}</b></div>
            <div><span>Без звёзд подряд</span><b className={a.idle ? "warn" : ""}>{`${a.idle_lessons} ${plural(a.idle_lessons, "урок", "урока", "уроков")}`}</b></div>
            <div><span>Заходил в кабинет</span><b>{a.last_seen ? shortDay(a.last_seen) : "ещё не заходил"}</b></div>
            {data.attendance ? <>
              <div><span>Посещаемость за 30 дней</span><b>{line(data.attendance.month)}</b></div>
              <div><span>Посещаемость за всё время</span><b>{line(data.attendance.all)}</b></div>
            </> : null}
          </div>
        </div>
        <div className="modal-actions">
          <button className="btn" onClick={closeModal}>Закрыть</button>
        </div>
      </> : null}
    </Modal>
  );
}

/* ── Добавить классы ── */

function ClassesModal({ state }: { state: PanelState }) {
  const modal = useJournal((s) => s.modal);
  const open = modal?.kind === "classes";
  const last = useRef<number | null>(null);          // школа окна — и пока оно закрывается
  if (open) last.current = modal.school;
  const schoolId = last.current;
  const school = schoolOf(state, schoolId);
  const garden = isKindergarten(school);
  const [picked, setPicked] = useState<string[]>([]);
  const [other, setOther] = useState("");
  useEffect(() => { if (open) { setPicked([]); setOther(""); } }, [open]);
  const existing = new Set(sortedClasses(state.classes, schoolId).map((c) => classKey(c.name)));
  const names = gridNames(picked, other);
  const cells = [<span key="corner" />, ...GRID_LETTERS.map((l) => <span key={l} className="grid-head">{l}</span>)];
  for (let grade = 1; grade <= 11; grade++) {
    cells.push(<span key={`g${grade}`} className="grid-head">{grade}</span>);
    for (const letter of GRID_LETTERS) {
      const name = `${grade}-${letter}`;
      const has = existing.has(classKey(name));
      const on = picked.includes(name);
      cells.push(
        <button key={name} type="button" className={`grid-cell ${has ? "exists" : ""}${on ? " picked" : ""}`} disabled={has} data-name={name}
                onClick={() => setPicked(on ? picked.filter((n) => n !== name) : [...picked, name])} title={has ? "Уже есть" : name}>{name}</button>,
      );
    }
  }
  return (
    <Modal open={open && Boolean(school)} onClose={closeModal} id="modalClasses" style={{ maxWidth: 460 }} role={null}>
      <div>
        <div className="modal-title" id="classGridTitle">{garden ? "Добавить группы" : "Добавить классы"}</div>
        <p className="modal-sub" id="classGridSub">{garden
          ? <>{"Названия групп детского сада "}<b id="classGridSchool">{school?.name || "—"}</b>{" — через запятую."}</>
          : <>{"Отметьте нужные. Серые уже есть в школе "}<b id="classGridSchool">{school?.name || "—"}</b>{"."}</>}</p>
      </div>
      <div className="class-grid" id="classGrid" hidden={garden}>{cells}</div>
      <div className="field">
        <label htmlFor="classOther" id="classOtherLabel">{garden ? "Названия групп" : "Другие названия"}</label>
        <input type="text" id="classOther" placeholder={garden ? "Младшая, Средняя, Старшая, Подготовительная" : "Робототехника, 10-Ф1 — через запятую"}
               value={other} onChange={(e) => setOther(e.target.value)} />
      </div>
      <div className="modal-actions">
        <button className="btn btn-ghost" onClick={closeModal}>Отмена</button>
        <button className="btn" id="classGridSubmit" onClick={() => void createClasses(names, school!.id)} disabled={!names.length}>{gridButtonText(names.length, garden)}</button>
      </div>
    </Modal>
  );
}

/* ── Изменить класс ── */

function ClassModal({ state }: { state: PanelState }) {
  const open = useJournal((s) => s.modal?.kind === "class");
  const classId = useJournal((s) => s.classId);
  const cls = state.classes.find((c) => c.id === classId);
  const name = useRef<HTMLInputElement>(null);
  const room = useRef<HTMLInputElement>(null);
  const head = useRef<HTMLInputElement>(null);
  const phone = useRef<HTMLInputElement>(null);
  const kg = useRef<HTMLInputElement>(null);
  const save = () => void saveClass({
    name: name.current!.value.trim(), room: room.current!.value.trim(), head_name: head.current!.value.trim(),
    head_phone: phone.current!.value.trim(), kindergarten: kg.current!.checked,
  });
  const enter = (e: React.KeyboardEvent) => { if (e.key === "Enter") save(); };
  return (
    <Modal open={open && Boolean(cls)} onClose={closeModal} id="modalClass" style={{ maxWidth: 460 }} labelledBy="classModalTitle">
      {cls ? <>
        <div>
          <div className="modal-title" id="classModalTitle">Изменить класс</div>
          <p className="modal-sub">Звёзды и ученики останутся на месте.</p>
        </div>
        <div className="field">
          <label htmlFor="classNameInput">Название класса</label>
          <input type="text" id="classNameInput" placeholder="5-А" maxLength={120} defaultValue={cls.name} ref={name} onKeyDown={enter} />
        </div>
        <div className="field">
          <label htmlFor="classRoomInput">Кабинет</label>
          <input type="text" id="classRoomInput" placeholder="12" maxLength={20} defaultValue={cls.room || ""} ref={room} onKeyDown={enter} />
          <p className="field-hint">Если у занятия в расписании свой кабинет не указан, в плитках покажем этот.</p>
        </div>
        <div className="field">
          <label htmlFor="classHeadInput">Классный руководитель</label>
          <input type="text" id="classHeadInput" placeholder="Иванова Анна Петровна" maxLength={80} defaultValue={cls.head_name || ""} ref={head} onKeyDown={enter} />
        </div>
        <div className="field">
          <label htmlFor="classHeadPhone">Телефон классного руководителя</label>
          <input type="tel" id="classHeadPhone" placeholder="+998 90 123-45-67" maxLength={30} autoComplete="off" defaultValue={cls.head_phone || ""} ref={phone} onKeyDown={enter} />
          <p className="field-hint">Учитель школы — для связи. В систему он не входит.</p>
        </div>
        {/* В детском саду все группы садовские — галочка не нужна */}
        <label className="check ck-setting" id="classKgField" hidden={isKindergarten(schoolOf(state, cls.school_id))}>
          <input type="checkbox" id="classKgInput" defaultChecked={Boolean(cls.kindergarten)} ref={kg} />
          <span><b>Группа детского сада</b>
            <small>Нулевка или садовская группа в школе: школьные каникулы её уроки не снимают.</small></span></label>
        <div className="modal-actions">
          <button className="btn btn-ghost" onClick={closeModal}>Отмена</button>
          <button className="btn" onClick={save}>Сохранить</button>
        </div>
      </> : null}
    </Modal>
  );
}

/* ── Общий урок ── */

function JointModal({ state }: { state: PanelState }) {
  const open = useJournal((s) => s.modal?.kind === "joint");
  const schoolId = useNav((s) => s.school);
  const classes = sortedClasses(state.classes, schoolId);
  const [pick, setPick] = useState<number[]>([]);
  useEffect(() => {
    if (open) { const j = useJournal.getState(); setPick(j.joint || [j.classId].filter((x): x is number => Boolean(x))); }
  }, [open]);
  const picked = classes.filter((c) => pick.includes(c.id)).map((c) => c.name);
  const toggle = (id: number) => {
    setPick(pick.includes(id) ? pick.filter((x) => x !== id) : [...pick, id]);
    setTimeout(() => document.querySelector<HTMLElement>(`#jointList [data-class="${id}"]`)?.focus(), 0);
  };
  return (
    <Modal open={open} onClose={closeModal} id="modalJoint" style={{ maxWidth: 480 }} labelledBy="jointTitle">
      <div>
        <div className="modal-title" id="jointTitle">Общий урок</div>
        <p className="modal-sub">Отметьте классы, которые занимаются вместе. В журнале будут ученики всех этих классов, а банк звёзд — один на урок.</p>
      </div>
      <div className="cp-classes joint-list" id="jointList" role="group" aria-label="Классы урока">
        {classes.map((c) => (
          <button key={c.id} type="button" role="checkbox" aria-checked={pick.includes(c.id)} data-class={c.id} title={c.name}
                  onClick={() => toggle(c.id)}>{c.name}</button>
        ))}
      </div>
      <p className="cp-hint" id="jointHint">{picked.length > 1 ? <>{"Вместе: "}<b>{combinedName(picked)}</b></> : "Отметьте хотя бы два класса."}</p>
      <div className="modal-actions">
        <button className="btn btn-ghost" onClick={closeModal}>Отмена</button>
        <button className="btn" id="jointOpen" disabled={picked.length < 2} onClick={() => {
          if (pick.length < 2) return;
          closeModal();
          openJoint(pick);
        }}>
          <Icon name="users" className="ic ic-sm" decorative={false} />Открыть общий журнал</button>
      </div>
    </Modal>
  );
}

/* ── Вставить строки ── */

function PasteModal({ state }: { state: PanelState }) {
  const open = useJournal((s) => s.modal?.kind === "paste");
  const schoolId = useNav((s) => s.school);
  const classId = useJournal((s) => s.classId);
  const area = useRef<HTMLTextAreaElement>(null);
  return (
    <Modal open={open} onClose={closeModal} id="modalPaste" style={{ maxWidth: 560 }} role={null}>
      <div>
        <div className="modal-title">Вставить строки из таблицы</div>
        <p className="modal-sub">
          {"Скопируйте строки из таблицы и вставьте сюда: "}<code>Класс | ФИО</code>
          {" или просто "}<code>ФИО</code>{". Ученики добавятся в школу "}<b id="pasteSchoolName">{schoolOf(state, schoolId)?.name || "—"}</b>
          {" и начнут с 0\u00a0★ — звёзды из таблицы не переносятся."}
        </p>
      </div>
      <textarea id="pasteArea" rows={9} placeholder={"5-А\tИванов Иван\n5-А\tПетрова Анна"} ref={area} />
      <div className="modal-actions">
        <button className="btn btn-ghost" onClick={closeModal}>Отмена</button>
        <button className="btn" onClick={() => void addPasted(parseLines(area.current!.value,
          state.classes.find((c) => c.id === classId)?.name || "5-А", schoolId))}>Добавить в журнал</button>
      </div>
    </Modal>
  );
}

/* ── Меню «⋯» класса ── */

export function ClassMenu({ state }: { state: PanelState }) {
  const pos = useJournal((s) => s.classMenu);
  const schoolId = useNav((s) => s.school);
  if (!pos) return null;
  const jointPicker = () => {
    closeMenus();
    if (sortedClasses(state.classes, schoolId).length < 2) { toast("В школе пока один класс", "error"); return; }
    openModal({ kind: "joint" });
  };
  const edit = () => {
    closeMenus();
    if (!state.classes.some((c) => c.id === useJournal.getState().classId)) { toast("Сначала выберите класс", "error"); return; }
    openModal({ kind: "class" });
  };
  return createPortal(
    <div id="classMenu" className="menu class-menu shown" role="menu" style={{ left: `${pos.left}px`, top: `${pos.top}px`, display: "block" }}>
      <button role="menuitem" onClick={jointPicker}><Icon name="users" className="ic ic-sm" />Провести вместе с…</button>
      <button role="menuitem" onClick={edit}><Icon name="pencil" className="ic ic-sm" />Изменить класс…</button>
      <button role="menuitem" className="danger" onClick={() => { closeMenus(); clearClass(); }}><Icon name="users" className="ic ic-sm" />Удалить всех учеников…</button>
      <button role="menuitem" className="danger" onClick={() => { closeMenus(); removeClass(); }}><Icon name="trash" className="ic ic-sm" />Удалить класс…</button>
    </div>,
    document.body,
  );
}

export function JournalModals() {
  const { data: state } = useStateQuery();
  if (!state) return null;
  return <>
    <FinishModal state={state} />
    <GiveModal state={state} />
    <DeductModal state={state} />
    <ActivityModal />
    <ClassesModal state={state} />
    <ClassModal state={state} />
    <PasteModal state={state} />
    <JointModal state={state} />
    <QrModal state={state} />
    <ClassMenu state={state} />
  </>;
}
