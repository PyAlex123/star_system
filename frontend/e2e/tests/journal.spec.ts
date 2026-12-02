/* Журнал (#journal): «Сегодня», журнал класса, черновик урока (звёзды, Н · О · У), окошки строк, меню класса,
   панель ученика (sky, clear, sticker), окна (итог урока, приз, списание, вход, активность, классы, общий урок,
   вставка), школа без наград. Старая панель — /teacher, новая — /teacher-next (qa.ts → panelFor).
   Изменяющие сценарии — у своего класса и своей даты на каждый проект. */
import type { Page } from "@playwright/test";
import { expect, loginStaff, PANEL_ROOTS, recordMutations, scene, test } from "./fixtures";
import { panelFor } from "./qa";

const shot = (page: Page, name: string, extra: string[] = []) => scene(page, name, { roots: [...PANEL_ROOTS, ...extra] });

function projectIndex(name: string): number {
  const theme = ["notebook", "quest", "sky", "clear", "sticker", "clear-dark"].indexOf(name.replace(/-(phone|desktop)$/, ""));
  return theme * 2 + (name.endsWith("-desktop") ? 1 : 0);
}

async function open(page: Page, hash: string, who: "teacher" | "admin" = "teacher") {
  await loginStaff(page, who);
  await page.goto(`${panelFor("journal")}#${hash}`);
  await expect(page.locator("#page-journal")).toHaveClass(/active/);
}

async function openClass(page: Page, ids: string) {
  await open(page, `journal/${ids}`);
  await expect(page.locator("#journalClass")).toBeVisible();
  await expect(page.locator("#tableHost .jt-row").first()).toBeVisible();
}

test.describe("журнал: экраны", () => {
  test("«Сегодня»", async ({ page }) => {
    await open(page, "journal");
    await expect(page.locator("#todayTiles .lesson-tile").first()).toBeVisible();
    await shot(page, "journal-home");
  });

  test("журнал класса", async ({ page }) => {
    await openClass(page, "1");
    await shot(page, "journal-class");
  });

  test("общий урок", async ({ page }) => {
    await openClass(page, "1+2");
    await shot(page, "journal-joint");
  });

  test("школа без наград: список и посещаемость", async ({ page, baseURL }) => {
    await page.context().addCookies([{ name: "zv_school", value: "2", url: baseURL! }]);
    await openClass(page, "5");
    await page.locator("#tableHost .jt-row").first().locator(".att-btn.absent").click();
    await shot(page, "journal-roster");
  });

  test("администратор: «Сегодня»", async ({ page }) => {
    await open(page, "journal", "admin");
    await shot(page, "journal-home-admin");
  });
});

test.describe("журнал: черновик урока", () => {
  test("звёзды, отметки, итог", async ({ page }) => {
    await openClass(page, "1");
    const rows = page.locator("#tableHost .jt-row");
    for (const i of [0, 1, 2]) {
      const row = rows.nth(i);
      if (await row.locator(".star-row").isVisible()) await row.locator(".star-btn:not(.given)").nth(i).click();
      else await row.locator(".seg-stars button").nth(i + 1).click();
    }
    await rows.nth(3).locator(".att-btn.late").click();
    await rows.nth(4).locator(".att-btn.absent").click();
    await shot(page, "journal-draft");
    await page.locator("#finishBtn").click();
    await expect(page.locator("#modalFinish")).toBeVisible();
    await shot(page, "journal-finish");
  });

  test("окошки строки и меню класса", async ({ page }) => {
    await openClass(page, "1");
    const row = page.locator("#tableHost .jt-row").first();
    if (await row.locator(".code-btn").isVisible()) {
      await row.locator(".code-btn").click();
      await expect(page.locator(".row-float")).toBeVisible();
      await shot(page, "journal-code", [".row-float"]);
      await page.keyboard.press("Escape");
    }
    if (await row.locator(".act-btn.more").isVisible()) {        // в темах с панелью ученика и на телефоне — скрыта
      await row.locator(".act-btn.more").click();
      await expect(page.locator(".row-float")).toBeVisible();
      await shot(page, "journal-more", [".row-float"]);
      await page.keyboard.press("Escape");
    }
    if (await page.locator("#classMenuBtn").isVisible()) {
      await page.locator("#classMenuBtn").click();
      await expect(page.locator("#classMenu")).toBeVisible();
      await shot(page, "journal-class-menu", ["#classMenu"]);
    }
  });

  test("панель ученика (sky, clear, sticker)", async ({ page, theme }) => {
    test.skip(!["sky", "clear", "sticker"].includes(theme), "панель ученика — в темах sky, clear, sticker");
    await openClass(page, "1");
    await page.locator("#tableHost .st-name").first().click();
    await expect(page.locator("#sidePanel")).toBeVisible();
    await shot(page, "journal-panel", ["#sidePanel"]);
  });

  test("Esc — к плиткам", async ({ page }) => {
    await openClass(page, "1");
    await page.locator("body").click({ position: { x: 1, y: 1 } });
    await page.keyboard.press("Escape");
    await expect(page.locator("#journalHome")).toBeVisible();
    expect(new URL(page.url()).hash).toBe("#journal");
  });
});

test.describe("журнал: окна", () => {
  test("приз, списание, вход, активность", async ({ page }) => {
    await openClass(page, "1");
    const row = page.locator("#tableHost .jt-row").first();
    await row.locator(".act-btn", { hasText: "Выдать приз" }).click({ force: true });
    await expect(page.locator("#modalGive")).toBeVisible();
    await shot(page, "journal-give");
    const manual = page.locator("#modalGive").getByRole("button", { name: "Списать вручную…" });
    if (await manual.isVisible()) {
      await manual.dispatchEvent("click");            // на телефоне низ длинного окна перекрыт затемнением
      await expect(page.locator("#modalDeduct")).toBeVisible();
      await expect(page.locator("#deductAmount")).toBeFocused();
      await shot(page, "journal-deduct");
    }
    await page.keyboard.press("Escape");
    if (await row.locator(".act-btn", { hasText: "QR" }).isVisible()) {
      await row.locator(".act-btn", { hasText: "QR" }).click();
      await expect(page.locator("#modalQr")).toBeVisible();
      await shot(page, "journal-qr");
      await page.keyboard.press("Escape");
    }
    if (await row.locator(".act-btn.more").isVisible()) {
      await row.locator(".act-btn.more").click();
      await page.locator(".row-float").getByRole("menuitem", { name: "Активность" }).click();
      await expect(page.locator("#modalActivity")).toBeVisible();
      await shot(page, "journal-activity");
    }
  });

  test("классы, изменить класс, общий урок, вставка, Excel", async ({ page }) => {
    await open(page, "journal");
    await page.locator(".class-tile.add").click();
    await expect(page.locator("#modalClasses")).toBeVisible();
    await page.locator('#classGrid [data-name="8-А"]').click();
    await page.locator('#classGrid [data-name="8-Б"]').click();
    await shot(page, "journal-classes");
    await page.keyboard.press("Escape");
    await page.locator("#excelMenu > button").click();
    await shot(page, "journal-excel");
    await page.locator("#excelMenu").getByRole("menuitem", { name: /Вставить строки/ }).click();
    await expect(page.locator("#modalPaste")).toBeVisible();
    await shot(page, "journal-paste");
    await page.keyboard.press("Escape");
    await page.locator("#classTiles .class-tile").first().click();
    await expect(page.locator("#journalClass")).toBeVisible();
    if (!(await page.locator("#classMenuBtn").isVisible())) return;      // на телефоне меню класса нет
    await page.locator("#classMenuBtn").click();
    await page.locator("#classMenu").getByRole("menuitem", { name: "Изменить класс…" }).click();
    await expect(page.locator("#modalClass")).toBeVisible();
    await shot(page, "journal-edit-class");
    await page.keyboard.press("Escape");
    await page.locator("#classMenuBtn").click();
    await page.locator("#classMenu").getByRole("menuitem", { name: "Провести вместе с…" }).click();
    await expect(page.locator("#modalJoint")).toBeVisible();
    await page.locator('#jointList [data-class="2"]').click();
    await shot(page, "journal-joint-pick");
  });
});

test("журнал: урок проведён и списание — запросы", async ({ page, viewport }, info) => {
  const k = projectIndex(info.project.name);
  const requests = recordMutations(page);
  await openClass(page, "3");
  await page.locator("#lessonDate").fill(`2026-09-${String(k + 1).padStart(2, "0")}`);
  await expect(page.locator("#lessonDateText")).toHaveText(`${String(k + 1).padStart(2, "0")}.09.2026`);
  const rows = page.locator("#tableHost .jt-row");
  await rows.nth(0).focus();
  await page.keyboard.press("2");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("1");
  await rows.nth(2).locator(".att-btn.late").click();
  await page.keyboard.press("Control+Enter");
  await expect(page.locator("#modalFinish")).toBeVisible();
  await page.locator("#finishConfirm").click();
  await expect(page.locator("#modalFinish")).toBeHidden();
  await expect(page.locator(".toast.success")).toBeVisible();
  await shot(page, "journal-finished");
  if ((viewport?.width ?? 0) > 700 && await rows.nth(3).locator(".act-btn.more").isVisible()) {
    await rows.nth(3).locator(".act-btn.more").click();
    await page.locator(".row-float").getByRole("menuitem", { name: "Списать звёзды…" }).dispatchEvent("click");
    await page.locator("#deductAmount").fill("1");
    await page.locator("#deductReason").fill("Проверка стенда");
    await page.locator("#modalDeduct").getByRole("button", { name: "Списать" }).click();
    await expect(page.locator("#modalDeduct")).toBeHidden();
  }
  await requests.expectSame("journal-lesson");
});
