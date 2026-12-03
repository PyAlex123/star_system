/* Неделя колонками по дням (staffWeek): дни слева направо, уроки по времени, сегодня выделено, внизу — сколько уроков.
   «Моя неделя» в «Расписании» и в «Моём кабинете», неделя учителя в «Учителях». Заменяет weekLessonHtml и
   weekColumnsHtml из static/js/schedule.js. */
import type { CSSProperties } from "react";
import { plural } from "../../../shared/lib/words";
import type { PanelState, School } from "../data/types";
import { lessonLabel } from "../lib/schedule";
import { combinedName } from "../lib/time";
import { WEEKDAYS, WEEKDAYS_FULL, weekDayCount, type WeekDay, type WeekLesson } from "../lib/week";
import { TagChip } from "../journal/bits";
import { openJournalAt } from "../journal/store";
import { teachesIn } from "../shell/roles";

/** Урок в колонке дня: время, классы, школа и кабинет, метка; учителю школы урока — открыть журнал (сегодня и раньше).
 *  withSchool — подписать школу (у кого школ несколько). */
function WeekLessonCard({ state, lesson, date, today, withSchool, open }: {
  state: PanelState; lesson: WeekLesson; date: string; today: string; withSchool: boolean; open: boolean;
}) {
  const school = state.schools.find((s) => s.id === lesson.school_id) || null;
  const number = lesson.lesson ? lessonLabel(school, lesson.lesson) : "";
  const meta = [withSchool ? lesson.school : "", number, lesson.room ? `каб. ${lesson.room}` : ""].filter(Boolean);
  const inner = <>
    <span className="sw-time">{`${lesson.start}–${lesson.end}`}</span>
    <b className="sw-class">{combinedName(lesson.classes)}</b>
    {meta.length ? <span className="sw-meta">{meta.join(" · ")}</span> : null}
    {lesson.tag ? <TagChip state={state} id={lesson.tag} /> : null}
  </>;
  return open && date <= today && teachesIn(state.me, lesson.school_id)
    ? <button type="button" className="sw-lesson" onClick={() => openJournalAt(date, lesson.class_ids)} title="Открыть журнал">{inner}</button>
    : <div className="sw-lesson">{inner}</div>;
}

export function WeekColumns({ state, week, dates, today, empty = "", withSchool = true, open = true, schools }: {
  state: PanelState; week: WeekDay[]; dates: string[]; today: string; empty?: string; withSchool?: boolean; open?: boolean;
  schools: School[];
}) {
  const total = week.reduce((sum, d) => sum + d.lessons.length, 0);
  if (!total) return <p className="me-empty">{empty || "На этой неделе уроков по расписанию нет."}</p>;
  const byDay = new Map(week.map((d) => [d.weekday, d]));
  const count = weekDayCount([week], schools);
  return <>
    <div className="sw-grid" style={{ "--days": count } as CSSProperties}>
      {Array.from({ length: count }, (_, i) => {
        const date = dates[i];
        const day = byDay.get(i + 1);
        const [, m, d] = date.split("-");
        return (
          <section key={date} className={`sw-day ${date === today ? "today" : ""} ${day ? "" : "free"}`} aria-label={`${WEEKDAYS_FULL[i]}, ${d}.${m}`}>
            <h3 className="sw-head"><b>{WEEKDAYS[i]}</b><span>{`${d}.${m}`}</span>{date === today ? <small>сегодня</small> : null}</h3>
            {day ? day.lessons.map((l, k) => (
              <WeekLessonCard key={k} state={state} lesson={l} date={date} today={today} withSchool={withSchool} open={open} />
            )) : <p className="sw-none">нет уроков</p>}
          </section>
        );
      })}
    </div>
    <p className="sw-total">{`${total} ${plural(total, "урок", "урока", "уроков")} в неделю`}</p>
  </>;
}
