/* Вкладка «История»: моя активность (следующее занятие, плитки, звёзды по неделям), итог месяца, лента по дням
   (renderActivity, renderHistory из static/js/app.js). */
import { useMemo, type ReactNode } from "react";
import { formatDay } from "../../../shared/lib/dates";
import { fmt } from "../../../shared/lib/words";
import { Icon } from "../../../shared/ui/Icon";
import { WeekBars } from "../../../shared/ui/WeekBars";
import {
  balancesAfter, entryTitle, groupByDate, isIssuedRow, lessonMeta, monthSummary, nextLesson, nextLessonWhen,
} from "../logic";
import { openIssued, useCabinet } from "../store";
import type { MeData } from "../types";
import { StarIc } from "./bits";

function Tile({ label, value, note }: { label: string; value: ReactNode; note?: string }) {
  return <div className="act-tile"><span>{label}</span><b>{value}</b>{note ? <small>{note}</small> : null}</div>;
}

function Activity({ data, now }: { data: MeData; now: Date }) {
  const a = data.activity;
  const next = nextLesson(data.schedule || [], now);
  const any = Boolean(a && (a.earned > 0 || (data.history || []).length));
  const hidden = !any && !next;
  const meta = next ? lessonMeta(next.entry) : "";
  return (
    <div className="act-block" id="activityBlock" hidden={hidden}>
      <h2 className="eyebrow">Моя активность</h2>
      <div className="card act-card" id="activityCard">
        {hidden ? null : <>
          {next ? (
            <div className="act-next"><Icon name="clock" /><span>
              <span>{`${next.now ? "Занятие" : "Следующее занятие"} `}<b>{nextLessonWhen(next)}</b></span>
              {meta ? <small>{meta}</small> : null}
            </span></div>
          ) : null}
          {any && a ? <>
            <div className="act-tiles">
              <Tile label="За неделю" value={<>{`${a.week ? "+" : ""}${fmt(a.week)}`}<StarIc className="ic ic-sm" /></>} />
              <Tile label="За 30 дней" value={<>{`${a.month ? "+" : ""}${fmt(a.month)}`}<StarIc className="ic ic-sm" /></>} />
              {a.streak > 0
                ? <Tile label="Уроков подряд" value={<><Icon name="flame" className="ic ic-sm act-flame" />{a.streak}</>} note="со звёздами" />
                : <Tile label="Заработано" value={<>{fmt(a.earned)}<StarIc className="ic ic-sm" /></>} note="за всё время" />}
            </div>
            {a.weeks?.some((w) => w.stars > 0)
              ? <div className="act-chart"><span className="act-caps">Звёзды по неделям</span><WeekBars weeks={a.weeks} step={2} /></div>
              : null}
          </> : null}
        </>}
      </div>
    </div>
  );
}

export function HistoryView({ className }: { className: string }) {
  const data = useCabinet((s) => s.data);
  const now = useMemo(() => new Date(), [data]);   // «сейчас» — на момент обновления данных
  const history = data?.history || [];
  const after = data ? balancesAfter(history, data.student.total_stars) : [];
  const sum = monthSummary(history, now);
  return (
    <section className={className} id="view-history">
      <div className="pad col-gap10">
        {data ? <Activity data={data} now={now} /> : (
          <div className="act-block" id="activityBlock" hidden>
            <h2 className="eyebrow">Моя активность</h2>
            <div className="card act-card" id="activityCard" />
          </div>
        )}
        <h2 className="eyebrow">История звёзд</h2>
        <div className="month only-clear-flex" id="monthSummary" hidden={!history.length}>
          {history.length ? <>
            <span className="msum"><span>{`За ${sum.monthName} получено`}</span><b className="plus">{`+${sum.plus} ★`}</b></span>
            <span className="msum"><span>Потрачено на призы</span><b>{`${sum.minus ? "−" + sum.minus : "0"} ★`}</b></span>
          </> : null}
        </div>
        <div id="timeline">
          {!data ? null : !history.length ? (
            <div className="hist-empty">
              <span className="empty-ring big"><Icon name="star-line" className="ic ic-xl" /></span>
              <b>Здесь появятся твои звёзды</b>
              <span>Учитель ставит их на уроке — до 5 за раз. Когда заберёшь приз, здесь будет видно, сколько списано.</span>
            </div>
          ) : groupByDate(history).map((g) => (
            <div className="hgroup" key={`${g.date}-${g.items[0].i}`}>
              <div className="hdate">{formatDay(g.date, { weekday: true, year: false })}</div>
              <div className="hcard">{g.items.map(({ item, i }) => {
                const { title, sub } = entryTitle(item, data.student.class_name);
                const plus = item.delta > 0;
                const content = <>
                  {plus ? <span className="stamp sm"><span><Icon name="star" /></span></span> : <span className="minus-ring"><Icon name="gift" /></span>}
                  <span className="htext"><span className="ht">{title}</span><span className="hs">{sub}</span></span>
                  <span className={`hamt ${plus ? "plus" : "minus"}`}>{plus ? "+" + item.delta : "−" + Math.abs(item.delta)}</span>
                </>;
                return isIssuedRow(item)
                  ? <button className="hrow" key={i} onClick={() => openIssued(i, after[i])}>{content}</button>
                  : <div className="hrow" key={i}>{content}</div>;
              })}</div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
