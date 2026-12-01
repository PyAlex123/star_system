/* Telegram Web App: обёртка над window.Telegram.WebApp (скрипт telegram-web-app.js с telegram.org).
   Страница открыта в Telegram, если у WebApp есть initData — подпись, по которой сервер узнаёт человека. */

export interface TelegramWebApp {
  initData: string;
  colorScheme?: "light" | "dark";
  ready?: () => void;
  expand?: () => void;
  [key: string]: unknown;
}

declare global {
  interface Window { Telegram?: { WebApp?: TelegramWebApp } }
}

export const TELEGRAM_SCRIPT = "https://telegram.org/js/telegram-web-app.js";

export function webApp(): TelegramWebApp | null {
  return window.Telegram?.WebApp ?? null;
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
