/* Поверх кабинета: шторка аватара, праздник «Хватает на приз» (свой в каждой теме), шторка «Приз выдан» /
   «Куплено», уведомление «+N звёзд», полоса опроса класса (openAvatarSheet, openCelebrate, openIssued, openBought,
   showStarsToast, renderPoll из static/js/app.js). */
import { useState, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import { formatDay } from "../../../shared/lib/dates";
import { fmt, quoted } from "../../../shared/lib/words";
import { Icon } from "../../../shared/ui/Icon";
import { starWord } from "../logic";
import {
  buyPrize, closeSheets, hideStarsToast, joinPoll, pickDraft, saveAvatar, useCabinet, type CelebrateState, type IssuedContent,
} from "../store";
import { Constellation, Img, StarIc, StarPolygon } from "./bits";
import { AvatarGrid, onPhotoChosen } from "./Profile";

/** Клик по затемнению вокруг шторки закрывает её; по самой шторке — нет. */
const onBackdrop = (event: MouseEvent) => { if (event.target === event.currentTarget) closeSheets(); };

export function AvatarSheet() {
  const open = useCabinet((s) => s.avatarOpen);
  const draft = useCabinet((s) => s.draft);
  const presets = useCabinet((s) => s.data?.avatar_presets);
  return (
    <div className={`sheet-wrap${open ? " open" : ""}`} id="avatarSheet" onClick={onBackdrop}>
      <div className="sheet" role="dialog" aria-label="Выбери аватар">
        <div className="sheet-top"><span className="grip" /><h2 className="eyebrow">Выбери аватар</h2></div>
        <div className="avatar-grid sheet-scroll" id="avatarGridSheet" role="radiogroup" aria-label="Аватар">
          {draft !== null && presets ? <AvatarGrid presets={presets} selected={draft} onPick={pickDraft} /> : null}
        </div>
        <div className="sheet-actions">
          <label className="btn btn-ghost btn-lg">
            <svg className="ic"><use href="#i-camera" /></svg>Своё фото
            <input type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={onPhotoChosen} />
          </label>
          <button className="btn btn-lg" onClick={() => void saveAvatar()}>Готово</button>
        </div>
      </div>
    </div>
  );
}

function BigStamp() {
  return <span className="big-stamp" aria-hidden="true"><span><svg viewBox="0 0 24 24"><StarPolygon /></svg><b>ОТЛИЧНО</b></span></span>;
}

const COINS = Array.from({ length: 12 }, (_, i) => {
  const a = (i / 12) * Math.PI * 2 + 0.3;
  const r = 130 + (i % 3) * 26;
  return {
    "--dx": `${Math.round(Math.cos(a) * r)}px`, "--dy": `${Math.round(Math.sin(a) * r * 0.9)}px`,
    "--rot": `${(i % 2 ? 1 : -1) * (20 + i * 9)}deg`, animationDelay: `${i * 25}ms`,
  } as CSSProperties;
});
const SPOTS = [[-8, 6], [90, -4], [102, 40], [-14, 52], [-4, 80], [42, -8], [96, 78], [18, 84]];

function CelebrateBody({ c }: { c: CelebrateState }) {
  const p = c.prize;
  const first = c.first;
  const name = quoted(p.name);
  const after = fmt(c.balance - p.cost);
  const pic = <Img src={p.image} />;
  const buy = c.selfBuy;
  const later = <button className="later" onClick={closeSheets}>Позже</button>;
  const show = buy
    ? (
      <button className={`btn btn-lg btn-block cel-btn${c.sure ? " sure" : ""}`} onClick={() => void buyPrize()}
              disabled={c.busy} data-sure={c.sure ? "1" : undefined}>
        {c.sure
          ? <><Icon name="check" />{`Да, списать ${fmt(p.cost)} ★`}</>
          : <><Icon name="gift" />{`Купить за ${fmt(p.cost)} ★`}</>}
      </button>
    )
    : <button className="btn btn-lg btn-block cel-btn" onClick={closeSheets}>Покажу учителю</button>;
  const stars = (s: string) => <b>{`${s} ★`}</b>;

  if (c.theme === "quest") {
    return (
      <div className="cel cel-q" role="dialog" aria-label="Можно забрать приз">
        <div className="coins" aria-hidden="true">
          {COINS.map((style, i) => <svg key={i} className="coin" viewBox="0 0 24 24" style={style}><StarPolygon /></svg>)}
        </div>
        <div className="cel-q-photo">{pic}</div>
        <div className="cel-q-title">Можно забрать!</div>
        <div className="cel-q-text">{`${first}, тебе хватает на ${name}`}</div>
        <div className="cel-pills"><span>{"цена "}<b className="st">{`${p.cost} ★`}</b></span><span>{"останется "}<b>{`${after} ★`}</b></span></div>
        {show}{later}
      </div>
    );
  }
  if (c.theme === "sticker") {
    return (
      <div className="cel cel-k" role="dialog" aria-label="Можно забрать приз">
        <div className="k-sticker-wrap" aria-hidden="true"><div className="k-sticker">{pic}</div><span className="k-stamp">МОЖНО ЗАБРАТЬ!</span>
          {SPOTS.map(([x, y], i) => (
            <svg key={i} className="k-star" viewBox="0 0 24 24" style={{ left: `${x}%`, top: `${y}%`, animationDelay: `${420 + i * 40}ms` }}><StarPolygon /></svg>
          ))}</div>
        <div className="cel-k-title">{`${first}, тебе хватает!`}</div>
        <div className="cel-k-text">{`${name} — цена `}{stars(String(p.cost))}{", останется "}{stars(after)}</div>
        {show}{later}
      </div>
    );
  }
  if (c.theme === "sky") {
    return (
      <div className="cel cel-s" role="dialog" aria-label="Созвездие собрано">
        <div className="cel-s-const"><Constellation price={p.cost} frac={1} h={170} draw /></div>
        <div className="cel-s-title">Созвездие собрано!</div>
        <div className="cel-s-text">{`${first}, можно забрать приз `}<b>{name}</b></div>
        <div className="cel-s-card">{pic}<span>{"цена "}<b className="st">{`${p.cost} ★`}</b><br />{"останется "}{stars(after)}</span></div>
        {show}{later}
      </div>
    );
  }
  if (c.theme === "clear") {
    return <>
      <div className="cel-scrim" onClick={closeSheets} />
      <div className="cel-c" role="dialog" aria-label="Тебе хватает на приз">
        <span className="grip" />
        <div className="cel-c-photo">{pic}<svg className="flash" viewBox="0 0 24 24" aria-hidden="true"><StarPolygon /></svg></div>
        <div className="ok-line"><Icon name="check-circle" className="ic ic-sm" />Хватает на приз</div>
        <div className="sheet-title">Тебе хватает!</div>
        <div className="muted">{buy
          ? <>{"Купи "}<b>{name}</b>{" — спишется "}{stars(String(p.cost))}{", останется "}{stars(after)}{". Приз выдаст учитель."}</>
          : <>{"Подойди к учителю — он выдаст "}<b>{name}</b>{" и спишет "}{stars(String(p.cost))}{". Останется "}{stars(after)}{"."}</>}</div>
        {buy ? <>{show}{later}</> : <button className="btn btn-lg btn-block" onClick={closeSheets}>Понятно</button>}
      </div>
    </>;
  }
  return <>
    <div className="cel-scrim" onClick={closeSheets} />
    <div className="cel-nb" role="dialog" aria-label="Тебе хватает на приз">
      <div className="cel-nb-frame"><div className="cel-nb-in ruled-bg">
        <span className="cel-nb-caps">{buy ? "Можно купить" : "Отметка для учителя"}</span>
        <BigStamp />
        <div className="cel-nb-title">{`${first}, тебе хватает на ${name}!`}</div>
        <div className="cel-nb-prize">{pic}<span><span>{"Приз стоит "}<b className="st">{`${p.cost} ★`}</b></span>
          <span>{"У тебя "}{stars(fmt(c.balance))}{", останется "}{stars(after)}</span></span></div>
        <div className="muted cel-nb-note">{buy ? "Звёзды спишутся сразу, а приз выдаст учитель." : "Покажи этот экран учителю — он выдаст приз и спишет звёзды."}</div>
        {show}{later}
      </div></div>
    </div>
  </>;
}

/** Праздник «Хватает на приз»: класс темы остаётся и после закрытия. */
export function Celebrate() {
  const c = useCabinet((s) => s.celebrate);
  const theme = useCabinet((s) => s.celebrateTheme);
  return (
    <div className={theme ? `celebrate theme-${theme}` : "celebrate"} id="celebrate" hidden={!c}>
      {c ? <CelebrateBody c={c} /> : null}
    </div>
  );
}

function IssuedBody({ content }: { content: IssuedContent }) {
  const sum = (spent: string, left: string): ReactNode => (
    <div className="issued-sum">
      <div><span>Списано</span><b className="muted">{`−${spent} ★`}</b></div>
      <div><span>Осталось</span><b>{`${left} ★`}</b></div>
    </div>
  );
  if (content.kind === "issued") {
    const { item, after } = content;
    return <>
      <span className="grip" />
      <div className="issued-photo"><Img src={item.prize!.image} /><span className="issued-stamp">Выдано</span></div>
      <div className="col-gap6"><div className="sheet-title">Приз у тебя!</div>
        <div className="muted">{`${quoted(item.prize!.name)} выдан ${formatDay(item.date, { year: false })}.`}</div></div>
      {sum(String(Math.abs(item.delta)), fmt(after))}
      <button className="btn btn-lg btn-block" onClick={closeSheets}>Отлично</button>
    </>;
  }
  const { order, left } = content;
  return <>
    <span className="grip" />
    <div className="issued-photo"><Img src={order.prize_image} /><span className="issued-stamp">Куплено</span></div>
    <div className="col-gap6"><div className="sheet-title">{`${quoted(order.prize_name)} — твой!`}</div>
      <div className="muted">Подойди к учителю — он выдаст приз. Пока он ждёт тебя в «Моих покупках».</div></div>
    {sum(fmt(order.cost), fmt(left))}
    <button className="btn btn-lg btn-block" onClick={closeSheets}>Понятно</button>
  </>;
}

export function IssuedSheet() {
  const open = useCabinet((s) => s.issuedOpen);
  const content = useCabinet((s) => s.issued);
  return (
    <div className={`sheet-wrap${open ? " open" : ""}`} id="issuedSheet" onClick={onBackdrop}>
      <div className="sheet issued" role="dialog" aria-label="Приз выдан" id="issuedBody">
        {content ? <IssuedBody content={content} /> : null}
      </div>
    </div>
  );
}

/** Уведомление «+5 звёзд за урок» сверху: само прячется через 6 секунд. */
export function StarsToast() {
  const t = useCabinet((s) => s.starsToast);
  const when = t?.entry && (t.entry.reason || "").startsWith("Урок (") ? ` за урок ${formatDay(t.entry.date, { year: false })}` : "";
  return (
    <div className="top-toast" id="topToast" role="status" hidden={!t?.shown}>
      {t ? <>
        <span className="stamp sm"><span><Icon name="star" /></span></span>
        <span className="tt-text"><b><span className="st">{`+${t.delta} ${starWord(t.delta)}`}</span>{when}</b>
          <span className="muted">{"Теперь у тебя "}<span className="nowrap">{`${fmt(t.total)} ★`}</span></span></span>
        <button className="icon-btn" onClick={hideStarsToast} aria-label="Закрыть уведомление"><Icon name="close" /></button>
      </> : null}
    </div>
  );
}

/** Карточка опроса: название, звёзды за ответы, «Пройти» (и код урока, если учитель его включил).
 *  Пройденный опрос карточку убирает — звёзды придут уведомлением. */
export function PollBar() {
  const poll = useCabinet((s) => s.poll);
  const last = useCabinet((s) => s.pollShown);
  const isPreview = useCabinet((s) => s.isPreview);
  const [code, setCode] = useState("");
  const show = Boolean(poll && !poll.done);
  const p = last;
  const needCode = Boolean(p?.code && !p.started);
  const head = p?.started ? "Продолжи опрос" : "Идёт опрос класса";
  return (
    <div className="poll-bar" id="pollBar" role="region" aria-label="Опрос" hidden={!show}>
      {p ? (
        <div className="poll-in">
          <span className="poll-mark" aria-hidden="true"><Icon name="activity" /></span>
          <span className="poll-text">
            <b>{p.stars ? `${head} ` : head}{p.stars
              ? <span className="poll-stars" title="Звёзды за ответы на все вопросы">{`+${p.stars}`}<StarIc className="ic ic-xs" /></span> : null}</b>
            <span>{p.title}</span>
          </span>
          {needCode ? (
            <input className="poll-code" id="pollCode" inputMode="numeric" maxLength={4} autoComplete="off"
                   placeholder="Код" aria-label="Код урока — 4 цифры на экране класса" value={code} onChange={(e) => setCode(e.target.value)} />
          ) : null}
          <button className="btn poll-go" type="button" onClick={() => void joinPoll(needCode ? code.trim() : "")}
                  disabled={isPreview} title={isPreview ? "В предпросмотре пройти опрос нельзя" : undefined}>
            {p.started ? "Продолжить" : "Пройти"}</button>
        </div>
      ) : null}
    </div>
  );
}
