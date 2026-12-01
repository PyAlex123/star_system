/* Мелкие части кабинета: картинка приза, звезда, созвездие. Разметка — как у помощников static/js/app.js
   (img, starIc, constellation). */
import { useState, type CSSProperties } from "react";
import { assetUrl } from "../../../shared/api/base";
import { Icon } from "../../../shared/ui/Icon";
import { constellationShape, litStars, STAR_POINTS } from "../logic";

/** Звезда рядом с числом: icon("star", "… ic-star"). */
export function StarIc({ className = "ic" }: { className?: string }) {
  return <Icon name="star" className={`${className} ic-star`} />;
}

/** Фото приза или заглушка с подарком (img() из app.js). Класс пишется и пустым — как у старой страницы. */
export function Img({ src, className = "", alt = "" }: { src?: string | null; className?: string; alt?: string }) {
  return src
    ? <img className={className} src={assetUrl(src)} alt={alt} loading="lazy" />
    : <span className={`${className} no-img`}><Icon name="gift" className="ic ic-lg" /></span>;
}

/** Фото на карточке приза: не загрузилось — убирается, под ним заглушка .pphoto-blank. */
export function CardPhoto({ src }: { src: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return <img src={assetUrl(src)} alt="" loading="lazy" onError={() => setFailed(true)} />;
}

/** Звезда-многоугольник (водяной знак, монеты, штамп). */
export function StarPolygon() {
  return <polygon points={STAR_POINTS} />;
}

/** Созвездие: 10 звёзд-точек в форме по цене приза, горят по прогрессу. */
export function Constellation({ price, frac, small = false, draw = false, glowLast = false, h = 34 }: {
  price: number; frac: number; small?: boolean; draw?: boolean; glowLast?: boolean; h?: number;
}) {
  const S = constellationShape(price);
  const lit = litStars(frac, draw);
  return (
    <svg className="constel" viewBox="-2 0 104 60" width="100%" height={h} role="img"
         aria-label={`Созвездие: горит ${lit} из 10 звёзд`}>
      {S.e.map(([a, b], i) => {
        const on = a < lit && b < lit;
        const anim: CSSProperties | undefined = draw && on
          ? { strokeDashoffset: 1, animation: `drawLine 600ms cubic-bezier(.2,.8,.2,1) ${250 + i * 55}ms forwards` } : undefined;
        return (
          <line key={i} x1={S.p[a][0]} y1={S.p[a][1]} x2={S.p[b][0]} y2={S.p[b][1]}
                stroke={on ? "var(--star)" : "var(--line-strong)"}
                strokeWidth={on ? (small ? 1.1 : 0.7) : (small ? 0.9 : 0.5)} strokeOpacity={on ? 0.85 : 1}
                strokeLinecap="round"
                strokeDasharray={on ? (draw ? "1" : undefined) : (small ? "2.5 2.5" : "1.6 1.6")}
                pathLength={on && draw ? 1 : undefined} style={anim} />
        );
      })}
      {S.p.map(([x, y], i) => {
        const on = i < lit;
        const last = glowLast && i === lit - 1;
        const style: CSSProperties = { transformBox: "fill-box", transformOrigin: "center" };
        if (last) style.filter = "drop-shadow(0 0 2.5px var(--star))";
        if (draw) style.animation = `starOn 280ms cubic-bezier(.2,.8,.2,1) ${i * 45}ms both`;
        return (
          <circle key={i} cx={x} cy={y} r={on ? (small ? 3 : 2) : (small ? 2.2 : 1.5)} fill={on ? "var(--star)" : "var(--bg)"}
                  stroke={on ? "none" : "var(--muted)"} strokeWidth={small ? 0.9 : 0.5} strokeOpacity={0.7} style={style} />
        );
      })}
    </svg>
  );
}
