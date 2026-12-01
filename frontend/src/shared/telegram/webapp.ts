/* Telegram Web App: обёртка над window.Telegram.WebApp (скрипт telegram-web-app.js с telegram.org).
   Страница открыта в Telegram, если у WebApp есть initData — подпись, по которой сервер узнаёт человека.
   Методы есть не во всех версиях клиента: вызовы — через try и необязательные ?.(). */

export interface TelegramWebApp {
  initData: string;
  colorScheme?: "light" | "dark";
  ready?: () => void;
  expand?: () => void;
  close?: () => void;
  onEvent?: (event: string, handler: () => void) => void;
  setHeaderColor?: (color: string) => void;
  setBackgroundColor?: (color: string) => void;
  setBottomBarColor?: (color: string) => void;
  showConfirm?: (text: string, callback: (ok: boolean) => void) => void;
  disableVerticalSwipes?: () => void;
  enableClosingConfirmation?: () => void;
  disableClosingConfirmation?: () => void;
  BackButton?: { show?: () => void; hide?: () => void; onClick?: (handler: () => void) => void };
  HapticFeedback?: {
    impactOccurred?: (style: string) => void;
    notificationOccurred?: (type: string) => void;
  };
  [key: string]: unknown;
}

declare global {
  interface Window { Telegram?: { WebApp?: TelegramWebApp } }
}

export const TELEGRAM_SCRIPT = "https://telegram.org/js/telegram-web-app.js";

export function webApp(): TelegramWebApp | null {
  return window.Telegram?.WebApp ?? null;
}

/** Открыто ли внутри Telegram (есть подпись initData). */
export function insideTelegram(): boolean {
  return Boolean(webApp()?.initData);
}

/** Подключить скрипт Telegram, если его ещё нет. Ошибка загрузки — Promise с false. */
export function loadTelegram(): Promise<boolean> {
  if (window.Telegram?.WebApp) return Promise.resolve(true);
  return new Promise((resolve) => {
    const script = document.createElement("script");
    script.src = TELEGRAM_SCRIPT;
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.head.appendChild(script);
  });
}

/** Отклик вибрацией: лёгкий толчок, успех или ошибка. Вне Telegram — ничего. */
export function haptic(type: "impact" | "success" | "error" = "impact"): void {
  const feedback = webApp()?.HapticFeedback;
  if (!feedback) return;
  try {
    if (type === "success" || type === "error") feedback.notificationOccurred?.(type);
    else feedback.impactOccurred?.("light");
  } catch { /* старые версии Telegram — не страшно */ }
}

/** Кнопка «Назад» Telegram: видна, пока открыта шторка. */
export function backButton(show: boolean): void {
  if (!insideTelegram()) return;
  try {
    if (show) webApp()!.BackButton?.show?.();
    else webApp()!.BackButton?.hide?.();
  } catch { /* старый клиент */ }
}

/** Подтверждение: в Telegram — родное окно (привычнее, не блокируется WebView), иначе — confirm браузера. */
export function confirmAction(text: string): Promise<boolean> {
  const tg = webApp();
  return new Promise((resolve) => {
    if (insideTelegram() && typeof tg?.showConfirm === "function") {
      tg.showConfirm(text, (ok) => resolve(Boolean(ok)));
      return;
    }
    resolve(window.confirm(text));
  });
}
