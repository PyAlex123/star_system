/* «Отметки преподавателей» (администратор): «Сегодня», «Лента», «Очередь», «Отчёт», «Календарь», «Журнал», «Настройки»,
   окна урока, решения, календаря, разового урока и «Место на карте». Старая панель — /teacher, новая — /teacher-next
   (qa.ts → panelFor). Данные отметок кладёт scripts/qa_seed.py (_seed_checkin): точка школы 1, двое отмечающихся,
   отметки 23 и 25 ноября, праздник 8 декабря; «нет отметки» ставит тик планировщика при запуске сервера.
   Карты (Leaflet) — под маской, подложка карты не грузится (запросы к tile.openstreetmap.org обрываются).
   Изменяющие сценарии — на своих датах для каждого проекта и с возвратом: разовый урок, праздник/отмена/замена,
   правила, точка школы. */
import type { Page } from "@playwright/test";
import { expect, loginStaff, PANEL_ROOTS, recordMutations, scene, test, toTop } from "./fixtures";
import { panelFor } from "./qa";

const shot = (page: Page, name: string) =>
  scene(page, name, { roots: PANEL_ROOTS, mask: [page.locator(".ck-mapbox"), page.locator(".loc-mapbox")] });

function projectIndex(name: string): number {
  const theme = ["notebook", "quest", "sky", "clear", "sticker", "clear-dark"].indexOf(name.replace(/-(phone|desktop)$/, ""));
  return theme * 2 + (name.endsWith("-desktop") ? 1 : 0);
}

const host = (page: Page) => page.locator("#checkinHost");
const toast = (page: Page, text: string) => expect(page.locator(".toast.success").last()).toContainText(text);
/** Окно открылось и поставило фокус в первое поле (через 40 мс): раньше набранный текст ушёл бы не в то поле. */
const focused = (page: Page, selector: string) => expect(page.locator(selector)).toBeFocused();
/** Уведомление живёт 3,4 с: следующий снимок не должен зависеть от того, успело ли погаснуть прежнее. */
const noToasts = (page: Page) => expect(page.locator("#toastHost .toast")).toHaveCount(0, { timeout: 10_000 });

async function open(page: Page) {
  await page.route("https://tile.openstreetmap.org/**", (route) => route.abort());
  // «Нет отметки» ставит первый тик планировщика — после запуска сервера
  await expect.poll(async () => (await (await page.request.get("/healthz")).json()).checkin?.last_tick ?? null,
                    { timeout: 30_000 }).not.toBeNull();
  await loginStaff(page, "admin");
  await page.goto(`${panelFor("checkin")}#checkin`);
  await expect(page.locator("#page-checkin")).toHaveClass(/active/);
  await expect(host(page).locator(".ck-toolbar").first()).toBeVisible();
  await page.waitForLoadState("networkidle");
}

async function tab(page: Page, name: string, ready: string) {
  await page.locator(`#checkinTabs [data-tab=${name}]`).click();
  await expect(page.locator(`#checkinTabs [data-tab=${name}]`)).toHaveAttribute("aria-selected", "true");
  await expect(host(page).locator(ready).first()).toBeVisible();
  await page.waitForLoadState("networkidle");
}

test.describe("«Отметки»", () => {
  test("«Сегодня»: что мешает, плитки, строка учителя, вчера", async ({ page }) => {
    await open(page);
    await shot(page, "checkin-today");
    await host(page).locator(".ck-group").first().click();
    await expect(host(page).locator(".ck-group-lessons")).toBeVisible();
    await toTop(page);
    await shot(page, "checkin-today-open");
    await host(page).getByRole("button", { name: "Предыдущий день" }).click();
    await expect(host(page).locator(".week-nav .btn")).toContainText("24 ноября");
    await page.waitForLoadState("networkidle");
    await shot(page, "checkin-yesterday");
  });

  test("«Лента»: точки и кругляшки", async ({ page }) => {
    await open(page);
    await tab(page, "feed", ".ck-feed");
    await shot(page, "checkin-feed");
  });

  test("«Очередь»: выбор, решение по всем, окно урока", async ({ page }) => {
    await open(page);
    await tab(page, "queue", ".ck-row.pick");
    await shot(page, "checkin-queue");
    await page.locator("#ckPickAll").check();
    await expect(page.locator("#ckPickedLabel")).toHaveText("Выбрано: 2");
    await page.locator("#ckBulkApprove").click();
    await expect(page.locator("#modalCheckinDecide.open")).toBeVisible();
    await page.locator("#ckDecideReason").fill("Директор подтвердил, что уроки были");
    await shot(page, "checkin-decide-bulk");
    await page.locator("#modalCheckinDecide .btn-ghost").click();
    await expect(page.locator("#modalCheckinDecide.open")).toHaveCount(0);
    await host(page).locator(".ck-row.pick").filter({ hasText: "7-Б" }).getByRole("button", { name: "Подробнее" }).click();
    await expect(page.locator("#modalCheckinLesson.open #ckLessonBody .ck-facts")).toBeVisible();
    await toTop(page);
    await shot(page, "checkin-lesson");
  });

  test("«Отчёт»: месяц и прошлый месяц", async ({ page }) => {
    await open(page);
    await tab(page, "report", ".stat-tiles");
    await shot(page, "checkin-report");
    await host(page).getByRole("button", { name: "Предыдущий месяц" }).click();
    await expect(host(page).locator(".week-nav .btn")).toHaveText("октябрь 2026");
    await page.waitForLoadState("networkidle");
    await shot(page, "checkin-report-prev");
  });

  test("«Календарь» и его окна", async ({ page }) => {
    await open(page);
    await tab(page, "calendar", ".ck-ex");
    await shot(page, "checkin-calendar");
    await host(page).getByRole("button", { name: "Добавить" }).click();
    await expect(page.locator("#modalCheckinException.open")).toBeVisible();
    await shot(page, "checkin-exception");
    await page.locator("#ckExKind [data-kind=substitute]").click();
    await expect(page.locator("#ckExSubField")).toBeVisible();
    await shot(page, "checkin-exception-sub");
    await page.locator("#modalCheckinException .btn-ghost").click();
    await host(page).getByRole("button", { name: "Разовый урок" }).click();
    await expect(page.locator("#modalCheckinOneOff.open")).toBeVisible();
    await shot(page, "checkin-oneoff");
  });

  test("«Журнал» и «Настройки»", async ({ page }) => {
    await open(page);
    await tab(page, "audit", ".ck-audit");
    await shot(page, "checkin-audit");
    await tab(page, "settings", "#ckSettingsForm");
    await shot(page, "checkin-settings");
  });

  test("разовый урок, отмена и возврат — с причиной", async ({ page }, info) => {
    const day = String(projectIndex(info.project.name) + 1).padStart(2, "0");
    const requests = recordMutations(page);
    await open(page);
    await host(page).getByRole("button", { name: "Разовый урок" }).click();
    await focused(page, "#ckOneDate");
    await page.locator("#ckOneDate").fill(`2027-03-${day}`);
    await page.locator("#ckOneRoom").fill("12");
    await page.locator("#ckOneReason").fill("Перенос с пятницы");
    await expect(page.locator("#ckOneReason")).toHaveValue("Перенос с пятницы");
    await page.locator("#modalCheckinOneOff").getByRole("button", { name: "Добавить урок" }).click();
    await toast(page, "Урок добавлен");
    await expect(host(page).locator(".week-nav .btn")).toContainText(`${parseInt(day, 10)} марта`);
    await page.waitForLoadState("networkidle");
    await shot(page, "checkin-oneoff-added");
    await noToasts(page);
    await host(page).locator(".ck-row").first().click();
    await expect(page.locator("#modalCheckinLesson.open #ckLessonBody .ck-facts")).toBeVisible();
    await shot(page, "checkin-oneoff-lesson");
    await page.locator("#ckLessonActions").getByRole("button", { name: "Отменить урок" }).click();
    await page.locator("#ckDecideReason").fill("Класс уехал на экскурсию");
    await shot(page, "checkin-decide-cancel");
    await page.locator("#ckDecideSubmit").click();
    await toast(page, "Сохранено");
    await expect(page.locator("#ckLessonActions").getByRole("button", { name: "Вернуть урок" })).toBeVisible();
    await page.waitForLoadState("networkidle");
    await shot(page, "checkin-oneoff-cancelled");
    await page.locator("#ckLessonActions").getByRole("button", { name: "Вернуть урок" }).click();
    await page.locator("#ckDecideReason").fill("Экскурсию перенесли");
    await page.locator("#ckDecideSubmit").click();
    await expect(page.locator("#ckLessonActions").getByRole("button", { name: "Отменить урок" })).toBeVisible();
    await page.waitForLoadState("networkidle");
    await requests.expectSame("checkin-oneoff");
  });

  test("праздник, отмена, замена — в календарь и обратно", async ({ page }, info) => {
    const day = String(projectIndex(info.project.name) + 1).padStart(2, "0");
    const requests = recordMutations(page);
    await open(page);
    await tab(page, "calendar", ".ck-ex");
    const add = async (kind: string, from: string, fill: () => Promise<void>, reason: string) => {
      await host(page).getByRole("button", { name: "Добавить" }).click();
      await focused(page, "#ckExFrom");
      await page.locator(`#ckExKind [data-kind=${kind}]`).click();
      await page.locator("#ckExFrom").fill(from);
      await page.locator("#ckExTo").fill(from);
      await fill();
      await page.locator("#ckExReason").fill(reason);
      await page.locator("#modalCheckinException").getByRole("button", { name: "Сохранить" }).click();
      await toast(page, "Добавлено в календарь");
      await expect(page.locator("#modalCheckinException.open")).toHaveCount(0);
      await page.waitForLoadState("networkidle");
    };
    await add("holiday", `2027-04-${day}`, async () => {
      await page.locator("#ckExSchool").selectOption("1");
    }, "Навруз");
    await add("cancel", `2027-05-${day}`, async () => {
      await page.locator("#ckExTeacher").selectOption({ index: 2 });
    }, "Болеет");
    await add("substitute", `2027-06-${day}`, async () => {
      await page.locator("#ckExTeacher").selectOption({ index: 2 });
      await page.locator("#ckExSub").selectOption({ index: 1 });
    }, "Замена на время отпуска");
    await noToasts(page);
    await toTop(page);
    await shot(page, "checkin-calendar-added");
    for (let i = 0; i < 3; i += 1) {
      const rows = await host(page).locator(".ck-ex").count();
      await host(page).locator(".ck-ex").filter({ hasText: "2027" }).first().getByRole("button", { name: "Убрать" }).click();
      await page.locator("#confirmBtn").click();
      await toast(page, "Убрано");
      await expect(host(page).locator(".ck-ex")).toHaveCount(rows - 1);
      await page.waitForLoadState("networkidle");
    }
    await requests.expectSame("checkin-calendar");
  });

  test("правила: сохранить и вернуть", async ({ page }) => {
    const requests = recordMutations(page);
    await open(page);
    await tab(page, "settings", "#ckSettingsForm");
    const remind = page.locator("#ckSet_remind_before_min");
    const before = await remind.inputValue();
    await remind.fill("15");
    await page.locator("#ckSettingsForm + .modal-actions .btn").click();
    await toast(page, "Настройки сохранены");
    await expect(page.locator("#ckSet_remind_before_min")).toHaveValue("15");
    await page.waitForLoadState("networkidle");
    await shot(page, "checkin-settings-saved");
    await page.locator("#ckSet_remind_before_min").fill(before);
    await page.locator("#ckSettingsForm + .modal-actions .btn").click();
    await expect(page.locator("#ckSet_remind_before_min")).toHaveValue(before);
    await page.waitForLoadState("networkidle");
    await requests.expectSame("checkin-settings");
  });

  test("«Место на карте» из «Что мешает отметкам»", async ({ page }) => {
    const requests = recordMutations(page);
    await open(page);
    try {
      await host(page).locator(".ck-ready").getByRole("button", { name: "Место на карте" }).click();
      await focused(page, "#locationSearch");
      await page.waitForLoadState("networkidle");
      await shot(page, "checkin-location");
      await page.locator("#modalLocation .loc-manual summary").click();
      await page.locator("#locationCoords").fill("41.299500, 69.240100");
      await page.locator("#locationAddress").fill("Юнусабад, 4-й квартал");
      await page.locator("#locationRadius").fill("250");
      await expect(page.locator("#locationMap")).toBeVisible();
      await shot(page, "checkin-location-filled");
      await page.locator("#modalLocation").getByRole("button", { name: "Сохранить" }).click();
      await toast(page, "Точка школы сохранена");
      await page.waitForLoadState("networkidle");
      await requests.expectSame("checkin-location");
    } finally {
      // Школа 2 снова без точки — для следующих проектов
      const r = await page.request.put("/api/checkin/schools/2/location", { data: { address: "", lat: null, lon: null, radius_m: 150 } });
      expect(r.ok(), await r.text()).toBeTruthy();
    }
  });
});

