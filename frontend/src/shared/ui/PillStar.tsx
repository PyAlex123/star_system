/* Баланс звёзд: «★ 39». Разметка .pill-star из static/css/theme.css; ★ всегда рядом с числом. */
import { fmt } from "../lib/words";
import { Icon } from "./Icon";

export function PillStar({ value, className = "" }: { value: number; className?: string }) {
  return (
    <span className={`pill-star ${className}`.trim()}>
      <Icon name="star" />
      <b>{fmt(value)}</b>
    </span>
  );
}
