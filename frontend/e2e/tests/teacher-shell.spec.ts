/* Каркас панели учителя и «Мой кабинет» (#me): меню по ролям и школам, меню школ, «Оформление школы», окна телефона
   и пароля, «Ещё» на телефоне, выход. Старая панель — /teacher, новая — /teacher-next (qa.ts → panelFor).
   Разметка сравнивается по частям каркаса (PANEL_ROOTS): у старой панели скрытые разделы всегда в разметке. */
import type { Page } from "@playwright/test";
import { expect, loginStaff, PANEL_ROOTS, recordMutations, scene, test } from "./fixtures";
import { panelFor } from "./qa";

async function openMe(page: Page, who: "admin" | "teacher" | "direktor" | "yusupov") {
  await loginStaff(page, who);
  await page.goto(`${panelFor("me")}#me`);
  await expect(page.locator("#page-me")).toHaveClass(/active/);
  await expect(page.locator("#profileName")).not.toHaveText("—");
  await expect(page.locator("#meRules")).not.toHaveText("Загружаем…");
}

const shot = (page: Page, name: string) => scene(page, name, { roots: PANEL_ROOTS });

test.describe("панель: «Мой кабинет» по ролям", () => {
  for (const who of ["teacher", "admin", "direktor"] as const) {
    test(who, async ({ page }) => {
      await openMe(page, who);
      await shot(page, `panel-me-${who}`);
    });
  }

  test("учитель во второй школе (без наград)", async ({ page, baseURL }) => {
    await page.context().addCookies([{ name: "zv_school", value: "2", url: baseURL! }]);
    await openMe(page, "teacher");
    await expect(page.locator("body")).toHaveClass(/no-rewards/);
    await shot(page, "panel-me-school2");
  });
});

test("панель: месяц назад", async ({ page }) => {
  await openMe(page, "teacher");
  await page.getByRole("button", { name: "Предыдущий месяц" }).click();
  await expect(page.locator("#meMonthLabel")).toHaveText("октябрь 2026");
  await expect(page.locator("#meRules")).not.toHaveText("Загружаем…");
  await shot(page, "panel-me-october");
});

test("панель: меню школ и «Оформление школы»", async ({ page }) => {
  await openMe(page, "teacher");
  await page.locator("#schoolMenu .chip-btn").click();
  await expect(page.locator("#schoolMenu")).toHaveClass(/open/);
  await shot(page, "panel-school-menu");
  await page.getByRole("menuitem", { name: "Оформление школы…" }).click();
  await expect(page.locator("#modalTheme")).toBeVisible();
  await shot(page, "panel-theme");
});

test("панель: телефон и пароль", async ({ page }) => {
  const requests = recordMutations(page);
  await openMe(page, "yusupov");
  await page.locator("#page-me").getByRole("button", { name: "Изменить" }).click();
  await expect(page.locator("#myPhone")).toBeFocused();
  await page.locator("#myPhone").fill("+998 90 111-22-33");
  await shot(page, "panel-phone");
  await page.locator("#myPhone").press("Enter");
  await expect(page.locator("#profilePhone")).toHaveText("+998 90 111-22-33");
  await shot(page, "panel-phone-saved");
  await page.locator("#page-me").getByRole("button", { name: "Изменить" }).click();
  await expect(page.locator("#myPhone")).toBeFocused();
  await page.locator("#myPhone").fill("");
  await page.locator("#modalMyPhone").getByRole("button", { name: "Сохранить" }).click();
  await expect(page.locator("#profilePhone")).toHaveText("не указан");

  await page.locator("#page-me").getByRole("button", { name: "Сменить пароль" }).click();
  await expect(page.locator("#myCurrent")).toBeFocused();      // окно ставит фокус через 40 мс — ввод после него
  await page.locator("#myCurrent").fill("qa-yusupov-pass-2026");
  await page.locator("#myNew").fill("new-pass-1");
  await page.locator("#myRepeat").fill("new-pass-2");
  await page.locator("#modalMyPassword").getByRole("button", { name: "Сохранить" }).click();
  await expect(page.locator(".toast.error")).toHaveText("Новые пароли не совпадают");
  await shot(page, "panel-password-mismatch");
  await requests.expectSame("panel-phone");
});

test("панель: лист «Ещё» на телефоне", async ({ page, viewport }) => {
  test.skip((viewport?.width ?? 0) > 700, "«Ещё» — только на телефоне");
  await openMe(page, "teacher");
  await page.locator("#navMore").click();
  await expect(page.locator("#navRest")).toHaveClass(/open/);
  await shot(page, "panel-nav-more");
});

test("панель: выход", async ({ page, viewport }) => {
  const requests = recordMutations(page);
  await openMe(page, "teacher");
  if ((viewport?.width ?? 0) <= 700) await page.locator("#navMore").click();     // на телефоне — в листе «Ещё»
  await page.getByRole("button", { name: "Выйти", exact: true }).click();
  await page.waitForURL(/\/login$/);
  await requests.expectSame("panel-logout");
});
