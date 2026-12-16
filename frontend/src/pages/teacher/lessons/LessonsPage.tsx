/* «Уроки» (#lessons): проведённые уроки класса по датам — кому сколько звёзд и кого не было; отмена ошибочного
   начисления (по ученику или всего урока), правка посещаемости, опросы урока. Заменяет renderLessons,
   lessonAttendanceHtml, setLessonMark, lessonHtml, toggleLesson, undoAward, restoreAward, undoLesson
   (static/js/teacher.js 1863–1996), loadLessonRuns и отметку опроса (monitoring.js 703–737), разметку
   static/teacher.html (334–344). Класс вкладки следует за журналом (как lessonClass). */
import { useEffect, useState } from "react";
import { create } from "zustand";
import { formatDay } from "../../../shared/lib/dates";
import { plural } from "../../../shared/lib/words";
import { Icon } from "../../../shared/ui/Icon";
import { toast } from "../../../shared/ui/Toast";
import { api, reloadState, stateNow, useStateQuery } from "../data/api";
import type { Lesson, PanelState } from "../data/types";
import { countMarks, isAway, MARKS, marksText, type Mark } from "../lib/attendance";
import { sortedClasses } from "../lib/time";
import { GradeButtons, MarkButtons } from "../journal/bits";
import { gradeText, lessonGrades } from "../lib/grades";
import { lessonDone } from "../journal/actions";
import { avatarUrl, kids } from "../journal/logic";
import { classStudents, useJournal } from "../journal/store";
import { confirmAction } from "../shell/dialogs";
import { links } from "../shell/links";
import { schoolOf, useNav } from "../shell/nav";
import { allSchools, scopeClasses, scopePerms, scopeSchools, staffName } from "../shell/roles";

interface Run { id: number; title: string; finished: number; lesson_date: string; classes: Array<{ id: number }> }

/** Вкладка класса, раскрытые уроки, опросы уроков школы ("класс|дата" → опросы). */
export const useLessons = create<{ classId: number | null; open: number[]; runs: Record<string, Run[]> }>(() => ({ classId: null, open: [], runs: {} }));

/** Класс вкладки следует за журналом: выбрали класс там — он же здесь. */
useJournal.subscribe((s, prev) => { if (s.classId !== prev.classId) useLessons.setState({ classId: s.classId }); });

/** Только что проведённый урок (из «Итога урока»): раскрыт и с меткой «только что». */
export function markJustDone() {
  if (lessonDone.id && !useLessons.getState().open.includes(lessonDone.id)) {
    useLessons.setState({ open: [...useLessons.getState().open, lessonDone.id] });
  }
}

async function loadLessonRuns(school: number | null) {
  if (!school) return;
  try {
    const data = await api<{ open: Run[]; recent: Run[] }>(`/api/monitoring/runs?school_id=${school}&limit=200`);
    if (school !== useNav.getState().school) return;
    const runs: Record<string, Run[]> = {};
    for (const run of [...data.open, ...data.recent]) {
      for (const c of run.classes) (runs[`${c.id}|${run.lesson_date}`] ||= []).push(run);
    }
    useLessons.setState({ runs });
  } catch {
    useLessons.setState({ runs: {} });
  }
}

async function setLessonMark(lessonId: number, studentId: number, status: Mark) {
  const lesson = (stateNow()?.lessons || []).find((l) => l.id === lessonId);
  const current = (lesson?.attendance || {})[String(studentId)];
  try {
    await api(`/api/lessons/${lessonId}/attendance`, { method: "PUT", json: { student_id: studentId, status: current === status ? null : status } });
    await reloadState();
  } catch (error) {
    toast((error as Error).message, "error");
  }
}

async function setLessonGrade(lessonId: number, studentId: number, grade: number) {
  const lesson = (stateNow()?.lessons || []).find((l) => l.id === lessonId);
  const current = (lesson?.grades || {})[String(studentId)];
  try {
    await api(`/api/lessons/${lessonId}/grades`, { method: "PUT", json: { student_id: studentId, grade: current === grade ? null : grade } });
    await reloadState();
  } catch (error) {
    toast((error as Error).message, "error");
  }
}

async function undoAward(lessonId: number, studentId: number, name: string) {
  try {
    const r = await api<{ stars: number }>(`/api/lessons/${lessonId}/undo`, { method: "POST", json: { student_id: studentId } });
    await reloadState();
    toast(`Отменено: −${r.stars} ★ · ${name}`, "success", "undo");
  } catch (error) {
    toast((error as Error).message, "error");
  }
}

async function restoreAward(lessonId: number, studentId: number, name: string) {
  try {
    const r = await api<{ stars: number }>(`/api/lessons/${lessonId}/restore`, { method: "POST", json: { student_id: studentId } });
    await reloadState();
    toast(`Возвращено: +${r.stars} ★ · ${name}`, "success");
  } catch (error) {
    toast((error as Error).message, "error");
  }
}

function undoLesson(lesson: Lesson) {
  confirmAction(`Отменить урок ${formatDay(lesson.date)}?`,
    <>{"У всех учеников этого урока спишутся начисленные звёзды ("}<b>{`${lesson.total_stars} ★`}</b>{"), записи пропадут из их истории."}</>,
    async () => {
      const r = await api<{ stars: number }>(`/api/lessons/${lesson.id}/undo`, { method: "POST", json: {} });
      await reloadState();
      toast(`Урок отменён: −${r.stars} ★`, "success", "undo");
    }, "Отменить урок");
}

/** Начисления урока: сначала действующие, потом отменённые. */
export function lessonEntries(lesson: Lesson): Array<[number, number, boolean]> {
  if (!lesson.awards) return [];
  return [
    ...Object.entries(lesson.awards).map(([id, v]) => [Number(id), v, false] as [number, number, boolean]),
    ...Object.entries(lesson.undone || {}).map(([id, v]) => [Number(id), v, true] as [number, number, boolean]),
  ];
}

/** Подпись урока: «среда · 5-А · 4 ученика · общий урок 5-А + 5-Б · не было 1»; во «Всех школах» после класса — школа. */
export function lessonMeta(lesson: Lesson, className: string, withStars: boolean, school = ""): string {
  const [y, m, d] = lesson.date.split("-").map(Number);
  const weekday = new Date(y, m - 1, d).toLocaleDateString("ru-RU", { weekday: "long" });
  const count = lesson.awards ? Object.keys(lesson.awards).length : lesson.students_rewarded || 0;
  const visits = marksText(countMarks(lesson.attendance || {}));
  const marks = lessonGrades(lesson);
  const graded = marks.count ? ` · оценок ${marks.count}, средняя ${gradeText(marks.avg)}` : "";
  return `${weekday} · ${className}${school ? ` · ${school}` : ""}${withStars ? ` · ${count} ${kids(count)}` : ""}${lesson.joint_names ? ` · общий урок ${lesson.joint_names}` : ""}${visits ? ` · ${visits}` : ""}${graded}`;
}

function Attendance({ state, lesson, canEdit }: { state: PanelState; lesson: Lesson; canEdit: boolean }) {
  const marks = lesson.attendance || {};
  const grades = lesson.grades || {};
  const kidsOf = classStudents(state, lesson.class_id);
  if (!kidsOf.length) return null;
  return (
    <div className="lesson-att"><span className="caps">Посещаемость и оценки</span>
      {kidsOf.map((s) => {
        const mark = marks[String(s.id)] as Mark | undefined;
        const grade = grades[String(s.id)];
        return (
          <div key={s.id} className={`lesson-att-row ${isAway(mark) ? "away" : ""}`}>
            <img src={avatarUrl(s)} alt="" /><span className="n">{s.name}</span>
            {canEdit ? <MarkButtons status={mark} name={s.name} onMark={(m) => void setLessonMark(lesson.id, s.id, m)} />
              : mark ? <span className={`att-tag ${mark}`}>{MARKS[mark].title.toLowerCase()}</span> : <span className="muted">был</span>}
            {canEdit ? <GradeButtons grade={grade} name={s.name} disabled={isAway(mark)} onGrade={(g) => void setLessonGrade(lesson.id, s.id, g)} />
              : grade ? <span className={`grade-tag g${grade}`} title="Оценка за урок">{grade}</span> : <span className="muted">—</span>}
          </div>
        );
      })}
    </div>
  );
}

function LessonItem({ state, lesson, withStars, canEdit, open, runs, school }: {
  state: PanelState; lesson: Lesson; withStars: boolean; canEdit: boolean; open: boolean; runs: Run[]; school: string;
}) {
  const toggle = () => {
    const list = useLessons.getState().open;
    useLessons.setState({ open: list.includes(lesson.id) ? list.filter((x) => x !== lesson.id) : [...list, lesson.id] });
  };
  const className = lesson.class_name || state.classes.find((c) => c.id === lesson.class_id)?.name || "";
  const justDone = lessonDone.id && (lesson.id === lessonDone.id || lesson.group === lessonDone.id);
  return (
    <section className="lesson">
      <button className="lesson-toggle" aria-expanded={open} onClick={toggle}>
        <Icon name="chevron-right" />
        <span className="lesson-when">
          <span className="lesson-date">{formatDay(lesson.date)}</span>
          <span className="lesson-meta">{lessonMeta(lesson, className, withStars, school)}</span>
        </span>
        {justDone ? <span className="tag tag-accent">только что</span> : null}
        {runs.length ? <span className="tag tag-accent" title="В этот день был опрос"><Icon name="activity" className="ic ic-xs" />опрос</span> : null}
        {withStars ? <span className="pill-star plus"><Icon name="star" /><b>{`+${lesson.total_stars}`}</b></span> : null}
      </button>
      {open ? (
        <div className="lesson-items">
          {runs.map((run) => (
            <div className="lesson-run" key={run.id}>
              <Icon name="activity" className="ic ic-sm" />
              <span><b>{run.title}</b>{" "}<span className="muted">{`· ${run.finished} ${plural(run.finished, "ответил", "ответили", "ответили")}`}</span></span>
              <button className="btn btn-ghost btn-sm" onClick={() => links.openMonResults(run.id)}><Icon name="chart" className="ic ic-sm" />Итоги</button>
            </div>
          ))}
          {withStars ? lessonEntries(lesson).map(([id, value, isUndone]) => {
            const student = state.students.find((s) => s.id === id);
            const name = student ? student.name : "Ученик удалён";
            return (
              <div key={`${id}-${isUndone}`} className={`lesson-item ${isUndone ? "undone" : ""}`}>
                <img src={avatarUrl(student)} alt="" />
                <span className="n">{name}</span>
                <span className="v">{`+${value} ★`}</span>
                <span className="s">{isUndone ? "отменено" : "начислено"}</span>
                <span className="b">{!student || !canEdit ? null : isUndone
                  ? <button className="act-btn" onClick={() => void restoreAward(lesson.id, id, name)}><Icon name="undo" className="ic ic-sm" />Вернуть</button>
                  : <button className="act-btn" onClick={() => void undoAward(lesson.id, id, name)}><Icon name="undo" className="ic ic-sm" />Отменить</button>}</span>
              </div>
            );
          }) : null}
          <Attendance state={state} lesson={lesson} canEdit={canEdit} />
          {!withStars ? null : lesson.awards ? (
            <div className="lesson-foot"><span>{canEdit ? "Отмена списывает звёзды с баланса и убирает запись из истории ученика."
              : `Провёл: ${staffName(state, lesson.user_id) || "не указано"}`}</span>
              {Object.keys(lesson.awards).length && canEdit
                ? <button className="btn btn-danger-quiet btn-sm" onClick={() => undoLesson(lesson)}><Icon name="undo" className="ic ic-sm" />Отменить весь урок…</button> : null}</div>
          ) : (
            <div className="lesson-foot"><span>Урок проведён до обновления: в нём не записано, кому сколько звёзд начислено, поэтому отменить его нельзя.</span></div>
          )}
        </div>
      ) : null}
    </section>
  );
}

export function LessonsPage({ active }: { active: boolean }) {
  const { data: state } = useStateQuery();
  const schoolId = useNav((s) => s.school);
  const visit = useNav((s) => s.visits.lessons || 0);
  const picked = useLessons((s) => s.classId);
  const open = useLessons((s) => s.open);
  const runs = useLessons((s) => s.runs);
  const journalClass = useJournal((s) => s.classId);
  const [, force] = useState(0);
  const perms = state ? scopePerms(state, schoolId) : null;
  // Каждый заход (и новый снимок, пока раздел открыт) — опросы уроков школы: только тому, кто учит
  useEffect(() => {
    if (active && perms?.teaches) void loadLessonRuns(schoolId);
  }, [active, visit, schoolId, state, perms?.teaches]);
  useEffect(() => { markJustDone(); force((n) => n + 1); }, [state]);

  const className = `page narrow${active ? " active" : ""}`;
  const head = (tabs: React.ReactNode) => (
    <div className="page-head">
      <div>
        <h1 className="page-title">Уроки</h1>
        <p className="page-sub rewards-only">История проведённых уроков: звёзды, посещаемость и оценки. Ошибку можно отменить.</p>
        <p className="page-sub no-rewards-only">История проведённых уроков: посещаемость и оценки. Их можно поправить.</p>
      </div>
      {tabs}
    </div>
  );
  if (!state || !perms) {
    return <main className={className} id="page-lessons">{head(<>
      <div className="seg class-seg" id="lessonClasses" role="tablist" aria-label="Класс" />
      <select id="lessonClassPick" className="input-sm lesson-class-pick" aria-label="Класс" hidden />
    </>)}<div className="lesson-list" id="lessonList" /></main>;
  }
  const all = allSchools(state, schoolId);
  const classes = all ? scopeClasses(state, null) : sortedClasses(state.classes, schoolId);
  // В школе — класс вкладки или журнала; во «Всех школах» null — все классы
  const classId = classes.some((c) => c.id === picked) ? picked : all ? null : journalClass;
  const pool = new Set(all && classId === null ? classes.map((c) => c.id) : [classId]);
  const lessons = (state.lessons || []).filter((l) => pool.has(l.class_id)).slice(0, 60);
  const schoolOfClass = (id: number) => state.classes.find((c) => c.id === id)?.school_id ?? schoolId;
  return (
    <main className={className} id="page-lessons">
      {head(<>
        <div className="seg class-seg" id="lessonClasses" role="tablist" aria-label="Класс" hidden={all || classes.length < 2}>
          {all ? null : classes.map((c) => (
            <button key={c.id} role="tab" aria-selected={c.id === classId} onClick={() => useLessons.setState({ classId: c.id })}>{c.name}</button>
          ))}
        </div>
        {/* Все школы: «Все классы» и классы списком по школам */}
        <select id="lessonClassPick" className="input-sm lesson-class-pick" aria-label="Класс" hidden={!all}
                value={classId ? String(classId) : ""} onChange={(e) => useLessons.setState({ classId: Number(e.target.value) || null })}>
          {all ? <>
            <option value="">Все классы</option>
            {scopeSchools(state, null).map((s) => (
              <optgroup key={s.id} label={s.name}>
                {sortedClasses(state.classes, s.id).map((c) => <option key={c.id} value={String(c.id)}>{c.name}</option>)}
              </optgroup>
            ))}
          </> : null}
        </select>
      </>)}
      <div className="lesson-list" id="lessonList">
        {lessons.length ? lessons.map((l) => {
          // Права и звёзды — по школе урока (во «Всех школах» уроки разных школ в одном списке)
          const lessonSchool = schoolOfClass(l.class_id);
          const p = scopePerms(state, lessonSchool);
          return (
            <LessonItem key={l.id} state={state} lesson={l} withStars={p.rewards} canEdit={p.teaches}
                        open={open.includes(l.id)} runs={runs[`${l.class_id}|${l.date}`] || []}
                        school={all ? schoolOf(state, lessonSchool)?.name || "" : ""} />
          );
        }) : (
          <div className="card empty"><Icon name="calendar" className="ic ic-xl" /><b>Уроков пока нет</b>
            {perms.rewards ? "Здесь появится каждый завершённый урок — кому сколько звёзд досталось и кого не было."
              : "Здесь появится каждый проведённый урок — с посещаемостью."}</div>
        )}
      </div>
    </main>
  );
}
