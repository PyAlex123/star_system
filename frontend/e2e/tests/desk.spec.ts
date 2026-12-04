/* «Задачи» (#tasks): учитель — что поручили и свои просьбы, руководство центра — задачи учителям и просьбы учителей.
   Старая панель — /teacher, новая — /teacher-next (qa.ts → panelFor). Изменяющие сценарии готовят свои данные через API
   в начале теста (у каждого проекта — свои названия) и сверяют журнал запросов. */
import type { APIRequestContext, Page } from "@playwright/test";
import { expect, loginStaff, PANEL_ROOTS, recordMutations, scene, test, toTop } from "./fixtures";
import { panelFor, QA } from "./qa";

type Who = "teacher" | "admin" | "yusupov";
const shot = (page: Page, name: string) => scene(page, name, { roots: PANEL_ROOTS });

function projectIndex(name: string): number {
  const theme = ["notebook", "quest", "sky", "clear", "sticker", "clear-dark"].indexOf(name.replace(/-(phone|desktop)$/, ""));
  return theme * 2 + (name.endsWith("-desktop") ? 1 : 0);
}

async function open(page: Page, who: Who, hash = "tasks") {
  await loginStaff(page, who);
  await page.goto(`${panelFor("tasks")}#${hash}`);
  await expect(page.locator("#page-tasks")).toHaveClass(/active/);
  await expect(page.locator("#deskList")).not.toContainText("Загружаем");
  await page.waitForLoadState("networkidle");
}

/** Запросы от имени сотрудника (свой вход, cookie страницы не трогаем). */
async function staffApi(playwright: { request: { newContext: (o: object) => Promise<APIRequestContext> } }, baseURL: string,
                        login: "admin" | "teacher") {
  const api = await playwright.request.newContext({ baseURL });
  expect((await api.post("/api/auth/teacher", { data: { login, password: QA.passwords[login] } })).ok()).toBeTruthy();
  return api;
}

const row = (page: Page, title: string | RegExp) => page.locator("#deskList .desk-row").filter({ hasText: title });
const view = (page: Page) => page.locator("#modalDeskView");
const tile = (page: Page, name: string) => page.locator("#deskTiles .desk-tile").filter({ hasText: name });
/** Уведомление живёт 3,2 с: сцена через несколько действий после него попала бы на границу исчезновения — у старой
 *  и новой страницы по-разному. Перед такой сценой (или перед действием с новым уведомлением) — дождаться, пока уйдут. */
const noToasts = (page: Page) => expect(page.locator("#toastHost .toast")).toHaveCount(0, { timeout: 6000 });
/** Окно задачи берёт фокус через 40 мс после открытия: ввод или кнопка раньше — и фокус уйдёт из поля на окно. */
const viewReady = (page: Page) => expect(page.locator("#modalDeskView .modal")).toBeFocused();

test.describe("«Задачи»: учитель", () => {
  test("мне поручили, корзины, задача целиком", async ({ page }) => {
    await open(page, "teacher");
    await shot(page, "desk-teacher");
    await tile(page, "Просрочены").click();
    await expect(tile(page, "Просрочены")).toHaveAttribute("aria-pressed", "true");
    await expect(row(page, "Сдать отчёт")).toHaveCount(1);
    await shot(page, "desk-teacher-overdue");
    await tile(page, "Все").click();
    await row(page, "Проверить тетради 5-А").click();
    await expect(view(page)).toBeVisible();
    await expect(page.locator("#deskViewTitle")).toHaveText("Проверить тетради 5-А");
    await shot(page, "desk-view-teacher");
  });

  test("мои просьбы и окно просьбы", async ({ page }) => {
    await open(page, "teacher");
    await page.locator("#deskKinds").getByRole("radio", { name: "Мои просьбы" }).click();
    await expect(row(page, "Нужны карточки для 5-Б")).toHaveCount(1);
    await shot(page, "desk-teacher-requests");
    await page.locator("#deskAdd").click();
    await expect(page.locator("#deskReqName")).toBeFocused();
    await shot(page, "desk-request-new");
    await page.locator("#deskReqSchool").selectOption("1");
    await page.locator("#deskReqClass").selectOption({ label: "5-Б" });
    await page.locator("#deskReqStudent").selectOption({ index: 2 });
    await shot(page, "desk-request-links");
  });

  test("задача из «Главной»", async ({ page }) => {
    await loginStaff(page, "teacher");
    await page.goto(`${panelFor("tasks")}#home`);
    await expect(page.locator("#page-home")).toHaveClass(/active/);
    await page.locator("#homeTasks .desk-home-row").first().click();
    await expect(view(page)).toBeVisible();
    await shot(page, "desk-view-home");
    await page.keyboard.press("Escape");
    await page.locator("#homeTasksSec").getByRole("button", { name: /Все задачи/ }).click();
    await expect(page.locator("#page-tasks")).toHaveClass(/active/);
    await expect(page).toHaveURL(/#tasks$/);
  });

  test("комментарий и «Выполнено» — запросы", async ({ page, playwright, baseURL }, info) => {
    const k = projectIndex(info.project.name) + 1;
    const admin = await staffApi(playwright, baseURL!, "admin");
    try {
      const state = await (await admin.get("/api/state")).json();
      const teacher = state.users.find((u: { login: string }) => u.login === "teacher").id;
      const r = await admin.post("/api/desk/tasks", { data: {
        title: `Выполнить на стенде ${k}`, assignee_ids: [teacher], due: "2026-11-25T23:59", class_id: 2,
        body: "Комментарий и отметка «Выполнено».",
      } });
      expect(r.ok(), await r.text()).toBeTruthy();
    } finally {
      await admin.dispose();
    }
    const requests = recordMutations(page);
    await open(page, "teacher");
    await row(page, `Выполнить на стенде ${k}`).click();
    await expect(view(page)).toBeVisible();
    await viewReady(page);
    await page.locator("#deskComment").fill("Начала, к вечеру закончу.");
    await page.locator("#deskCommentBox").getByRole("button", { name: "Отправить" }).click();
    await expect(page.locator("#deskViewComments .desk-comment")).toHaveCount(1);
    await expect(page.locator("#deskComment")).toHaveValue("");
    await shot(page, "desk-view-commented");
    await page.locator("#deskComment").fill("Готово.");
    await view(page).getByRole("button", { name: "Выполнено" }).click();
    await expect(page.locator(".toast.success").last()).toContainText("Задача выполнена");
    await expect(view(page)).toBeHidden();
    await expect(row(page, `Выполнить на стенде ${k}`)).toHaveCount(0);
    await page.locator("#deskStateSeg").getByRole("radio", { name: "Выполненные" }).click();
    await expect(row(page, `Выполнить на стенде ${k}`)).toHaveCount(1);
    await toTop(page);
    await noToasts(page);
    await shot(page, "desk-teacher-done");
    await requests.expectSame("desk-finish");
  });

  test("новая просьба — запросы", async ({ page }, info) => {
    const k = projectIndex(info.project.name) + 1;
    const requests = recordMutations(page);
    await open(page, "teacher");
    await page.locator("#deskAdd").click();
    await expect(page.locator("#deskReqName")).toBeFocused();
    await page.locator("#deskReqSave").click();
    await expect(page.locator(".toast.error").last()).toContainText("Напишите, о чём просите");
    await page.locator("#deskReqName").fill(`Просьба со стенда ${k}`);
    await page.locator("#deskReqBody").fill("Нужен проектор в 6-А.");
    await page.locator("#deskReqClass").selectOption({ label: "6-А" });
    await noToasts(page);
    await page.locator("#deskReqSave").click();
    await expect(page.locator(".toast.success").last()).toContainText("Просьба отправлена");
    await expect(page.locator("#deskKinds").getByRole("radio", { name: "Мои просьбы" })).toHaveAttribute("aria-checked", "true");
    await expect(row(page, `Просьба со стенда ${k}`)).toHaveCount(1);
    await shot(page, "desk-request-sent");
    await requests.expectSame("desk-request");
  });
});

test.describe("«Задачи»: руководство центра", () => {
  test("задачи учителям, фильтры, выполненные", async ({ page }) => {
    await open(page, "admin");
    await shot(page, "desk-admin");
    await page.locator("#deskPersonFilter").selectOption({ label: "Юсупов Бобур" });
    await expect(row(page, "Проверить тетради")).toHaveCount(0);
    await shot(page, "desk-admin-person");
    await page.locator("#deskPersonFilter").selectOption("");
    // Ввод — после ответа на фильтр: старая страница, перерисовывая шапку по ответу, возвращает в поле прежний запрос
    await expect(row(page, "Проверить тетради")).not.toHaveCount(0);
    await page.waitForLoadState("networkidle");
    await page.locator("#deskQuery").fill("тетради");
    await expect(row(page, "Сдать отчёт")).toHaveCount(0);
    await shot(page, "desk-admin-search");
    await page.locator("#deskQuery").fill("нет такого");
    await expect(page.locator("#deskList .home-empty")).toContainText("Ничего не нашлось");
    await page.locator("#deskQuery").fill("");
    await expect(row(page, "Сдать отчёт")).not.toHaveCount(0);
    await page.locator("#deskStateSeg").getByRole("radio", { name: "Выполненные" }).click();
    await expect(page.locator("#deskStateSeg").getByRole("radio", { name: "Выполненные" })).toHaveAttribute("aria-checked", "true");
    await page.waitForLoadState("networkidle");
    await shot(page, "desk-admin-closed");
  });

  test("просьбы учителей и ответ", async ({ page }) => {
    await open(page, "admin");
    await page.locator("#deskKinds").getByRole("radio", { name: /Просьбы учителей/ }).click();
    await expect(row(page, "Нужны карточки для 5-Б")).toHaveCount(1);
    await shot(page, "desk-admin-requests");
    await tile(page, "Новые").click();
    await expect(tile(page, "Новые")).toHaveAttribute("aria-pressed", "true");
    await shot(page, "desk-admin-requests-new");
    await row(page, "Нужны карточки для 5-Б").click();
    await expect(view(page)).toBeVisible();
    await shot(page, "desk-view-request-admin");
  });

  test("окно новой задачи", async ({ page }) => {
    await open(page, "admin");
    await page.locator("#deskAdd").click();
    await expect(page.locator("#deskTaskName")).toBeFocused();
    await shot(page, "desk-task-new");
    await page.locator("#deskPickQuery").fill("юсуп");
    await expect(page.locator("#deskPickList .desk-pick")).toHaveCount(1);
    await page.locator("#deskPickList .desk-pick").first().click();
    await page.locator("#deskPickQuery").fill("");
    await page.locator("#deskPickList .desk-pick").filter({ hasText: "Каримова" }).click();
    await expect(page.locator("#deskPickHint")).toHaveText("Выбрано: 2 — каждому своя задача");
    await page.locator("#deskTaskSchool").selectOption("1");
    await page.locator("#deskTaskClass").selectOption({ label: "7-Б" });
    // Старая страница перерисовывает список исполнителей при каждой отметке — фокус с флажка уходит; новая оставляет
    // его на флажке (с рамкой фокуса). Снимок — без фокуса у обеих
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await shot(page, "desk-task-picked");
  });

  test("новая задача, правка, удаление — запросы", async ({ page }, info) => {
    const k = projectIndex(info.project.name) + 1;
    const requests = recordMutations(page);
    await open(page, "admin");
    await page.locator("#deskAdd").click();
    await expect(page.locator("#deskTaskName")).toBeFocused();
    await page.locator("#deskTaskSave").click();
    await expect(page.locator(".toast.error").last()).toContainText("Напишите, что нужно сделать");
    await page.locator("#deskTaskName").fill(`Задача стенда ${k}`);
    await page.locator("#deskTaskBody").fill("Проверка окна задачи.");
    await page.locator("#deskPickList .desk-pick").filter({ hasText: "Юсупов" }).click();
    await page.locator("#deskTaskSchool").selectOption("1");
    await page.locator("#deskTaskClass").selectOption({ label: "5-Б" });
    await page.locator("#deskDueTime").fill("12:00");
    await noToasts(page);
    await page.locator("#deskTaskSave").click();
    await expect(page.locator(".toast.error").last()).toContainText("Укажите день срока");
    await page.locator("#deskDueDate").fill("2026-11-27");
    await shot(page, "desk-task-filled");
    await page.locator("#deskTaskSave").click();
    await expect(page.locator(".toast.success").last()).toContainText("Задача поставлена");
    await expect(page.locator("#modalDeskTask")).toBeHidden();
    await noToasts(page);
    await row(page, `Задача стенда ${k}`).click();
    await expect(view(page)).toBeVisible();
    await viewReady(page);
    await shot(page, "desk-view-admin");
    await view(page).getByRole("button", { name: "Изменить" }).click();
    await expect(page.locator("#modalDeskTask")).toBeVisible();
    await expect(page.locator("#deskTaskTitle")).toHaveText("Изменить задачу");
    await expect(page.locator("#deskTaskName")).toBeFocused();
    // Старое окно всегда в разметке и помнит прокрутку с прошлого открытия, новое открывается сначала — сверху
    await page.locator("#modalDeskTask .modal").evaluate((el) => { el.scrollTop = 0; });
    await page.locator("#deskTaskName").fill(`Задача стенда ${k} (правка)`);
    await page.locator("#deskPickList .desk-pick").filter({ hasText: "Каримова" }).click();
    await page.locator("#deskDueTime").fill("");
    await shot(page, "desk-task-edit");
    await page.locator("#deskTaskSave").click();
    await expect(page.locator(".toast.success").last()).toContainText("Задача сохранена");
    await noToasts(page);
    await row(page, `Задача стенда ${k} (правка)`).click();
    await expect(view(page)).toBeVisible();
    await viewReady(page);
    await view(page).getByRole("button", { name: "Удалить" }).click();
    await expect(page.locator("#modalConfirm")).toBeVisible();
    await shot(page, "desk-delete-confirm");
    await page.locator("#confirmBtn").click();
    await expect(page.locator(".toast.success").last()).toContainText("Удалено");
    await expect(row(page, `Задача стенда ${k}`)).toHaveCount(0);
    await requests.expectSame("desk-task");
  });

  test("ответ на просьбу: в работу, отклонить, выполнена — запросы", async ({ page, playwright, baseURL }, info) => {
    const k = projectIndex(info.project.name) + 1;
    const teacher = await staffApi(playwright, baseURL!, "teacher");
    try {
      for (const title of [`Просьба на ответ ${k}`, `Просьба на отказ ${k}`]) {
        const r = await teacher.post("/api/desk/requests", { data: { title, school_id: 1, class_id: 1 } });
        expect(r.ok(), await r.text()).toBeTruthy();
      }
    } finally {
      await teacher.dispose();
    }
    const requests = recordMutations(page);
    await open(page, "admin");
    await page.locator("#deskKinds").getByRole("radio", { name: /Просьбы учителей/ }).click();
    await row(page, `Просьба на ответ ${k}`).click();
    await expect(view(page)).toBeVisible();
    await viewReady(page);
    await page.locator("#deskReply").fill("Привезём в понедельник.");
    await view(page).getByRole("button", { name: "Взять в работу" }).click();
    await expect(page.locator(".toast.success").last()).toContainText("Просьба: в работе");
    await expect(page.locator("#deskViewStatus")).toHaveText("в работе");
    await shot(page, "desk-request-in-work");
    await noToasts(page);
    await view(page).getByRole("button", { name: "Выполнена" }).click();
    await expect(page.locator(".toast.success").last()).toContainText("Просьба: выполнена");
    await expect(page.locator("#deskViewStatus")).toHaveText("выполнена");
    await shot(page, "desk-request-done");
    await page.keyboard.press("Escape");
    await row(page, `Просьба на отказ ${k}`).click();
    await expect(page.locator("#deskViewTitle")).toHaveText(`Просьба на отказ ${k}`);
    await viewReady(page);
    await view(page).getByRole("button", { name: "Отклонить" }).click();
    await expect(page.locator(".toast.error").last()).toContainText("Напишите, почему");
    await expect(page.locator("#deskReply")).toBeFocused();
    await page.locator("#deskReply").fill("Карточки закончились до января.");
    await noToasts(page);
    await view(page).getByRole("button", { name: "Отклонить" }).click();
    await expect(page.locator(".toast.success").last()).toContainText("Просьба: отклонена");
    await shot(page, "desk-request-declined");
    await requests.expectSame("desk-answer");
  });
});
