/* «Сегодня» журнала: звонок, «N призов ждут выдачи», крупные плитки уроков на дату и все классы по параллелям.
   Заменяет renderJournalHome (static/js/teacher.js, строки 425–493), подсказку #ordersHint из renderOrdersPanel
   (2063–2066) и разметку static/teacher.html (строки 249–261). Плитки «идёт сейчас»/«следующий» — по часам, раз в минуту. */
import { groupByParallel } from "../../../shared/lib/classes";
import { plural, quoted } from "../../../shared/lib/words";
import { Icon } from "../../../shared/ui/Icon";
import { Bell, useNow } from "../bell/Bell";
import type { PanelState } from "../data/types";
import {
  entriesName, lessonHeld, lessonTileState, schoolSchedule, tagById, todayLessons, type TileState,
} from "../lib/schedule";
import { dotted, entryShownOn, isoWeekday, lessonRoom, sortedClasses } from "../lib/time";
import { waitingOrders } from "../shell/badges";
import { schoolOf, switchPage, useNav } from "../shell/nav";
import { isAdmin, permsOf } from "../shell/roles";
import { TagChip } from "./bits";
import { classStarsOn, kids, localToday, parallelTitle } from "./logic";
import { classStudents, lessonDay, openJoint, openModal, selectClass } from "./store";

const TILE_STATE: Record<TileState, string> = {
  done: "проведён", now: "идёт сейчас", next: "следующий", past: "не отмечен", later: "", gone: "",
};

function TodayTiles({ state, schoolId, day, now }: { state: PanelState; schoolId: number; day: string; now: Date }) {
  const today = localToday(now);
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const lessons = todayLessons(state, schoolId,
    schoolSchedule(state, schoolId).filter((e) => e.weekday === isoWeekday(day) && entryShownOn(e, day)));
  if (!lessons.length) {
    return (
      <div id="todayTiles">
        <div className="j-empty"><Icon name="calendar" /><span>На эту дату занятий по расписанию нет.</span>
          <button className="btn btn-ghost btn-sm" onClick={() => switchPage("schedule")}><Icon name="clock" className="ic ic-sm" />Открыть расписание</button></div>
      </div>
    );
  }
  let nextFound = false;
  return (
    <div id="todayTiles">
      <div className="tile-grid lessons">
        {lessons.map((group, i) => {
          const ids = group.map((e) => e.class_id);
          const first = group[0];
          const together = ids.length > 1;
          let kind = lessonTileState(first.start, first.end, day, today, nowMinutes, ids.every((id) => lessonHeld(state, id, day)));
          if (kind === "later" && day === today && !nextFound) { kind = "next"; nextFound = true; }
          if (kind === "past" && day < String(first.created_at || "").slice(0, 10)) kind = "later";   // занятия тогда ещё не было
          const room = lessonRoom(group, state.classes);
          const count = ids.reduce((sum, id) => sum + classStudents(state, id).length, 0);
          const names = group.map((e) => state.classes.find((c) => c.id === e.class_id)?.name || "").join(", ");
          const tag = tagById(state, first.tag);
          const label = TILE_STATE[kind];
          const parts = entriesName(state, group).split(" + ");
          return (
            <button key={i} type="button" className={`lesson-tile ${kind}`} onClick={() => (together ? openJoint(ids) : selectClass(ids[0]))}
                    aria-label={`${first.start}, ${names}${tag ? `, ${tag.name}` : ""}${label ? `, ${label}` : ""}. Открыть журнал`}>
              <span className="lt-time">{first.start}<span>{`–${first.end}`}</span></span>
              <b className="lt-class">{together ? <Icon name="users" /> : null}<span>
                {parts.map((n, k) => [k ? " + " : null, <span key={k} className="nw">{n}</span>])}
              </span></b>
              <TagChip state={state} id={first.tag} full />
              <span className="lt-meta">{[together ? "общий урок" : "", room ? `каб. ${room}` : "", `${count} ${kids(count)}`].filter(Boolean).join(" · ")}</span>
              {label ? <span className="lt-state">{kind === "done" ? <Icon name="check" className="ic ic-xs" /> : null}{label}</span> : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function ClassTiles({ state, schoolId, schoolName, day }: { state: PanelState; schoolId: number; schoolName: string; day: string }) {
  const classes = sortedClasses(state.classes, schoolId);
  if (!classes.length) {
    return (
      <div id="classTiles">
        <div className="card empty"><Icon name="users" className="ic ic-xl" /><b>{`В школе ${quoted(schoolName)} пока нет классов`}</b>
          <button className="btn btn-md" onClick={() => openModal({ kind: "classes" })}><Icon name="plus" className="ic ic-sm" />Добавить классы</button></div>
      </div>
    );
  }
  const order = new Map(classes.map((c, i) => [c.id, i]));
  return (
    <div id="classTiles">
      <div className="par-grid">
        {groupByParallel(classes).map((group) => (
          <div className="par-row" key={group.parallel ?? "other"}>
            <span className="par-name">{parallelTitle(group.parallel)}</span>
            <div className="tile-grid classes">
              {group.classes.map((c) => {
                const count = classStudents(state, c.id).length;
                const got = classStarsOn(state.lessons, c.id, day);
                return (
                  <button key={c.id} type="button" className={`class-tile c${order.get(c.id)! % 3}`} onClick={() => selectClass(c.id)}
                          aria-label={`${c.name}, ${count} ${kids(count)}. Открыть журнал`}>
                    <b>{c.name}</b>
                    <span className="ct-count">{count ? `${count} ${kids(count)}` : "нет учеников"}</span>
                    {c.room ? <span className="ct-room">{`каб. ${c.room}`}</span> : null}
                    {got ? <span className="ct-got" title={`Начислено за ${dotted(day)}`}><Icon name="star" className="ic ic-xs" />{`+${got}`}</span> : null}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
        <div className="par-row"><span className="par-name" /><div className="tile-grid classes">
          <button type="button" className="class-tile add" onClick={() => openModal({ kind: "classes" })}><Icon name="plus" /><span>Добавить классы</span></button>
        </div></div>
      </div>
    </div>
  );
}

export function JournalHome({ state, hidden }: { state: PanelState; hidden: boolean }) {
  const schoolId = useNav((s) => s.school);
  const now = useNow(60000);
  const school = schoolOf(state, schoolId);
  const day = lessonDay();
  const today = localToday(now);
  const count = waitingOrders(state, schoolId, permsOf(state.me, school));
  return (
    <div id="journalHome" hidden={hidden}>
      <Bell id="journalBell" state={state} school={day === today ? school : null} />
      <button type="button" className="orders-hint rewards-only" id="ordersHint" onClick={() => switchPage("prizes")} hidden={!count}>
        <Icon name="gift" className="ic ic-sm" /><span><b>{`${count} ${plural(count, "приз ждёт", "приза ждут", "призов ждут")} выдачи`}</b>{" — ученики купили сами"}</span>
        <Icon name="chevron-right" className="ic ic-sm" />
      </button>
      <section className="j-sec" aria-labelledby="todayTitle">
        <h2 className="caps j-sec-title" id="todayTitle">{day === today ? "Уроки на сегодня" : `Уроки на ${dotted(day)}`}</h2>
        {school ? <TodayTiles state={state} schoolId={school.id} day={day} now={now} /> : (
          <div id="todayTiles">
            <div className="card empty"><Icon name="school" className="ic ic-xl" />{isAdmin(state.me)
              ? <><b>Школ пока нет</b>Добавьте первую в меню «Школа».</>
              : <><b>Вам пока не открыта ни одна школа</b>Обратитесь к администратору.</>}</div>
          </div>
        )}
      </section>
      <section className="j-sec" aria-labelledby="classesTitle">
        <h2 className="caps j-sec-title" id="classesTitle">Все классы</h2>
        {school ? <ClassTiles state={state} schoolId={school.id} schoolName={school.name} day={day} /> : <div id="classTiles" />}
      </section>
    </div>
  );
}
