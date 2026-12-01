/* Переключатель .seg: кнопки с role="radio" и aria-checked (стили — static/css/theme.css). */
import type { ReactNode } from "react";

export interface SegOption<T extends string> { value: T; label: ReactNode }

export function Seg<T extends string>({ options, value, onChange, label, className = "", id }: {
  options: SegOption<T>[];
  value: T;
  onChange: (value: T) => void;
  label: string;
  className?: string;
  id?: string;
}) {
  return (
    <div className={`seg ${className}`.trim()} role="radiogroup" aria-label={label} id={id}>
      {options.map((option) => (
        <button key={option.value} type="button" role="radio" aria-checked={option.value === value}
                onClick={() => onChange(option.value)}>
          {option.label}
        </button>
      ))}
    </div>
  );
}
