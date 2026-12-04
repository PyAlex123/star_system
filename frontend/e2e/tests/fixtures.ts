/* Помощники стенда паритета: тема проекта, остановленные часы, вход, сцена (снимок + разметка),
   запись изменяющих запросов. Сравнение старого и нового — тем же механизмом снимков Playwright:
   PW_TARGET=old пишет эталоны в .golden/, PW_TARGET=new сравнивает. */
import { test as base, expect, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import { QA } from "./qa";

/** scope — школа в шапке панели при открытии вкладки: "cookie" — из cookie zv_school (как выбирала панель до «Всех
 *  школ»: сцены снимают одну школу), "all" — новая вкладка без выбора («Все школы» у кого школ больше одной). */
type Options = { theme: string; mode: string | null; scope: "cookie" | "all" };
type Fixtures = { errors: string[] };

export const test = base.extend<Options & Fixtures>({
  theme: ["notebook", { option: true }],
  mode: [null, { option: true }],
  scope: ["cookie", { option: true }],

  errors: async ({}, use) => { await use([]); },

  page: async ({ page, theme, mode, scope, errors, baseURL, playwright }, use) => {
    const url = baseURL!;
    // «Сейчас» в браузере — как на сервере стенда: Date стоит, таймеры идут
    await page.clock.setFixedTime(new Date(QA.now));
    // Тема школ — та, что у проекта (панель берёт тему школы, страницы входа — cookie)
    const admin = await playwright.request.newContext({ baseURL: url });
    await setSchoolThemes(admin, theme);
    await admin.dispose();
    await page.context().addCookies([
      { name: "zv_theme", value: theme, url },
      { name: "zv_school", value: "1", url },
      ...(mode ? [{ name: "zv_mode", value: mode, url }] : []),
    ]);
    // Выбор школы панель помнит во вкладке (sessionStorage zv_scope); вкладка стенда начинает со школы из cookie
    if (scope === "cookie") {
      await page.addInitScript(() => {
        try {
          if (sessionStorage.getItem("zv_scope") !== null) return;
          sessionStorage.setItem("zv_scope", /(?:^|; )zv_school=(\d+)/.exec(document.cookie)?.[1] || "all");
        } catch { /* about:blank и чужие кадры */ }
      });
    }
    // Скрипт Telegram WebApp на стенде — пустой: как обычный браузер вне Telegram (и без выхода в интернет)
    await page.route(/telegram\.org\//, (route) => route.fulfill({ contentType: "application/javascript", body: "" }));
    page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
    // «Failed to load resource» — сетевой шум браузера (401 на неверный пароль, нет связи), не ошибка кода;
    // 404 ловится отдельно по ответам
    page.on("console", (m) => {
      if (m.type() === "error" && !m.text().startsWith("Failed to load resource")) errors.push(`console: ${m.text()}`);
    });
    page.on("response", (r) => { if (r.status() === 404) errors.push(`404: ${new URL(r.url()).pathname}`); });
    await use(page);
    expect(errors, "ошибки в консоли и 404").toEqual([]);
  },
});

export { expect };

/** Тема обеих школ стенда — через API администратора (свой вход, cookie страницы не трогаем). */
async function setSchoolThemes(admin: APIRequestContext, theme: string) {
  const login = await admin.post("/api/auth/teacher", { data: { login: "admin", password: QA.passwords.admin } });
  expect(login.ok(), "вход администратора стенда").toBeTruthy();
  for (const id of [1, 2]) {
    const r = await admin.put(`/api/schools/${id}/theme`, { data: { theme } });
    expect(r.ok(), `тема школы ${id}`).toBeTruthy();
  }
}

/** Вход сотрудника: cookie сессии ложится в контекст страницы. */
export async function loginStaff(page: Page, login: "admin" | "teacher" | "yusupov" | "direktor") {
  const r = await page.request.post("/api/auth/teacher", { data: { login, password: QA.passwords[login] } });
  expect(r.ok(), `вход ${login}`).toBeTruthy();
}

/** Наверх перед снимком. Клик ниже экрана прокручивает страницу, а насколько — решает Playwright: если старая страница
 *  перерисовала кнопку во время клика, он повторяет прокрутку с другим выравниванием. На полном снимке от прокрутки
 *  зависит место закреплённого меню, а при глубокой прокрутке Chromium иногда не рисует иконку из спрайта. */
export async function toTop(page: Page) {
  await page.evaluate(() => window.scrollTo(0, 0));
}

/** Дождаться спокойной страницы: шрифты, картинки, запросы. */
export async function settle(page: Page) {
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  // Ленивые картинки вне экрана сами не загрузятся, а при снимке всей страницы — загрузятся посреди снимка
  await page.evaluate(() => document.querySelectorAll("img[loading=lazy]").forEach((img) => img.setAttribute("loading", "eager")));
  await page.waitForFunction(() => Array.from(document.images).every((img) => img.complete));
  // Поля формы Chromium иногда раскладывает до загрузки нужной части шрифта (цифры и кириллица — разные файлы)
  // и потом не перекладывает: текст в <select> «прыгает» на пиксель случайно и у старой, и у новой страницы.
  // Смена шрифта туда и обратно заставляет разложить заново — уже загруженным шрифтом.
  await page.evaluate(() => {
    for (const el of document.querySelectorAll<HTMLElement>("select, input, textarea, button")) {
      const before = el.style.fontFamily;
      el.style.fontFamily = "monospace";
      void el.offsetHeight;
      el.style.fontFamily = before;
    }
    void document.body.offsetHeight;
  });
  await page.waitForTimeout(150);
}

/** Сцена: снимок всей страницы + «скелет» разметки (теги, id, классы, роли, aria-*, hidden — без текста).
 *  roots — сравнивать разметку только этих частей (панель учителя: у старой скрытые разделы и закрытые окна всегда
 *  в разметке, у новой — по мере переноса). Снимок экрана — всегда всей страницы. */
export async function scene(page: Page, name: string,
                            opts: { mask?: Locator[]; fullPage?: boolean; roots?: string[] } = {}) {
  await settle(page);
  // Иконку активного пункта меню Chromium изредка (около раза на 900 снимков, наугад у старой и у новой страницы, вне
  // стенда не повторяется) рисует прежним цветом — и она сливается с фоном пункта. На снимке она под маской; какая это
  // иконка, сверяет «скелет» разметки (use[href]), остальные иконки меню — снимок.
  const mask = [...(opts.mask ?? []), page.locator('.nav button[aria-current="page"] svg.ic')];
  await expect(page).toHaveScreenshot(`${name}.png`, { fullPage: opts.fullPage ?? true, mask });
  const skeleton = await page.evaluate(domSkeleton, opts.roots ?? null);
  expect.soft(skeleton, "разметка").toMatchSnapshot(`${name}.dom.txt`);
}

/** Корни разметки каркаса панели: меню, открытый раздел, открытые окна, уведомления. */
export const PANEL_ROOTS = ["#side", ".page.active", ".backdrop.open", "#toastHost"];

/** Разметка без текста: для поиска причины расхождения снимков. Оболочка React (#root) и служебные теги опускаются,
 *  у скрытых (hidden) элементов — только сам элемент. */
function domSkeleton(roots: string[] | null): string {
  const SKIP = new Set(["SCRIPT", "STYLE", "LINK", "META", "NOSCRIPT", "TEMPLATE"]);
  const KEEP = /^(id|class|role|hidden|type|name|for|href|data-page|data-tab|data-view|data-state|data-theme|data-mode|data-night|data-day|aria-[a-z-]+)$/;
  const lines: string[] = [];
  const walk = (el: Element, depth: number) => {
    if (SKIP.has(el.tagName)) return;
    if (el.tagName === "svg" && el.parentElement === document.body) return;      // спрайт иконок
    const wrapper = el.id === "root" && el.parentElement === document.body;     // корень React — прозрачен
    if (!wrapper) {
      const attrs = Array.from(el.attributes)
        .filter((a) => KEEP.test(a.name))
        .map((a) => (a.name === "class" ? `.${a.value.trim().split(/\s+/).sort().join(".")}` : `[${a.name}=${a.value}]`))
        .sort();
      lines.push(`${"  ".repeat(depth)}${el.tagName.toLowerCase()}${attrs.join("")}`);
    }
    // Содержимое скрытого (hidden) не видно и на снимок не влияет: старая страница оставляет там устаревшую разметку
    if (el.hasAttribute("hidden")) return;
    // Плитки подложки карты рисует Leaflet сам: на стенде они не грузятся (запросы обрываются, карта под маской), а сколько
    // слоёв плиток он успеет создать за анимацию масштаба, зависит от времени — у старой и новой страницы наугад
    if (el.classList.contains("leaflet-tile-pane")) return;
    for (const child of Array.from(el.children)) walk(child, wrapper ? depth : depth + 1);
  };
  if (roots) {
    lines.push(`body${Array.from(document.body.classList).sort().map((c) => `.${c}`).join("")}`);
    for (const selector of roots) {
      lines.push(`# ${selector}`);
      document.querySelectorAll(selector).forEach((el) => walk(el, 1));
    }
  } else {
    walk(document.body, 0);
  }
  return lines.join("\n") + "\n";
}

/** Записывает изменяющие запросы страницы (метод, путь, тело JSON) — для сравнения сценариев старого и нового.
 *  Считаются запросы, на которые пришёл ответ (без связи браузер их не отправит; страница может уйти, не дочитав
 *  ответ). Случайные значения заменены: код ссылки школы и участие в опросе разные на старом и новом сервере. */
export function recordMutations(page: Page) {
  type Entry = { method: string; path: string; body: unknown };
  const pending: Array<Promise<Entry | null>> = [];
  page.on("request", (req) => {
    if (req.method() === "GET" || req.method() === "HEAD") return;
    const url = new URL(req.url());
    let body: unknown = req.postData();
    try {
      body = body ? JSON.parse(body as string, (k, v) => (k === "token" && typeof v === "string" ? "<участие>" : v)) : null;
    } catch {
      // Форма или файл — как есть; граница частей формы у браузера случайная
      if (typeof body === "string") body = body.replace(/-{4}WebKitFormBoundary[0-9A-Za-z]+/g, "<граница>");
    }
    const path = (url.pathname + url.search).replace(/^\/api\/m\/[^/]+\//, "/api/m/<ссылка>/");
    const entry = { method: req.method(), path, body };
    pending.push(req.response().then((r) => (r ? entry : null), () => null));
  });
  return {
    /** Сравнить журнал запросов с эталоном. */
    expectSame: async (name: string) => {
      const log = (await Promise.all(pending)).filter(Boolean);
      expect(JSON.stringify(log, null, 1) + "\n").toMatchSnapshot(`${name}.requests.json`);
    },
  };
}
