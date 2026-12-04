/* Проверка работы на подпути: сайт живёт на /stars, как у владельца на faraday.uz/star_system.
   Перед сервером — прокси, который срезает подпуть (как nginx: proxy_pass …:8000/). Сервер стенда запущен
   с --prefix /stars (URL_PREFIX), прокси слушает qa.json → prefixPort. Обходит страницы и ловит 404 и ошибки.
   Запускает parity.sh; вручную: node prefix-smoke.mjs при поднятом сервере стенда. */
import http from "node:http";
import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";

const QA = JSON.parse(readFileSync(new URL("./qa.json", import.meta.url), "utf8"));
const PREFIX = "/stars";
const ORIGIN = `http://127.0.0.1:${QA.prefixPort}`;

const proxy = http.createServer((req, res) => {
  if (req.url !== PREFIX && !req.url.startsWith(`${PREFIX}/`)) {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    return res.end("вне подпути");
  }
  const upstream = http.request({
    host: "127.0.0.1", port: QA.port, method: req.method,
    path: req.url.slice(PREFIX.length) || "/",
    headers: { ...req.headers, host: `127.0.0.1:${QA.port}`, "x-forwarded-prefix": PREFIX },
  }, (r) => { res.writeHead(r.statusCode ?? 502, r.headers); r.pipe(res); });
  upstream.on("error", () => { res.writeHead(502); res.end(); });
  req.pipe(upstream);
});
await new Promise((ok) => proxy.listen(QA.prefixPort, "127.0.0.1", ok));

const browser = await chromium.launch();
const context = await browser.newContext({ baseURL: ORIGIN, timezoneId: QA.timezone, locale: "ru-RU" });
await context.route(/telegram\.org\//, (route) => route.fulfill({ contentType: "application/javascript", body: "" }));
const problems = [];
const page = await context.newPage();
page.on("pageerror", (e) => problems.push(`${page.url()} · ошибка: ${e.message}`));
page.on("console", (m) => { if (m.type() === "error") problems.push(`${page.url()} · консоль: ${m.text()}`); });
page.on("response", (r) => { if (r.status() >= 400) problems.push(`${r.status()} ${new URL(r.url()).pathname}`); });

async function visit(path, check) {
  await page.goto(`${PREFIX}${path}`);
  await page.waitForLoadState("networkidle");
  if (check) await check();
  console.log(`  ✓ ${PREFIX}${path}`);
}

try {
  await visit("/");
  await visit("/login");
  await visit("/enter");
  await visit("/app?dev=101", () => page.locator("#app").waitFor({ state: "visible" }));
  const staff = await page.request.post(`${PREFIX}/api/auth/teacher`,
    { data: { login: "admin", password: QA.passwords.admin } });
  if (!staff.ok()) problems.push(`вход администратора: ${staff.status()}`);
  await visit("/teacher#me", () => page.locator("#page-me.active #profileName").waitFor());
  await visit("/teacher#journal/1", () => page.locator("#page-journal.active #tableHost .jt-row").first().waitFor());
  await visit("/teacher#home", () => page.locator("#page-home.active #homeQuick .home-quick-btn").first().waitFor());
  await visit("/teacher#prizes", () => page.locator("#page-prizes.active .prize-card").first().waitFor());
  for (const section of ["schedule", "checkin", "monitor", "overview", "schools", "users", "tasks", "chats"]) {
    await visit(`/teacher#${section}`, () => page.locator(`#page-${section}.active > *`).first().waitFor());
  }
  // Временный адрес переноса ведёт на панель с тем же подпутём и тем же адресом после #
  await visit("/teacher-next#journal/1", async () => {
    await page.locator("#page-journal.active #tableHost .jt-row").first().waitFor();
    if (new URL(page.url()).pathname !== `${PREFIX}/teacher`) problems.push(`/teacher-next → ${page.url()}`);
  });
  await visit("/_ui", () => page.locator("#root .page-title").waitFor());   // витрина на React отрисовалась
  const link = await (await page.request.get(`${PREFIX}/api/monitoring/link?school_id=1`)).json();
  await context.clearCookies();
  await visit(link.path);
} finally {
  await browser.close();
  proxy.close();
}

if (problems.length) {
  console.error("Подпуть: проблемы\n  " + problems.join("\n  "));
  process.exit(1);
}
console.log("Подпуть /stars: всё на месте");
