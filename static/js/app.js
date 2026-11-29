/* Кабинет ученика: вход через Telegram, призы, рейтинг, история, аватар.
   Вид — по макету docs/design/«Звёзды - Ученик» в пяти темах. Тема — школы
   ученика: её рисует сервер, а после ответа /api/me кабинет сверяет её. */

const tg = window.Telegram?.WebApp;
const insideTelegram = Boolean(tg?.initData);

let token = null;
let data = null;
let telegramPhotoUrl = null;
let filter = "all";
let view = "prizes";
let affordableBefore = null;   // какие призы были доступны при прошлом обновлении
let balanceBefore = null;
let ordersBefore = null;        // статусы моих покупок до обновления: выдали или отменили — уведомление
let isPreview = false;         // кабинет открыт учителем «глазами ученика»
let refreshTimer = null;
let draftAvatar = null;        // выбор в шторке — применяется по «Готово»

const STAR_POINTS = "12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2";
const AVATAR_NAMES = {
  fox: "Лиса", cat: "Кошка", panda: "Панда", bear: "Медведь", tiger: "Тигр", wolf: "Волк", koala: "Коала",
  owl: "Сова", penguin: "Пингвин", frog: "Лягушка", shark: "Акула", dino: "Динозаврик", dragon: "Дракончик",
  unicorn: "Единорог", ghost: "Привидение", slime: "Клякса", strawberry: "Клубничка", bolt: "Молния",
  robot: "Робот", cyborg: "Киборг", astronaut: "Космонавт", alien: "Пришелец", rocket: "Ракета", planet: "Планета",
};
const SPACE_FIRST = ["astronaut", "rocket", "planet", "alien", "robot"];

const toast = makeToast({ duration: 2600 });

/* ── Помощники ────────────────────────────────────────────── */

const starWord = (n) => plural(n, "звезда", "звезды", "звёзд");
const T = () => currentTheme();
const starIc = (cls = "ic") => icon("star", `${cls} ic-star`);

/** Запрос от имени ученика: сессия передаётся токеном в заголовке. */
function api(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  return requestJson(path, { ...options, headers });
}

function haptic(type = "impact") {
  try {
    if (!tg?.HapticFeedback) return;
    if (type === "success") tg.HapticFeedback.notificationOccurred("success");
    else if (type === "error") tg.HapticFeedback.notificationOccurred("error");
    else tg.HapticFeedback.impactOccurred("light");
  } catch (_) { /* старые версии Telegram — не страшно */ }
}

function img(src, cls = "", alt = "") {
  return src ? `<img class="${cls}" src="${escapeHtml(assetUrl(src))}" alt="${escapeHtml(alt)}" loading="lazy">`
             : `<span class="${cls} no-img">${icon("gift", "ic ic-lg")}</span>`;
}

function firstName(full) {
  const parts = String(full || "").trim().split(/\s+/);
  return parts[1] || parts[0] || "";
}
function surname(full) { return String(full || "").trim().split(/\s+/)[0] || ""; }

/* ── Тема ─────────────────────────────────────────────────── */

/** В Telegram «Авто» у «Ясно и быстро» — по теме самого Telegram, а не системы. */
function syncMode() {
  if (!insideTelegram) return;
  const saved = getCookie("zv_mode") || "auto";
  if (saved === "auto") document.documentElement.dataset.mode = tg.colorScheme === "dark" ? "dark" : "light";
}

function getCookie(name) {
  const m = document.cookie.match(new RegExp("(?:^|; )" + name + "=([^;]*)"));
  return m ? decodeURIComponent(m[1]) : null;
}

/** Шапка Telegram — цвета шапки кабинета, фон — цвет страницы. */
function syncTelegramColors() {
  if (!insideTelegram) return;
  try {
    tg.setHeaderColor(cssToken("--hero-bg"));
    tg.setBackgroundColor(cssToken("--bg"));
    tg.setBottomBarColor?.(cssToken("--surface"));
  } catch (_) { /* старый клиент */ }
}

function pickMode(mode) {
  applyMode(mode);
  syncMode();
  renderModeSeg();
}

function renderModeSeg() {
  const mode = getCookie("zv_mode") || "auto";
  document.querySelectorAll("#modeSeg button").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.mode === mode)));
}

/* ── Вход ─────────────────────────────────────────────────── */

function showScreen(id) {
  ["screenLoading", "screenNet", "screenError", "screenBye", "screenClosed", "app"].forEach((s) => { $(s).hidden = s !== id; });
}

/** Школа не участвует в системе наград: кабинета нет — только объяснение. */
function showClosed() {
  if (data.student.theme && data.student.theme !== currentTheme()) applyTheme(data.student.theme);
  clearInterval(refreshTimer);
  showScreen("screenClosed");
}

function showError(title, text) {
  showScreen("screenError");
  $("errorTitle").textContent = title;
  $("errorText").textContent = text;
  $("errorEnterLink").href = `${BASE}/enter`;
}

async function authenticate() {
  const saved = sessionStorage.getItem("stars_token");

  if (tg?.initData) {
    const result = await api("/api/auth/twa", { method: "POST", json: { init_data: tg.initData } });
    token = result.token;
    telegramPhotoUrl = result.telegram_photo_url || null;
    sessionStorage.setItem("stars_token", token);
    return;
  }

  // Эти режимы проверяются раньше сохранённой сессии, чтобы можно было
  // переключаться между учениками без закрытия вкладки.
  const params = new URLSearchParams(location.search);

  // Предпросмотр из панели учителя: /app?preview=101 (нужна cookie учителя)
  const previewId = params.get("preview");
  if (previewId) {
    const result = await api(`/api/auth/preview?student_id=${encodeURIComponent(previewId)}`, { method: "POST" });
    token = result.token;
    isPreview = true;
    return;
  }

  // Отладочный вход (работает только при DEV_LOGIN=1): /app?dev=101
  const devId = params.get("dev");
  if (devId) {
    const result = await api(`/api/auth/dev?student_id=${encodeURIComponent(devId)}`, { method: "POST" });
    token = result.token;
    sessionStorage.setItem("stars_token", token);
    return;
  }

  if (saved) {
    token = saved;
    return;
  }

  const error = new Error(
    "Кабинет открывается из Telegram: отсканируй QR-код со своей карточки, " +
    "и в боте появится кнопка «Зайти в свой кабинет». " +
    "Нет Telegram — войди по логину и паролю с карточки.");
  error.status = 401;
  throw error;
}

/* ── Призы и цель ─────────────────────────────────────────── */

/** Сначала то, на что хватает (дорогие первыми), потом остальное — от дешёвых. */
function orderedPrizes() {
  const list = data.prizes.slice();
  const ok = list.filter((p) => p.affordable).sort((a, b) => b.cost - a.cost);
  const no = list.filter((p) => !p.affordable).sort((a, b) => a.cost - b.cost);
  return { ok, no, all: [...ok, ...no] };
}

/** Цель в «Звёздном квесте» — приз с булавкой; иначе ближайший недоступный. */
function goalId() {
  try { return parseInt(localStorage.getItem("zv_goal")) || null; } catch (_) { return null; }
}
function nextPrize() {
  const { no } = orderedPrizes();
  const goal = no.find((p) => p.id === goalId());
  return { prize: goal || no[0] || null, isGoal: Boolean(goal) };
}

function togglePin(id, event) {
  event?.stopPropagation();
  try {
    if (goalId() === id) localStorage.removeItem("zv_goal");
    else localStorage.setItem("zv_goal", String(id));
  } catch (_) { /* приватный режим */ }
  haptic();
  renderHero();
  renderPrizes();
}

function pinHelp() {
  if (goalId()) { togglePin(goalId()); return; }
  setFilter("all");
  $("prizesHost").scrollIntoView({ behavior: "smooth", block: "start" });
}

function categoryColor(cost) { return cost >= 70 ? "var(--cat-l)" : cost >= 50 ? "var(--cat-m)" : "var(--cat-s)"; }

/* Созвездие: 10 звёзд-точек в форме по цене приза, горят по прогрессу */
const SHAPES = {
  dipper: { p: [[4,12],[15,16],[26,22],[37,27],[48,30],[52,48],[74,52],[80,34],[64,28],[94,18]], e: [[0,1],[1,2],[2,3],[3,4],[4,5],[5,6],[6,7],[7,8],[8,4],[7,9]] },
  arrow: { p: [[4,50],[16,44],[28,38],[40,33],[52,28],[64,23],[76,18],[92,10],[78,5],[88,26]], e: [[0,1],[1,2],[2,3],[3,4],[4,5],[5,6],[6,7],[7,8],[7,9]] },
  crown: { p: [[6,52],[10,22],[24,38],[34,12],[46,34],[56,6],[66,34],[78,12],[90,24],[94,52]], e: [[0,1],[1,2],[2,3],[3,4],[4,5],[5,6],[6,7],[7,8],[8,9],[9,0]] },
};
function constellation(price, frac, { small = false, draw = false, glowLast = false, h = 34 } = {}) {
  const S = SHAPES[price >= 70 ? "crown" : price >= 50 ? "dipper" : "arrow"];
  const lit = draw ? 10 : Math.max(0, Math.min(10, Math.round(frac * 10)));
  const lines = S.e.map(([a, b], i) => {
    const on = a < lit && b < lit;
    const dash = on ? (draw ? ' stroke-dasharray="1" pathLength="1"' : "") : ` stroke-dasharray="${small ? "2.5 2.5" : "1.6 1.6"}"`;
    const anim = draw && on ? ` style="stroke-dashoffset:1;animation:drawLine 600ms cubic-bezier(.2,.8,.2,1) ${250 + i * 55}ms forwards"` : "";
    return `<line x1="${S.p[a][0]}" y1="${S.p[a][1]}" x2="${S.p[b][0]}" y2="${S.p[b][1]}" stroke="${on ? "var(--star)" : "var(--line-strong)"}"
      stroke-width="${on ? (small ? 1.1 : 0.7) : (small ? 0.9 : 0.5)}" stroke-opacity="${on ? 0.85 : 1}" stroke-linecap="round"${dash}${anim}/>`;
  }).join("");
  const pts = S.p.map(([x, y], i) => {
    const on = i < lit;
    const last = glowLast && i === lit - 1;
    const style = [
      "transform-box:fill-box;transform-origin:center",
      last ? "filter:drop-shadow(0 0 2.5px var(--star))" : "",
      draw ? `animation:starOn 280ms cubic-bezier(.2,.8,.2,1) ${i * 45}ms both` : "",
    ].filter(Boolean).join(";");
    return `<circle cx="${x}" cy="${y}" r="${on ? (small ? 3 : 2) : (small ? 2.2 : 1.5)}" fill="${on ? "var(--star)" : "var(--bg)"}"
      stroke="${on ? "none" : "var(--muted)"}" stroke-width="${small ? 0.9 : 0.5}" stroke-opacity="0.7" style="${style}"/>`;
  }).join("");
  return `<svg class="constel" viewBox="-2 0 104 60" width="100%" height="${h}" role="img"
    aria-label="Созвездие: горит ${lit} из 10 звёзд">${lines}${pts}</svg>`;
}

/* ── Шапка (S1) ───────────────────────────────────────────── */

/** Заработано за всё время: по этому числу считается место в рейтинге. */
function earnedTotal() {
  return data.activity?.earned ?? data.student.total_stars;
}

function placeText() {
  const b = data.leaderboard;
  return earnedTotal() > 0 && b?.my_place ? `${b.my_place}-е место из ${b.class_size}` : "";
}

function goalBlock() {
  const { prize: nx, isGoal } = nextPrize();
  if (!nx) {
    return `<div class="all-ok"><span class="all-ok-mark">${icon("check")}</span>Хватает на любой приз из витрины</div>`;
  }
  const bal = data.student.total_stars;
  const frac = Math.min(1, bal / nx.cost);
  const pct = Math.round(frac * 100);
  const name = escapeHtml(quoted(nx.name));
  const pic = nx.image ? escapeHtml(assetUrl(nx.image)) : "";
  const rem = nx.left;
  const theme = T();

  if (theme === "quest") {
    const checks = [0, 1, 2, 3].map((k) => {
      const on = frac >= k / 4;
      return `<span class="q-check ${on ? "on" : ""}" style="left:calc(12px + (100% - 76px) * ${k / 4})"></span>`;
    }).join("");
    return `<div class="goal goal-q">
      <div class="goal-q-head">
        <span><span class="hm">${isGoal ? "Цель:" : "До приза"}</span> <b>${name}</b> — ещё <b class="rem">${rem}&nbsp;★</b></span>
        <button class="pin-btn ${isGoal ? "on" : ""}" onclick="pinHelp()"
                aria-label="${isGoal ? "Снять цель — вернуть ближайший приз" : "Сделать целью другой приз — выбери булавкой в витрине"}"
                title="${isGoal ? "Снять цель" : "Сделать целью другой приз"}">${icon("pin")}</button>
      </div>
      <div class="q-path" role="progressbar" aria-label="Квест до приза" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100">
        <span class="q-dash"></span><span class="q-done" style="width:calc((100% - 76px) * ${frac.toFixed(3)})"></span>
        ${checks}
        <span class="q-chest">${pic ? `<img src="${pic}" alt="">` : icon("gift", "ic ic-lg")}</span>
      </div>
    </div>`;
  }
  if (theme === "sticker") {
    const filled = Math.round(frac * 10);
    const cells = Array.from({ length: 10 }, (_, k) => `<span class="${k < filled ? "on" : ""}"></span>`).join("");
    return `<div class="goal goal-k">
      <div class="goal-k-row">
        <div class="k-cells" role="progressbar" aria-label="Прогресс к призу" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100">${cells}</div>
        <span class="k-thumb">${pic ? `<img src="${pic}" alt="">` : ""}</span>
      </div>
      <div class="goal-k-text"><span>До приза <b>${name}</b></span>
        <span class="hand">${rem <= 15 ? `ещё ${rem} — почти!` : `ещё ${rem} ★`}</span></div>
    </div>`;
  }
  if (theme === "sky") {
    return `<div class="goal goal-s">
      <div class="goal-s-row"><div class="grow">${constellation(nx.cost, bal / nx.cost, { h: 78, glowLast: true })}</div>
        ${pic ? `<img class="s-thumb" src="${pic}" alt="">` : ""}</div>
      <div class="goal-s-text">${isGoal ? "Цель — созвездие" : "Созвездие"} <b>${name}</b> — зажги ещё <b class="rem">${rem}&nbsp;★</b></div>
    </div>`;
  }
  // «Тетрадь отличника» и «Ясно и быстро» — полоса
  return `<div class="goal goal-nb">
    <div class="goal-nb-head">
      <span class="hm">До приза <b>${name}</b></span>
      <span class="left">осталось <b class="num">${rem}</b>${starIc("ic ic-sm")}</span>
    </div>
    <div class="goal-nb-row">
      <div class="bar" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><i style="width:${pct}%"></i></div>
      ${pic ? `<img class="nb-thumb" src="${pic}" alt="">` : ""}
    </div>
  </div>`;
}

function renderHero() {
  const st = data.student;
  const bal = st.total_stars;
  const place = placeText();
  const twinkle = T() === "sky"
    ? `<span class="twinkle" aria-hidden="true"><i style="left:18%;top:22%"></i><i style="left:72%;top:14%;animation-delay:1.3s"></i><i style="left:88%;top:58%;animation-delay:2.6s"></i></span>` : "";
  $("hero").innerHTML = `
    ${twinkle}
    <span class="q-water only-q" aria-hidden="true"><svg viewBox="0 0 24 24"><polygon points="${STAR_POINTS}"/></svg></span>
    <div class="hero-who">
      <button class="hero-av" onclick="openAvatarSheet()" aria-label="Сменить аватар">
        <img src="${escapeHtml(assetUrl(st.avatar_url))}" alt="">
        <span class="hero-pen">${icon("pencil", "ic ic-xs")}</span>
      </button>
      <div class="hero-id">
        <div class="hero-name">${escapeHtml(st.name)}</div>
        <div class="hero-chips">
          ${st.school_name ? `<span class="hchip">${icon("school", "ic ic-xs")}${escapeHtml(st.school_name)}</span>` : ""}
          <span class="hchip">${icon("users", "ic ic-xs")}${escapeHtml(st.class_name)}</span>
        </div>
      </div>
    </div>
    <div class="hero-bal">
      <div class="col-gap2">
        <span class="hero-caps">Накоплено</span>
        <span class="counter">${starIc("ic counter-star")}<span class="bal-num">${fmt(bal)}</span><span class="bal-word">${starWord(bal)}</span></span>
      </div>
      ${place ? `<button class="place-btn" onclick="switchView('rating')" aria-label="Открыть рейтинг">${icon("medal", "ic ic-sm")}${place}</button>` : ""}
    </div>
    ${goalBlock()}`;

  $("miniAvatar").src = assetUrl(st.avatar_url);
  $("miniName").textContent = st.name;
  $("miniPill").setAttribute("aria-label", `Баланс: ${bal} ${starWord(bal)}`);
  $("miniPill").innerHTML = `${icon("star", "ic ic-sm")}<span class="num">${fmt(bal)}</span>`;
}

/* ── Витрина (S2) ─────────────────────────────────────────── */

function setFilter(mode) {
  filter = mode;
  $("filterAll").setAttribute("aria-selected", String(mode === "all"));
  $("filterReady").setAttribute("aria-selected", String(mode === "ready"));
  haptic();
  renderPrizes();
}

function prizeView() {
  try { return localStorage.getItem("zv_prize_view") === "list" && T() === "clear" ? "list" : "grid"; } catch (_) { return "grid"; }
}
function toggleView() {
  try { localStorage.setItem("zv_prize_view", prizeView() === "list" ? "grid" : "list"); } catch (_) {}
  renderPrizes();
}

function cardHtml(p, index) {
  const prize = p;
  const bal = data.student.total_stars;
  const theme = T();
  const pct = Math.min(100, Math.round(bal / p.cost * 100));
  const isGoal = goalId() === p.id;
  const aria = `${p.name}, ${p.cost} ${starWord(p.cost)}${p.affordable ? ", хватает" : `, ещё ${p.left} ${starWord(p.left)}`}`;
  const tilt = theme === "sticker" ? (index % 2 ? "1.2deg" : "-1.2deg") : "0deg";
  const pin = !p.affordable && theme === "quest"
    ? `<span class="pin ${isGoal ? "on" : ""}" role="button" tabindex="0" onclick="togglePin(${p.id}, event)"
         aria-label="${isGoal ? "Цель выбрана — нажми, чтобы снять" : "Сделать целью"}" title="${isGoal ? "Цель выбрана" : "Сделать целью"}">${icon("pin", "ic ic-sm")}</span>` : "";
  const status = p.affordable
    ? `<span class="can-take">${icon("check", "ic ic-sm")}<span>${data.self_buy ? "Можно купить" : "Можно забрать — подойди к учителю"}</span></span>`
    : `<span class="not-yet">
        ${theme === "sky" ? `<span class="mini-constel">${constellation(p.cost, bal / p.cost, { small: true, h: 34 })}</span>`
                          : `<span class="pbar"><i style="width:${pct}%"></i></span>`}
        <span class="still">ещё ${p.left}${starIc("ic ic-xs")}</span>
      </span>`;
  return `
    <button class="pcard ${p.affordable ? "ok" : ""} ${isGoal ? "goal" : ""}" onclick="${p.affordable ? `openCelebrate(${p.id})` : ""}" aria-label="${escapeHtml(aria)}">
      ${theme === "sticker" ? `<span class="tape" style="transform:rotate(${index % 2 ? "3deg" : "-4deg"})" aria-hidden="true"></span>` : ""}
      ${theme === "quest" ? `<span class="cat-strip" style="background:${categoryColor(p.cost)}" aria-hidden="true"></span>` : ""}
      <span class="pphoto" style="transform:rotate(${tilt})">
        ${pin}
        ${prize.image ? `<img src="${escapeHtml(assetUrl(prize.image))}" alt="" loading="lazy" onerror="this.remove()">` : ""}
        <span class="pphoto-blank">${icon("gift", "ic ic-xl")}</span>
        <span class="price not-clear-flex">${starIc("ic ic-xs")}<b>${fmt(p.cost)}</b></span>
        ${p.affordable ? `<span class="ribbon not-clear-flex">${icon("check", "ic ic-sm")}<span>Хватает</span></span>` : ""}
      </span>
      <span class="clear-price only-clear-flex"><span class="price-plain">${starIc("ic ic-sm")}<b>${fmt(p.cost)}</b></span>
        ${p.affordable ? `<span class="ok-chip">${icon("check", "ic ic-xs")}Хватает</span>` : ""}</span>
      <span class="pbody">
        <span class="pname">${escapeHtml(p.name)}</span>
        ${p.from_school ? `<span class="pfrom">${icon("school", "ic ic-xs")}от администрации школы</span>` : ""}
        <span class="pdesc">${escapeHtml(p.desc || "")}</span>
        <span class="pfoot">${status}</span>
      </span>
    </button>`;
}

function listRowHtml(p) {
  const bal = data.student.total_stars;
  const pct = Math.min(100, Math.round(bal / p.cost * 100));
  return `
    <button class="prow" onclick="${p.affordable ? `openCelebrate(${p.id})` : ""}"
            aria-label="${escapeHtml(`${p.name}, ${p.cost} ${starWord(p.cost)}`)}">
      ${img(p.image, "prow-img")}
      <span class="prow-mid">
        <span class="prow-name">${escapeHtml(p.name)}</span>
        ${p.from_school ? `<span class="pfrom">${icon("school", "ic ic-xs")}от администрации школы</span>` : ""}
        ${p.affordable ? `<span class="ok-chip">${icon("check", "ic ic-xs")}${data.self_buy ? "Можно купить" : "Можно забрать"}</span>`
          : `<span class="prow-bar"><span class="pbar"><i style="width:${pct}%"></i></span><span class="still">ещё ${p.left}&nbsp;★</span></span>`}
      </span>
      <span class="price-plain">${starIc("ic ic-sm")}<b>${fmt(p.cost)}</b></span>
    </button>`;
}

function renderPrizes() {
  const { ok, all } = orderedPrizes();
  const shown = filter === "ready" ? ok : all;
  $("filterReady").textContent = `Уже доступны (${ok.length})`;
  const list = prizeView() === "list";
  $("viewToggle").setAttribute("aria-label", list ? "Показать плиткой" : "Показать списком");
  $("viewToggle").title = list ? "Показать плиткой" : "Показать списком";
  $("viewToggle").querySelector("use").setAttribute("href", list ? "#i-grid" : "#i-list");

  if (!data.prizes.length) {
    $("prizesHost").innerHTML = `<div class="empty-card ruled-bg">${icon("gift", "ic ic-xl")}<b>Призов пока нет</b>Учитель скоро добавит их в витрину.</div>`;
    return;
  }
  if (!shown.length) {
    const { prize: nx } = nextPrize();
    $("prizesHost").innerHTML = `
      <div class="empty-card ruled-bg">
        <span class="empty-ring">${icon("star-line", "ic ic-lg")}</span>
        <b>Пока не хватает ни на один приз</b>
        ${nx ? `<span>Ближайший — ${escapeHtml(quoted(nx.name))}: ещё <span class="still">${nx.left}&nbsp;★</span>. Звёзды ставят на уроке, до 5 за раз.</span>` : ""}
        <button class="btn btn-outline" onclick="setFilter('all')">Смотреть все призы</button>
      </div>`;
    return;
  }
  $("prizesHost").innerHTML = list
    ? `<div class="plist">${shown.map(listRowHtml).join("")}</div>`
    : `<div class="cards">${shown.map(cardHtml).join("")}</div>`;
}

/* ── Рейтинг (S3) ─────────────────────────────────────────── */

// Уровни рейтинга: подпись вкладки, «Топ-5 …», «… в классе»
const RATING_SCOPES = {
  class: ["Класс", "класса", "в классе"],
  parallel: ["Параллель", "параллели", "в параллели"],
  school: ["Школа", "школы", "в школе"],
};
let ratingScope = "class";

function ratingBoards() {
  return data.leaderboards || { class: data.leaderboard };
}

function scoreOf(entry) {
  return entry.score ?? entry.total_stars;
}

function setRatingScope(scope) {
  ratingScope = scope;
  haptic();
  renderRating();
}

function renderRatingScope() {
  const boards = ratingBoards();
  const keys = Object.keys(RATING_SCOPES).filter((k) => boards[k]);
  if (!keys.includes(ratingScope)) ratingScope = "class";
  const seg = $("ratingScope");
  seg.hidden = keys.length < 2;
  seg.style.setProperty("--n", keys.length);
  seg.innerHTML = keys.map((k) =>
    `<button role="tab" aria-selected="${k === ratingScope}" onclick="setRatingScope('${k}')">${RATING_SCOPES[k][0]}</button>`).join("");
}

function podiumHtml(entry, place) {
  const sizes = { 1: "p1", 2: "p2", 3: "p3" };
  if (!entry) return `<div class="pod ${sizes[place]} empty"><div class="pod-stand"></div></div>`;
  const cls = ratingScope !== "class" && !entry.is_me && entry.class_name ? `<span class="pod-cls">${escapeHtml(entry.class_name)}</span>` : "";
  return `
    <div class="pod ${sizes[place]} ${entry.is_me ? "me" : ""}">
      <span class="pod-av"><img src="${escapeHtml(assetUrl(entry.avatar_url))}" alt=""><span class="pod-num">${place}</span></span>
      <span class="pod-name">${escapeHtml(entry.is_me ? "Это ты" : surname(entry.name))}</span>${cls}
      <div class="pod-stand">
        <span class="pod-score">${fmt(scoreOf(entry))}${starIc("ic")}</span>
        <span class="pod-label">${place}-е место</span>
      </div>
    </div>`;
}

function rankRow(entry, num) {
  return `
    <div class="rrow ${entry.is_me ? "me" : ""}">
      <span class="rnum">${num}</span>
      <img src="${escapeHtml(assetUrl(entry.avatar_url))}" alt="">
      <span class="rname">${entry.is_me
        ? `<span class="rn">${escapeHtml(entry.name)}</span><span class="this-is-you">это ты</span>`
        : `<span class="rn">${escapeHtml(entry.name)}</span>${ratingScope !== "class" && entry.class_name
            ? `<span class="rcls">${escapeHtml(entry.class_name)}</span>` : ""}`}</span>
      <span class="rscore">${fmt(scoreOf(entry))}${starIc("ic ic-sm")}</span>
    </div>`;
}

function renderRating() {
  renderRatingScope();
  const board = ratingBoards()[ratingScope] || data.leaderboard;
  const [, of, inside] = RATING_SCOPES[ratingScope];
  const top = board.top;
  const bal = earnedTotal();
  $("ratingTitle").textContent = board.class_size ? `Топ-5 ${of} · ${inside} ${board.class_size}` : `Топ-5 ${of}`;

  if (!top.length) {
    $("podium").innerHTML = "";
    $("rankList").innerHTML = `<div class="empty-card">${icon("trophy", "ic ic-xl")}<b>Рейтинг пока пуст</b>Он появится, когда ${inside} начислят первые звёзды.</div>`;
    $("motivation").hidden = true;
    $("ratingNote").hidden = true;
    return;
  }
  $("ratingNote").hidden = false;
  $("podium").innerHTML = podiumHtml(top[1], 2) + podiumHtml(top[0], 1) + podiumHtml(top[2], 3);

  let rows = top.slice(3, 5).map((e, i) => rankRow(e, i + 4)).join("");
  if (board.me) {
    if (board.my_place > 6) rows += `<div class="rgap" aria-hidden="true"><i></i><i></i><i></i></div>`;
    rows += rankRow(board.me, bal > 0 ? board.my_place : "—");
  }
  $("rankList").innerHTML = rows;
  $("rankList").hidden = !rows;

  // Мотивация без стыда: «ещё N звёзд до M-го места»
  const mot = $("motivation");
  let text = "";
  if (data.student.rating_hidden) text = "";
  else if (bal === 0) text = `Заработай первую звезду на уроке — и появишься в рейтинге ${of}.`;
  else if (board.my_place === 1) text = `Ты на <b>1-м месте</b> ${inside}. Так держать!`;
  else if (board.gap_to_next && board.my_place) {
    text = `Ещё <b>${board.gap_to_next}&nbsp;${starWord(board.gap_to_next)}</b> — и ты поднимешься на <b>${board.my_place - 1}-е место</b> ${inside}!`;
  }
  mot.hidden = !text;
  mot.innerHTML = `${icon("target", "ic ic-lg")}<span>${text}</span>`;
}

/* ── История (S4) ─────────────────────────────────────────── */

function entryTitle(item) {
  if (/^Урок \(/.test(item.reason || "")) return { title: "Урок", sub: `Звёзды за урок в ${data.student.class_name}` };
  if (item.order) {
    const name = item.prize?.name || String(item.reason || "").replace(/^Приз: /, "");
    return { title: `Приз: ${name}`, sub: item.order.status === "issued" ? "Куплено · выдан" : "Куплено · ждёт выдачи" };
  }
  if (item.prize) return { title: `Приз: ${item.prize.name}`, sub: "Выдал учитель" };
  if (item.delta > 0) return { title: item.reason || "Начисление", sub: "Начислил учитель" };
  return { title: item.reason || "Списание", sub: "Списал учитель" };
}

/* ── Занятия и активность ─────────────────────────────────── */

const WEEKDAY_SHORT = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
const WEEKDAY_ON = ["в понедельник", "во вторник", "в среду", "в четверг", "в пятницу", "в субботу", "в воскресенье"];

function clockNow() {
  const now = new Date();
  return {
    weekday: ((now.getDay() + 6) % 7) + 1,
    hm: `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`,
  };
}

/** Ближайшее занятие по расписанию класса: {entry, offset} (0 — сегодня) или null. */
function nextLesson() {
  const list = data.schedule || [];
  if (!list.length) return null;
  const { weekday, hm } = clockNow();
  for (let offset = 0; offset <= 7; offset++) {
    const day = ((weekday - 1 + offset) % 7) + 1;
    const entry = list.filter((e) => e.weekday === day && (offset > 0 || e.end > hm))
      .sort((a, b) => a.start.localeCompare(b.start))[0];
    if (entry) return { entry, offset, now: offset === 0 && entry.start <= hm };
  }
  return null;
}

function nextLessonText() {
  const next = nextLesson();
  if (!next) return "";
  const { entry, offset } = next;
  const when = next.now ? `идёт сейчас, до ${escapeHtml(entry.end)}`
    : offset === 0 ? `сегодня в ${escapeHtml(entry.start)}`
    : offset === 1 ? `завтра в ${escapeHtml(entry.start)}`
    : `${WEEKDAY_ON[entry.weekday - 1]} в ${escapeHtml(entry.start)}`;
  const meta = [escapeHtml(entry.tag_name || ""), entry.room ? `каб.&nbsp;${escapeHtml(entry.room)}` : "",
                escapeHtml(entry.teacher || "")].filter(Boolean).join(" · ");
  return `<div class="act-next">${icon("clock", "ic")}<span><span>${next.now ? "Занятие" : "Следующее занятие"} <b>${when}</b></span>${
    meta ? `<small>${meta}</small>` : ""}</span></div>`;
}

function actTile(label, value, note = "") {
  return `<div class="act-tile"><span>${label}</span><b>${value}</b>${note ? `<small>${note}</small>` : ""}</div>`;
}

function renderActivity() {
  const a = data.activity;
  const next = nextLessonText();
  const any = a && (a.earned > 0 || (data.history || []).length);
  $("activityBlock").hidden = !any && !next;
  if ($("activityBlock").hidden) return;
  let body = next;
  if (any) {
    const third = a.streak > 0
      ? actTile("Уроков подряд", `${icon("flame", "ic ic-sm act-flame")}${a.streak}`, "со звёздами")
      : actTile("Заработано", `${fmt(a.earned)}${starIc("ic ic-sm")}`, "за всё время");
    body += `<div class="act-tiles">
        ${actTile("За неделю", `${a.week ? "+" : ""}${fmt(a.week)}${starIc("ic ic-sm")}`)}
        ${actTile("За 30 дней", `${a.month ? "+" : ""}${fmt(a.month)}${starIc("ic ic-sm")}`)}
        ${third}
      </div>`;
    if (a.weeks?.some((w) => w.stars > 0)) {
      body += `<div class="act-chart"><span class="act-caps">Звёзды по неделям</span>${weekBars(a.weeks, { step: 2 })}</div>`;
    }
  }
  $("activityCard").innerHTML = body;
}

function renderMyLessons() {
  const list = (data.schedule || []).slice().sort((a, b) => a.weekday - b.weekday || a.start.localeCompare(b.start));
  $("lessonsBlock").hidden = !list.length;
  if (!list.length) return;
  const { weekday } = clockNow();
  $("myLessons").innerHTML = list.map((e) => {
    // Метка урока («Робототехника») — первой: какой это урок
    const meta = [escapeHtml(e.tag_name || ""), e.room ? `каб.&nbsp;${escapeHtml(e.room)}` : "",
                  escapeHtml(e.teacher || "")].filter(Boolean).join(" · ");
    return `<div class="ml-row ${e.weekday === weekday ? "today" : ""}">
      <b class="ml-day">${WEEKDAY_SHORT[e.weekday - 1]}</b>
      <span class="ml-mid"><span class="ml-time">${escapeHtml(e.start)}–${escapeHtml(e.end)}</span>${meta ? `<span class="ml-meta">${meta}</span>` : ""}</span>
      ${e.weekday === weekday ? `<span class="ml-today">сегодня</span>` : ""}
    </div>`;
  }).join("");
}

function renderHistory() {
  renderActivity();
  const history = data.history || [];
  if (!history.length) {
    $("monthSummary").hidden = true;
    $("timeline").innerHTML = `
      <div class="hist-empty">
        <span class="empty-ring big">${icon("star-line", "ic ic-xl")}</span>
        <b>Здесь появятся твои звёзды</b>
        <span>Учитель ставит их на уроке — до 5 за раз. Когда заберёшь приз, здесь будет видно, сколько списано.</span>
      </div>`;
    return;
  }

  // «Ясно и быстро»: итог текущего месяца
  const month = new Date().toISOString().slice(0, 7);
  const inMonth = history.filter((h) => String(h.date).startsWith(month));
  const plus = inMonth.filter((h) => h.delta > 0).reduce((s, h) => s + h.delta, 0);
  const minus = inMonth.filter((h) => h.delta < 0).reduce((s, h) => s - h.delta, 0);
  const monthName = new Date().toLocaleDateString("ru-RU", { month: "long" });
  $("monthSummary").hidden = false;
  $("monthSummary").innerHTML = `
    <span class="msum"><span>За ${monthName} получено</span><b class="plus">+${plus} ★</b></span>
    <span class="msum"><span>Потрачено на призы</span><b>${minus ? "−" + minus : "0"} ★</b></span>`;

  // Баланс после каждой записи (история — новые сверху): для шторки «Приз выдан»
  let running = data.student.total_stars;
  const after = history.map((h) => { const value = running; running -= h.delta; return value; });

  const groups = [];
  history.forEach((item, i) => {
    let g = groups[groups.length - 1];
    if (!g || g.date !== item.date) { g = { date: item.date, items: [] }; groups.push(g); }
    g.items.push({ item, i });
  });
  $("timeline").innerHTML = groups.map((g) => `
    <div class="hgroup">
      <div class="hdate">${escapeHtml(formatDay(g.date, { weekday: true, year: false }))}</div>
      <div class="hcard">${g.items.map(({ item, i }) => {
        const { title, sub } = entryTitle(item);
        const plusItem = item.delta > 0;
        // «Приз выдан» — только у выданного; купленное и ждущее выдачи — без штампа
        const clickable = !plusItem && item.prize && (!item.order || item.order.status === "issued");
        return `<${clickable ? "button" : "div"} class="hrow" ${clickable ? `onclick="openIssued(${i}, ${after[i]})"` : ""}>
          ${plusItem ? `<span class="stamp sm"><span>${icon("star")}</span></span>` : `<span class="minus-ring">${icon("gift")}</span>`}
          <span class="htext"><span class="ht">${escapeHtml(title)}</span><span class="hs">${escapeHtml(sub)}</span></span>
          <span class="hamt ${plusItem ? "plus" : "minus"}">${plusItem ? "+" + item.delta : "−" + Math.abs(item.delta)}</span>
        </${clickable ? "button" : "div"}>`;
      }).join("")}</div>
    </div>`).join("");
}

function openIssued(index, balanceAfter) {
  const item = data.history[index];
  if (!item?.prize) return;
  $("issuedBody").innerHTML = `
    <span class="grip"></span>
    <div class="issued-photo">${img(item.prize.image)}<span class="issued-stamp">Выдано</span></div>
    <div class="col-gap6"><div class="sheet-title">Приз у тебя!</div>
      <div class="muted">${escapeHtml(quoted(item.prize.name))} выдан ${escapeHtml(formatDay(item.date, { year: false }))}.</div></div>
    <div class="issued-sum">
      <div><span>Списано</span><b class="muted">−${Math.abs(item.delta)} ★</b></div>
      <div><span>Осталось</span><b>${fmt(balanceAfter)} ★</b></div>
    </div>
    <button class="btn btn-lg btn-block" onclick="closeSheets()">Отлично</button>`;
  openSheet("issuedSheet");
}

/* ── Профиль и аватар (S5, S5a) ───────────────────────────── */

function avatarOrder() {
  const presets = data.avatar_presets.slice();
  if (T() !== "sky") return presets;
  return [...SPACE_FIRST.filter((a) => presets.includes(a)), ...presets.filter((a) => !SPACE_FIRST.includes(a))];
}

function avatarGrid(selected, onPick) {
  return avatarOrder().map((preset) => {
    const sel = preset === selected;
    const name = AVATAR_NAMES[preset] || preset;
    return `<button class="av-opt ${sel ? "sel" : ""}" role="radio" aria-checked="${sel}" aria-label="${name}"
                    onclick="${onPick}('${preset}')">
      <img src="${BASE}/static/img/avatars/${preset}.svg" alt="">
      ${sel ? `<span class="av-check">${icon("check", "ic ic-xs")}</span>` : ""}
    </button>`;
  }).join("");
}

function currentPreset() {
  const a = data.student.avatar || {};
  return a.type === "preset" ? a.value : null;
}

function renderProfile() {
  $("avatarGrid").innerHTML = avatarGrid(currentPreset(), "pickPreset");
  renderMyLessons();
  $("tgPhotoBtn").hidden = !telegramPhotoUrl;
  $("infoLogin").textContent = data.student.login || "—";
  renderModeSeg();

  // «Звёздный квест»: полученные призы — цветные, остальные — серые силуэты
  const got = [];
  for (const h of data.history || []) {
    if (h.prize && !got.some((g) => g.id === h.prize.id)) got.push(h.prize);
  }
  const rest = data.prizes.filter((p) => !got.some((g) => g.id === p.id)).slice(0, Math.max(0, 4 - got.length));
  const total = new Set([...data.prizes.map((p) => p.id), ...got.map((g) => g.id)]).size;
  $("trophyTitle").textContent = `Мои призы · ${got.length} из ${total}`;
  $("trophies").innerHTML = [...got.map((p) => ({ ...p, got: true })), ...rest].slice(0, 8).map((p) => `
    <div class="trophy ${p.got ? "got" : ""}">
      <span class="trophy-img">${img(p.image)}</span>
      <span class="trophy-name">${escapeHtml(p.name.split(/[«(/]/)[0].trim() || p.name)}</span>
    </div>`).join("");

  // Учитель в предпросмотре видит блок «Аккаунт» таким, каким его видит ребёнок,
  // но кнопки неактивны: иначе он сменил бы пароль или отвязал Telegram настоящего
  // ученика. Сервер такие запросы из предпросмотра тоже отклоняет.
  $("logoutBlock").querySelectorAll("button, input").forEach((el) => { el.disabled = isPreview; });
  $("previewNote").hidden = !isPreview;
}

async function pickPreset(preset) {
  try {
    await api("/api/me/avatar", { method: "POST", json: { preset } });
    haptic("success");
    await refresh();
  } catch (error) {
    haptic("error");
    toast(error.message, "error");
  }
}

function pickDraft(preset) {
  draftAvatar = preset;
  $("avatarGridSheet").innerHTML = avatarGrid(draftAvatar, "pickDraft");
  haptic();
}

async function saveAvatar() {
  const preset = draftAvatar;
  closeSheets();
  if (preset && preset !== currentPreset()) await pickPreset(preset);
}

async function useTelegramPhoto() {
  try {
    await api("/api/me/avatar", { method: "POST", json: { use_telegram_photo: true, telegram_photo_url: telegramPhotoUrl } });
    haptic("success");
    await refresh();
    toast("Поставили фото из Telegram", "success");
  } catch (error) {
    haptic("error");
    toast(error.message, "error");
  }
}

async function uploadPhoto(event) {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (!file) return;
  if (file.size > 5 * 1024 * 1024) return toast("Файл больше 5 МБ — выбери фото поменьше", "error");
  const form = new FormData();
  form.append("file", file);
  toast("Загружаем фото…");
  try {
    await api("/api/me/photo", { method: "POST", body: form });
    haptic("success");
    await refresh();
    closeSheets();
    toast("Готово! Теперь это твой аватар", "success");
  } catch (error) {
    haptic("error");
    toast(error.message, "error");
  }
}

/* ── Шторки и праздник ────────────────────────────────────── */

function openSheet(id) {
  $(id).classList.add("open");
  if (insideTelegram) {
    try { tg.BackButton.show(); } catch (_) {}
  }
}

function closeSheets() {
  document.querySelectorAll(".sheet-wrap.open").forEach((s) => s.classList.remove("open"));
  $("celebrate").hidden = true;
  $("celebrate").innerHTML = "";
  if (insideTelegram) {
    try { tg.BackButton.hide(); } catch (_) {}
  }
}

function openAvatarSheet() {
  haptic();
  draftAvatar = currentPreset() || data.avatar_presets[0];
  $("avatarGridSheet").innerHTML = avatarGrid(draftAvatar, "pickDraft");
  openSheet("avatarSheet");
}

function stampHtml() {
  return `<span class="big-stamp" aria-hidden="true"><span>
    <svg viewBox="0 0 24 24"><polygon points="${STAR_POINTS}"/></svg><b>ОТЛИЧНО</b></span></span>`;
}

/** Праздник «Тебе хватает на приз» — у каждой темы свой. */
function openCelebrate(prizeId) {
  const p = data.prizes.find((x) => x.id === prizeId);
  if (!p || !p.affordable) return;
  haptic("success");
  const st = data.student;
  const first = escapeHtml(firstName(st.name));
  const name = escapeHtml(quoted(p.name));
  const bal = st.total_stars;
  const after = fmt(bal - p.cost);
  const pic = img(p.image);
  const theme = T();
  const later = `<button class="later" onclick="closeSheets()">Позже</button>`;
  const buy = data.self_buy;
  const show = buy
    ? `<button class="btn btn-lg btn-block cel-btn" onclick="buyPrize(${p.id}, this)">${icon("gift", "ic")}Купить за ${fmt(p.cost)}&nbsp;★</button>`
    : `<button class="btn btn-lg btn-block cel-btn" onclick="closeSheets()">Покажу учителю</button>`;
  let html;

  if (theme === "quest") {
    const coins = Array.from({ length: 12 }, (_, i) => {
      const a = (i / 12) * Math.PI * 2 + 0.3;
      const r = 130 + (i % 3) * 26;
      return `<svg class="coin" viewBox="0 0 24 24" style="--dx:${Math.round(Math.cos(a) * r)}px;--dy:${Math.round(Math.sin(a) * r * 0.9)}px;--rot:${(i % 2 ? 1 : -1) * (20 + i * 9)}deg;animation-delay:${i * 25}ms"><polygon points="${STAR_POINTS}"/></svg>`;
    }).join("");
    html = `<div class="cel cel-q" role="dialog" aria-label="Можно забрать приз">
      <div class="coins" aria-hidden="true">${coins}</div>
      <div class="cel-q-photo">${pic}</div>
      <div class="cel-q-title">Можно забрать!</div>
      <div class="cel-q-text">${first}, тебе хватает на ${name}</div>
      <div class="cel-pills"><span>цена <b class="st">${p.cost} ★</b></span><span>останется <b>${after} ★</b></span></div>
      ${show}${later}
    </div>`;
  } else if (theme === "sticker") {
    const spots = [[-8, 6], [90, -4], [102, 40], [-14, 52], [-4, 80], [42, -8], [96, 78], [18, 84]];
    const stars = spots.map(([x, y], i) => `<svg class="k-star" viewBox="0 0 24 24" style="left:${x}%;top:${y}%;animation-delay:${420 + i * 40}ms"><polygon points="${STAR_POINTS}"/></svg>`).join("");
    html = `<div class="cel cel-k" role="dialog" aria-label="Можно забрать приз">
      <div class="k-sticker-wrap" aria-hidden="true"><div class="k-sticker">${pic}</div><span class="k-stamp">МОЖНО ЗАБРАТЬ!</span>${stars}</div>
      <div class="cel-k-title">${first}, тебе хватает!</div>
      <div class="cel-k-text">${name} — цена <b>${p.cost}&nbsp;★</b>, останется <b>${after}&nbsp;★</b></div>
      ${show}${later}
    </div>`;
  } else if (theme === "sky") {
    html = `<div class="cel cel-s" role="dialog" aria-label="Созвездие собрано">
      <div class="cel-s-const">${constellation(p.cost, 1, { h: 170, draw: true })}</div>
      <div class="cel-s-title">Созвездие собрано!</div>
      <div class="cel-s-text">${first}, можно забрать приз <b>${name}</b></div>
      <div class="cel-s-card">${pic}<span>цена <b class="st">${p.cost}&nbsp;★</b><br>останется <b>${after}&nbsp;★</b></span></div>
      ${show}${later}
    </div>`;
  } else if (theme === "clear") {
    html = `<div class="cel-scrim" onclick="closeSheets()"></div>
      <div class="cel-c" role="dialog" aria-label="Тебе хватает на приз">
        <span class="grip"></span>
        <div class="cel-c-photo">${pic}<svg class="flash" viewBox="0 0 24 24" aria-hidden="true"><polygon points="${STAR_POINTS}"/></svg></div>
        <div class="ok-line">${icon("check-circle", "ic ic-sm")}Хватает на приз</div>
        <div class="sheet-title">Тебе хватает!</div>
        <div class="muted">${buy
          ? `Купи <b>${name}</b> — спишется <b>${p.cost}&nbsp;★</b>, останется <b>${after}&nbsp;★</b>. Приз выдаст учитель.`
          : `Подойди к учителю — он выдаст <b>${name}</b> и спишет <b>${p.cost}&nbsp;★</b>. Останется <b>${after}&nbsp;★</b>.`}</div>
        ${buy ? `${show}${later}` : `<button class="btn btn-lg btn-block" onclick="closeSheets()">Понятно</button>`}
      </div>`;
  } else {
    html = `<div class="cel-scrim" onclick="closeSheets()"></div>
      <div class="cel-nb" role="dialog" aria-label="Тебе хватает на приз">
        <div class="cel-nb-frame"><div class="cel-nb-in ruled-bg">
          <span class="cel-nb-caps">${buy ? "Можно купить" : "Отметка для учителя"}</span>
          ${stampHtml()}
          <div class="cel-nb-title">${first}, тебе хватает на ${name}!</div>
          <div class="cel-nb-prize">${pic}<span><span>Приз стоит <b class="st">${p.cost}&nbsp;★</b></span>
            <span>У тебя <b>${fmt(bal)}&nbsp;★</b>, останется <b>${after}&nbsp;★</b></span></span></div>
          <div class="muted cel-nb-note">${buy ? "Звёзды спишутся сразу, а приз выдаст учитель." : "Покажи этот экран учителю — он выдаст приз и спишет звёзды."}</div>
          ${show}${later}
        </div></div>
      </div>`;
  }
  $("celebrate").className = `celebrate theme-${theme}`;
  $("celebrate").innerHTML = html;
  $("celebrate").hidden = false;
  if (insideTelegram) {
    try { tg.BackButton.show(); } catch (_) {}
  }
}

/* ── Покупка приза (школа включила «Ученики покупают сами») ── */

/** Первое нажатие — «Да, списать N ★», второе — покупка. */
async function buyPrize(prizeId, button) {
  const p = data.prizes.find((x) => x.id === prizeId);
  if (!p) return;
  if (!button.dataset.sure) {
    button.dataset.sure = "1";
    button.classList.add("sure");
    button.innerHTML = `${icon("check", "ic")}Да, списать ${fmt(p.cost)}&nbsp;★`;
    haptic();
    return;
  }
  button.disabled = true;
  try {
    const result = await api("/api/me/orders", { method: "POST", json: { prize_id: prizeId } });
    haptic("success");
    closeSheets();
    openBought(result.order, result.total_stars);
    balanceBefore = result.total_stars;          // списание — не «новые звёзды»
    await refresh();
  } catch (error) {
    button.disabled = false;
    toast(error.message, "error");
  }
}

/** Шторка «Куплено»: штамп, сколько списано и что дальше. */
function openBought(order, left) {
  $("issuedBody").innerHTML = `
    <span class="grip"></span>
    <div class="issued-photo">${img(order.prize_image)}<span class="issued-stamp">Куплено</span></div>
    <div class="col-gap6"><div class="sheet-title">${escapeHtml(quoted(order.prize_name))} — твой!</div>
      <div class="muted">Подойди к учителю — он выдаст приз. Пока он ждёт тебя в «Моих покупках».</div></div>
    <div class="issued-sum">
      <div><span>Списано</span><b class="muted">−${fmt(order.cost)} ★</b></div>
      <div><span>Осталось</span><b>${fmt(left)} ★</b></div>
    </div>
    <button class="btn btn-lg btn-block" onclick="closeSheets()">Понятно</button>`;
  openSheet("issuedSheet");
}

/** «Мои покупки» над витриной: что ждёт выдачи, выданное и отменённое за две недели. */
function renderOrders() {
  const orders = data.orders || [];
  $("ordersBlock").hidden = !orders.length;
  if (!orders.length) return;
  const waiting = orders.filter((o) => o.status === "waiting").length;
  $("ordersTitle").textContent = waiting ? `Мои покупки · ждут выдачи: ${waiting}` : "Мои покупки";
  $("ordersList").innerHTML = orders.map((o) => {
    const state = o.status === "waiting"
      ? `<span class="ord-state wait">${icon("clock", "ic ic-xs")}Ждёт выдачи — подойди к учителю</span>`
      : o.status === "issued"
        ? `<span class="ord-state ok">${icon("check", "ic ic-xs")}Выдан ${escapeHtml(formatDay(String(o.closed_at).slice(0, 10), { year: false }))}</span>`
        : `<span class="ord-state off">${icon("refresh", "ic ic-xs")}Отменена — ${fmt(o.cost)}&nbsp;★ вернулись${o.cancel_reason ? `. ${escapeHtml(o.cancel_reason)}` : ""}</span>`;
    return `<div class="ord-row ${o.status}">
      ${img(o.prize_image, "ord-img")}
      <span class="ord-mid"><b>${escapeHtml(o.prize_name)}</b>${state}</span>
      <span class="ord-cost">${o.status === "cancelled" ? "" : "−"}${fmt(o.cost)}&nbsp;★</span>
    </div>`;
  }).join("");
}

/* ── Уведомление «+5 звёзд за урок» ───────────────────────── */

function showStarsToast(delta, entry) {
  const box = $("topToast");
  const when = entry && /^Урок \(/.test(entry.reason || "") ? ` за урок ${escapeHtml(formatDay(entry.date, { year: false }))}` : "";
  box.innerHTML = `
    <span class="stamp sm"><span>${icon("star")}</span></span>
    <span class="tt-text"><b><span class="st">+${delta}&nbsp;${starWord(delta)}</span>${when}</b>
      <span class="muted">Теперь у тебя <span class="nowrap">${fmt(data.student.total_stars)} ★</span></span></span>
    <button class="icon-btn" onclick="$('topToast').hidden = true" aria-label="Закрыть уведомление">${icon("close")}</button>`;
  box.hidden = false;
  clearTimeout(showStarsToast.timer);
  showStarsToast.timer = setTimeout(() => { box.hidden = true; }, 6000);
}

/* ── Общая отрисовка ──────────────────────────────────────── */

function renderAll() {
  renderHero();
  renderOrders();
  renderPrizes();
  renderRating();
  renderHistory();
  renderProfile();
  updateMini();
}

function afterRefresh() {
  // Покупку выдали или отменили — уведомление; звёзды отмены — не «+N за урок»
  const orders = data.orders || [];
  let refunded = false;
  if (ordersBefore) {
    for (const o of orders) {
      if (ordersBefore.get(o.id) !== "waiting" || o.status === "waiting") continue;
      if (o.status === "issued") toast(`Приз выдан: ${quoted(o.prize_name)}`, "success");
      else { refunded = true; toast(`Покупка ${quoted(o.prize_name)} отменена — ${fmt(o.cost)} ★ вернулись`); }
    }
  }
  ordersBefore = new Map(orders.map((o) => [o.id, o.status]));

  // Новые звёзды — уведомление; новый доступный приз — праздник
  const bal = data.student.total_stars;
  if (balanceBefore !== null && bal > balanceBefore && !refunded) {
    haptic("success");
    showStarsToast(bal - balanceBefore, data.history?.[0]);
  }
  balanceBefore = bal;
  const now = new Set(data.prizes.filter((p) => p.affordable).map((p) => p.id));
  if (affordableBefore) {
    const fresh = [...now].filter((id) => !affordableBefore.has(id));
    if (fresh.length && $("celebrate").hidden) openCelebrate(fresh[0]);
  }
  affordableBefore = now;
}

function switchView(name) {
  if (name === view) { window.scrollTo({ top: 0, behavior: "smooth" }); return; }
  haptic();
  view = name;
  document.querySelectorAll(".view").forEach((v) => {
    const on = v.id === `view-${name}`;
    v.classList.toggle("active", on);
    if (on) { v.classList.remove("tab-in"); void v.offsetWidth; v.classList.add("tab-in"); }
  });
  document.querySelectorAll(".tab").forEach((t) => {
    if (t.dataset.view === name) t.setAttribute("aria-current", "page");
    else t.removeAttribute("aria-current");
  });
  document.body.dataset.view = name;
  window.scrollTo(0, 0);
  updateMini();
}

/** Мини-шапка: на «Призах» — после прокрутки за 200 px, на остальных вкладках — всегда. */
function updateMini() {
  const show = view !== "prizes" || window.scrollY > 200;
  $("mini").classList.toggle("shown", show);
}

/* ── Опрос класса ─────────────────────────────────────────── */

let poll = null;              // опрос, который сейчас идёт у класса: { run_id, title, stars, code, started, done }

async function loadPoll() {
  if (!token) return;
  try {
    poll = (await api("/api/me/poll")).poll;
  } catch (_) {
    return;                   // нет связи — карточку не трогаем
  }
  renderPoll();
}

/** Карточка опроса: название, звёзды за ответы, «Пройти» (и код урока, если учитель его включил).
 *  Пройденный опрос карточку убирает — звёзды придут уведомлением. */
function renderPoll() {
  const bar = $("pollBar");
  const show = Boolean(poll && !poll.done);
  bar.hidden = !show;
  document.body.classList.toggle("has-poll", show);
  if (!show) return;
  const needCode = poll.code && !poll.started;
  bar.innerHTML = `
    <div class="poll-in">
      <span class="poll-mark" aria-hidden="true">${icon("activity")}</span>
      <span class="poll-text">
        <b>${poll.started ? "Продолжи опрос" : "Идёт опрос класса"}${poll.stars
          ? ` <span class="poll-stars" title="Звёзды за ответы на все вопросы">+${poll.stars}${starIc("ic ic-xs")}</span>` : ""}</b>
        <span>${escapeHtml(poll.title)}</span>
      </span>
      ${needCode ? `<input class="poll-code" id="pollCode" inputmode="numeric" maxlength="4" autocomplete="off"
          placeholder="Код" aria-label="Код урока — 4 цифры на экране класса">` : ""}
      <button class="btn poll-go" type="button" onclick="joinPoll()" ${isPreview ? "disabled title=\"В предпросмотре пройти опрос нельзя\"" : ""}>
        ${poll.started ? "Продолжить" : "Пройти"}</button>
    </div>`;
}

async function joinPoll() {
  if (!poll || isPreview) return;
  const code = $("pollCode")?.value.trim() || "";
  try {
    const result = await api("/api/me/poll/join", { method: "POST", json: { code } });
    haptic();
    location.href = result.url;
  } catch (error) {
    haptic("error");
    toast(error.message, "error");
    if (error.status === 409) loadPoll();
  }
}

async function refresh() {
  if (!token) return;
  data = await api("/api/me");
  if (data.closed) return showClosed();
  if (data.student.theme && data.student.theme !== currentTheme()) applyTheme(data.student.theme);
  renderAll();
  afterRefresh();
}

/* ── Пароль для входа с сайта ─────────────────────────────── */

function togglePasswordForm() {
  const box = $("passwordForm");
  box.hidden = !box.hidden;
  if (!box.hidden) $("passCurrent").focus();
}

async function savePassword() {
  const current = $("passCurrent").value;
  const next = $("passNew").value.trim();
  if (next.length < 5) return toast("Новый пароль — минимум 5 символов", "error");
  try {
    // Смена пароля завершает все сессии, а этому устройству сервер выдаёт новую
    const result = await api("/api/me/password", { method: "POST", json: { current, new: next } });
    if (result.token) {
      token = result.token;
      try { sessionStorage.setItem("stars_token", token); } catch (e) { /* приватный режим */ }
    }
  } catch (error) {
    haptic("error");
    return toast(error.message, "error");
  }
  $("passCurrent").value = "";
  $("passNew").value = "";
  $("passwordForm").hidden = true;
  haptic("success");
  toast("Пароль изменён — теперь его знаешь только ты", "success");
}

/* ── Выход из аккаунта ────────────────────────────────────── */

function confirmLogout() {
  const text = "Выйти из аккаунта?\n\nТвой Telegram открепится от карточки. " +
    "Звёзды и аватар останутся — вернуться можно по своему QR-коду.";
  return new Promise((resolve) => {
    // Внутри Telegram показываем родное окно: привычнее и не блокируется WebView
    if (insideTelegram && typeof tg.showConfirm === "function") {
      tg.showConfirm(text, (ok) => resolve(Boolean(ok)));
      return;
    }
    resolve(window.confirm(text));
  });
}

async function logoutAccount() {
  if (!(await confirmLogout())) return;
  try {
    await api("/api/me/unbind", { method: "POST" });
  } catch (error) {
    haptic("error");
    return toast(error.message, "error");
  }
  haptic("success");
  // Опрос звёзд больше не нужен: токен недействителен, запросы вернут 401
  if (refreshTimer) { clearInterval(refreshTimer); refreshTimer = null; }
  sessionStorage.removeItem("stars_token");
  token = null;
  data = null;
  closeSheets();
  showScreen("screenBye");
}

function lockTelegramWindow() {
  if (!insideTelegram) return;
  // Свайп вниз на iPhone закрывал кабинет посреди прокрутки рейтинга
  try { tg.disableVerticalSwipes?.(); } catch (e) { /* старый клиент */ }
  try { tg.enableClosingConfirmation?.(); } catch (e) { /* старый клиент */ }
}

function closeCabinet() {
  if (insideTelegram) {
    try { tg.disableClosingConfirmation?.(); } catch (e) { /* старый клиент */ }
    tg.close?.();
    return;
  }
  location.reload();
}

/* ── Старт ────────────────────────────────────────────────── */

(async function start() {
  if (tg) {
    tg.ready();
    tg.expand();
    syncMode();
    syncTelegramColors();
    tg.onEvent?.("themeChanged", () => { syncMode(); syncTelegramColors(); });
    tg.BackButton?.onClick?.(closeSheets);
    lockTelegramWindow();
  }
  document.addEventListener("themechange", () => { syncTelegramColors(); if (data) renderAll(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeSheets(); });

  try {
    await authenticate();
    data = await api("/api/me");
  } catch (error) {
    sessionStorage.removeItem("stars_token");
    // Нет ответа сервера (нет статуса) — это сеть, а не отказ во входе
    if (!error.status && !navigator.onLine) return showScreen("screenNet");
    if (!error.status && error instanceof TypeError) return showScreen("screenNet");
    return showError("Не получилось войти", error.message);
  }
  if (data.closed) return showClosed();

  if (data.student.theme && data.student.theme !== currentTheme()) applyTheme(data.student.theme);
  showScreen("app");
  document.body.dataset.view = view;
  renderAll();
  afterRefresh();
  syncTelegramColors();
  window.addEventListener("scroll", updateMini, { passive: true });

  // Вкладку можно открыть сразу по адресу: /app?view=rating
  const wanted = new URLSearchParams(location.search).get("view");
  if (["rating", "history", "profile"].includes(wanted)) switchView(wanted);

  if (isPreview) {
    $("previewRibbon").hidden = false;
    $("previewText").textContent = `Предпросмотр: кабинет ученика «${data.student.name}»`;
    document.body.classList.add("has-ribbon");
  }

  // Пока кабинет открыт — подтягиваем свежие звёзды (учитель мог начислить прямо сейчас)
  refreshTimer = setInterval(() => { refresh().catch(() => {}); }, 45000);
  // Опрос класса — чаще: учитель запустил, и карточка появляется почти сразу
  loadPoll();
  setInterval(() => { if (!document.hidden) loadPoll(); }, 20000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) { refresh().catch(() => {}); loadPoll(); }
  });
})();
