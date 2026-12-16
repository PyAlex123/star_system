/* Журнал класса или общего урока: полоска уроков дня по расписанию, лист учеников, «Добавить ученика», «Итог урока».
   Лист — в двух режимах (решение владельца 05.12.2026, docs/design/UX-AUDIT-2026-12-05.md): «Урок» — посещение, звёзды
   и баланс; «Ученики и входы» — коды входа, QR, выдача призов. Разметка строки одна, лишнее прячет CSS (.mode-lesson,
   .mode-roster); на телефоне режим один — урок.
   Заменяет renderTable, renderLessonBar, renderTodayStrip (static/js/teacher.js 1050–1127, 1368–1383;
   static/js/schedule.js 271–295) и разметку static/teacher.html (строки 263–310). */
import { useRef, type ReactNode } from "react";
import { plural, quoted } from "../../../shared/lib/words";
import { useTheme } from "../../../shared/theme/useTheme";
import { Icon } from "../../../shared/ui/Icon";
import type { PanelState } from "../data/types";
import { countMarks, marksText } from "../lib/attendance";
import { gradeAverage, gradeText } from "../lib/grades";
import { entriesName, lessonHeld, schoolSchedule, todayLessons } from "../lib/schedule";
import { dotted, entryShownOn, isoWeekday, lessonRoom } from "../lib/time";
import { schoolOf, useNav } from "../shell/nav";
import { isAdmin, scopePerms } from "../shell/roles";
import { TagChip } from "./bits";
import { addStudent, openCards } from "./actions";
import { bankLeft, classGotOn, idleSet, kids, MAX_STUDENT_STARS, PANEL_THEMES, usedBank } from "./logic";
import { RosterRow, StudentRow } from "./Rows";
import {
  classStudents, journalClassIds, journalStudents, jointTitle, lessonDay, openJoint, openModal, resetLesson, selectClass,
  setJournalMode, togglePasswords, useJournal,
} from "./store";

function TodayStrip({ state, canEdit }: { state: PanelState; canEdit: boolean }) {
  const schoolId = useNav((s) => s.school);
  const j = useJournal();
  const day = lessonDay();
  const entries = schoolSchedule(state, schoolId).filter((e) => e.weekday === isoWeekday(day) && entryShownOn(e, day));
  const hidden = !entries.length || !canEdit;
  return (
    <div className="today-strip" id="todayStrip" hidden={hidden}>
      {hidden ? null : <>
        <span className="caps">{`По расписанию на ${dotted(day)}`}</span>
        {todayLessons(state, schoolId, entries).map((group, i) => {
          const ids = group.map((e) => e.class_id);
          const done = ids.every((id) => lessonHeld(state, id, day));
          const room = lessonRoom(group, state.classes);
          const together = ids.length > 1;
          const on = j.view === "class" && (together ? j.joint?.join() === ids.join() : !j.joint && ids[0] === j.classId);
          const names = group.map((e) => state.classes.find((c) => c.id === e.class_id)?.name || "").join(", ");
          return (
            <button key={i} className={`ts-chip ${on ? "on" : ""} ${done ? "done" : ""}`} onClick={() => (together ? openJoint(ids) : selectClass(ids[0]))}
                    title={done ? "Урок проведён" : together ? `Открыть общий журнал: ${names}` : "Открыть журнал класса"}>
              <span className="ts-time">{group[0].start}</span>{together ? <Icon name="users" className="ic ic-xs" /> : null}<b>{entriesName(state, group)}</b>
              <TagChip state={state} id={group[0].tag} />
              {room ? <span className="ts-room">{`каб. ${room}`}</span> : null}
              {done ? <Icon name="check" className="ic ic-xs" /> : null}</button>
          );
        })}
      </>}
    </div>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <div id="tableHost"><div className="empty">{children}</div></div>;
}

function Table({ state, rewards }: { state: PanelState; rewards: boolean }) {
  const j = useJournal();
  const theme = useTheme();
  const schoolId = useNav((s) => s.school);
  const school = schoolOf(state, schoolId);
  const cls = state.classes.find((c) => c.id === j.classId);
  if (!school) {
    return <Empty><Icon name="school" className="ic ic-xl" />{isAdmin(state.me)
      ? <><b>Школ пока нет</b>Добавьте первую в меню «Школа».</>
      : <><b>Вам пока не открыта ни одна школа</b>Обратитесь к администратору.</>}</Empty>;
  }
  if (!cls) {
    return <Empty><Icon name="users" className="ic ic-xl" /><b>{`В школе ${quoted(school.name)} пока нет классов`}</b>
      <button className="btn btn-md" onClick={() => openModal({ kind: "classes", school: school.id })}><Icon name="plus" className="ic ic-sm" />Добавить классы</button></Empty>;
  }
  const list = journalStudents(state, j);
  if (!list.length) {
    return <Empty><Icon name="users" className="ic ic-xl" />{j.joint
      ? <><b>{`В классах ${jointTitle(state, j.joint)} пока нет учеников`}</b>Добавьте их на вкладке каждого класса.</>
      : <><b>{`В классе ${cls.name} пока нет учеников`}</b>Добавьте их ниже, загрузите шаблон Excel или вставьте строки из таблицы.</>}</Empty>;
  }
  const day = lessonDay();
  const title = j.joint ? jointTitle(state, j.joint) : cls.name;
  const left = bankLeft(classGotOn(state.lessons, journalClassIds(j), day), usedBank(j.draft, list));
  const idle = new Map(journalClassIds(j).map((id) => [id, idleSet(state.lessons, state.students, id)]));
  const botLogin = state.telegram_login !== false;
  // Общий урок: перед учениками каждого класса — строка-заголовок; номера сквозные (↑/↓ и Enter — через границу классов)
  let index = 0;
  const row = (s: (typeof list)[number]) => {
    const i = index++;
    return rewards
      ? <StudentRow key={s.id} student={s} index={i} day={day} bankLeftNow={left} idle={idle.get(s.class_id)?.has(s.id) || false} botLogin={botLogin} />
      : <RosterRow key={s.id} student={s} index={i} />;
  };
  const rows = j.joint
    ? j.joint.flatMap((id) => {
      const kidsOf = classStudents(state, id);
      return [
        <div key={`g${id}`} className="jt-group" role="row"><span role="rowheader"><Icon name="users" className="ic ic-sm" /><b>{state.classes.find((c) => c.id === id)?.name || ""}</b>
          <span className="jt-group-n">{`${kidsOf.length} ${kids(kidsOf.length)}`}</span></span></div>,
        ...kidsOf.map(row),
      ];
    })
    : list.map(row);
  if (!rewards) {
    return (
      <div id="tableHost">
        <div className="jt roster" role="table" aria-label={`Ученики ${title}`}>
          <div className="jt-head" role="row">
            <span role="columnheader">№</span><span role="columnheader">Ученик</span>
            <span role="columnheader" title="Н — не был, О — опоздал, У — уважительная причина">Посещение</span>
            <span role="columnheader" title="Оценка за урок, 1–5. Повторное нажатие снимает">Оценка</span>
            <span role="columnheader" className="right">Действия</span>
          </div>
          {rows}
        </div>
      </div>
    );
  }
  return (
    <div id="tableHost">
      <div className={`jt mode-${j.mode} ${PANEL_THEMES.includes(theme) ? "has-panel" : ""}`} role="table" aria-label={`Журнал ${title}`}>
        <div className="jt-head" role="row">
          <span role="columnheader">№</span><span role="columnheader">Ученик</span>
          <span role="columnheader" className="col-lesson" title="Н — не был, О — опоздал, У — уважительная причина. По умолчанию ученик был">Посещение</span>
          <span role="columnheader" className="col-lesson" title="Бледные звёзды уже начислены за эту дату">{`Звёзды за урок · до ${MAX_STUDENT_STARS}`}</span>
          <span role="columnheader" className="col-lesson" title="Оценка за урок, 1–5. Повторное нажатие снимает. Звёзд не даёт">Оценка</span>
          <span role="columnheader">Баланс</span><span role="columnheader" className="not-clear col-login">Вход</span>
          <span role="columnheader" className="right col-act">Действия</span>
        </div>
        {rows}
      </div>
    </div>
  );
}

/** Новый ученик — только имя: звёзды он зарабатывает с первого урока (стартового баланса нет, решение 09.12.2026). */
function AddRow({ hidden }: { hidden: boolean }) {
  const name = useRef<HTMLInputElement>(null);
  async function add() {
    const ok = await addStudent(name.current!.value.trim());
    if (ok) {
      name.current!.value = "";
      name.current!.focus();
    }
  }
  return (
    <div className="add-row" id="addRow" hidden={hidden}>
      <span className="add-ring"><Icon name="plus" className="ic ic-sm" decorative={false} /></span>
      <input type="text" id="newStudentName" className="input-sm" placeholder="Фамилия и имя нового ученика" aria-label="Фамилия и имя"
             ref={name} onKeyDown={(e) => { if (e.key === "Enter") void add(); }} />
      <button className="btn btn-outline btn-md" onClick={() => void add()}>Добавить ученика</button>
    </div>
  );
}

function LessonBar({ state, rewards }: { state: PanelState; rewards: boolean }) {
  const j = useJournal();
  const list = journalStudents(state, j);
  const sum = usedBank(j.draft, list);
  const count = list.filter((s) => (j.draft[s.id] || 0) > 0).length;
  const marks = marksText(countMarks(j.marks, list.map((s) => s.id)));
  const graded = list.map((s) => j.grades[s.id]).filter(Boolean);
  const gradesText = graded.length ? `${graded.length} ${plural(graded.length, "оценка", "оценки", "оценок")}, средняя ${gradeText(gradeAverage(graded))}` : "";
  const starsText = sum ? `${count} ${kids(count)} из ${list.length}` : rewards ? "пока никому не поставлено" : "";
  return (
    <div className="lesson-bar" id="lessonBar" hidden={!journalClassIds(j).length || !list.length}>
      <div className="lesson-bar-in">
        <span className="caps">Итог урока</span>
        <span className="lesson-sum rewards-only"><span id="sumStars">{sum}</span><Icon name="star" className="ic ic-lg ic-star" decorative={false} /></span>
        <span className="lesson-who" id="sumText">{[starsText, marks || (rewards ? "" : "все на месте"), gradesText].filter(Boolean).join(" · ")}</span>
        <span className="grow" />
        <button className="btn btn-quiet" id="resetLessonBtn" onClick={resetLesson} hidden={!sum && !marks && !graded.length}>Сбросить</button>
        <button className="btn finish-btn" id="finishBtn" onClick={() => list.length && openModal({ kind: "finish" })}>
          <Icon name="check" decorative={false} /><span id="finishLabel">{sum ? "Завершить урок и начислить" : rewards ? "Отметить урок проведённым" : "Урок проведён"}</span>
        </button>
      </div>
    </div>
  );
}

export function JournalClass({ state, hidden }: { state: PanelState; hidden: boolean }) {
  const j = useJournal();
  const schoolId = useNav((s) => s.school);
  const perms = scopePerms(state, schoolId);
  const cls = state.classes.find((c) => c.id === j.classId);
  return (
    <div id="journalClass" hidden={hidden}>
      <TodayStrip state={state} canEdit={perms.teaches} />

      <section className={`sheet mode-${j.mode}`} id="journalSheet">
        <div className="sheet-head">
          <h2 className="caps sheet-title" id="studentsTitle">{`Ученики · ${cls ? journalStudents(state, j).length : 0}`}</h2>
          {/* На уроке нужны посещение и звёзды; коды входа, QR и призы — в соседнем режиме (на телефоне режим один — урок) */}
          <div className="seg jt-mode rewards-only" id="journalMode" role="radiogroup" aria-label="Что показать в журнале">
            <button type="button" role="radio" aria-checked={j.mode === "lesson"} onClick={() => setJournalMode("lesson")}>Урок</button>
            <button type="button" role="radio" aria-checked={j.mode === "roster"} onClick={() => setJournalMode("roster")}
                    title="Коды и пароли для входа, QR-карточки, выдача призов">Ученики и входы</button>
          </div>
          <span className="sheet-rule" />
          <span className="att-legend lesson-only" aria-hidden="true">
            <b>Н</b>{"не был "}<b>О</b>{"опоздал "}<b>У</b>уважительная причина
          </span>
          <span className="kbd-hints rewards-only lesson-only">
            <kbd>0–5</kbd>{"звёзды "}<kbd>↑↓</kbd>{"соседний ученик "}
            <span className="only-clear-flex kbd-more"><kbd>Enter</kbd>{"дальше "}<kbd>Space</kbd>{"карточка "}<kbd>Ctrl+Enter</kbd>завершить</span>
          </span>
          <button className="btn btn-ghost btn-sm not-clear-flex rewards-only roster-only" id="passwordsToggle" onClick={togglePasswords}
                  title="Пароли скрыты, чтобы их не увидел класс, если экран выведен на доску">
            <Icon name={j.showPasswords ? "eye-off" : "eye"} className="ic ic-sm" decorative={false} /><span>{j.showPasswords ? "Скрыть пароли" : "Показать пароли"}</span>
          </button>
          <button className="btn btn-ghost btn-sm rewards-only roster-only" id="cardsBtn" onClick={openCards} hidden={Boolean(j.joint)}>
            <Icon name="printer" className="ic ic-sm" decorative={false} />Карточки класса
          </button>
        </div>

        <Table state={state} rewards={perms.rewards} />

        <AddRow hidden={!j.classId || Boolean(j.joint)} />
      </section>

      <LessonBar state={state} rewards={perms.rewards} />
    </div>
  );
}
