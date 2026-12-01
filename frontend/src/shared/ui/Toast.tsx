/* Всплывающие уведомления: тёмная плашка внизу по центру, слева круглый значок.
   Заменяет makeToast() из static/js/common.js (строки 80–100): та же разметка .toast-host#toastHost > .toast,
   текст — только текстом. Хост ставится один раз в корне страницы, вызывать — useToast(). */
import { useEffect } from "react";
import { create } from "zustand";
import { Icon } from "./Icon";

export type ToastKind = "" | "success" | "error";

interface ToastItem { id: number; message: string; kind: ToastKind; icon: string; leaving: boolean }

interface ToastStore {
  items: ToastItem[];
  push: (message: string, kind?: ToastKind, icon?: string) => void;
  remove: (id: number) => void;
}

let nextId = 1;
let duration = 3200;

export const useToasts = create<ToastStore>((set) => ({
  items: [],
  push: (message, kind = "", icon = "") => {
    const id = nextId++;
    const mark = icon || (kind === "error" ? "warning" : kind === "success" ? "check" : "star");
    set((s) => ({ items: [...s.items, { id, message, kind, icon: mark, leaving: false }] }));
    setTimeout(() => {
      set((s) => ({ items: s.items.map((t) => (t.id === id ? { ...t, leaving: true } : t)) }));
      setTimeout(() => set((s) => ({ items: s.items.filter((t) => t.id !== id) })), 260);
    }, duration);
  },
  remove: (id) => set((s) => ({ items: s.items.filter((t) => t.id !== id) })),
}));

/** Показать уведомление: toast("Сохранено", "success"). */
export function toast(message: string, kind: ToastKind = "", icon = ""): void {
  useToasts.getState().push(message, kind, icon);
}

export function useToast(): typeof toast {
  return toast;
}

const LEAVING = { transition: "opacity .25s, transform .25s", opacity: 0, transform: "translateY(8px)" } as const;

export function ToastHost({ duration: ms = 3200 }: { duration?: number }) {
  const items = useToasts((s) => s.items);
  useEffect(() => { duration = ms; }, [ms]);
  return (
    <div className="toast-host" id="toastHost">
      {items.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`.trim()} role={t.kind === "error" ? "alert" : "status"}
             style={t.leaving ? LEAVING : undefined}>
          <span className="toast-mark"><Icon name={t.icon} /></span>
          {t.message}
        </div>
      ))}
    </div>
  );
}
