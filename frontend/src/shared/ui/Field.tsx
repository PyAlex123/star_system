/* Поле формы .field: метка, сам ввод (children), ошибка и подсказка — разметка static/css/theme.css. */
import type { CSSProperties, ReactNode } from "react";
import { Icon } from "./Icon";

export function Field({ label, htmlFor, error, hint, children, style, className = "" }: {
  label?: ReactNode;
  htmlFor?: string;
  error?: ReactNode;
  hint?: ReactNode;
  children: ReactNode;
  style?: CSSProperties;
  className?: string;
}) {
  return (
    <div className={`field ${className}`.trim()} style={style}>
      {label !== undefined && <label htmlFor={htmlFor}>{label}</label>}
      {children}
      {error && <span className="field-error"><Icon name="warning" />{error}</span>}
      {hint && <p className="field-hint">{hint}</p>}
    </div>
  );
}
