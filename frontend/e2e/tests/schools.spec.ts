/* «Школы» (#schools, администратор): плитки школ и детских садов, карточка школы (обе школы стенда), окна
   «Сотрудник в школе», «Новая школа», «Место на карте», «Время уроков». Старая панель — /teacher, новая —
   /teacher-next (qa.ts → panelFor). Карты (Leaflet) — под маской, подложка карты не грузится (запросы к
   tile.openstreetmap.org обрываются). Изменяющие сценарии — с журналом запросов и возвратом: школа (создать,
   переименовать, удалить) — со своим названием на каждый проект; сотрудник в школе (добавить, должности, убрать). */
import type { APIRequestContext, Page } from "@playwright/test";
import { expect, loginStaff, PANEL_ROOTS, recordMutations, scene, test, toTop } from "./fixtures";
import { panelFor, QA } from "./qa";

const shot = (page: Page, name: string) =>
  scene(page, name, { roots: PANEL_ROOTS, mask: [page.locator(".ck-mapbox"), page.locator(".loc-mapbox")] });

function projectIndex(name: string): number {
  const theme = ["notebook", "quest", "sky", "clear", "sticker", "clear-dark"].indexOf(name.replace(/-(phone|desktop)$/, ""));
  return theme * 2 + (name.endsWith("-desktop") ? 1 : 0);
}

const SCHOOL1 = "Школа № 1 имени Алишера Навои";
const SCHOOL2 = "Частная школа «Звёздочка» на Юнусабаде";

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

async function open(page: Page, hash = "schools") {
  await page.route("https://tile.openstreetmap.org/**", (route) => route.abort());
  await loginStaff(page, "admin");
  await page.goto(`${panelFor("schools")}#${hash}`);
  await expect(page.locator("#page-schools")).toHaveClass(/active/);
  await page.waitForLoadState("networkidle");
}

const card = (page: Page) => page.locator("#schoolCard");

async function openCard(page: Page, name: string) {
  await page.locator("#schoolTiles").getByRole("button", { name: `${name}: открыть школу` }).click();
  await expect(card(page).locator(".sc-staff")).toBeVisible();
  await expect(card(page).locator("h1")).toHaveText(name);
  await page.waitForLoadState("networkidle");
  await toTop(page);
}

test.describe("«Школы»", () => {
  test("плитки школ и детских садов", async ({ page }) => {
    await open(page);
    await expect(page.locator("#schoolTiles .school-tile").first()).toBeVisible();
    await shot(page, "schools-tiles");
  });

  test("карточка школы: обе школы и назад к плиткам", async ({ page }) => {
    await open(page);
    await openCard(page, SCHOOL1);
    await expect(page).toHaveURL(/#schools\/1$/);
    await shot(page, "schools-card-1");
    await card(page).locator(".j-back").click();
    await expect(page.locator("#schoolTiles .school-tile").first()).toBeVisible();
    await expect(page).toHaveURL(/#schools$/);
    await openCard(page, SCHOOL2);
    await shot(page, "schools-card-2");
  });

  test("карточка по адресу", async ({ page }) => {
    await open(page, "schools/2");
    await expect(card(page).locator("h1")).toHaveText(SCHOOL2);
    await page.waitForLoadState("networkidle");
    await shot(page, "schools-card-route");
  });

  test("окна: сотрудник в школе, должности, новая школа, новый детский сад", async ({ page }) => {
    await open(page);
    await openCard(page, SCHOOL2);
    await card(page).getByRole("button", { name: "Добавить из сотрудников" }).click();
    await modalReady(page, "modalSchoolStaff");
    await shot(page, "schools-staff-add");
    await page.locator("#ssList .ss-item").filter({ hasText: "Юсупов Бобур" }).click();
    await expect(page.locator("#ssList .ss-item").filter({ hasText: "Юсупов Бобур" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#ssSave")).toBeEnabled();
    await shot(page, "schools-staff-picked");
    await page.keyboard.press("Escape");
    await expect(page.locator("#modalSchoolStaff")).toBeHidden();
    await card(page).getByRole("button", { name: "Должности: Каримова Дилноза Рустамовна" }).click();
    await expect(page.locator("#modalSchoolStaff")).toBeVisible();
    await expect(page.locator("#ssSearchField")).toBeHidden();
    await shot(page, "schools-staff-edit");
    await page.keyboard.press("Escape");
    await card(page).locator(".j-back").click();
    await page.locator("#page-schools .page-head").getByRole("button", { name: "Добавить школу" }).click();
    await modalReady(page, "modalSchool");
    await expect(page.locator("#schoolModalTitle")).toHaveText("Новая школа");
    await shot(page, "schools-new");
    await page.keyboard.press("Escape");
    await expect(page.locator("#modalSchool")).toBeHidden();
    await page.locator("#schoolTiles").getByRole("button", { name: "Добавить детский сад" }).click();
    await modalReady(page, "modalSchool");
    await expect(page.locator("#schoolModalTitle")).toHaveText("Новый детский сад");
    await shot(page, "schools-new-kindergarten");
  });

  test("окна из карточки: название, место на карте, время уроков", async ({ page }) => {
    await open(page);
    await openCard(page, SCHOOL1);
    await card(page).getByRole("button", { name: "Название и вид" }).click();
    await modalReady(page, "modalSchool");
    await expect(page.locator("#schoolName")).toHaveValue(SCHOOL1);
    await shot(page, "schools-edit");
    await page.keyboard.press("Escape");
    await expect(page.locator("#modalSchool")).toBeHidden();
    await card(page).locator(".sc-side .sc-block").filter({ hasText: "Место на карте" }).getByRole("button", { name: "Изменить" }).click();
    await expect(page.locator("#locationSearch")).toBeFocused();
    await page.waitForLoadState("networkidle");
    await shot(page, "schools-location");
    await page.keyboard.press("Escape");
    await expect(page.locator("#modalLocation")).toBeHidden();
    await card(page).locator(".sc-side .sc-block").filter({ hasText: "Время уроков" }).getByRole("button", { name: "Изменить" }).click();
    await expect(page.locator("#modalBells")).toBeVisible();
    await expect(page.locator("#bqFirst")).toBeFocused();
    await shot(page, "schools-bells");
  });

  test("место на карте для школы без точки", async ({ page }) => {
    await open(page);
    await openCard(page, SCHOOL2);
    await card(page).getByRole("button", { name: "Задать место" }).click();
    await expect(page.locator("#locationSearch")).toBeFocused();
    await page.waitForLoadState("networkidle");
    await shot(page, "schools-location-new");
  });
});

test.describe("«Школы»: изменения — запросы", () => {
  test("школа: создать, переименовать в детский сад, удалить", async ({ page, playwright, baseURL }, info) => {
    const n = projectIndex(info.project.name) + 1;
    const name = `Школа стенда ${n}`;
    const renamed = `Детский сад стенда ${n}`;
    const requests = recordMutations(page);
    try {
      await open(page);
      await page.locator("#page-schools .page-head").getByRole("button", { name: "Добавить школу" }).click();
      await modalReady(page, "modalSchool");
      await page.locator("#schoolName").fill(name);
      await page.locator("#modalSchool").getByRole("button", { name: "Сохранить" }).click();
      await toast(page, "Школа добавлена");
      await expect(page.locator("#modalSchool")).toBeHidden();
      await expect(page.locator("#schoolTiles").getByRole("button", { name: `${name}: открыть школу` })).toBeVisible();
      await noToasts(page);
      await toTop(page);
      await shot(page, "schools-created");
      await openCard(page, name);
      await shot(page, "schools-created-card");
      await card(page).getByRole("button", { name: "Название и вид" }).click();
      await modalReady(page, "modalSchool");
      await page.locator("#schoolName").fill(renamed);
      await page.locator("#schoolKind").getByRole("radio", { name: "Детский сад" }).click();
      await expect(page.locator("#schoolKind").getByRole("radio", { name: "Детский сад" })).toHaveAttribute("aria-checked", "true");
      await page.locator("#modalSchool").getByRole("button", { name: "Сохранить" }).click();
      await toast(page, "Сохранено");
      await expect(card(page).locator("h1")).toHaveText(renamed);
      await noToasts(page);
      await page.waitForLoadState("networkidle");
      await toTop(page);
      await shot(page, "schools-renamed");
      await card(page).getByRole("button", { name: "Удалить школу…" }).click();
      await expect(page.locator("#modalConfirm")).toBeVisible();
      await shot(page, "schools-delete-confirm");
      await page.locator("#confirmBtn").click();
      await toast(page, "Школа удалена");
      await expect(page.locator("#schoolTiles .school-tile").first()).toBeVisible();
      await expect(page.locator("#schoolTiles").getByRole("button", { name: `${renamed}: открыть школу` })).toHaveCount(0);
      await noToasts(page);
      await toTop(page);
      await shot(page, "schools-deleted");
      await requests.expectSame("schools-edit");
    } finally {
      // Что не успели удалить — убрать (другие сцены снимают плитки и меню школ)
      const api = await adminApi(playwright, baseURL!);
      const state = await (await api.get("/api/state")).json();
      for (const s of state.schools as Array<{ id: number; name: string }>) {
        if (s.name === name || s.name === renamed) await api.delete(`/api/schools/${s.id}`);
      }
      await api.dispose();
    }
  });

  test("сотрудник в школе: добавить, должности, убрать", async ({ page, playwright, baseURL }) => {
    const api = await adminApi(playwright, baseURL!);
    const users = (await (await api.get("/api/state")).json()).users as Array<{ id: number; login: string; posts: Record<string, string[]> }>;
    const direktor = users.find((u) => u.login === "direktor")!;
    const requests = recordMutations(page);
    try {
      await open(page);
      await openCard(page, SCHOOL2);
      await card(page).getByRole("button", { name: "Добавить из сотрудников" }).click();
      await modalReady(page, "modalSchoolStaff");
      await page.locator("#ssSearch").fill("Иванова");
      await expect(page.locator("#ssList .ss-item")).toHaveCount(1);
      await page.locator("#ssList .ss-item").first().click();
      await page.locator("#ssPosts").getByRole("button", { name: "завуч нач." }).click();
      await shot(page, "schools-staff-add-filled");
      await page.locator("#ssSave").click();
      await toast(page, "Иванова Ольга Петровна — в школе");
      await expect(page.locator("#modalSchoolStaff")).toBeHidden();
      await expect(card(page).locator(".sc-row").filter({ hasText: "Иванова Ольга Петровна" }).first()).toBeVisible();
      await noToasts(page);
      await toTop(page);
      await shot(page, "schools-staff-added");
      await card(page).getByRole("button", { name: "Должности: Иванова Ольга Петровна" }).first().click();
      await expect(page.locator("#modalSchoolStaff")).toBeVisible();
      await page.locator("#ssPosts").getByRole("button", { name: "учитель" }).click();
      await page.locator("#ssSave").click();
      await expect(page.locator("#modalConfirm")).toBeVisible();
      await shot(page, "schools-staff-unteach");
      await page.locator("#confirmBtn").click();
      await toast(page, "Должности сохранены");
      await card(page).getByRole("button", { name: "Убрать из школы: Иванова Ольга Петровна" }).click();
      await expect(page.locator("#modalConfirm")).toBeVisible();
      await page.locator("#confirmBtn").click();
      await toast(page, "Иванова Ольга Петровна — больше не в этой школе");
      await expect(card(page).locator(".sc-row").filter({ hasText: "Иванова Ольга Петровна" })).toHaveCount(0);
      await requests.expectSame("schools-staff");
    } finally {
      // Директор — снова только в школе 1
      const r = await api.patch(`/api/users/${direktor.id}`, { data: { posts: direktor.posts } });
      expect(r.ok(), await r.text()).toBeTruthy();
      await api.dispose();
    }
  });
});
