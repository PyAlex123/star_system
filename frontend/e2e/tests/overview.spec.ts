/* «Обзор» (#overview, администратор): кто сейчас на занятии, плитки, табель за месяц (прошлый и следующий), окно дня
   табеля и переход к этому дню в «Отметках», окна «Передать урок», «Убрать урок» и «Каникулы и праздники». Старая
   панель — /teacher, новая — /teacher-next (qa.ts → panelFor). Данные — scripts/qa_seed.py (_seed_checkin): отметки 23 и 25 ноября, праздник
   8 декабря; «нет отметки» ставит тик планировщика при запуске сервера. Изменяющий сценарий — каникулы на свой день
   декабря для каждого проекта: добавить и убрать (с журналом запросов). */
import type { APIRequestContext, Page } from "@playwright/test";
import { expect, loginStaff, PANEL_ROOTS, recordMutations, scene, test, toTop } from "./fixtures";
import { panelFor, QA } from "./qa";

/** Карты отметок (на странице сотрудника, в «Отметках») — под маской, подложка карты не грузится. */
const shot = (page: Page, name: string) => scene(page, name, { roots: PANEL_ROOTS, mask: [page.locator(".ck-mapbox")] });

function projectIndex(name: string): number {
  const theme = ["notebook", "quest", "sky", "clear", "sticker", "clear-dark"].indexOf(name.replace(/-(phone|desktop)$/, ""));
  return theme * 2 + (name.endsWith("-desktop") ? 1 : 0);
}

const toast = (page: Page, text: string) => expect(page.locator(".toast.success").last()).toContainText(text);
/** Уведомление живёт 3,4 с: следующий снимок не должен зависеть от того, успело ли погаснуть прежнее. */
const noToasts = (page: Page) => expect(page.locator("#toastHost .toast")).toHaveCount(0, { timeout: 10_000 });

/** Окно открылось и через 40 мс поставило фокус в первое поле: вводить — только после этого. */
async function modalReady(page: Page, id: string) {
  await expect(page.locator(`#${id}`)).toBeVisible();
  await expect(page.locator(`#${id} :focus`)).toHaveCount(1);
}

async function adminApi(playwright: { request: { newContext: (o: object) => Promise<APIRequestContext> } }, baseURL: string) {
  const api = await playwright.request.newContext({ baseURL });
  expect((await api.post("/api/auth/teacher", { data: { login: "admin", password: QA.passwords.admin } })).ok()).toBeTruthy();
  return api;
}

async function open(page: Page) {
  await page.route("https://tile.openstreetmap.org/**", (route) => route.abort());
  // «Нет отметки» ставит первый тик планировщика — после запуска сервера
  await expect.poll(async () => (await (await page.request.get("/healthz")).json()).checkin?.last_tick ?? null,
                    { timeout: 30_000 }).not.toBeNull();
  await loginStaff(page, "admin");
  await page.goto(`${panelFor("overview")}#overview`);
  await expect(page.locator("#page-overview")).toHaveClass(/active/);
  await expect(page.locator("#ovSheet .ov-sheet")).toBeVisible();
  await page.waitForLoadState("networkidle");
}

const ovPage = (page: Page) => page.locator("#page-overview");
const month = (page: Page) => page.locator("#ovMonthLabel");
/** Клетка табеля учителя за день месяца. */
const dayCell = (page: Page, who: string, day: number) =>
  page.locator("#ovSheet tr.ov-t").filter({ hasText: who }).locator("td.c").nth(day - 1).locator("button");
/** Окно открывается сначала: старое окно помнит прокрутку прошлого открытия, новое — нет. */
const modalTop = (page: Page, id: string) => page.locator(`#${id} .modal`).evaluate((el) => { el.scrollTop = 0; });

test.describe("«Обзор»", () => {
  test("сейчас, плитки и табель", async ({ page }) => {
    await open(page);
    await expect(page.locator("#ovNow")).not.toBeEmpty();
    await shot(page, "overview");
  });

  test("прошлый и следующий месяц", async ({ page }) => {
    await open(page);
    await ovPage(page).getByRole("button", { name: "Предыдущий месяц" }).click();
    await expect(month(page)).toHaveText("октябрь 2026");
    await expect(page.locator("#ovSheet .ov-sheet")).toBeVisible();
    await page.waitForLoadState("networkidle");
    await toTop(page);
    await shot(page, "overview-prev-month");
    await month(page).click();
    await expect(month(page)).toHaveText("ноябрь 2026");
    await ovPage(page).getByRole("button", { name: "Следующий месяц" }).click();
    await expect(month(page)).toHaveText("декабрь 2026");
    await page.waitForLoadState("networkidle");
    await toTop(page);
    await shot(page, "overview-next-month");
  });

  test("окно дня, «Передать урок», «Убрать урок», день в «Отметках»", async ({ page }) => {
    await open(page);
    await dayCell(page, "Каримова", 23).click();
    await expect(page.locator("#modalInfo .ov-day")).toBeVisible();
    await shot(page, "overview-day");
    await page.locator("#modalInfo").getByRole("button", { name: "Передать…" }).first().click();
    await modalReady(page, "modalSheetAction");
    await expect(page.locator("#sheetActTeacherField")).toBeVisible();
    await shot(page, "overview-transfer");
    await page.locator("#modalSheetAction").getByRole("button", { name: "Отмена" }).click();
    await expect(page.locator("#modalSheetAction")).toBeHidden();
    await dayCell(page, "Каримова", 24).click();
    await expect(page.locator("#modalInfo .ov-day")).toBeVisible();
    await modalTop(page, "modalInfo");
    await shot(page, "overview-day-24");
    await page.locator("#modalInfo").getByRole("button", { name: "Убрать" }).first().click();
    await modalReady(page, "modalSheetAction");
    await expect(page.locator("#sheetActTeacherField")).toBeHidden();
    await modalTop(page, "modalSheetAction");
    await shot(page, "overview-void");
    await page.keyboard.press("Escape");
    await expect(page.locator("#modalSheetAction")).toBeHidden();
    // Уроки до начала отметок (в данных стенда — до 30.11) идут «по расписанию» и без окна урока: из окна дня — в
    // «Отметки» на этот день (окно урока снимает checkin.spec.ts)
    await dayCell(page, "Каримова", 23).click();
    await page.locator("#modalInfo").getByRole("button", { name: "Открыть этот день в «Отметках»" }).click();
    await expect(page.locator("#page-checkin")).toHaveClass(/active/);
    await expect(page.locator("#checkinHost .week-nav .btn")).toContainText("23 ноября");
    await page.waitForLoadState("networkidle");
    await toTop(page);
    await shot(page, "overview-to-checkin");
  });

  test("«Каникулы и праздники»: ноябрь и декабрь", async ({ page }) => {
    await open(page);
    await ovPage(page).getByRole("button", { name: "Каникулы…" }).click();
    await modalReady(page, "modalSheetHoliday");
    await shot(page, "overview-holidays");
    await page.keyboard.press("Escape");
    await expect(page.locator("#modalSheetHoliday")).toBeHidden();
    await ovPage(page).getByRole("button", { name: "Следующий месяц" }).click();
    await expect(month(page)).toHaveText("декабрь 2026");
    await page.waitForLoadState("networkidle");
    await ovPage(page).getByRole("button", { name: "Каникулы…" }).click();
    await modalReady(page, "modalSheetHoliday");
    await expect(page.locator("#sheetHolList .ov-hol-row")).toHaveCount(1);
    await modalTop(page, "modalSheetHoliday");
    await shot(page, "overview-holidays-dec");
  });

  test("из табеля — на страницу сотрудника", async ({ page }) => {
    await open(page);
    await page.locator("#ovSheet").getByRole("button", { name: "Юсупов Бобур" }).click();
    await expect(page.locator("#page-users")).toHaveClass(/active/);
    await expect(page.locator("#staffPage .sp-head h1")).toContainText("Юсупов Бобур");
    await expect(page.locator("#staffWork .me-tiles")).toBeVisible();
    await page.waitForLoadState("networkidle");
    await toTop(page);
    await shot(page, "overview-to-staff");
  });
});

test.describe("«Обзор»: все школы", () => {
  test.use({ scope: "all" });

  test("начальная страница администратора", async ({ page }) => {
    await expect.poll(async () => (await (await page.request.get("/healthz")).json()).checkin?.last_tick ?? null,
                      { timeout: 30_000 }).not.toBeNull();
    await page.route("https://tile.openstreetmap.org/**", (route) => route.abort());
    await loginStaff(page, "admin");
    await page.goto(panelFor("overview"));
    await expect(page.locator("#page-overview")).toHaveClass(/active/);
    await expect(page.locator("#ovSheet .ov-sheet")).toBeVisible();
    await page.waitForLoadState("networkidle");
    await shot(page, "overview-all");
  });
});

test.describe("«Обзор»: изменения — запросы", () => {
  test("каникулы: добавить и убрать", async ({ page, playwright, baseURL }, info) => {
    const day = `2026-12-${String(14 + projectIndex(info.project.name)).padStart(2, "0")}`;
    const reason = "Зимние каникулы стенда";
    const requests = recordMutations(page);
    try {
      await open(page);
      await ovPage(page).getByRole("button", { name: "Следующий месяц" }).click();
      await expect(month(page)).toHaveText("декабрь 2026");
      await page.waitForLoadState("networkidle");
      await ovPage(page).getByRole("button", { name: "Каникулы…" }).click();
      await modalReady(page, "modalSheetHoliday");
      await page.locator("#sheetHolName").fill(reason);
      await page.locator("#sheetHolFrom").fill(day);
      await page.locator("#sheetHolTo").fill(day);
      await page.locator("#sheetHolScope").selectOption("");
      await page.locator("#sheetHolSchool").selectOption("1");
      await page.locator("#modalSheetHoliday").getByRole("button", { name: "Добавить" }).click();
      await toast(page, `${reason}: `);
      await expect(page.locator("#sheetHolList .ov-hol-row")).toHaveCount(2);
      await noToasts(page);
      await page.waitForLoadState("networkidle");
      await modalTop(page, "modalSheetHoliday");
      await shot(page, "overview-holiday-added");
      await page.locator("#sheetHolList .ov-hol-row").filter({ hasText: reason }).getByRole("button", { name: "Убрать" }).click();
      await toast(page, "Каникулы убраны");
      await expect(page.locator("#sheetHolList .ov-hol-row")).toHaveCount(1);
      await page.waitForLoadState("networkidle");
      await requests.expectSame("overview-holiday");
    } finally {
      // Что не успели убрать — убрать (календарь «Отметок» и табель снимают другие сцены)
      const api = await adminApi(playwright, baseURL!);
      const list = await (await api.get("/api/checkin/exceptions?date_from=2026-12-01&date_to=2026-12-31")).json();
      for (const e of list.exceptions as Array<{ id: number; reason: string }>) {
        if (e.reason === reason) await api.delete(`/api/checkin/exceptions/${e.id}`);
      }
      await api.dispose();
    }
  });
});
