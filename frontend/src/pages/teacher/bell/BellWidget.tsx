/* Звонок в разметке: .bell-host > section.bell (renderBell из static/js/bell.js, строки 209–232).
   Цифры и полоска — раз в секунду (tickBells), пока вкладка видна. */
import { useEffect, useState, type CSSProperties } from "react";
import { Icon } from "../../../shared/ui/Icon";
import type { PanelState, School } from "../data/types";
import { bellSchool, bellView, leftText, leftWords } from "./bell";

/** «Сейчас», обновляемое раз в interval мс, пока вкладка видна. */
export function useNow(interval: number): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => { if (!document.hidden) setNow(new Date()); }, interval);
    return () => clearInterval(timer);
  }, [interval]);
  return now;
}

/** school — школа звонка или «по выбору в шапке» ({ scope: id выбранной школы или null — «Все школы»}). */
export function Bell({ id, state, school }: { id: string; state: PanelState; school: School | null | { scope: number | null } }) {
  const now = useNow(1000);
  const where = school && "scope" in school ? bellSchool(state, school.scope, now) : school;
  const view = bellView(state, where, now);
  return (
    <div className="bell-host" id={id} hidden={!view}>
      {view ? (
        <section className={`bell ${view.kind}`} aria-label="Звонок">
          <span className="bell-ic"><Icon name="clock" /></span>
          <div className="bell-text">
            <b className="bell-title">{view.title}</b>
            {view.meta.length ? <span className="bell-meta">{view.meta.join(" · ")}</span> : null}
          </div>
          {view.cap ? (
            <div className="bell-count">
              <span className="bell-left" aria-hidden="true">{leftText(view.left)}</span>
              <span className="bell-cap" aria-hidden="true">{view.cap}</span>
              <span className="sr-only bell-sr">{`${view.cap}: ${leftWords(view.left)}`}</span>
            </div>
          ) : null}
          {view.done === null ? null : (
            <span className="bell-bar" aria-hidden="true"><span style={{ "--done": view.done.toFixed(3) } as CSSProperties} /></span>
          )}
        </section>
      ) : null}
    </div>
  );
}
