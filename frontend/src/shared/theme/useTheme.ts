/* Тема как состояние React: перерисовка по событию themechange (applyTheme / applyMode). */
import { useSyncExternalStore } from "react";
import { currentMode, currentTheme, type Mode, type Theme } from "./theme";

function subscribe(onChange: () => void): () => void {
  document.addEventListener("themechange", onChange);
  return () => document.removeEventListener("themechange", onChange);
}

export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, currentTheme, () => "notebook" as Theme);
}

export function useMode(): Mode {
  return useSyncExternalStore(subscribe, currentMode, () => "auto" as Mode);
}
