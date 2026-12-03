/* «Все школы»: у кого школ больше одной (учитель стенда ведёт уроки в обеих, администратор видит все), панель
   открывается без выбранной школы — разделы по всем школам; открыл класс — панель на время в его школе,
   «← Все классы» и другой раздел возвращают «Все школы». Вкладка — новая: без запомненного выбора школы. */
import type { Page } from "@playwright/test";
import { expect, loginStaff, PANEL_ROOTS, scene, test, toTop } from "./fixtures";
import { panelFor } from "./qa";

test.use({ scope: "all" });

type Who = "teacher" | "admin";
const shot = (page: Page, name: string) => scene(page, name, { roots: PANEL_ROOTS });

async function open(page: Page, section: string, who: Who, hash = section) {
  await loginStaff(page, who);
  await page.goto(`${panelFor(section)}#${hash}`);
  await expect(page.locator(`#page-${section}`)).toHaveClass(/active/);
  await expect(page.locator("#schoolLabel")).not.toHaveText("—");
  await page.waitForLoadState("networkidle");
}

test.describe("«Все школы»", () => {
  for (const who of ["teacher", "admin"] as const) {
    test(`«Главная»: ${who}`, async ({ page }) => {
      await open(page, "home", who);
      await expect(page.locator("#schoolLabel")).toHaveText("Все школы");
      await shot(page, `scope-home-${who}`);
    });
  }

  test("меню школ", async ({ page }) => {
    await open(page, "home", "teacher");
    await page.locator("#schoolMenu .chip-btn").click();
    await expect(page.locator("#schoolMenu")).toHaveClass(/open/);
    await shot(page, "scope-school-menu");
  });

  test("журнал по школам; класс — на время в его школе, «Все классы» — обратно", async ({ page }) => {
    await open(page, "journal", "teacher");
    await shot(page, "scope-journal");
    await page.locator("#classTiles .class-tile", { hasText: "Робототехника" }).click();
    await expect(page.locator("#journalTitle .j-class")).toHaveText("Робототехника");
    await expect(page.locator("#schoolLabel")).toHaveText(/Звёздочка/);
    await toTop(page);
    await shot(page, "scope-journal-class");
    await page.locator("#journalTitle .j-back").click();
    await expect(page.locator("#schoolLabel")).toHaveText("Все школы");
    await expect(page).toHaveURL(/#journal$/);
  });

  test("адрес класса — в его школу; другой раздел — снова «Все школы»", async ({ page }) => {
    await open(page, "journal", "teacher", "journal/1");
    await expect(page.locator("#journalTitle .j-class")).toHaveText("5-А");
    await expect(page.locator("#schoolLabel")).toHaveText(/Навои/);
    await page.locator('.nav button[data-page="prizes"]').click();
    await expect(page.locator("#page-prizes")).toHaveClass(/active/);
    await expect(page.locator("#schoolLabel")).toHaveText("Все школы");
    await expect(page).toHaveURL(/#prizes$/);
  });

  test("«Уроки»: класс списком по школам", async ({ page }) => {
    await open(page, "lessons", "teacher");
    await expect(page.locator("#lessonClassPick")).toBeVisible();
    await shot(page, "scope-lessons");
    await page.locator("#lessonClassPick").selectOption({ label: "Робототехника" });
    await page.locator("#lessonList .lesson-toggle").first().click();
    await shot(page, "scope-lessons-class");
  });

  test("«Призы»: общие и всех школ, «От школ»", async ({ page }) => {
    await open(page, "prizes", "admin");
    await shot(page, "scope-prizes-admin");
    await page.locator("#prizeScope").getByRole("radio", { name: /От школ/ }).click();
    await shot(page, "scope-prizes-own");
  });

  test("«Статистика»: все школы, рейтинг по школе", async ({ page }) => {
    await open(page, "stats", "teacher");
    await expect(page.locator("#statsSub")).toHaveText(/^Все школы/);
    await page.locator("#statsHost").getByRole("radio", { name: "Школа", exact: true }).click();
    await toTop(page);
    await shot(page, "scope-stats");
  });

  test("«Мой кабинет»: моя неделя", async ({ page }) => {
    await open(page, "me", "teacher");
    await expect(page.locator("#meWeekBlock")).toBeVisible();
    await shot(page, "scope-me");
  });
});
