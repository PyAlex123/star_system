/* Общие настройки стенда (qa.json — тот же файл читают scripts/qa_seed.py и scripts/qa_serve.py). */
import { readFileSync } from "node:fs";

export const QA = JSON.parse(readFileSync(new URL("../qa.json", import.meta.url), "utf8")) as {
  now: string; timezone: string; port: number; prefixPort: number; passwords: Record<string, string>;
};

/** old — старый интерфейс (эталон), new — новый (сравнение). */
export const TARGET: "old" | "new" = process.env.PW_TARGET === "old" ? "old" : "new";

/** Адрес панели учителя. Пока перенос идёт, новая панель живёт на /teacher-next, и на новой стороне туда ведут только
 *  перенесённые разделы; остальные сравниваются на /teacher (их сцены не ломаются). После переключения — /teacher. */
export const PANEL_NEW = "/teacher-next";
export const PORTED = new Set(["me", "journal", "home", "lessons", "prizes", "cards", "stats", "schedule", "checkin",
                                "overview", "users", "schools"]);

/** Адрес панели для раздела: на новой стороне перенесённые — /teacher-next. */
export function panelFor(section: string): string {
  return TARGET === "new" && PORTED.has(section) ? PANEL_NEW : "/teacher";
}

/** Ученик для кабинета: Иванов Артём, 5-А (есть в базе с первого запуска). */
export const STUDENT_ID = 101;
