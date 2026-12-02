/* Разделы панели: «Уроки», «Призы» и покупки учеников, «Карточки», «Статистика». Старая панель — /teacher,
   новая — /teacher-next (qa.ts → panelFor). Изменяющие сценарии — со своими данными на каждый проект:
   урок и покупки создаются через API в начале теста. */
import type { APIRequestContext, Page } from "@playwright/test";
import { expect, loginStaff, PANEL_ROOTS, recordMutations, scene, test, toTop } from "./fixtures";
import { panelFor, QA } from "./qa";

type Who = "teacher" | "admin" | "direktor" | "yusupov";
const shot = (page: Page, name: string, extra: string[] = []) => scene(page, name, { roots: [...PANEL_ROOTS, ...extra] });

function projectIndex(name: string): number {
  const theme = ["notebook", "quest", "sky", "clear", "sticker", "clear-dark"].indexOf(name.replace(/-(phone|desktop)$/, ""));
  return theme * 2 + (name.endsWith("-desktop") ? 1 : 0);
}

async function open(page: Page, section: string, who: Who, hash = section) {
  await loginStaff(page, who);
  await page.goto(`${panelFor(section)}#${hash}`);
  await expect(page.locator(`#page-${section}`)).toHaveClass(/active/);
  await page.waitForLoadState("networkidle");
}

async function adminApi(playwright: { request: { newContext: (o: object) => Promise<APIRequestContext> } }, baseURL: string) {
  const api = await playwright.request.newContext({ baseURL });
  expect((await api.post("/api/auth/teacher", { data: { login: "admin", password: QA.passwords.admin } })).ok()).toBeTruthy();
  return api;
}

test.describe("«Уроки»", () => {
  test("класс и раскрытый урок", async ({ page }) => {
    await open(page, "lessons", "teacher");
    await shot(page, "lessons");
    await page.locator("#lessonClasses").getByRole("tab", { name: "7-Б" }).click();
    await page.locator("#lessonList .lesson-toggle").first().click();
    await expect(page.locator("#lessonList .lesson-items").first()).toBeVisible();
    await shot(page, "lessons-open");
  });

  test("школа без наград", async ({ page, baseURL }) => {
    await page.context().addCookies([{ name: "zv_school", value: "2", url: baseURL! }]);
    await open(page, "lessons", "teacher");
    await page.locator("#lessonList .lesson-toggle").first().click();
    await shot(page, "lessons-roster");
  });

  test("второй учитель: урок 5-А", async ({ page }) => {
    await open(page, "lessons", "yusupov");
    await page.locator("#lessonClasses").getByRole("tab", { name: "5-А" }).click();
    await page.locator("#lessonList .lesson-toggle").first().click();
    await shot(page, "lessons-readonly");
  });

  test("отмена и возврат начисления, отметка, отмена урока — запросы", async ({ page, playwright, baseURL }, info) => {
    const k = projectIndex(info.project.name);
    const api = await adminApi(playwright, baseURL!);
    try {
      const state = await (await api.get("/api/state")).json();
      const kids = state.students.filter((s: { class_id: number }) => s.class_id === 3).map((s: { id: number }) => s.id);
      const r = await api.post("/api/lessons/complete", { data: {
        class_id: 3, date: `2026-08-${String(k + 1).padStart(2, "0")}`,
        awards: [{ student_id: kids[0], stars: 2 }, { student_id: kids[1], stars: 1 }],
      } });
      expect(r.ok(), await r.text()).toBeTruthy();
    } finally {
      await api.dispose();
    }
    const requests = recordMutations(page);
    await open(page, "lessons", "teacher");
    await page.locator("#lessonClasses").getByRole("tab", { name: "6-А" }).click();
    // Уроки — от новых к старым: августовский урок проекта ищем по дате
    const lesson = page.locator("#lessonList .lesson").filter({ has: page.locator(".lesson-date", { hasText: new RegExp(`^${k + 1} августа`) }) });
    await lesson.locator(".lesson-toggle").click();
    await shot(page, "lessons-fresh");
    await lesson.locator(".lesson-item").first().getByRole("button", { name: "Отменить" }).click();
    await expect(lesson.locator(".lesson-item.undone")).toHaveCount(1);
    await lesson.locator(".lesson-item.undone").getByRole("button", { name: "Вернуть" }).click();
    await expect(lesson.locator(".lesson-item.undone")).toHaveCount(0);
    await lesson.locator(".lesson-att-row").nth(2).locator(".att-btn.late").click();
    await expect(lesson.locator(".lesson-att-row").nth(2).locator(".att-btn.late")).toHaveAttribute("aria-pressed", "true");
    await shot(page, "lessons-edited");
    await lesson.getByRole("button", { name: "Отменить весь урок…" }).click();
    await expect(page.locator("#modalConfirm")).toBeVisible();
    await shot(page, "lessons-undo-confirm");
    await page.locator("#confirmBtn").click();
    await expect(page.locator(".toast.success").last()).toContainText("Урок отменён");
    await requests.expectSame("lessons-edit");
  });
});

test.describe("«Призы»", () => {
  test("учитель: покупки и витрина", async ({ page }) => {
    await open(page, "prizes", "teacher");
    await shot(page, "prizes-teacher");
  });

  test("администратор: витрина, фильтр, окно приза", async ({ page }) => {
    await open(page, "prizes", "admin");
    await shot(page, "prizes-admin");
    await page.locator("#prizeScope").getByRole("radio", { name: /Только/ }).click();
    await shot(page, "prizes-school-empty");
    await page.locator(".prize-editor").click();
    await expect(page.locator("#modalPrize")).toBeVisible();
    await expect(page.locator("#prizeName")).toBeFocused();
    await shot(page, "prizes-new");
    await page.keyboard.press("Escape");
    await page.locator("#prizeScope").getByRole("radio", { name: /Все/ }).click();
    await page.locator(".prize-card").first().getByRole("button", { name: /Изменить/ }).click();
    await expect(page.locator("#modalPrize")).toBeVisible();
    await shot(page, "prizes-edit");
  });

  test("руководство школы", async ({ page }) => {
    await open(page, "prizes", "direktor");
    await shot(page, "prizes-director");
  });

  test("выдать и отменить покупку — запросы", async ({ page, playwright, baseURL }) => {
    const api = await adminApi(playwright, baseURL!);
    try {
      const token = (await (await api.post("/api/auth/dev?student_id=125")).json()).token;
      for (const prize_id of [8, 7]) {
        const r = await api.post("/api/me/orders", { data: { prize_id }, headers: { Authorization: `Bearer ${token}` } });
        expect(r.ok(), await r.text()).toBeTruthy();
      }
    } finally {
      await api.dispose();
    }
    const requests = recordMutations(page);
    await open(page, "prizes", "teacher");
    await shot(page, "prizes-orders");
    // Ждущие выдачи покупки этого ученика (выданные и отменённые — ниже, в «Недавно…»)
    const rows = page.locator("#ordersPanel .ord-line:has(.ord-acts)").filter({ hasText: "Ташкентова Зарина" });
    await expect(rows).toHaveCount(2);
    await rows.filter({ hasText: "Брелок" }).getByRole("button", { name: "Выдан" }).click();
    await expect(page.locator(".toast.success").last()).toContainText("Выдано: Набор светодиодов / Брелок");
    await expect(rows).toHaveCount(1);
    await rows.filter({ hasText: "Коврик" }).getByRole("button", { name: /Отменить покупку/ }).click();
    await expect(page.locator("#cancelReason")).toBeFocused();
    await page.locator("#cancelReason").fill("Приз закончился");
    await shot(page, "prizes-cancel");
    await page.locator("#confirmBtn").click();
    await expect(page.locator(".toast.success").last()).toContainText("Покупка отменена");
    await page.locator("#ordersPanel summary").click();
    await shot(page, "prizes-done");
    await requests.expectSame("prizes-orders");
  });

  test("новый приз, скрыть, удалить — запросы", async ({ page }, info) => {
    const requests = recordMutations(page);
    await open(page, "prizes", "admin");
    await page.locator(".prize-editor").click();
    // Окно ставит фокус в первое поле через 40 мс — ввод раньше уходит не в то поле
    await expect(page.locator("#prizeName")).toBeFocused();
    await page.locator("#prizeName").fill(`Проверка стенда ${projectIndex(info.project.name) + 1}`);
    await page.locator("#prizeCost").fill("45");
    await page.locator("#prizeDesc").fill("для проверки");
    await page.locator("#prizeCategory").getByRole("radio", { name: "Средний" }).click();
    await shot(page, "prizes-filled");
    await page.locator("#modalPrize").getByRole("button", { name: "Сохранить" }).click();
    await expect(page.locator("#modalPrize")).toBeHidden();
    const card = page.locator(".prize-card").filter({ hasText: "Проверка стенда" });
    await expect(card).toHaveCount(1);
    await card.getByRole("button", { name: "Скрыть от детей" }).click();
    await expect(card).toHaveClass(/off/);
    await shot(page, "prizes-hidden");
    await card.getByRole("button", { name: /Удалить/ }).click();
    await page.locator("#confirmBtn").click();
    await expect(card).toHaveCount(0);
    await requests.expectSame("prizes-crud");
  });
});

test("«Карточки» — руководство школы", async ({ page }) => {
  await open(page, "cards", "direktor");
  await shot(page, "cards");
});

test.describe("«Статистика»", () => {
  for (const who of ["teacher", "direktor", "admin"] as const) {
    test(who, async ({ page }) => {
      await open(page, "stats", who);
      await expect(page.locator("#statsHost .tiles")).toBeVisible();
      await shot(page, `stats-${who}`);
    });
  }

  test("период, срез рейтинга, класс", async ({ page }) => {
    await open(page, "stats", "teacher");
    await page.locator("#statsPeriod").getByRole("radio", { name: "7 дней" }).click();
    await expect(page.locator("#statsSub")).toContainText("за 7 дней");
    await page.waitForLoadState("networkidle");
    await page.getByRole("radiogroup", { name: "Уровень" }).getByRole("radio", { name: "Параллель" }).click();
    await page.getByRole("radiogroup", { name: "Считать" }).getByRole("radio", { name: "7 дн." }).click();
    await toTop(page);
    await shot(page, "stats-week-parallel");
    await page.locator("#statsHost .st-table.cls .st-row button.link").first().click();
    await expect(page.getByRole("radiogroup", { name: "Уровень" }).getByRole("radio", { name: "Класс" })).toHaveAttribute("aria-checked", "true");
    await toTop(page);
    await shot(page, "stats-class");
  });
});
