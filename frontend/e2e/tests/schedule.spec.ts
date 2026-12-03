/* «Расписание» (#schedule) и «План занятий» (#schedule/plan): таблица школы (учитель, администратор, директор, школа
   без наград), недели, фильтры класса и метки, окошко ячейки, окна (занятие, время уроков, метки, изменения),
   «Моя неделя» и «Учителя» во «Всех школах», план занятий. Старая панель — /teacher, новая — /teacher-next
   (qa.ts → panelFor). Изменяющие сценарии — со своей клеткой, временем и датами на каждый проект; что создали —
   убирают за собой (таблицу и планы снимают и другие сцены). */
import type { APIRequestContext, Page } from "@playwright/test";
import { expect, loginStaff, PANEL_ROOTS, recordMutations, scene, test, toTop } from "./fixtures";
import { panelFor, QA } from "./qa";

type Who = "teacher" | "admin" | "direktor" | "yusupov";
const shot = (page: Page, name: string) => scene(page, name, { roots: PANEL_ROOTS });

function projectIndex(name: string): number {
  const theme = ["notebook", "quest", "sky", "clear", "sticker", "clear-dark"].indexOf(name.replace(/-(phone|desktop)$/, ""));
  return theme * 2 + (name.endsWith("-desktop") ? 1 : 0);
}

const pad = (n: number) => String(n).padStart(2, "0");

async function open(page: Page, who: Who, hash = "schedule") {
  await loginStaff(page, who);
  await page.goto(`${panelFor("schedule")}#${hash}`);
  await expect(page.locator("#page-schedule")).toHaveClass(/active/);
  await page.waitForLoadState("networkidle");
}

async function openTable(page: Page, who: Who) {
  await open(page, who);
  await expect(page.locator("#weekGrid .sg-row").first()).toBeVisible();
}

async function openPlans(page: Page, who: Who) {
  await open(page, who, "schedule/plan");
  await expect(page.locator("#planHost .plan-group, #planHost .empty").first()).toBeVisible();
}

/** Уведомления исчезли — снимок не зависит от того, успело ли погаснуть последнее. */
async function noToasts(page: Page) {
  await expect(page.locator("#toastHost .toast")).toHaveCount(0, { timeout: 10_000 });
}

async function lastToast(page: Page, text: string | RegExp) {
  await expect(page.locator("#toastHost .toast").last()).toContainText(text);
}

async function adminApi(playwright: { request: { newContext: (o: object) => Promise<APIRequestContext> } }, baseURL: string) {
  const api = await playwright.request.newContext({ baseURL });
  expect((await api.post("/api/auth/teacher", { data: { login: "admin", password: QA.passwords.admin } })).ok()).toBeTruthy();
  return api;
}

const view = (page: Page, name: string) => page.locator("#scheduleViews").getByRole("radio", { name });
const cell = (page: Page, weekday: number, lesson: number) => page.locator(`#weekGrid [data-cell="${weekday}-${lesson}"]`);
const pop = (page: Page) => page.locator("#cellPop");

/** Два кадра: событие прокрутки к этому времени уже пришло. */
const frames = (page: Page) =>
  page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(null)))));

/** Окошко ячейки закрывается при прокрутке и смене размера окна (у обеих панелей). Клетку ставим в середину экрана;
 *  если щелчок всё же прокрутил страницу (клетку закрыло уведомление или нижнее меню) и окошко закрылось — щёлкаем
 *  ещё раз. Снимок с окошком — без растяжки на всю страницу: для него Playwright меняет размер окна. */
async function openPop(page: Page, weekday: number, lesson: number) {
  const target = cell(page, weekday, lesson);
  await target.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await frames(page);
  await expect(async () => {
    if (await pop(page).isHidden()) await target.click();
    await frames(page);
    await expect(pop(page)).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 10_000 });
}
const popShot = (page: Page, name: string) => scene(page, name, { roots: PANEL_ROOTS, fullPage: false });

/** Окно открылось и через 40 мс поставило фокус (в первое поле или на себя): вводить — только после этого, иначе
 *  отложенный фокус уводит ввод из поля, которое заполняет тест. */
async function modalReady(page: Page, id: string) {
  await expect(page.locator(`#${id}`)).toBeVisible();
  await expect(page.locator(`#${id} :focus`)).toHaveCount(1);
}

test.describe("«Расписание»: таблица", () => {
  for (const who of ["teacher", "admin", "direktor"] as const) {
    test(who, async ({ page }) => {
      await openTable(page, who);
      await shot(page, `schedule-${who}`);
    });
  }

  test("школа без наград", async ({ page, baseURL }) => {
    await page.context().addCookies([{ name: "zv_school", value: "2", url: baseURL! }]);
    await openTable(page, "teacher");
    await shot(page, "schedule-school2");
  });

  test("прошлая и следующая неделя", async ({ page }) => {
    await openTable(page, "teacher");
    const nav = page.locator("#page-schedule .sched-weeks");
    await nav.getByRole("button", { name: "Предыдущая неделя" }).click();
    await expect(page.locator("#weekLabel")).toHaveAttribute("aria-current", "false");
    await toTop(page);
    await shot(page, "schedule-prev-week");
    await page.locator("#weekLabel").click();
    await expect(page.locator("#weekLabel")).toHaveAttribute("aria-current", "true");
    await nav.getByRole("button", { name: "Следующая неделя" }).click();
    await expect(page.locator("#weekLabel")).toHaveAttribute("aria-current", "false");
    await toTop(page);
    await shot(page, "schedule-next-week");
  });

  test("фильтр класса и метки", async ({ page }) => {
    await openTable(page, "admin");
    await page.locator("#scheduleClasses").getByRole("tab", { name: "6-А" }).click();
    await expect(page.locator("#scheduleClasses").getByRole("tab", { name: "6-А" })).toHaveAttribute("aria-selected", "true");
    await toTop(page);
    await shot(page, "schedule-class-filter");
    await page.locator("#scheduleClasses").getByRole("tab", { name: "Все" }).click();
    await page.locator("#scheduleTags").getByRole("radio", { name: "Кружок" }).click();
    await expect(page.locator("#scheduleTags").getByRole("radio", { name: "Кружок" })).toHaveAttribute("aria-checked", "true");
    await toTop(page);
    await shot(page, "schedule-tag-filter");
  });

  test("моя неделя в школе", async ({ page }) => {
    await openTable(page, "teacher");
    await view(page, "Моя неделя").click();
    await expect(page.locator("#page-schedule")).toHaveAttribute("data-view", "mine");
    await expect(page.locator("#myWeek .sw-grid")).toBeVisible();
    await toTop(page);
    await shot(page, "schedule-mine-school");
  });
});

test.describe("«Расписание»: окошко ячейки и окна", () => {
  test("окошко: объединённый урок и пустая клетка", async ({ page }) => {
    await openTable(page, "teacher");
    await openPop(page, 1, 1);
    await expect(cell(page, 1, 1)).toHaveAttribute("aria-expanded", "true");
    await popShot(page, "schedule-cell-joint");
    await page.keyboard.press("Escape");
    await expect(pop(page)).toBeHidden();
    await expect(cell(page, 1, 1)).toBeFocused();
    await openPop(page, 2, 1);
    await popShot(page, "schedule-cell-empty");
  });

  test("окно занятия из клетки и «новое время с даты»", async ({ page }) => {
    await openTable(page, "admin");
    await openPop(page, 3, 3);
    await pop(page).getByRole("button", { name: "Кабинет и другое…" }).click();
    await expect(page.locator("#modalSchedule")).toBeVisible();
    await expect(page.locator("#schStart")).toBeFocused();
    await shot(page, "schedule-entry-grid");
    await page.locator("#schSplit").click();
    await expect(page.locator("#schFromLabel")).toHaveText("С какого дня");
    await shot(page, "schedule-entry-split");
  });

  test("«Время уроков», метки, изменения", async ({ page }) => {
    await openTable(page, "admin");
    await page.locator("#page-schedule").getByRole("button", { name: "Время уроков" }).click();
    await expect(page.locator("#modalBells")).toBeVisible();
    await expect(page.locator("#bqFirst")).toBeFocused();
    await shot(page, "schedule-bells");
    await page.keyboard.press("Escape");
    await expect(page.locator("#modalBells")).toBeHidden();
    await page.locator("#page-schedule").getByRole("button", { name: "Названия меток" }).click();
    await expect(page.locator("#modalLessonTags")).toBeVisible();
    await shot(page, "schedule-tags");
    await page.keyboard.press("Escape");
    await page.locator("#page-schedule").getByRole("button", { name: "Изменения" }).click();
    await expect(page.locator("#modalScheduleLog")).toBeVisible();
    await shot(page, "schedule-log");
  });
});

test.describe("«Расписание»: изменения — запросы", () => {
  test("клетка: класс, учитель, метка, объединить, убрать", async ({ page }, info) => {
    const k = projectIndex(info.project.name);
    const [weekday, lesson] = [(k % 5) + 1, k < 5 ? 6 : k < 10 ? 7 : 4];
    const requests = recordMutations(page);
    await openTable(page, "admin");
    await openPop(page, weekday, lesson);
    await pop(page).getByRole("radio", { name: "7-Б", exact: true }).click();
    await lastToast(page, "7-Б");
    await expect(pop(page)).toBeHidden();
    await noToasts(page);
    await openPop(page, weekday, lesson);
    await expect(pop(page).getByRole("radio", { name: "7-Б", exact: true })).toHaveAttribute("aria-checked", "true");
    await popShot(page, "schedule-cell-filled");
    await pop(page).getByRole("checkbox", { name: "Юсупов Бобур" }).click();
    await lastToast(page, "Учитель сохранён");
    await pop(page).getByRole("radio", { name: "Инф кружок" }).click();
    await lastToast(page, "Метка: Инф кружок");
    await pop(page).getByRole("button", { name: "Объединить классы" }).click();
    await pop(page).getByRole("checkbox", { name: "6-А", exact: true }).click();
    await pop(page).getByRole("button", { name: "Сохранить" }).click();
    await lastToast(page, "6-А");
    await expect(pop(page)).toBeHidden();
    await openPop(page, weekday, lesson);
    await pop(page).getByRole("button", { name: "Убрать" }).click();
    await lastToast(page, "Урок убран");
    await requests.expectSame("schedule-cell");
  });

  test("занятие в другое время: создать, изменить, с даты, удалить", async ({ page, playwright, baseURL }, info) => {
    const k = projectIndex(info.project.name);
    const hour = pad(13 + (k % 6));
    const [start, end, later] = k < 6 ? [`${hour}:05`, `${hour}:25`, `${hour}:10`] : [`${hour}:35`, `${hour}:55`, `${hour}:40`];
    const requests = recordMutations(page);
    try {
      await openTable(page, "admin");
      await page.locator("#schedExtra").getByRole("button", { name: "Занятие" }).click();
      await expect(page.locator("#modalSchedule")).toBeVisible();
      await expect(page.locator("#schStart")).toBeFocused();
      await shot(page, "schedule-entry-new");
      await page.locator("#schClass").selectOption({ label: "6-А" });
      await page.locator("#schDays").getByRole("button", { name: "Пт" }).click();
      await page.locator("#schStart").fill(start);
      await page.locator("#schEnd").fill(end);
      await page.locator("#schRoom").fill(String(20 + k));
      await page.locator("#modalSchedule").getByRole("button", { name: "Сохранить" }).click();
      await lastToast(page, "Расписание сохранено");
      const wed = page.locator("#extraList .sch-card").filter({ hasText: `Ср · ${start}` });
      const fri = page.locator("#extraList .sch-card").filter({ hasText: `Пт · ${start}` });
      await expect(wed).toBeVisible();
      await expect(fri).toBeVisible();
      await noToasts(page);
      await toTop(page);
      await shot(page, "schedule-extra");
      await wed.click();
      await modalReady(page, "modalSchedule");
      await expect(page.locator("#schDelete")).toBeVisible();
      // Старое окно не убирается из разметки и помнит прокрутку прошлого открытия (на телефоне — до «Сохранить»),
      // новое открывается сначала. Сцена — об окне правки, поэтому снимаем его от начала у обеих панелей.
      await page.locator("#modalSchedule .modal").evaluate((el) => { el.scrollTop = 0; });
      await shot(page, "schedule-entry-edit");
      await page.locator("#schRoom").fill(String(40 + k));
      await page.locator("#modalSchedule").getByRole("button", { name: "Сохранить" }).click();
      await lastToast(page, "Расписание сохранено");
      await wed.click();
      await modalReady(page, "modalSchedule");
      await page.locator("#schSplit").click();
      await page.locator("#schStart").fill(later);
      await page.locator("#modalSchedule").getByRole("button", { name: "Сохранить" }).click();
      await lastToast(page, "Старое время — по 01.12.2026, новое — с 02.12.2026");
      await fri.click();
      await modalReady(page, "modalSchedule");
      await page.locator("#schDelete").click();
      await expect(page.locator("#modalConfirm")).toBeVisible();
      await page.locator("#confirmBtn").click();
      await lastToast(page, "Занятие удалено");
      await expect(fri).toHaveCount(0);
      await wed.click();
      await page.locator("#schDelete").click();
      await page.locator("#confirmBtn").click();
      await expect(wed).toHaveCount(0);
      await requests.expectSame("schedule-entry");
    } finally {
      // Новое время с 02.12 и всё, что не успели удалить, — убрать (другие сцены снимают эту таблицу)
      const api = await adminApi(playwright, baseURL!);
      const state = await (await api.get("/api/state")).json();
      for (const e of state.schedule as Array<{ id: number; class_id: number; lesson: number | null; start: string }>) {
        if (e.class_id === 3 && !e.lesson && [start, later].includes(e.start)) await api.delete(`/api/schedule/${e.id}`);
      }
      await api.dispose();
    }
  });

  test("время уроков: второе время и суббота", async ({ page, playwright, baseURL }) => {
    await page.context().addCookies([{ name: "zv_school", value: "2", url: baseURL! }]);
    const api = await adminApi(playwright, baseURL!);
    const before = (await (await api.get("/api/state")).json()).schools.find((s: { id: number }) => s.id === 2);
    const requests = recordMutations(page);
    try {
      await openTable(page, "admin");
      await page.locator("#page-schedule").getByRole("button", { name: "Время уроков" }).click();
      await modalReady(page, "modalBells");
      await page.locator("#bells2On").check();
      await expect(page.locator("#bells2Box")).toBeVisible();
      await expect(page.locator("#bells2Name")).toBeFocused();
      await shot(page, "schedule-bells2");
      await page.locator("#bellsSaturday").check();
      await page.locator("#modalBells").getByRole("button", { name: "Сохранить" }).click();
      await lastToast(page, "Время уроков сохранено");
      await expect(page.locator("#weekGrid .sg-second").first()).toBeVisible();
      await noToasts(page);
      await toTop(page);
      await shot(page, "schedule-bells-table");
      await requests.expectSame("schedule-bells");
    } finally {
      const r = await api.put("/api/schedule/bells/2", { data: { bells: before.bells, days: before.days || 5, bells2: before.bells2 ?? null } });
      expect(r.ok(), await r.text()).toBeTruthy();
      await api.dispose();
    }
  });
});

test.describe("«Расписание»: все школы", () => {
  test.use({ scope: "all" });

  test("«Моя неделя»", async ({ page }) => {
    await open(page, "teacher");
    await expect(page.locator("#page-schedule")).toHaveAttribute("data-view", "mine");
    await expect(page.locator("#myWeek .sw-grid")).toBeVisible();
    await shot(page, "schedule-all-mine");
  });

  test("«Учителя» и неделя учителя", async ({ page }) => {
    await open(page, "admin");
    await expect(page.locator("#page-schedule")).toHaveAttribute("data-view", "teachers");
    await expect(page.locator("#teachersWeekHost .tw-table")).toBeVisible();
    await expect(page).toHaveURL(/#schedule\/teachers$/);
    await shot(page, "schedule-all-teachers");
    await page.locator("#teachersWeekHost .tw-who").filter({ hasText: "Каримова" }).click();
    await expect(page.locator("#teachersWeekHost .tw-person")).toBeVisible();
    await shot(page, "schedule-all-teacher-week");
  });

  test("план всех школ и окно плана со школой", async ({ page }) => {
    await openPlans(page, "admin");
    await shot(page, "plan-all");
    await page.locator("#planAdd").click();
    await expect(page.locator("#modalPlan")).toBeVisible();
    await expect(page.locator("#planSchoolField")).toBeVisible();
    await shot(page, "plan-new-all");
  });
});

test.describe("«План занятий»", () => {
  test("администратор: по классам и по учителям", async ({ page }) => {
    await openPlans(page, "admin");
    await shot(page, "plan-admin");
    await page.locator("#planViewSeg").getByRole("radio", { name: "По учителям" }).click();
    await expect(page.locator("#planViewSeg").getByRole("radio", { name: "По учителям" })).toHaveAttribute("aria-checked", "true");
    await toTop(page);
    await shot(page, "plan-by-teacher");
  });

  test("учитель", async ({ page }) => {
    await openPlans(page, "teacher");
    await shot(page, "plan-teacher");
  });

  test("из таблицы — в план; меню и окно правки", async ({ page }) => {
    await openTable(page, "admin");
    await view(page, "План занятий").click();
    await expect(page.locator("#page-schedule")).toHaveAttribute("data-view", "plan");
    await expect(page).toHaveURL(/#schedule\/plan$/);
    const card = page.locator("#planHost .plan-card").first();
    await expect(card).toBeVisible();
    await card.getByRole("button", { name: "Действия с планом" }).click();
    await expect(card.locator(".menu-wrap")).toHaveClass(/open/);
    await shot(page, "plan-menu");
    await card.getByRole("menuitem", { name: "Изменить" }).click();
    await expect(page.locator("#modalPlan")).toBeVisible();
    await shot(page, "plan-edit");
  });

  test("задать, изменить, удалить — запросы", async ({ page }, info) => {
    const k = projectIndex(info.project.name);
    const month = `2027-${pad(k + 1)}`;
    const requests = recordMutations(page);
    await openPlans(page, "admin");
    await page.locator("#planAdd").click();
    await modalReady(page, "modalPlan");
    await page.locator("#planPickList").getByRole("button", { name: "7-Б", exact: true }).click();
    await page.locator("#planFrom").fill(`${month}-01`);
    await page.locator("#planTo").fill(`${month}-28`);
    await page.locator("#planLessons").fill("8");
    await page.locator("#planNote").fill("Модуль");
    await expect(page.locator("#planLessonsHint")).toContainText("По расписанию 7-Б");
    await shot(page, "plan-new");
    await page.locator("#planSave").click();
    await lastToast(page, "План задан");
    const card = page.locator("#planHost .plan-card").filter({ hasText: "Модуль" });
    await expect(card).toBeVisible();
    await card.getByRole("button", { name: "Действия с планом" }).click();
    await card.getByRole("menuitem", { name: "Изменить" }).click();
    await modalReady(page, "modalPlan");
    await page.locator("#planLessons").fill("10");
    await page.locator("#planSave").click();
    await lastToast(page, "План сохранён");
    await card.getByRole("button", { name: "Действия с планом" }).click();
    await card.getByRole("menuitem", { name: "Удалить…" }).click();
    await expect(page.locator("#modalConfirm")).toBeVisible();
    await page.locator("#confirmBtn").click();
    await lastToast(page, "План удалён");
    await expect(card).toHaveCount(0);
    await requests.expectSame("plan-edit");
  });
});
