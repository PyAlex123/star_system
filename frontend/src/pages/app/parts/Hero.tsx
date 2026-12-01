/* Шапка кабинета (#hero) и мини-шапка (#mini): аватар, имя, баланс, место, цель — у каждой темы своя
   (renderHero, goalBlock из static/js/app.js). */
import { assetUrl } from "../../../shared/api/base";
import { fmt, quoted } from "../../../shared/lib/words";
import { useTheme } from "../../../shared/theme/useTheme";
import { Icon } from "../../../shared/ui/Icon";
import { goalProgress, nextPrize, placeText, starWord } from "../logic";
import { openAvatarSheet, pinHelp, switchView, useCabinet } from "../store";
import type { MeData } from "../types";
import { Constellation, StarIc, StarPolygon } from "./bits";

function Goal({ data }: { data: MeData }) {
  const goal = useCabinet((s) => s.goal);
  const theme = useTheme();
  const { prize: nx, isGoal } = nextPrize(data.prizes, goal);
  if (!nx) {
    return <div className="all-ok"><span className="all-ok-mark"><Icon name="check" /></span>Хватает на любой приз из витрины</div>;
  }
  const bal = data.student.total_stars;
  const { frac, pct, checks, cells } = goalProgress(bal, nx.cost);
  const name = quoted(nx.name);
  const pic = nx.image ? assetUrl(nx.image) : "";
  const rem = nx.left;
  const bar = { "aria-valuenow": pct, "aria-valuemin": 0, "aria-valuemax": 100 } as const;

  if (theme === "quest") {
    return (
      <div className="goal goal-q">
        <div className="goal-q-head">
          <span><span className="hm">{isGoal ? "Цель:" : "До приза"}</span>{" "}<b>{name}</b>{" — ещё "}<b className="rem">{`${rem} ★`}</b></span>
          <button className={`pin-btn ${isGoal ? "on" : ""}`} onClick={pinHelp}
                  aria-label={isGoal ? "Снять цель — вернуть ближайший приз" : "Сделать целью другой приз — выбери булавкой в витрине"}
                  title={isGoal ? "Снять цель" : "Сделать целью другой приз"}><Icon name="pin" /></button>
        </div>
        <div className="q-path" role="progressbar" aria-label="Квест до приза" {...bar}>
          <span className="q-dash" /><span className="q-done" style={{ width: `calc((100% - 76px) * ${frac.toFixed(3)})` }} />
          {checks.map((on, k) => (
            <span key={k} className={`q-check ${on ? "on" : ""}`} style={{ left: `calc(12px + (100% - 76px) * ${k / 4})` }} />
          ))}
          <span className="q-chest">{pic ? <img src={pic} alt="" /> : <Icon name="gift" className="ic ic-lg" />}</span>
        </div>
      </div>
    );
  }
  if (theme === "sticker") {
    return (
      <div className="goal goal-k">
        <div className="goal-k-row">
          <div className="k-cells" role="progressbar" aria-label="Прогресс к призу" {...bar}>
            {Array.from({ length: 10 }, (_, k) => <span key={k} className={k < cells ? "on" : ""} />)}
          </div>
          <span className="k-thumb">{pic ? <img src={pic} alt="" /> : null}</span>
        </div>
        <div className="goal-k-text"><span>{"До приза "}<b>{name}</b></span>
          <span className="hand">{rem <= 15 ? `ещё ${rem} — почти!` : `ещё ${rem} ★`}</span></div>
      </div>
    );
  }
  if (theme === "sky") {
    return (
      <div className="goal goal-s">
        <div className="goal-s-row"><div className="grow"><Constellation price={nx.cost} frac={bal / nx.cost} h={78} glowLast /></div>
          {pic ? <img className="s-thumb" src={pic} alt="" /> : null}</div>
        <div className="goal-s-text">{`${isGoal ? "Цель — созвездие" : "Созвездие"} `}<b>{name}</b>{" — зажги ещё "}<b className="rem">{`${rem} ★`}</b></div>
      </div>
    );
  }
  // «Тетрадь отличника» и «Ясно и быстро» — полоса
  return (
    <div className="goal goal-nb">
      <div className="goal-nb-head">
        <span className="hm">{"До приза "}<b>{name}</b></span>
        <span className="left">{"осталось "}<b className="num">{rem}</b><StarIc className="ic ic-sm" /></span>
      </div>
      <div className="goal-nb-row">
        <div className="bar" role="progressbar" {...bar}><i style={{ width: `${pct}%` }} /></div>
        {pic ? <img className="nb-thumb" src={pic} alt="" /> : null}
      </div>
    </div>
  );
}

export function Hero() {
  const data = useCabinet((s) => s.data);
  const theme = useTheme();
  if (!data) return <header className="hero" id="hero" />;
  const st = data.student;
  const bal = st.total_stars;
  const place = placeText(data);
  return (
    <header className="hero" id="hero">
      {theme === "sky" ? (
        <span className="twinkle" aria-hidden="true">
          <i style={{ left: "18%", top: "22%" }} /><i style={{ left: "72%", top: "14%", animationDelay: "1.3s" }} />
          <i style={{ left: "88%", top: "58%", animationDelay: "2.6s" }} />
        </span>
      ) : null}
      <span className="q-water only-q" aria-hidden="true"><svg viewBox="0 0 24 24"><StarPolygon /></svg></span>
      <div className="hero-who">
        <button className="hero-av" onClick={openAvatarSheet} aria-label="Сменить аватар">
          <img src={assetUrl(st.avatar_url)} alt="" />
          <span className="hero-pen"><Icon name="pencil" className="ic ic-xs" /></span>
        </button>
        <div className="hero-id">
          <div className="hero-name">{st.name}</div>
          <div className="hero-chips">
            {st.school_name ? <span className="hchip"><Icon name="school" className="ic ic-xs" />{st.school_name}</span> : null}
            <span className="hchip"><Icon name="users" className="ic ic-xs" />{st.class_name}</span>
          </div>
        </div>
      </div>
      <div className="hero-bal">
        <div className="col-gap2">
          <span className="hero-caps">Накоплено</span>
          <span className="counter"><StarIc className="ic counter-star" /><span className="bal-num">{fmt(bal)}</span><span className="bal-word">{starWord(bal)}</span></span>
        </div>
        {place ? (
          <button className="place-btn" onClick={() => switchView("rating")} aria-label="Открыть рейтинг">
            <Icon name="medal" className="ic ic-sm" />{place}
          </button>
        ) : null}
      </div>
      <Goal data={data} />
    </header>
  );
}

/** Мини-шапка: на «Призах» — после прокрутки за 200 px, на остальных вкладках — всегда. */
export function Mini({ shown }: { shown: boolean }) {
  const data = useCabinet((s) => s.data);
  const st = data?.student;
  return (
    <div className={`mini${shown ? " shown" : ""}`} id="mini">
      <button className="mini-av" onClick={openAvatarSheet} aria-label="Сменить аватар">
        <img id="miniAvatar" alt="" src={st ? assetUrl(st.avatar_url) : undefined} />
      </button>
      <span className="mini-name" id="miniName">{st?.name}</span>
      <span className="mini-pill" id="miniPill" aria-label={st ? `Баланс: ${st.total_stars} ${starWord(st.total_stars)}` : undefined}>
        {st ? <><Icon name="star" className="ic ic-sm" /><span className="num">{fmt(st.total_stars)}</span></> : null}
      </span>
    </div>
  );
}
