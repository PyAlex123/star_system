/* «Главная» (#home): учитель в школе с наградами и без, администратор, второй учитель; «Прошлый» месяц.
   Старая панель — /teacher, новая — /teacher-next (qa.ts → panelFor). */
import type { Page } from "@playwright/test";
import { expect, loginStaff, PANEL_ROOTS, scene, test, toTop } from "./fixtures";
import { panelFor } from "./qa";

async function openHome(page: Page, who: "teacher" | "admin" | "yusupov") {
  await loginStaff(page, who);
  await page.goto(`${panelFor("home")}#home`);
  await expect(page.locator("#page-home")).toHaveClass(/active/);
  await expect(page.locator("#homeQuick .home-quick-btn").first()).toBeVisible();
  await page.waitForLoadState("networkidle");
}

const shot = (page: Page, name: string) => scene(page, name, { roots: PANEL_ROOTS });

test.describe("«Главная»", () => {
  for (const who of ["teacher", "admin", "yusupov"] as const) {
    test(who, async ({ page }) => {
      await openHome(page, who);
      await shot(page, `home-${who}`);
    });
  }

  test("учитель во второй школе (без наград)", async ({ page, baseURL }) => {
    await page.context().addCookies([{ name: "zv_school", value: "2", url: baseURL! }]);
    await openHome(page, "teacher");
    await shot(page, "home-school2");
  });

  test("итоги прошлого месяца", async ({ page }) => {
    await openHome(page, "teacher");
    await page.locator("#homeMonthSeg").getByRole("radio", { name: "Прошлый" }).click();
    await expect(page.locator("#homeMonthSeg").getByRole("radio", { name: "Прошлый" })).toHaveAttribute("aria-checked", "true");
    await toTop(page);
    await shot(page, "home-last-month");
  });

  test("из «Не отмечен» — в журнал на дату", async ({ page }) => {
    await openHome(page, "teacher");
    await page.locator("#homeTodo .home-todo").filter({ hasText: "урок не отмечен" }).first().getByRole("button", { name: "Открыть журнал" }).click();
    await expect(page.locator("#page-journal")).toHaveClass(/active/);
    await expect(page.locator("#journalClass")).toBeVisible();
    await shot(page, "home-to-journal");
  });
});
