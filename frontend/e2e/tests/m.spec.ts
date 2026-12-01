/* Страница опроса /m/<код>: вход ученика, вопросы всех типов, отправка, итог; память устройства, закрытый опрос.
   Опрос запускает учитель через API (форма с вопросами всех типов), после теста — закрывает. */
import type { APIRequestContext, Page } from "@playwright/test";
import { QA } from "./qa";
import { expect, recordMutations, scene, test } from "./fixtures";

const ALL_TYPES = [
  { type: "mood", text: "Как настроение после урока?" },
  { type: "scale", text: "Насколько понятна тема?", scale: { max: 5, left: "совсем нет", right: "всё ясно" } },
  { type: "light", text: "Как прошёл урок?" },
  { type: "single", text: "Сколько будет 7 × 8?", options: [{ id: "a", text: "54" }, { id: "b", text: "56" }, { id: "c", text: "64" }],
    correct: "b" },
  { type: "multi", text: "Какие числа чётные?", other: true,
    options: [{ id: "a", text: "2" }, { id: "b", text: "3" }, { id: "c", text: "4" }, { id: "d", text: "Нет таких", exclusive: true }],
    correct: ["a", "c"] },
  { type: "short", text: "Столица Узбекистана?", correct: ["Ташкент"] },
  { type: "long", text: "Что запомнилось на уроке?", required: false },
];

/** Учитель запускает опрос для 5-А: форма с вопросами questions. Возвращает ссылку школы и функцию закрытия. */
async function launch(playwright: { request: { newContext: (o: object) => Promise<APIRequestContext> } }, baseURL: string,
                      questions: object[], kind = "test") {
  const api = await playwright.request.newContext({ baseURL });
  expect((await api.post("/api/auth/teacher", { data: { login: "teacher", password: QA.passwords.teacher } })).ok()).toBeTruthy();
  const form = (await (await api.post("/api/monitoring/forms", { data: { school_id: 1, title: "Проверка стенда" } })).json()).form;
  const saved = await api.put(`/api/monitoring/forms/${form.id}`,
    { data: { title: "Проверка стенда", kind, settings: { after: "full" }, questions } });
  expect(saved.ok(), await saved.text()).toBeTruthy();
  const run = await api.post("/api/monitoring/runs", { data: { school_id: 1, form_id: form.id, class_ids: [1] } });
  expect(run.ok(), await run.text()).toBeTruthy();
  const runId = (await run.json()).run.id;
  const link = await (await api.get("/api/monitoring/link?school_id=1")).json();
  return {
    path: link.path as string,
    close: async () => { await api.post(`/api/monitoring/runs/${runId}/close`); await api.dispose(); },
  };
}

/** Дождаться, пока очередь ответов на устройстве опустеет. Ответ на вопрос, изменённый до ответа сервера, заменяет
 *  в очереди ещё не отправленный (так и у старой страницы) — без ожидания число запросов зависело бы от скорости кликов. */
async function drained(page: Page, path: string) {
  const key = `zv_m_${path.split("/").pop()}`;
  await page.waitForFunction((k) => !(JSON.parse(localStorage.getItem(k) || "{}").queue || []).length, key);
}

async function join(page: Page, path: string) {
  await page.goto(path);
  await page.locator("#jLast").waitFor();
  await page.locator("#jLast").fill("Алиев");
  await page.locator("#jFirst").fill("Тимур");
  await page.getByRole("button", { name: "Начать" }).click();
  await page.locator(".m-q").waitFor();
}

test("опрос: все типы вопросов от входа до итога", async ({ page, playwright, baseURL }) => {
  const run = await launch(playwright, baseURL!, ALL_TYPES);
  try {
    const requests = recordMutations(page);
    await page.goto(run.path);
    await page.locator("#jLast").waitFor();
    await scene(page, "m-join");
    await page.getByRole("button", { name: "Начать" }).click();                  // без фамилии
    await expect(page.locator("#jError")).toBeVisible();
    await scene(page, "m-join-error");
    await page.locator("#jLast").fill("Алиев");
    await page.locator("#jFirst").fill("Тимур");
    await page.getByRole("button", { name: "Начать" }).click();

    await page.locator(".mq-faces").waitFor();
    await scene(page, "m-q1-mood");
    await page.getByRole("radio", { name: "Хорошо" }).click();                   // сам переходит дальше
    await drained(page, run.path);
    await page.locator(".mq-scale").waitFor();
    await scene(page, "m-q2-scale");
    await page.getByRole("radio", { name: "4", exact: true }).click();
    await drained(page, run.path);
    await page.locator(".mq-lights").waitFor();
    await scene(page, "m-q3-light");
    await page.locator(".mq-light.green").click();
    await drained(page, run.path);
    await page.locator(".mq-opts").waitFor();
    await scene(page, "m-q4-single");
    await page.getByRole("radio", { name: "56" }).click();
    await drained(page, run.path);
    await scene(page, "m-q4-single-picked");
    await page.locator("#mNext").click();
    await drained(page, run.path);
    await page.locator(".mq-opts.multi").waitFor();
    await page.getByRole("checkbox", { name: "2" }).click();
    await drained(page, run.path);
    await page.getByRole("checkbox", { name: "Другое…" }).click();
    await drained(page, run.path);
    await expect(page.locator(".mq-other")).toBeFocused();
    await page.locator(".mq-other").fill("6");
    await scene(page, "m-q5-multi");
    await page.getByRole("checkbox", { name: "Нет таких" }).click();             // исключающий снимает остальные
    await drained(page, run.path);
    await page.getByRole("checkbox", { name: "Нет таких" }).click();
    await drained(page, run.path);
    await page.getByRole("checkbox", { name: "2" }).click();
    await drained(page, run.path);
    await page.getByRole("checkbox", { name: "4" }).click();
    await drained(page, run.path);
    await page.locator("#mNext").click();
    await drained(page, run.path);
    await page.locator("input.mq-text").fill("ташкент");
    await scene(page, "m-q6-short");
    await page.locator("input.mq-text").press("Enter");
    await drained(page, run.path);
    await page.locator("textarea.mq-text").waitFor();
    await page.getByRole("button", { name: "Назад" }).click();                   // назад и снова вперёд
    await drained(page, run.path);
    await expect(page.locator("input.mq-text")).toHaveValue("ташкент");
    await page.locator("#mNext").click();
    await drained(page, run.path);
    await page.locator("textarea.mq-text").fill("Опыт с магнитом\nи компас");
    await scene(page, "m-q7-long");
    await page.getByRole("button", { name: "Отправить ответы" }).click();
    await page.locator(".m-answers").waitFor();
    await scene(page, "m-done");
    await requests.expectSame("m-all-types");
  } finally {
    await run.close();
  }
});

test("опрос: устройство помнит ученика", async ({ page, playwright, baseURL }) => {
  const run = await launch(playwright, baseURL!, [ALL_TYPES[3]]);
  try {
    const code = run.path.split("/").pop();
    await page.addInitScript(([key]) => {
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ last: "Алиев", first: "Тимур", class_id: 1 }));
    }, [`zv_m_${code}`]);
    await page.goto(run.path);
    await page.locator(".m-confirm").waitFor();
    await scene(page, "m-confirm");
    await page.getByRole("button", { name: "Это не я" }).click();
    await page.locator("#jLast").waitFor();
    await expect(page.locator("#jLast")).toHaveValue("");
    await expect(page.locator("#jLast")).toBeFocused();
    await scene(page, "m-not-me");
  } finally {
    await run.close();
  }
});

test("опрос: учитель закрыл, пока ученик отвечал", async ({ page, playwright, baseURL }) => {
  const run = await launch(playwright, baseURL!, [ALL_TYPES[3], ALL_TYPES[5]]);
  let closed = false;
  try {
    await join(page, run.path);
    await run.close();
    closed = true;
    await page.reload();
    await page.getByRole("heading", { name: /Опрос закрыт/ }).waitFor();
    await scene(page, "m-closed");
    await page.getByRole("button", { name: "Понятно" }).click();
    await page.locator(".m-wait").waitFor();
    await scene(page, "m-after-closed");
  } finally {
    if (!closed) await run.close();
  }
});

test("опрос: без связи ответы ждут и уходят сами", async ({ page, context, playwright, baseURL }) => {
  const run = await launch(playwright, baseURL!, [ALL_TYPES[3], ALL_TYPES[5]], "survey");
  try {
    const requests = recordMutations(page);
    await join(page, run.path);
    await context.setOffline(true);
    await page.getByRole("radio", { name: "56" }).click();
    await expect(page.locator("#mOffline")).toBeVisible();
    await scene(page, "m-offline");
    await context.setOffline(false);                       // событие online → опрос сервера и досылка очереди
    await expect(page.locator("#mOffline")).toBeHidden();
    await expect.poll(async () => page.evaluate(() =>
      Object.entries(localStorage).filter(([k]) => k.startsWith("zv_m_"))
        .map(([, v]) => (JSON.parse(v).queue || []).length)[0])).toBe(0);
    await requests.expectSame("m-offline");
  } finally {
    await run.close();
  }
});
