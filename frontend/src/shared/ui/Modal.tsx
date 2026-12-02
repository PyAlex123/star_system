/* Окно: портал в <body>, разметка .backdrop.open > .modal (static/css/theme.css).
   Заменяет openModal / closeModal / topModal из static/js/teacher.js (строки 105–126):
   фокус — в первое поле через 40 мс (или на окно, focus="dialog"), при закрытии — обратно;
   Esc и щелчок по затемнению закрывают верхнее окно. role={null} — окно без роли (так размечены некоторые
   старые окна панели: паритет разметки). */
import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";

const FIRST_FIELD = "input:not([type=hidden]):not([type=file]):not([disabled]), textarea";
const stack: Array<() => void> = [];

/** Открыто ли хоть одно окно: Esc и щелчки страницы сначала уступают окну. */
export function modalOpen(): boolean { return stack.length > 0; }

function onKey(event: KeyboardEvent) {
  if (event.key === "Escape" && stack.length) {
    event.preventDefault();
    stack[stack.length - 1]();
  }
}

export function Modal({ open, onClose, children, id, className = "", style, focus = "field", labelledBy, label, role = "dialog" }: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  id?: string;
  className?: string;
  style?: CSSProperties;
  /** "field" — фокус в первое поле; "dialog" — на окно (окно для чтения: на телефоне не выскочит клавиатура). */
  focus?: "field" | "dialog";
  labelledBy?: string;
  /** aria-label окна (когда заголовка с id нет). */
  label?: string;
  role?: string | null;
}) {
  const modalRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    const close = () => closeRef.current();
    stack.push(close);
    if (stack.length === 1) document.addEventListener("keydown", onKey);
    const timer = setTimeout(() => {
      const modal = modalRef.current;
      if (!modal) return;
      const field = focus === "dialog" ? null : modal.querySelector<HTMLElement>(FIRST_FIELD);
      if (field) field.focus();
      else { modal.tabIndex = -1; modal.focus(); }
    }, 40);
    return () => {
      clearTimeout(timer);
      stack.splice(stack.indexOf(close), 1);
      if (!stack.length) document.removeEventListener("keydown", onKey);
      if (before && document.contains(before)) before.focus();
    };
  }, [open, focus]);

  if (!open) return null;
  return createPortal(
    <div className="backdrop open" id={id} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={modalRef} className={`modal ${className}`.trim()} style={style} role={role ?? undefined} aria-labelledby={labelledBy} aria-label={label}>
        {children}
      </div>
    </div>,
    document.body,
  );
}
