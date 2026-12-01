/* Кабинет ученика /app: вкладки, шторки, праздник и покупка, выданный приз, «+N звёзд», опрос класса,
   предпросмотр учителя, экраны ошибки и выхода. Ученик 101 (Иванов Артём, 5-А) — только для просмотра;
   изменяющие сценарии — у своего ученика на каждый проект, чтобы проекты не влияли друг на друга. */
import type { APIRequestContext, Page } from "@playwright/test";
import { expect, loginStaff, recordMutations, scene, settle, test } from "./fixtures";
import { launch } from "./monitoring";
import { QA, STUDENT_ID } from "./qa";

const SINGLE = [{ type: "single", text: "Сколько будет 7 × 8?", options: [{ id: "a", text: "54" }, { id: "b", text: "56" }] }];

/* Ученики по проектам (12 проектов): у каждого на счету не меньше 12 звёзд — хватает на «Набор светодиодов» */
const BUYERS = [102, 105, 106, 107, 108, 109, 110, 114, 115, 116, 117, 121];
const ISSUED = [122, 123, 124, 128, 129, 130, 103, 133, 134, 135, 136, 137];
const AWARDED = [104, 139, 140, 141, 142, 143, 144, 145, 146, 147, 148, 138];
const CLASS_OF: Record<number, number> = { 104: 3, 139: 3, 140: 3, 141: 3, 142: 3, 143: 3, 138: 2 };
const CHEAPEST = 8;   // «Набор светодиодов / Брелок», 12 звёзд

function projectIndex(name: string): number {
  const theme = ["notebook", "quest", "sky", "clear", "sticker", "clear-dark"].indexOf(name.replace(/-(phone|desktop)$/, ""));
  return theme * 2 + (name.endsWith("-desktop") ? 1 : 0);
}

async function open(page: Page, query: string) {
  await page.goto(`/app?${query}`);
  await page.locator("#app").waitFor({ state: "visible" });
}

async function tab(page: Page, name: string) {
  await page.locator(`.tab[data-view=${name}]`).click();
  await expect(page.locator(`#view-${name}`)).toHaveClass(/active/);
}

async function admin(playwright: { request: { newContext: (o: object) => Promise<APIRequestContext> } }, baseURL: string) {
  const api = await playwright.request.newContext({ baseURL });
  expect((await api.post("/api/auth/teacher", { data: { login: "admin", password: QA.passwords.admin } })).ok()).toBeTruthy();
  return api;
}

test.describe("кабинет: вкладки", () => {
  test("рейтинг, срезы", async ({ page }) => {
    await open(page, `dev=${STUDENT_ID}`);
    await tab(page, "rating");
    await scene(page, "app-rating");
    await page.locator("#ratingScope").getByRole("tab", { name: "Параллель" }).click();
    await scene(page, "app-rating-parallel");
  });

  test("история", async ({ page }) => {
    await open(page, `dev=${STUDENT_ID}`);
    await tab(page, "history");
    await scene(page, "app-history");
  });

  test("профиль и форма пароля", async ({ page }) => {
    await open(page, `dev=${STUDENT_ID}`);
    await tab(page, "profile");
    await scene(page, "app-profile");
    await page.getByRole("button", { name: "Сменить пароль" }).click();
    await expect(page.locator("#passCurrent")).toBeFocused();
    await scene(page, "app-profile-password");
  });

  test("вкладка по адресу ?view=", async ({ page }) => {
    await open(page, `dev=${STUDENT_ID}&view=history`);
    await expect(page.locator("#view-history")).toHaveClass(/active/);
    await scene(page, "app-view-history");
  });

  test("фильтр «Уже доступны»", async ({ page }) => {
    await open(page, `dev=${STUDENT_ID}`);
    await page.locator("#filterReady").click();
    await scene(page, "app-ready");
  });

  test("список призов (только «Ясно и быстро»)", async ({ page, theme }) => {
    test.skip(theme !== "clear", "вид списком — только у clear");
    await open(page, `dev=${STUDENT_ID}`);
    await page.locator("#viewToggle").click();
    await expect(page.locator(".plist")).toBeVisible();
    await scene(page, "app-list");
  });

  test("шторка аватара", async ({ page }) => {
    await open(page, `dev=${STUDENT_ID}`);
    await page.locator(".hero-av").click();
    await expect(page.locator("#avatarSheet")).toHaveClass(/open/);
    await page.locator("#avatarGridSheet .av-opt").nth(2).click();
    await scene(page, "app-avatar-sheet");
    await page.keyboard.press("Escape");
    await expect(page.locator("#avatarSheet")).not.toHaveClass(/open/);
    await scene(page, "app-avatar-closed");
  });
});

test("кабинет: праздник и покупка приза", async ({ page }, info) => {
  const student = BUYERS[projectIndex(info.project.name)];
  const requests = recordMutations(page);
  await open(page, `dev=${student}`);
  await page.locator(".pcard.ok").first().click();
  await expect(page.locator("#celebrate")).toBeVisible();
  await scene(page, "app-celebrate");
  await page.locator(".cel-btn").click();
  await expect(page.locator(".cel-btn")).toHaveClass(/sure/);
  await scene(page, "app-celebrate-sure");
  await page.locator(".cel-btn").click();
  await expect(page.locator("#issuedSheet")).toHaveClass(/open/);
  await settle(page);
  await scene(page, "app-bought");
  await page.locator("#issuedBody").getByRole("button", { name: "Понятно" }).click();
  await expect(page.locator("#issuedSheet")).not.toHaveClass(/open/);
  await expect(page.locator("#ordersBlock")).toBeVisible();
  await scene(page, "app-orders");
  await requests.expectSame("app-buy");
});

test("кабинет: выданный приз в истории", async ({ page, playwright, baseURL }, info) => {
  const student = ISSUED[projectIndex(info.project.name)];
  const api = await admin(playwright, baseURL!);
  try {
    const token = (await (await api.post(`/api/auth/dev?student_id=${student}`)).json()).token;
    const bought = await api.post("/api/me/orders", { data: { prize_id: CHEAPEST }, headers: { Authorization: `Bearer ${token}` } });
    expect(bought.ok(), await bought.text()).toBeTruthy();
    const issued = await api.post(`/api/orders/${(await bought.json()).order.id}/issue`);
    expect(issued.ok(), await issued.text()).toBeTruthy();
  } finally {
    await api.dispose();
  }
  await open(page, `dev=${student}`);
  await scene(page, "app-orders-issued");
  await tab(page, "history");
  await page.locator("button.hrow").first().click();
  await expect(page.locator("#issuedSheet")).toHaveClass(/open/);
  await scene(page, "app-issued");
});

test("кабинет: новые звёзды за урок — уведомление", async ({ page, playwright, baseURL }, info) => {
  const k = projectIndex(info.project.name);
  const student = AWARDED[k];
  await open(page, `dev=${student}`);
  const api = await admin(playwright, baseURL!);
  try {
    const r = await api.post("/api/lessons/complete", { data: {
      class_id: CLASS_OF[student] ?? 4, date: `2026-10-${String(k + 1).padStart(2, "0")}`,
      awards: [{ student_id: student, stars: 5 }],
    } });
    expect(r.ok(), await r.text()).toBeTruthy();
  } finally {
    await api.dispose();
  }
  // Возврат на вкладку — кабинет сразу подтягивает свежие звёзды
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.locator("#topToast")).toBeVisible();
  await scene(page, "app-stars-toast");          // хватило на новый приз — поверх ещё и праздник
});

test("кабинет: опрос класса", async ({ page, playwright, baseURL }) => {
  const run = await launch(playwright, baseURL!, SINGLE);
  try {
    const requests = recordMutations(page);
    await open(page, `dev=${STUDENT_ID}`);
    await expect(page.locator("#pollBar")).toBeVisible();
    await scene(page, "app-poll");
    await tab(page, "rating");
    await scene(page, "app-poll-rating");
    await page.locator("#pollBar").getByRole("button", { name: "Пройти" }).click();
    await page.waitForURL(/\/m\//);
    await page.locator(".m-q").waitFor();
    await requests.expectSame("app-poll-join");
  } finally {
    await run.close();
  }
});

test("кабинет: предпросмотр учителя", async ({ page }) => {
  await loginStaff(page, "teacher");
  await open(page, `preview=${STUDENT_ID}`);
  await expect(page.locator("#previewRibbon")).toBeVisible();
  await scene(page, "app-preview");
  await tab(page, "profile");
  await scene(page, "app-preview-profile");
});

test("кабинет: без входа — экран ошибки", async ({ page }) => {
  await page.goto("/app");
  await expect(page.locator("#screenError")).toBeVisible();
  await scene(page, "app-error");
});

test("кабинет: выход из аккаунта", async ({ page }) => {
  const requests = recordMutations(page);
  await open(page, `dev=${STUDENT_ID}`);
  await tab(page, "profile");
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Выйти из аккаунта" }).click();
  await expect(page.locator("#screenBye")).toBeVisible();
  await scene(page, "app-bye");
  await requests.expectSame("app-logout");
});
