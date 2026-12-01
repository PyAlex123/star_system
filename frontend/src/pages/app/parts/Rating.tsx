/* Вкладка «Рейтинг»: срез (класс, параллель, школа), пьедестал 2-1-3, места 4–5, своя строка, мотивация
   (renderRating из static/js/app.js). */
import { useRef, type CSSProperties } from "react";
import { assetUrl } from "../../../shared/api/base";
import { fmt } from "../../../shared/lib/words";
import { Icon } from "../../../shared/ui/Icon";
import { motivation, ratingBoards, ratingTitle, RATING_SCOPES, scopeKeys, scoreOf, starWord, surname } from "../logic";
import { setScope, useCabinet } from "../store";
import type { BoardEntry, Scope } from "../types";
import { StarIc } from "./bits";

const SIZES: Record<number, string> = { 1: "p1", 2: "p2", 3: "p3" };

function Pod({ entry, place, scope }: { entry?: BoardEntry; place: number; scope: Scope }) {
  if (!entry) return <div className={`pod ${SIZES[place]} empty`}><div className="pod-stand" /></div>;
  return (
    <div className={`pod ${SIZES[place]} ${entry.is_me ? "me" : ""}`}>
      <span className="pod-av"><img src={assetUrl(entry.avatar_url)} alt="" /><span className="pod-num">{place}</span></span>
      <span className="pod-name">{entry.is_me ? "Это ты" : surname(entry.name)}</span>
      {scope !== "class" && !entry.is_me && entry.class_name ? <span className="pod-cls">{entry.class_name}</span> : null}
      <div className="pod-stand">
        <span className="pod-score">{fmt(scoreOf(entry))}<StarIc /></span>
        <span className="pod-label">{`${place}-е место`}</span>
      </div>
    </div>
  );
}

function RankRow({ entry, num, scope }: { entry: BoardEntry; num: number | string; scope: Scope }) {
  return (
    <div className={`rrow ${entry.is_me ? "me" : ""}`}>
      <span className="rnum">{num}</span>
      <img src={assetUrl(entry.avatar_url)} alt="" />
      <span className="rname">
        <span className="rn">{entry.name}</span>
        {entry.is_me
          ? <span className="this-is-you">это ты</span>
          : scope !== "class" && entry.class_name ? <span className="rcls">{entry.class_name}</span> : null}
      </span>
      <span className="rscore">{fmt(scoreOf(entry))}<StarIc className="ic ic-sm" /></span>
    </div>
  );
}

export function RatingView({ className }: { className: string }) {
  const data = useCabinet((s) => s.data);
  const chosen = useCabinet((s) => s.scope);
  // Список мест скрывается, когда строк нет; у пустого рейтинга — остаётся как был (так у старой страницы)
  const rankHidden = useRef(false);

  if (!data) {
    return (
      <section className={className} id="view-rating">
        <div className="pad col-gap16">
          <div className="seg rating-scope" role="tablist" aria-label="Рейтинг" id="ratingScope" hidden />
          <h2 className="eyebrow" id="ratingTitle">Топ-5 класса</h2>
          <div className="podium" id="podium" />
          <div className="rank-list" id="rankList" />
          <div className="motivation" id="motivation" hidden />
          <p className="hint rating-note" id="ratingNote" hidden>Считаются все заработанные звёзды: забрал приз — место в рейтинге не меняется.</p>
        </div>
      </section>
    );
  }

  const keys = scopeKeys(data);
  const scope: Scope = keys.includes(chosen) ? chosen : "class";
  const board = ratingBoards(data)[scope] || data.leaderboard!;
  const [, , inside] = RATING_SCOPES[scope];
  const top = board.top;
  const earned = data.activity?.earned ?? data.student.total_stars;
  const empty = !top.length;
  const rows = top.slice(3, 5);
  const hasRows = rows.length > 0 || Boolean(board.me);
  if (!empty) rankHidden.current = !hasRows;
  const mot = motivation(data, board, scope);
  const text = mot.kind === "first-star" ? `Заработай первую звезду на уроке — и появишься в рейтинге ${mot.of}.`
    : mot.kind === "top" ? <>{"Ты на "}<b>1-м месте</b>{` ${mot.inside}. Так держать!`}</>
    : mot.kind === "gap" ? <>{"Ещё "}<b>{`${mot.gap} ${starWord(mot.gap)}`}</b>{" — и ты поднимешься на "}<b>{`${mot.place}-е место`}</b>{` ${mot.inside}!`}</>
    : "";

  return (
    <section className={className} id="view-rating">
      <div className="pad col-gap16">
        <div className="seg rating-scope" role="tablist" aria-label="Рейтинг" id="ratingScope" hidden={keys.length < 2}
             style={{ "--n": keys.length } as CSSProperties}>
          {keys.map((k) => (
            <button key={k} role="tab" aria-selected={k === scope} onClick={() => setScope(k)}>{RATING_SCOPES[k][0]}</button>
          ))}
        </div>
        <h2 className="eyebrow" id="ratingTitle">{ratingTitle(board, scope)}</h2>
        <div className="podium" id="podium">
          {empty ? null : <>
            <Pod entry={top[1]} place={2} scope={scope} /><Pod entry={top[0]} place={1} scope={scope} /><Pod entry={top[2]} place={3} scope={scope} />
          </>}
        </div>
        <div className="rank-list" id="rankList" hidden={rankHidden.current}>
          {empty ? (
            <div className="empty-card"><Icon name="trophy" className="ic ic-xl" /><b>Рейтинг пока пуст</b>{`Он появится, когда ${inside} начислят первые звёзды.`}</div>
          ) : <>
            {rows.map((e, i) => <RankRow key={i} entry={e} num={i + 4} scope={scope} />)}
            {board.me && (board.my_place ?? 0) > 6 ? <div className="rgap" aria-hidden="true"><i /><i /><i /></div> : null}
            {board.me ? <RankRow entry={board.me} num={earned > 0 ? board.my_place ?? "—" : "—"} scope={scope} /> : null}
          </>}
        </div>
        <div className="motivation" id="motivation" hidden={empty || !text}>
          {empty ? null : <><Icon name="target" className="ic ic-lg" /><span>{text}</span></>}
        </div>
        <p className="hint rating-note" id="ratingNote" hidden={empty}>Считаются все заработанные звёзды: забрал приз — место в рейтинге не меняется.</p>
      </div>
    </section>
  );
}
