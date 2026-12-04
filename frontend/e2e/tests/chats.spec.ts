/* «Сообщения» (#chats): общая группа, группы школ, личные чаты; на телефоне — список и переписка по очереди.
   Старая панель — /teacher, новая — /teacher-next (qa.ts → panelFor). Открытый чат опрашивается раз в 4 с: время стоит,
   новых сообщений не появляется, опрос снимков не меняет. Отправка — со своим текстом у каждого проекта. */
import type { Page } from "@playwright/test";
import { expect, loginStaff, PANEL_ROOTS, recordMutations, scene, test } from "./fixtures";
import { panelFor } from "./qa";

type Who = "teacher" | "admin" | "yusupov";
const shot = (page: Page, name: string) => scene(page, name, { roots: PANEL_ROOTS });

function projectIndex(name: string): number {
  const theme = ["notebook", "quest", "sky", "clear", "sticker", "clear-dark"].indexOf(name.replace(/-(phone|desktop)$/, ""));
  return theme * 2 + (name.endsWith("-desktop") ? 1 : 0);
}

async function open(page: Page, who: Who) {
  await loginStaff(page, who);
  await page.goto(`${panelFor("chats")}#chats`);
  await expect(page.locator("#page-chats")).toHaveClass(/active/);
  await expect(page.locator("#chatList .chat-item").first()).toBeVisible();
  await page.waitForLoadState("networkidle");
}

const item = (page: Page, title: string | RegExp) => page.locator("#chatList .chat-item").filter({ hasText: title });

/** Открыть чат и дождаться ленты. */
async function openChat(page: Page, title: string | RegExp) {
  await item(page, title).click();
  await expect(page.locator("#chatPane")).toBeVisible();
  await expect(page.locator("#chatFeed")).not.toContainText("Загружаем");
  await page.waitForLoadState("networkidle");
}

test.describe("«Сообщения»", () => {
  test("учитель: список, общий чат, личный", async ({ page }) => {
    await open(page, "teacher");
    await shot(page, "chats-teacher");
    await openChat(page, "Все преподаватели");
    await shot(page, "chats-group");
    if (await page.locator(".chat-back").isVisible()) {
      await page.locator(".chat-back").click();
      await expect(page.locator("#page-chats")).not.toHaveClass(/in-chat/);
    }
    await openChat(page, "Юсупов Бобур");
    await shot(page, "chats-direct");
  });

  test("вкладки и поиск", async ({ page }) => {
    await open(page, "teacher");
    await page.locator("#chatTabs").getByRole("radio", { name: "Личные" }).click();
    await shot(page, "chats-tab-direct");
    await page.locator("#chatTabs").getByRole("radio", { name: "Группы" }).click();
    await page.locator("#chatSearch").fill("школа");
    await shot(page, "chats-search");
    await page.locator("#chatSearch").fill("нет такого");
    await expect(page.locator("#chatList .home-empty")).toHaveText("Ничего не нашлось");
    await page.locator("#chatSearch").fill("");
    await page.locator("#chatTabs").getByRole("radio", { name: "Непрочитанные" }).click();
    await shot(page, "chats-tab-unread");
  });

  test("новый личный чат", async ({ page }) => {
    await open(page, "admin");
    await shot(page, "chats-admin");
    await page.getByRole("button", { name: "Новый личный чат" }).click();
    await expect(page.locator("#chatPeopleSearch")).toBeFocused();
    await shot(page, "chats-new");
    await page.locator("#chatPeopleSearch").fill("юсуп");
    await expect(page.locator("#chatPeople .chat-person")).toHaveCount(1);
    await page.locator("#chatPeople .chat-person").click();
    await expect(page.locator("#modalChatNew")).toBeHidden();
    await expect(page.locator("#chatTitle")).toHaveText("Юсупов Бобур");
    await expect(page.locator("#chatFeed")).not.toContainText("Загружаем");
    await page.waitForLoadState("networkidle");
    await shot(page, "chats-new-direct");
  });

  test("отправить и удалить сообщение — запросы", async ({ page }, info) => {
    const k = projectIndex(info.project.name) + 1;
    const requests = recordMutations(page);
    await open(page, "yusupov");
    await openChat(page, "Каримова");
    await page.locator("#chatInput").fill(`Проверка стенда ${k}: строка\nи вторая`);
    await page.locator("#chatSend").click();
    await expect(page.locator("#chatFeed .chat-msg.mine").last()).toContainText(`Проверка стенда ${k}`);
    await expect(page.locator("#chatInput")).toHaveValue("");
    await page.locator("#chatInput").fill(`Ещё одно ${k}`);
    await page.locator("#chatInput").press("Enter");
    await expect(page.locator("#chatFeed .chat-msg.mine").last()).toContainText(`Ещё одно ${k}`);
    await page.waitForLoadState("networkidle");
    await shot(page, "chats-sent");
    await page.locator("#chatFeed .chat-msg.mine").last().hover();
    await page.locator("#chatFeed .chat-msg.mine").last().getByRole("button", { name: "Удалить сообщение" }).click();
    await expect(page.locator("#modalConfirm")).toBeVisible();
    await page.locator("#confirmBtn").click();
    await expect(page.locator("#chatFeed .chat-msg.mine").last()).toContainText("Сообщение удалено");
    await page.waitForLoadState("networkidle");
    await page.mouse.move(0, 0);
    await shot(page, "chats-deleted");
    await requests.expectSame("chats-send");
  });
});
