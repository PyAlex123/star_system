/* «Мониторинг» (опросы на уроке): ссылка школы, стандартные наборы, окно запуска, идущий опрос, экран для класса,
   итоги, «Мои формы» и конструктор с предпросмотром. Старая панель — /teacher, новая — /teacher-next (qa.ts → panelFor).
   Данные — свои у каждого теста: форму, запуск и ответы учеников тест создаёт через API (ученики — через страницу
   опроса /api/m) и в конце удаляет, чтобы следующий проект начинал с того же. Ссылка школы, её QR и код урока
   случайны — у старого и нового сервера свои, на снимке они под маской. */
import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { expect, loginStaff, PANEL_ROOTS, recordMutations, scene, test, toTop } from "./fixtures";
import { panelFor, QA } from "./qa";

type Who = "teacher" | "admin";
type Playwright = { request: { newContext: (o: object) => Promise<APIRequestContext> } };

// На экране для класса — весь блок «Откройте на телефоне»: цифры кода урока разной ширины, а блок — во всю колонку
const RANDOM = [".mon-url", ".mon-qr b", ".mon-qr img", ".live-join"];
const LIVE = ["#liveScreen"];
const shot = (page: Page, name: string, extra: string[] = []) =>
  scene(page, name, { roots: [...PANEL_ROOTS, ...extra], mask: RANDOM.map((s) => page.locator(s)) });

/** Раздел открыт и загружен: наборы (или выбор школы во «Всех школах»). */
async function open(page: Page, who: Who = "teacher", ready = "#monHost .mon-tabs") {
  await loginStaff(page, who);
  await page.goto(`${panelFor("monitor")}#monitor`);
  await expect(page.locator("#page-monitor")).toHaveClass(/active/);
  await expect(page.locator(ready)).toBeVisible();
  await page.waitForLoadState("networkidle");
}

async function teacherApi(playwright: Playwright, baseURL: string) {
  const api = await playwright.request.newContext({ baseURL });
  expect((await api.post("/api/auth/teacher", { data: { login: "teacher", password: QA.passwords.teacher } })).ok()).toBeTruthy();
  return api;
}

/** Вопросы всех типов: тест с правильными ответами у «одного», «нескольких» и «короткого». */
const QUESTIONS = [
  { id: "q1", type: "mood", text: "Как настроение после урока?" },
  { id: "q2", type: "scale", text: "Насколько понятна тема?", scale: { max: 5, left: "совсем нет", right: "всё ясно" } },
  { id: "q3", type: "light", text: "Как прошёл урок?" },
  { id: "q4", type: "single", text: "Сколько будет 7 × 8?", correct: "b",
    options: [{ id: "a", text: "54" }, { id: "b", text: "56" }, { id: "c", text: "64" }] },
  { id: "q5", type: "multi", text: "Какие числа чётные?", other: true, correct: ["a", "c"],
    options: [{ id: "a", text: "2" }, { id: "b", text: "3" }, { id: "c", text: "4" }, { id: "d", text: "Нет таких", exclusive: true }] },
  { id: "q6", type: "short", text: "Столица Узбекистана?", correct: ["Ташкент", "Toshkent"] },
  { id: "q7", type: "long", text: "Что запомнилось на уроке?", required: false },
];

/** Ученики 5-А (двое из списка класса и гость): ответы и отправлены ли они. */
const PUPILS: Array<{ last: string; first: string; answers: Record<string, object>; finish: boolean }> = [
  { last: "Ахмедова", first: "Нигина", finish: true, answers: {
    q1: { v: 5 }, q2: { v: 4 }, q3: { v: "green" }, q4: { o: "b" }, q5: { o: ["a", "c"] }, q6: { t: "Ташкент" },
    q7: { t: "Как считать проценты" } } },
  { last: "Бахромов", first: "Жасур", finish: true, answers: {
    q1: { v: 3 }, q2: { v: 2 }, q3: { v: "yellow" }, q4: { o: "a" }, q5: { o: ["a", "_other"], t: "8" }, q6: { t: "Самарканд" } } },
  { last: "Петров", first: "Иван", finish: false, answers: { q1: { v: 4 }, q2: { v: 5 } } },
];

/** Форма со всеми типами вопросов; run — ещё и запуск для 5-А с ответами учеников. Возвращает уборку. */
async function prepare(playwright: Playwright, baseURL: string, title: string, run: boolean) {
  const api = await teacherApi(playwright, baseURL);
  const pupil = await playwright.request.newContext({ baseURL });
  let formId = 0;
  let runId = 0;
  const cleanup = async () => {
    if (runId) await api.delete(`/api/monitoring/runs/${runId}`);
    if (formId) await api.delete(`/api/monitoring/forms/${formId}`);
    await api.dispose();
    await pupil.dispose();
  };
  try {
    formId = (await (await api.post("/api/monitoring/forms", { data: { school_id: 1, title } })).json()).form.id;
    const saved = await api.put(`/api/monitoring/forms/${formId}`,
      { data: { title, kind: "test", settings: { after: "score" }, questions: QUESTIONS } });
    expect(saved.ok(), await saved.text()).toBeTruthy();
    if (run) {
      const r = await api.post("/api/monitoring/runs", { data: {
        school_id: 1, form_id: formId, class_ids: [1], topic: "Дроби", goals: [], minutes: 10, use_code: false, stars: 0 } });
      expect(r.ok(), await r.text()).toBeTruthy();
      runId = (await r.json()).run.id;
      const link = await (await api.get("/api/monitoring/link?school_id=1")).json();
      for (const p of PUPILS) {
        const joined = await pupil.post(`/api/m/${link.code}/join`, { data: { last_name: p.last, first_name: p.first, class_id: 1 } });
        expect(joined.ok(), await joined.text()).toBeTruthy();
        const { token } = await joined.json();
        for (const [question_id, value] of Object.entries(p.answers)) {
          const a = await pupil.post("/api/m/answer", { data: { token, question_id, value } });
          expect(a.ok(), await a.text()).toBeTruthy();
        }
        if (p.finish) expect((await pupil.post("/api/m/finish", { data: { token } })).ok()).toBeTruthy();
      }
    }
  } catch (error) {
    await cleanup();
    throw error;
  }
  return { formId, runId, cleanup };
}

/** Удалить запуски и формы, которые создала страница (по названию набора или формы). */
async function drop(playwright: Playwright, baseURL: string, title: string) {
  const api = await teacherApi(playwright, baseURL);
  const runs = await (await api.get("/api/monitoring/runs?school_id=1&limit=200")).json();
  for (const r of [...runs.open, ...runs.recent]) if (r.title === title) await api.delete(`/api/monitoring/runs/${r.id}`);
  const { forms } = await (await api.get("/api/monitoring/forms?school_id=1")).json();
  for (const f of forms) if (f.title === title) await api.delete(`/api/monitoring/forms/${f.id}`);
  await api.dispose();
}

/** Кнопка конструктора. На телефоне превью «Так увидит ученик» прилипает к экрану и закрывает карточки: щелчок по
 *  точке экрана попал бы в превью, поэтому щелчок отправляется прямо кнопке (у старой и новой панели — одинаково). */
const press = (target: Locator) => target.dispatchEvent("click");

/** Сохранение конструктора: через 1,2 с после правки — отложенный таймер страницы, его подгоняют часы стенда. */
async function autosaved(page: Page) {
  const put = page.waitForResponse((r) => r.request().method() === "PUT" && /\/api\/monitoring\/forms\/\d+$/.test(r.url()));
  await page.clock.runFor(1300);
  await put;
  await expect(page.locator("#mbStatus")).toHaveText(/Сохранено/);
}

/** Окно — к началу: на телефоне щелчок внизу окна прокручивает его, и на сколько — решает Playwright (как toTop). */
const modalTop = (page: Page) => page.locator(".backdrop.open").evaluate((el) => {
  el.scrollTop = 0;
  el.querySelector(".modal")!.scrollTop = 0;
});

const noToasts = (page: Page) => expect(page.locator("#toastHost .toast")).toHaveCount(0, { timeout: 10_000 });

test.describe("«Мониторинг»", () => {
  for (const who of ["teacher", "admin"] as const) {
    test(`главный экран: ${who}`, async ({ page }) => {
      await open(page, who);
      await shot(page, `monitor-${who}`);
    });
  }

  test("школа без наград: наборы и окно запуска", async ({ page, baseURL }) => {
    await page.context().addCookies([{ name: "zv_school", value: "2", url: baseURL! }]);
    await open(page);
    await shot(page, "monitor-school2");
    await page.locator(".mon-set").first().getByRole("button", { name: "Запустить" }).click();
    await expect(page.locator("#modalLaunch")).toBeVisible();
    await shot(page, "monitor-launch-school2");
  });

  test("окно запуска: набор без темы и набор с целями", async ({ page }) => {
    await open(page);
    await page.locator(".mon-set", { hasText: "Пульс за 30 секунд" }).getByRole("button", { name: "Запустить" }).click();
    await expect(page.locator("#modalLaunch")).toBeVisible();
    await shot(page, "monitor-launch");
    await page.locator("#modalLaunch").getByRole("button", { name: "Отмена" }).click();
    await expect(page.locator("#modalLaunch")).toBeHidden();
    await page.locator(".mon-set", { hasText: "Выходной билет" }).getByRole("button", { name: "Запустить" }).click();
    await expect(page.locator("#launchGoalsField")).toBeVisible();
    await page.locator("#launchClasses").getByRole("button", { name: "5-Б" }).click();
    await page.locator("#launchTime").getByRole("radio", { name: "До закрытия" }).click();
    await page.locator("#launchStars").getByRole("radio", { name: "Без звёзд" }).click();
    await modalTop(page);
    await shot(page, "monitor-launch-exit");
  });

  test("идёт опрос: карточка, экран для класса, итоги", async ({ page, playwright, baseURL }) => {
    const data = await prepare(playwright, baseURL!, "Срез по теме", true);
    try {
      await open(page);
      await expect(page.locator(".mon-run")).toHaveCount(1);
      await shot(page, "monitor-running");
      await page.locator(".mon-run").getByRole("button", { name: "Экран для класса" }).click();
      await expect(page.locator("#liveScreen .live-p")).toHaveCount(3);
      await shot(page, "monitor-live", LIVE);
      await page.locator("#liveScreen").getByRole("button", { name: "Свернуть" }).click();
      await expect(page.locator("#liveScreen")).toBeHidden();
      await page.locator(".mon-run").getByRole("button", { name: "Итоги" }).click();
      await expect(page.locator("#monHost .mon-res-head")).toBeVisible();
      await toTop(page);
      await shot(page, "monitor-results");
      await page.getByRole("tab", { name: /Ответы участников/ }).click();
      await expect(page.locator("#monHost .mon-table")).toBeVisible();
      await toTop(page);
      await shot(page, "monitor-results-table");
    } finally {
      await data.cleanup();
    }
  });

  test("запуск и завершение опроса — запросы", async ({ page, playwright, baseURL }) => {
    const requests = recordMutations(page);
    try {
      await open(page);
      await page.locator(".mon-set", { hasText: "Пульс за 30 секунд" }).getByRole("button", { name: "Запустить" }).click();
      await expect(page.locator("#modalLaunch")).toBeVisible();
      const fiveA = page.locator("#launchClasses").getByRole("button", { name: "5-А" });
      if ((await fiveA.getAttribute("aria-pressed")) !== "true") await fiveA.click();
      await page.locator("#launchTime").getByRole("radio", { name: "10 мин" }).click();
      await page.locator("#launchStars").getByRole("radio", { name: "2 ★" }).click();
      await page.locator("#launchCode").check();
      await page.locator("#launchBtn").click();
      await expect(page.locator("#liveScreen")).toBeVisible();
      await expect(page.locator("#liveScreen .live-empty")).toBeVisible();
      await shot(page, "monitor-live-new", LIVE);
      await page.locator("#liveScreen").getByRole("button", { name: "Завершить" }).click();
      await shot(page, "monitor-live-confirm", LIVE);
      await page.locator(".backdrop.open .modal").getByRole("button", { name: "Завершить" }).click();
      await expect(page.locator("#liveTimer")).toHaveClass(/ended/);
      await noToasts(page);
      await shot(page, "monitor-live-closed", LIVE);
      await page.locator("#liveScreen").getByRole("button", { name: "Свернуть" }).click();
      await expect(page.locator(".mon-recent .mon-row")).not.toHaveCount(0);
      await toTop(page);
      await shot(page, "monitor-after-run");
      await requests.expectSame("monitor-launch");
    } finally {
      await drop(playwright, baseURL!, "Пульс за 30 секунд");
    }
  });

  test("«Мои формы» и конструктор: вопросы всех типов", async ({ page, playwright, baseURL }) => {
    const data = await prepare(playwright, baseURL!, "Контрольная по математике", false);
    try {
      await open(page);
      await page.getByRole("tab", { name: /Мои формы/ }).click();
      const card = page.locator(".mon-form", { hasText: "Контрольная по математике" });
      await expect(card).toBeVisible();
      await shot(page, "monitor-forms");
      await card.getByRole("button", { name: "Ещё действия" }).click();
      await expect(page.locator(`#formMenu${data.formId}`)).toHaveClass(/open/);
      await shot(page, "monitor-form-menu");
      await page.keyboard.press("Escape");
      await card.getByRole("button", { name: "Изменить форму" }).click();
      await expect(page.locator("#mbList .mb-q")).toHaveCount(QUESTIONS.length);
      await toTop(page);
      await shot(page, "monitor-builder");
      for (const [i, type] of [[2, "light"], [4, "multi"], [5, "short"], [6, "long"]] as const) {
        await page.locator(`#mbList [data-q="${i}"] textarea[data-f="text"]`).focus();
        await expect(page.locator(`#mbList [data-q="${i}"]`)).toHaveClass(/\bon\b/);
        await toTop(page);
        await shot(page, `monitor-builder-${type}`);
      }
      await press(page.getByRole("button", { name: "Из библиотеки" }));
      await expect(page.locator("#modalLibrary")).toBeVisible();
      await shot(page, "monitor-library");
      await page.locator("#modalLibrary").getByRole("button", { name: "Готово" }).click();
      await expect(page.locator("#modalLibrary")).toBeHidden();
      await press(page.locator("#mbAddMenu > button"));
      await expect(page.locator("#mbAddMenu")).toHaveClass(/open/);
      await toTop(page);
      await shot(page, "monitor-builder-add");
    } finally {
      await data.cleanup();
    }
  });

  test("новая форма: правка с автосохранением и удаление — запросы", async ({ page, playwright, baseURL }) => {
    const requests = recordMutations(page);
    try {
      await open(page);
      await page.getByRole("tab", { name: /Мои формы/ }).click();
      await page.locator(".mon-tabs").getByRole("button", { name: "Создать форму" }).click();
      await expect(page.locator("#monHost .mb-head")).toBeVisible();
      await toTop(page);
      await shot(page, "monitor-builder-new");

      await page.locator("#monHost .mb-title").fill("Срез: дроби");
      await autosaved(page);

      const first = page.locator('#mbList [data-q="0"]');
      await press(page.locator("#mbAddMenu > button"));
      await press(page.locator("#mbAddMenu").getByRole("menuitem", { name: "Один вариант" }));
      await first.locator('textarea[data-f="text"]').fill("Сколько будет 1/2 + 1/4?");
      await first.getByRole("textbox", { name: "Вариант 1" }).fill("3/4");
      await first.getByRole("textbox", { name: "Вариант 2" }).fill("2/6");
      await autosaved(page);

      await press(page.getByRole("radiogroup", { name: "Тип формы" }).getByRole("radio", { name: "Тест" }));
      await press(first.getByRole("checkbox", { name: "Правильный ответ" }));
      await press(first.getByRole("button", { name: "Правильный ответ: 3/4" }));
      await autosaved(page);

      await press(page.locator("#mbAddMenu > button"));
      await press(page.locator("#mbAddMenu").getByRole("menuitem", { name: "Светофор" }));
      await page.locator('#mbList [data-q="1"] textarea[data-f="text"]').fill("Как прошёл урок?");
      await press(first.getByRole("button", { name: "Переместить ниже" }));
      await autosaved(page);
      await toTop(page);
      await shot(page, "monitor-builder-edited");

      await press(page.locator("#monHost .mb-head").getByRole("button", { name: "Мои формы" }));
      const card = page.locator(".mon-form", { hasText: "Срез: дроби" });
      await expect(card).toBeVisible();
      await card.getByRole("button", { name: "Ещё действия" }).click();
      await card.getByRole("menuitem", { name: "Удалить…" }).click();
      await expect(page.locator(".backdrop.open .modal")).toBeVisible();
      await shot(page, "monitor-form-delete");
      await page.locator(".backdrop.open .modal").getByRole("button", { name: "Удалить форму" }).click();
      await expect(card).toHaveCount(0);
      await noToasts(page);
      await requests.expectSame("monitor-forms");
    } finally {
      await drop(playwright, baseURL!, "Срез: дроби");
    }
  });
});

test.describe("«Мониторинг»: «Все школы»", () => {
  test.use({ scope: "all" });

  test("выбор школы", async ({ page }) => {
    await open(page, "teacher", "#monHost .school-pick");
    await expect(page.locator("#schoolLabel")).toHaveText("Все школы");
    await shot(page, "monitor-all");
    await page.locator(".school-pick-btn", { hasText: "Навои" }).click();
    await expect(page.locator("#monLink")).toBeVisible();
    await expect(page.locator("#schoolLabel")).toHaveText(/Навои/);
    await page.waitForLoadState("networkidle");
    await shot(page, "monitor-all-picked");
  });
});
