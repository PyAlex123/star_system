/* Стенд паритета: один и тот же сценарий снимается на старом интерфейсе (эталон) и на новом (сравнение).
   Запуск целиком — ./parity.sh (поднимает серверы с одинаковыми данными и остановленным временем).

   PW_TARGET=old — снимает эталоны (.golden/, в git не попадает), PW_TARGET=new — сравнивает с ними.
   Каждая сцена: пять тем + тёмная clear × телефон 390×844 и компьютер 1440×900. */
import { defineConfig } from "@playwright/test";
import { QA, TARGET } from "./tests/qa";

const THEMES: Array<[string, string | null]> = [
  ["notebook", null], ["quest", null], ["sky", null], ["clear", null], ["sticker", null], ["clear", "dark"],
];
const VIEWS = { phone: { width: 390, height: 844 }, desktop: { width: 1440, height: 900 } };

export default defineConfig({
  testDir: "tests",
  outputDir: "results",
  snapshotPathTemplate: "{testDir}/../.golden/{projectName}/{testFilePath}/{arg}{ext}",
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 60_000,
  reporter: [["list"], ["html", { outputFolder: "report", open: "never" }]],
  // Новый интерфейс эталонов не создаёт: сцена без эталона — ошибка, а не «новый снимок»
  updateSnapshots: TARGET === "old" ? "all" : "none",
  expect: {
    toHaveScreenshot: { maxDiffPixels: 0, animations: "disabled", caret: "hide", scale: "css" },
  },
  use: {
    baseURL: `http://127.0.0.1:${QA.port}`,
    timezoneId: QA.timezone,
    locale: "ru-RU",
    reducedMotion: "reduce",
    deviceScaleFactor: 1,
    trace: "off",
  },
  projects: THEMES.flatMap(([theme, mode]) => Object.entries(VIEWS).map(([view, viewport]) => ({
    name: `${theme}${mode ? `-${mode}` : ""}-${view}`,
    use: { viewport, theme, mode, colorScheme: mode === "dark" ? "dark" as const : "light" as const },
  }))),
});
