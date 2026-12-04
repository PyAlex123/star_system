/* Общие настройки стенда (qa.json — тот же файл читают scripts/qa_seed.py и scripts/qa_serve.py). */
import { readFileSync } from "node:fs";

export const QA = JSON.parse(readFileSync(new URL("../qa.json", import.meta.url), "utf8")) as {
  now: string; timezone: string; port: number; prefixPort: number; passwords: Record<string, string>;
};

/** old — старый интерфейс (эталон), new — новый (сравнение). */
export const TARGET: "old" | "new" = process.env.PW_TARGET === "old" ? "old" : "new";

/** Адрес панели учителя: и старая (эталон), и новая панель живут на /teacher. Во время переноса новая была на
 *  /teacher-next; сцены зовут panelFor(раздел), чтобы адрес был в одном месте. */
export function panelFor(section: string): string {
  void section;
  return "/teacher";
}

/** Ученик для кабинета: Иванов Артём, 5-А (есть в базе с первого запуска). */
export const STUDENT_ID = 101;
