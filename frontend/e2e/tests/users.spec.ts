/* «Сотрудники» (#users, администратор): список (все и «сейчас на работе»), страница сотрудника (#users/<id>: учитель
   с отметками, директор, второй учитель, свой — администратора; месяц назад), окна «Новый сотрудник» и «Данные для
   входа». Старая (эталон) и новая панель — /teacher (qa.ts → panelFor). Данные отметок — scripts/qa_seed.py
   (_seed_checkin); «нет отметки» ставит тик планировщика при запуске сервера. Карты отметок — под маской, подложка
   карты не грузится. Код для бота и QR сотрудников стенда одинаковы у старого и нового сервера (одна папка данных);
   у созданного в сцене — случайные, они под маской.
   Изменяющие сценарии — с журналом запросов и возвратом: новый сотрудник (создать, новый пароль, удалить) — со своим
   логином на каждый проект; заметка и ставка учителя. */
import type { APIRequestContext, Page } from "@playwright/test";
import { expect, loginStaff, PANEL_ROOTS, recordMutations, scene, test, toTop } from "./fixtures";
import { panelFor, QA } from "./qa";

/** Карты отметок (Leaflet) — под маской, как в checkin.spec.ts. */
const shot = (page: Page, name: string, mask: string[] = []) =>
  scene(page, name, { roots: PANEL_ROOTS, mask: [".ck-mapbox", ...mask].map((s) => page.locator(s)) });

function projectIndex(name: string): number {
  const theme = ["notebook", "quest", "sky", "clear", "sticker", "clear-dark"].indexOf(name.replace(/-(phone|desktop)$/, ""));
  return theme * 2 + (name.endsWith("-desktop") ? 1 : 0);
}

const TEACHER = "Каримова Дилноза Рустамовна";
const DIRECTOR = "Иванова Ольга Петровна";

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

type User = { id: number; login: string; name: string; note?: string; hourly_rate?: number | null };

async function open(page: Page, hash = "users") {
  await page.route("https://tile.openstreetmap.org/**", (route) => route.abort());
  // «Нет отметки» ставит первый тик планировщика — после запуска сервера
  await expect.poll(async () => (await (await page.request.get("/healthz")).json()).checkin?.last_tick ?? null,
                    { timeout: 30_000 }).not.toBeNull();
  await loginStaff(page, "admin");
  await page.goto(`${panelFor("users")}#${hash}`);
  await expect(page.locator("#page-users")).toHaveClass(/active/);
  await page.waitForLoadState("networkidle");
}

const staffPage = (page: Page) => page.locator("#staffPage");

/** Страница сотрудника загрузила работу за месяц. */
async function staffReady(page: Page, name: string) {
  await expect(staffPage(page).locator(".sp-head h1")).toContainText(name);
  await expect(staffPage(page).locator("#staffWork .me-tiles")).toBeVisible();
  await page.waitForLoadState("networkidle");
  await toTop(page);
}

/** Со строки списка — кнопкой «Открыть»: на телефоне имя в строке частично закрывают кнопки строки. */
async function openStaff(page: Page, name: string) {
  await page.locator("#userList .user-row").filter({ hasText: name }).getByRole("button", { name: "Открыть" }).click();
  await staffReady(page, name);
}

test.describe("«Сотрудники»", () => {
  test("список и «сейчас на работе»", async ({ page }) => {
    await open(page);
    await expect(page.locator("#userList .user-row").first()).toBeVisible();
    await shot(page, "users-list");
    await page.locator("#usersNow").getByRole("radio", { name: /Сейчас на работе/ }).click();
    await expect(page.locator("#usersNow").getByRole("radio", { name: /Сейчас на работе/ })).toHaveAttribute("aria-checked", "true");
    await toTop(page);
    await shot(page, "users-list-work");
  });

  test("учитель с отметками: страница и прошлый месяц", async ({ page }) => {
    await open(page);
    await openStaff(page, TEACHER);
    await expect(page).toHaveURL(/#users\/\d+$/);
    await shot(page, "users-staff-teacher");
    await staffPage(page).locator("#staffWork").getByRole("button", { name: "Предыдущий месяц" }).click();
    await expect(staffPage(page).locator("#staffWork .week-nav .btn")).toHaveText("октябрь 2026");
    await expect(staffPage(page).locator("#staffWork .me-tiles")).toBeVisible();
    await page.waitForLoadState("networkidle");
    await toTop(page);
    await shot(page, "users-staff-teacher-prev");
    await staffPage(page).locator(".j-back").click();
    await expect(page.locator("#userList .user-row").first()).toBeVisible();
    await expect(page).toHaveURL(/#users$/);
  });

  test("директор, второй учитель и своя страница", async ({ page }) => {
    await open(page);
    await openStaff(page, DIRECTOR);
    await shot(page, "users-staff-director");
    await staffPage(page).locator(".j-back").click();
    await openStaff(page, "Юсупов Бобур");
    await shot(page, "users-staff-yusupov");
    await staffPage(page).locator(".j-back").click();
    await page.locator("#userList .user-row").filter({ hasText: "(вы)" }).getByRole("button", { name: "Открыть" }).click();
    await expect(staffPage(page).locator("#staffWork .sp-sec-head")).toBeVisible();
    await page.waitForLoadState("networkidle");
    await toTop(page);
    await shot(page, "users-staff-self");
  });

  test("страница по адресу", async ({ page, playwright, baseURL }) => {
    const api = await adminApi(playwright, baseURL!);
    const users = (await (await api.get("/api/state")).json()).users as User[];
    await api.dispose();
    await open(page, `users/${users.find((u) => u.login === "teacher")!.id}`);
    await staffReady(page, TEACHER);
    await shot(page, "users-staff-route");
  });

  test("«Задачи» со страницы учителя — его задачи", async ({ page }) => {
    await open(page);
    await openStaff(page, TEACHER);
    await staffPage(page).getByRole("button", { name: "Задачи", exact: true }).click();
    await expect(page.locator("#page-tasks")).toHaveClass(/active/);
    await expect(page.locator("#deskPersonFilter option:checked")).toHaveText(TEACHER);
    await expect(page.locator("#deskList")).not.toContainText("Загружаем");
    await page.waitForLoadState("networkidle");
    await toTop(page);
    await shot(page, "users-staff-tasks");
  });

  test("окно «Новый сотрудник»", async ({ page }) => {
    await open(page);
    await page.locator("#usersHome .page-head").getByRole("button", { name: "Добавить сотрудника" }).click();
    await modalReady(page, "modalUser");
    await expect(page.locator("#userName")).toBeFocused();
    await shot(page, "users-new");
    await page.locator("#userPosts").getByRole("button", { name: "учитель" }).first().click();
    await expect(page.locator("#userCheckinField")).toBeHidden();
    await page.locator("#userPosts").getByRole("button", { name: "директор" }).nth(1).click();
    await shot(page, "users-new-posts");
  });
});

test.describe("«Сотрудники»: изменения — запросы", () => {
  test("новый сотрудник: создать, данные для входа, новый пароль, удалить", async ({ page, playwright, baseURL }, info) => {
    const n = projectIndex(info.project.name) + 1;
    const login = `stend${n}`;
    const name = `Сотрудникова Анна ${n}`;
    const requests = recordMutations(page);
    try {
      await open(page);
      await page.locator("#usersHome .page-head").getByRole("button", { name: "Добавить сотрудника" }).click();
      await modalReady(page, "modalUser");
      await page.locator("#userName").fill(name);
      await page.locator("#userLogin").fill(login);
      await page.locator("#userPhone").fill(`+998 90 100-00-${String(n).padStart(2, "0")}`);
      await page.locator("#userPassword").fill(`parol-${n}`);
      await page.locator("#userTracked").check();
      await page.locator("#userRate").fill("55000");
      await shot(page, "users-new-filled");
      await page.locator("#modalUser").getByRole("button", { name: "Сохранить" }).click();
      await expect(page.locator("#modalInfo .cred-box")).toBeVisible();
      await expect(page.locator("#modalInfo .cred-box")).toContainText(`parol-${n}`);
      // Код для бота у нового сотрудника случайный (у старого и нового сервера разный) — под маской
      await shot(page, "users-credentials", ["#modalInfo .cred-box"]);
      await page.keyboard.press("Escape");
      await expect(page.locator("#modalInfo")).toBeHidden();
      await openStaff(page, name);
      await shot(page, "users-staff-created", [".tg-card"]);
      await staffPage(page).getByRole("button", { name: "Новый пароль" }).click();
      await expect(page.locator("#modalConfirm")).toBeVisible();
      await page.locator("#confirmBtn").click();
      await expect(page.locator("#modalInfo .cred-box")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.locator("#modalInfo")).toBeHidden();
      await staffPage(page).getByRole("button", { name: "Удалить…" }).click();
      await expect(page.locator("#modalConfirm")).toBeVisible();
      await page.locator("#confirmBtn").click();
      await toast(page, "Сотрудник удалён");
      await expect(page.locator("#userList").getByRole("button", { name, exact: true })).toHaveCount(0);
      await requests.expectSame("users-create");
    } finally {
      const api = await adminApi(playwright, baseURL!);
      const users = (await (await api.get("/api/state")).json()).users as User[];
      for (const u of users) if (u.login === login) await api.delete(`/api/users/${u.id}`);
      await api.dispose();
    }
  });

  test("заметка и ставка учителя — и возврат", async ({ page, playwright, baseURL }) => {
    const api = await adminApi(playwright, baseURL!);
    const teacher = ((await (await api.get("/api/state")).json()).users as User[]).find((u) => u.login === "teacher")!;
    const requests = recordMutations(page);
    try {
      await open(page);
      await openStaff(page, TEACHER);
      await page.locator("#staffNote").fill("Ведёт кружок робототехники по пятницам");
      await staffPage(page).getByRole("button", { name: "Сохранить заметку" }).click();
      await toast(page, "Заметка сохранена");
      // Старая страница перерисовывается целиком, когда догрузит работу за месяц: поле до этого не трогаем
      await page.waitForLoadState("networkidle");
      await page.locator("#staffRate").fill("65000");
      await page.locator("#staffRate").locator("xpath=ancestor::section[1]").getByRole("button", { name: "Сохранить", exact: true }).click();
      await toast(page, "Сохранено");
      await expect(staffPage(page).locator("#staffWork .me-rules")).toContainText("Ставка 65");
      await noToasts(page);
      await page.waitForLoadState("networkidle");
      // Карты отметок строятся, когда попадут на экран: старая страница после сохранения рисует их заново (ещё не
      // построенными), новая оставляет построенные — снимаем сохранённое на свежей странице
      await page.reload();
      await staffReady(page, TEACHER);
      await expect(page.locator("#staffNote")).toHaveValue("Ведёт кружок робототехники по пятницам");
      await shot(page, "users-staff-note-rate");
      await page.locator("#staffNote").fill("");
      await staffPage(page).getByRole("button", { name: "Сохранить заметку" }).click();
      await toast(page, "Заметка сохранена");
      // Старая страница перерисовывается целиком, когда догрузит работу за месяц: поле до этого не трогаем
      await page.waitForLoadState("networkidle");
      await page.locator("#staffRate").fill("60000");
      await page.locator("#staffRate").locator("xpath=ancestor::section[1]").getByRole("button", { name: "Сохранить", exact: true }).click();
      await expect(staffPage(page).locator("#staffWork .me-rules")).toContainText("Ставка 60");
      await page.waitForLoadState("networkidle");
      await requests.expectSame("users-note-rate");
    } finally {
      const r = await api.patch(`/api/users/${teacher.id}`, { data: { note: teacher.note || "", hourly_rate: teacher.hourly_rate ?? null } });
      expect(r.ok(), await r.text()).toBeTruthy();
      await api.dispose();
    }
  });
});
