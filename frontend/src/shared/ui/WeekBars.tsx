/* Столбики «звёзды по неделям» (панель и кабинет). Заменяет weekBars() из static/js/common.js (строки 183–199):
   та же разметка .wk-bars; одна серия — цвет звезды, подпись недели при наведении, текст — в aria-label. */
import { plural } from "../lib/words";

export interface Week { week: string; stars: number }

function weekLabel(week: string): string {
  const [y, m, d] = week.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("ru-RU", { day: "numeric", month: "short" }).replace(".", "");
}

const word = (n: number) => plural(n, "звезда", "звезды", "звёзд");

export function weekBarsLabel(weeks: Week[]): string {
  return "Звёзды по неделям. " + weeks.map((w) => `неделя с ${weekLabel(w.week)}: ${w.stars} ${word(w.stars)}`).join("; ");
}

export function WeekBars({ weeks, tall = false, step }: { weeks: Week[]; tall?: boolean; step?: number }) {
  const every = step ?? (weeks.length > 8 ? 2 : 1);
  const max = Math.max(1, ...weeks.map((w) => w.stars));
  const className = ["wk-bars", tall ? "tall" : "", every > 1 ? "sparse" : ""].join(" ");
  return (
    <div className={className} role="img" aria-label={weekBarsLabel(weeks)}>
      {weeks.map((w, i) => (
        <span key={w.week} className="wk-col" title={`Неделя с ${weekLabel(w.week)}: ${w.stars} ${word(w.stars)}`}>
          <span className="wk-val">{w.stars || ""}</span>
          <span className="wk-bar" style={{ height: `calc((100% - 36px) * ${(w.stars / max).toFixed(3)})` }} />
          <span className="wk-x">{(weeks.length - 1 - i) % every === 0 ? weekLabel(w.week) : ""}</span>
        </span>
      ))}
    </div>
  );
}
