/* Вкладка «Призы»: шапка, «Мои покупки», витрина плиткой или списком, фильтр (renderOrders, renderPrizes,
   cardHtml, listRowHtml из static/js/app.js). */
import { type KeyboardEvent, type MouseEvent } from "react";
import { formatDay } from "../../../shared/lib/dates";
import { fmt, quoted } from "../../../shared/lib/words";
import { useTheme } from "../../../shared/theme/useTheme";
import { Icon } from "../../../shared/ui/Icon";
import { cardPct, categoryColor, nextPrize, orderedPrizes, ordersTitle, prizeView, starWord } from "../logic";
import { openCelebrate, setFilter, toggleView, togglePin, useCabinet } from "../store";
import type { MeData, Order, Prize } from "../types";
import { CardPhoto, Constellation, Img, StarIc } from "./bits";
import { Hero } from "./Hero";

function OrderRow({ o }: { o: Order }) {
  const state = o.status === "waiting"
    ? <span className="ord-state wait"><Icon name="clock" className="ic ic-xs" />Ждёт выдачи — подойди к учителю</span>
    : o.status === "issued"
      ? <span className="ord-state ok"><Icon name="check" className="ic ic-xs" />{`Выдан ${formatDay(String(o.closed_at).slice(0, 10), { year: false })}`}</span>
      : <span className="ord-state off"><Icon name="refresh" className="ic ic-xs" />
          {`Отменена — ${fmt(o.cost)} ★ вернулись${o.cancel_reason ? `. ${o.cancel_reason}` : ""}`}</span>;
  return (
    <div className={`ord-row ${o.status}`}>
      <Img src={o.prize_image} className="ord-img" />
      <span className="ord-mid"><b>{o.prize_name}</b>{state}</span>
      <span className="ord-cost">{`${o.status === "cancelled" ? "" : "−"}${fmt(o.cost)} ★`}</span>
    </div>
  );
}

/** «Мои покупки» над витриной: что ждёт выдачи, выданное и отменённое за две недели. */
function Orders({ data }: { data: MeData | null }) {
  const orders = data?.orders || [];
  return (
    <section className="orders-block" id="ordersBlock" aria-labelledby="ordersTitle" hidden={!orders.length}>
      <h2 className="eyebrow" id="ordersTitle">{orders.length ? ordersTitle(orders) : "Мои покупки"}</h2>
      <div className="card orders-card" id="ordersList">{orders.map((o) => <OrderRow key={o.id} o={o} />)}</div>
    </section>
  );
}

function PrizeCard({ p, index, data, goal, theme }: { p: Prize; index: number; data: MeData; goal: number | null; theme: string }) {
  const bal = data.student.total_stars;
  const pct = cardPct(bal, p.cost);
  const isGoal = goal === p.id;
  const aria = `${p.name}, ${p.cost} ${starWord(p.cost)}${p.affordable ? ", хватает" : `, ещё ${p.left} ${starWord(p.left)}`}`;
  const tilt = theme === "sticker" ? (index % 2 ? "1.2deg" : "-1.2deg") : "0deg";
  const pin = (event: MouseEvent | KeyboardEvent) => { event.stopPropagation(); togglePin(p.id); };
  const status = p.affordable
    ? <span className="can-take"><Icon name="check" className="ic ic-sm" /><span>{data.self_buy ? "Можно купить" : "Можно забрать — подойди к учителю"}</span></span>
    : (
      <span className="not-yet">
        {theme === "sky"
          ? <span className="mini-constel"><Constellation price={p.cost} frac={bal / p.cost} small h={34} /></span>
          : <span className="pbar"><i style={{ width: `${pct}%` }} /></span>}
        <span className="still">{`ещё ${p.left}`}<StarIc className="ic ic-xs" /></span>
      </span>
    );
  return (
    <button className={`pcard ${p.affordable ? "ok" : ""} ${isGoal ? "goal" : ""}`}
            onClick={p.affordable ? () => openCelebrate(p.id) : undefined} aria-label={aria}>
      {theme === "sticker" ? <span className="tape" style={{ transform: `rotate(${index % 2 ? "3deg" : "-4deg"})` }} aria-hidden="true" /> : null}
      {theme === "quest" ? <span className="cat-strip" style={{ background: categoryColor(p.cost) }} aria-hidden="true" /> : null}
      <span className="pphoto" style={{ transform: `rotate(${tilt})` }}>
        {!p.affordable && theme === "quest" ? (
          <span className={`pin ${isGoal ? "on" : ""}`} role="button" tabIndex={0} onClick={pin}
                aria-label={isGoal ? "Цель выбрана — нажми, чтобы снять" : "Сделать целью"}
                title={isGoal ? "Цель выбрана" : "Сделать целью"}><Icon name="pin" className="ic ic-sm" /></span>
        ) : null}
        {p.image ? <CardPhoto key={p.image} src={p.image} /> : null}
        <span className="pphoto-blank"><Icon name="gift" className="ic ic-xl" /></span>
        <span className="price not-clear-flex"><StarIc className="ic ic-xs" /><b>{fmt(p.cost)}</b></span>
        {p.affordable ? <span className="ribbon not-clear-flex"><Icon name="check" className="ic ic-sm" /><span>Хватает</span></span> : null}
      </span>
      <span className="clear-price only-clear-flex"><span className="price-plain"><StarIc className="ic ic-sm" /><b>{fmt(p.cost)}</b></span>
        {p.affordable ? <span className="ok-chip"><Icon name="check" className="ic ic-xs" />Хватает</span> : null}</span>
      <span className="pbody">
        <span className="pname">{p.name}</span>
        {p.from_school ? <span className="pfrom"><Icon name="school" className="ic ic-xs" />от администрации школы</span> : null}
        <span className="pdesc">{p.desc || ""}</span>
        <span className="pfoot">{status}</span>
      </span>
    </button>
  );
}

function PrizeRow({ p, data }: { p: Prize; data: MeData }) {
  const pct = cardPct(data.student.total_stars, p.cost);
  return (
    <button className="prow" onClick={p.affordable ? () => openCelebrate(p.id) : undefined}
            aria-label={`${p.name}, ${p.cost} ${starWord(p.cost)}`}>
      <Img src={p.image} className="prow-img" />
      <span className="prow-mid">
        <span className="prow-name">{p.name}</span>
        {p.from_school ? <span className="pfrom"><Icon name="school" className="ic ic-xs" />от администрации школы</span> : null}
        {p.affordable
          ? <span className="ok-chip"><Icon name="check" className="ic ic-xs" />{data.self_buy ? "Можно купить" : "Можно забрать"}</span>
          : <span className="prow-bar"><span className="pbar"><i style={{ width: `${pct}%` }} /></span><span className="still">{`ещё ${p.left} ★`}</span></span>}
      </span>
      <span className="price-plain"><StarIc className="ic ic-sm" /><b>{fmt(p.cost)}</b></span>
    </button>
  );
}

function PrizesHost({ data, list }: { data: MeData | null; list: boolean }) {
  const filter = useCabinet((s) => s.filter);
  const goal = useCabinet((s) => s.goal);
  const theme = useTheme();
  if (!data) return <div id="prizesHost" />;
  const { ok, all } = orderedPrizes(data.prizes);
  const shown = filter === "ready" ? ok : all;
  let body;
  if (!data.prizes.length) {
    body = <div className="empty-card ruled-bg"><Icon name="gift" className="ic ic-xl" /><b>Призов пока нет</b>Учитель скоро добавит их в витрину.</div>;
  } else if (!shown.length) {
    const { prize: nx } = nextPrize(data.prizes, goal);
    body = (
      <div className="empty-card ruled-bg">
        <span className="empty-ring"><Icon name="star-line" className="ic ic-lg" /></span>
        <b>Пока не хватает ни на один приз</b>
        {nx ? <span>{`Ближайший — ${quoted(nx.name)}: ещё `}<span className="still">{`${nx.left} ★`}</span>. Звёзды ставят на уроке, до 5 за раз.</span> : null}
        <button className="btn btn-outline" onClick={() => setFilter("all")}>Смотреть все призы</button>
      </div>
    );
  } else if (list) {
    body = <div className="plist">{shown.map((p) => <PrizeRow key={p.id} p={p} data={data} />)}</div>;
  } else {
    body = <div className="cards">{shown.map((p, i) => <PrizeCard key={p.id} p={p} index={i} data={data} goal={goal} theme={theme} />)}</div>;
  }
  return <div id="prizesHost">{body}</div>;
}

export function PrizesView({ className }: { className: string }) {
  const data = useCabinet((s) => s.data);
  const filter = useCabinet((s) => s.filter);
  const savedView = useCabinet((s) => s.savedView);
  const theme = useTheme();
  const list = Boolean(data) && prizeView(savedView, theme) === "list";
  const toggleLabel = list ? "Показать плиткой" : "Показать списком";
  const readyCount = data ? orderedPrizes(data.prizes).ok.length : null;
  return (
    <section className={className} id="view-prizes">
      <Hero />
      <div className="pad">
        <Orders data={data} />
        <div className="sec-head">
          <h2 className="eyebrow">Витрина призов</h2>
          <button className="view-toggle only-clear-flex" id="viewToggle" onClick={toggleView} aria-label={toggleLabel} title={toggleLabel}>
            <span><svg className="ic"><use href={list ? "#i-grid" : "#i-list"} /></svg></span>
          </button>
        </div>
        <div className="seg filter" role="tablist" aria-label="Фильтр призов">
          <button role="tab" id="filterAll" aria-selected={filter === "all"} onClick={() => setFilter("all")}>Все</button>
          <button role="tab" id="filterReady" aria-selected={filter === "ready"} onClick={() => setFilter("ready")}>
            {readyCount === null ? "Уже доступны" : `Уже доступны (${readyCount})`}
          </button>
        </div>
        <PrizesHost data={data} list={list} />
      </div>
    </section>
  );
}
