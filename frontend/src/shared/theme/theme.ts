/* Тема оформления. Заменяет THEMES … cssToken из static/js/common.js (строки 102–135).
   Тему рисует сервер (<html data-theme data-mode>), здесь — смена без перезагрузки и запоминание
   на устройстве (cookie zv_theme / zv_mode — только про внешний вид). Событие themechange — как раньше. */
import { BASE } from "../api/base";

export const THEMES = ["notebook", "quest", "sky", "clear", "sticker"] as const;
export type Theme = (typeof THEMES)[number];
export const THEME_NAMES: Record<Theme, string> = {
  notebook: "Тетрадь отличника", quest: "Звёздный квест", sky: "Созвездие",
  clear: "Ясно и быстро", sticker: "Стикербук",
};
export const MODES = ["auto", "light", "dark"] as const;
export type Mode = (typeof MODES)[number];

export function setPrefCookie(name: string, value: string): void {
  document.cookie = `${name}=${encodeURIComponent(value)}; path=${BASE || "/"}; max-age=31536000; samesite=lax`;
}

export function currentTheme(): Theme {
  const theme = document.documentElement.dataset.theme as Theme | undefined;
  return theme && (THEMES as readonly string[]).includes(theme) ? theme : "notebook";
}

export function currentMode(): Mode {
  const mode = document.documentElement.dataset.mode as Mode | undefined;
  return mode && (MODES as readonly string[]).includes(mode) ? mode : "auto";
}

function changed(): void {
  document.dispatchEvent(new CustomEvent("themechange", { detail: currentTheme() }));
}

export function applyTheme(theme: string): void {
  if (!(THEMES as readonly string[]).includes(theme)) return;
  document.documentElement.dataset.theme = theme;
  setPrefCookie("zv_theme", theme);
  changed();
}

/** Светлая / тёмная / авто — только у «Ясно и быстро». */
export function applyMode(mode: string): void {
  if (!(MODES as readonly string[]).includes(mode)) return;
  document.documentElement.dataset.mode = mode;
  setPrefCookie("zv_mode", mode);
  changed();
}

/** Значение токена темы на элементе (по умолчанию — на <body>). */
export function cssToken(name: string, el: Element = document.body): string {
  return getComputedStyle(el).getPropertyValue(name).trim();
}
