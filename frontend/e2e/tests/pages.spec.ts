/* Сцены страниц: вход, кабинет ученика, опрос, панель учителя, витрина компонентов.
   На этапе 0 обе стороны — старый интерфейс: прогон проверяет, что стенд стабилен (снимки совпадают сами с собой).
   По мере переноса эти же сцены сравнивают новый интерфейс со старым. */
import { panelFor, STUDENT_ID } from "./qa";
import { expect, loginStaff, PANEL_ROOTS, recordMutations, scene, settle, test } from "./fixtures";

test.describe("страницы без входа", () => {
  test("главная", async ({ page }) => {
    await page.goto("/");
    await scene(page, "index");
  });

  test("вход учителя", async ({ page }) => {
    await page.goto("/login");
    await scene(page, "login");
  });

  test("вход ученика", async ({ page }) => {
    await page.goto("/enter?login=ivanov.artem");
    await scene(page, "enter");
  });
});

test("кабинет ученика", async ({ page }) => {
  await page.goto(`/app?dev=${STUDENT_ID}`);
  await page.locator("#app").waitFor({ state: "visible" });
  await scene(page, "app");
});

test("страница опроса", async ({ page }) => {
  await loginStaff(page, "teacher");
  const link = await (await page.request.get("/api/monitoring/link?school_id=1")).json();
  await page.context().clearCookies({ name: "teacher_session" });   // ученик открывает без входа
  await page.goto(link.path);
  await scene(page, "m");
});

test.describe("панель учителя", () => {
  test("главная", async ({ page }) => {
    await loginStaff(page, "teacher");
    await page.goto(`${panelFor("home")}#home`);
    await scene(page, "teacher-home", { roots: PANEL_ROOTS });
  });

  test("журнал класса", async ({ page }) => {
    await loginStaff(page, "teacher");
    await page.goto(`${panelFor("journal")}#journal/1`);
    await scene(page, "teacher-journal", { roots: PANEL_ROOTS });
  });
});

test("витрина компонентов", async ({ page, theme }) => {
  await loginStaff(page, "admin");
  await page.goto(`/_ui?theme=${theme}`);
  await scene(page, "ui");
});

test("витрина: тёмный режим у clear", async ({ page, theme, mode }) => {
  test.skip(theme !== "clear" || mode !== null, "переключатель светлой и тёмной — только у clear");
  await loginStaff(page, "admin");
  await page.goto("/_ui?theme=clear");
  await page.getByRole("button", { name: "Тёмная" }).click();
  expect(await page.evaluate(() => document.documentElement.dataset.mode)).toBe("dark");
  const cookies = await page.context().cookies();
  expect(cookies.find((c) => c.name === "zv_mode")?.value).toBe("dark");
  await scene(page, "ui-dark");
});

test("сценарий: вход учителя формой", async ({ page }) => {
  const requests = recordMutations(page);
  await page.goto("/login?next=/teacher%23home");
  await page.locator("#login").fill("teacher");
  await page.locator("#password").fill("qa-teacher-pass-2026");
  await page.locator("#password").press("Enter");
  await page.waitForURL(/\/teacher/);
  await settle(page);
  await requests.expectSame("login-flow");
  expect(new URL(page.url()).pathname).toBe("/teacher");
});
