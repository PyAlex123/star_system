/* Опрос на уроке для сцен: учитель через API создаёт форму с вопросами и запускает её для 5-А. */
import type { APIRequestContext } from "@playwright/test";
import { expect } from "./fixtures";
import { QA } from "./qa";

/** Учитель запускает опрос для 5-А: форма с вопросами questions. Возвращает ссылку школы и функцию закрытия. */
export async function launch(playwright: { request: { newContext: (o: object) => Promise<APIRequestContext> } }, baseURL: string,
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

