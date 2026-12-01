/* Входы: учитель и ученик — состояния формы, ошибки, вход через Telegram вне Telegram.
   Неудачные входы — под своим логином на каждый проект: у сервера лимит попыток на логин. */
import { expect, recordMutations, scene, test } from "./fixtures";

test.describe("вход учителя", () => {
  test("пустые поля", async ({ page }) => {
    await page.goto("/login");
    await page.locator("#submitBtn").click();
    await expect(page.locator("#error")).toBeVisible();
    await scene(page, "login-empty");
  });

  test("неверный пароль", async ({ page }, info) => {
    const requests = recordMutations(page);
    await page.goto("/login");
    await page.locator("#login").fill(`nobody-${info.project.name}`);
    await page.locator("#password").fill("wrong-password");
    await page.locator("#password").press("Enter");
    await expect(page.locator("#error")).toBeVisible();
    await scene(page, "login-wrong");
    await requests.expectSame("login-wrong");
  });

  test("пароль виден по кнопке-глазу", async ({ page }) => {
    await page.goto("/login");
    await page.locator("#password").fill("secret-123");
    await page.locator("#eyeBtn").click();
    await expect(page.locator("#password")).toHaveAttribute("type", "text");
    await expect(page.locator("#eyeBtn")).toHaveAttribute("aria-label", "Скрыть пароль");
    await scene(page, "login-eye");
  });

  test("?tg=1 вне Telegram — обычная форма", async ({ page }) => {
    await page.goto("/login?tg=1");
    await expect(page.locator("#tgWait")).toBeHidden();
    await expect(page.locator("#submitBtn")).toBeEnabled();
    await expect(page.locator("#login")).toBeEnabled();
    // Фокус у старой страницы здесь случаен (гонка автофокуса и блокировки полей) — в снимок не берём
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await scene(page, "login-tg-outside");
  });

  test("внешний next не уводит с сайта", async ({ page, baseURL }) => {
    await page.goto("/login?next=//evil.example/x");
    await page.locator("#login").fill("teacher");
    await page.locator("#password").fill("qa-teacher-pass-2026");
    await page.locator("#password").press("Enter");
    await page.waitForURL(/\/teacher/);
    expect(new URL(page.url()).origin).toBe(new URL(baseURL!).origin);
  });
});

test.describe("вход ученика", () => {
  test("пустой пароль", async ({ page }) => {
    await page.goto("/enter");
    await page.locator("#login").fill("ivanov.artem");
    await page.locator("#submitBtn").click();
    await expect(page.locator("#error")).toBeVisible();
    await scene(page, "enter-empty");
  });

  test("неверный пароль", async ({ page }, info) => {
    const requests = recordMutations(page);
    await page.goto(`/enter?login=nobody-${info.project.name}`);
    await expect(page.locator("#password")).toBeFocused();
    await page.locator("#password").fill("wrong-password");
    await page.locator("#password").press("Enter");
    await expect(page.locator("#error")).toBeVisible();
    await scene(page, "enter-wrong");
    await requests.expectSame("enter-wrong");
  });
});
