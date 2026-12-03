/* Страница сотрудника — #users/<id>, только администратор.

   Шапка (кто, должности, где сейчас) и две колонки: работа за месяц, расписание недели, отметки
   и кругляшки, история правок — и сбоку заметка администратора, настройки, вход в панель, Telegram.
   Профиль — из state.users (у администратора там все поля), работа — /api/checkin/staff/<id>?month=.
   Подключается после checkin-page.js, schools.js и cabinet.js и пользуется их помощниками. */

let userView = null;          // открытая страница сотрудника (id) или null — список «Сотрудники»
let staffMonth = null;        // ГГГГ-ММ; null — текущий месяц
let staffData = null;         // ответ /api/checkin/staff/<id>
let staffTicket = 0;          // последний запрос (старые ответы не перерисовывают)

function staffUser(id = userView) {
  return (typeof state !== "undefined" && (state.users || []).find((u) => u.id === id)) || null;
}

function staffThisMonth() { return isoDate(new Date()).slice(0, 7); }

/* ── Чистые помощники (проверяются в tests/test_frontend.py) ── */

/** Расписание недели сотрудника: занятия, которые стоят в таблице на этой неделе (как entryShownOn),
 *  по дням; объединённые классы (одно время, одна школа) — одной строкой. Неделя — та, где today.
 *  [{weekday, date, lessons: [{start, end, school, school_id, lesson, classes, class_ids, room, tag}]}] —
 *  только дни с уроками. Кабинет — свой у занятия, иначе кабинет класса (как lessonRoom). */
function staffWeek(schedule, userId, today, classes, schools) {
  const classOf = new Map((classes || []).map((c) => [c.id, c]));
  const schoolName = new Map((schools || []).map((s) => [s.id, s.name]));
  const [y, m, d] = today.split("-").map(Number);
  const shift = (new Date(y, m - 1, d).getDay() + 6) % 7;            // 0 — понедельник
  const days = [];
  for (let weekday = 1; weekday <= 7; weekday++) {
    const date = isoDate(new Date(y, m - 1, d - shift + weekday - 1));
    const groups = new Map();
    for (const entry of schedule || []) {
      if (entry.user_id !== userId || entry.weekday !== weekday || !entryShownOn(entry, date)) continue;
      const cls = classOf.get(entry.class_id);
      if (!cls) continue;
      const key = `${entry.start}|${entry.end}|${cls.school_id}`;
      if (!groups.has(key)) {
        groups.set(key, { start: entry.start, end: entry.end, school: schoolName.get(cls.school_id) || "",
                          school_id: cls.school_id, lesson: entry.lesson || null,
                          classes: [], class_ids: [], room: entry.room || "", tag: entry.tag || null });
      }
      const group = groups.get(key);
      if (!group.class_ids.includes(cls.id)) { group.classes.push(cls.name); group.class_ids.push(cls.id); }
      if (!group.room && entry.room) group.room = entry.room;
      if (!group.lesson && entry.lesson) group.lesson = entry.lesson;
    }
    const lessons = [...groups.values()].sort((a, b) => a.start.localeCompare(b.start));
    for (const lesson of lessons) {
      if (!lesson.room) lesson.room = lesson.class_ids.map((id) => classOf.get(id)?.room).find(Boolean) || "";
    }
    if (lessons.length) days.push({ weekday, date, lessons });
  }
  return days;
}

/** Неделя учителей («Расписание» → «Учителя»): по каждому из userIds — его staffWeek; учителя
 *  без уроков на этой неделе не попадают. [{user_id, days, lessons — сколько уроков}] */
function teachersWeek(schedule, userIds, today, classes, schools) {
  return (userIds || []).map((id) => {
    const days = staffWeek(schedule, id, today, classes, schools);
    return { user_id: id, days, lessons: days.reduce((sum, d) => sum + d.lessons.length, 0) };
  }).filter((row) => row.lessons);
}

/* ── Открыть и закрыть ────────────────────────────────────── */

function openStaffPage(id) {
  if (!staffUser(id)) return;
  closeMenus();
  if (typeof closeModal === "function") ["modalInfo", "modalCheckinLesson"].forEach((m) => $(m) && closeModal(m));
  userView = id;
  staffMonth = null;
  staffData = null;
  showPage("users");            // showPage → renderUsers → страница; loadStaffPage — оттуда же
  setRoute();
}

function closeStaffPage() {
  userView = null;
  staffData = null;
  renderUsers();
  setRoute();
  window.scrollTo(0, 0);
}

async function loadStaffPage() {
  const id = userView;
  if (!id || !isAdmin()) return;
  const ticket = ++staffTicket;
  const month = staffMonth || staffThisMonth();
  try {
    const data = await api(`/api/checkin/staff/${id}?month=${month}`);
    if (ticket !== staffTicket || userView !== id) return;
    staffData = data;
    renderStaffPage();
  } catch (error) {
    if (ticket !== staffTicket || !$("staffWork")) return;
    $("staffWork").innerHTML = `<div class="empty">${icon("warning", "ic ic-xl")}<b>Не загрузилось</b>${escapeHtml(error.message)}</div>`;
  }
}

function shiftStaffMonth(step) {
  const current = staffMonth || staffThisMonth();
  const next = step === 0 ? null : shiftMonth(current, step);
  staffMonth = next === staffThisMonth() ? null : next;
  staffData = null;
  renderStaffPage();
  loadStaffPage();
}

/* ── Разметка ─────────────────────────────────────────────── */

function renderStaffPage() {
  const user = staffUser();
  const host = $("staffPage");
  if (!user || !host) return;
  const admin = user.role === "superadmin";
  const self = user.id === state.me?.id;
  const teaches = Object.values(user.posts || {}).flat().includes("teacher");
  const acts = [
    canDesk(user) && !self ? `<button class="btn btn-ghost btn-sm" onclick="staffWrite(${user.id})">${icon("message", "ic ic-sm")}Написать</button>` : "",
    teaches ? `<button class="btn btn-ghost btn-sm" onclick="staffTasks(${user.id})">${icon("clipboard", "ic ic-sm")}Задачи</button>` : "",
    `<a class="btn btn-ghost btn-sm" href="${BASE}/cards/staff/${user.id}" target="_blank" rel="noopener">${icon("printer", "ic ic-sm")}Карточка</a>`,
    self ? "" : `<button class="btn btn-danger-quiet btn-sm" onclick="removeUser(${user.id})">${icon("trash", "ic ic-sm")}Удалить…</button>`,
  ].join("");
  const tags = admin ? `<span class="tag tag-star">администратор</span><span class="muted">все школы</span>`
    : (schoolTags(user) || `<span class="muted">нет школ</span>`);
  host.innerHTML = `
    <div class="j-head sc-top">
      <div class="j-title">
        <button class="btn btn-ghost btn-md j-back" onclick="closeStaffPage()" title="Все сотрудники">
          ${icon("arrow-left", "ic ic-sm")}<span>Сотрудники</span></button>
      </div>
      <div class="sp-acts">${acts}</div>
    </div>
    <section class="card sp-head">
      ${staffAvatar(user, "xl")}
      <div class="sp-who">
        <h1 class="page-title">${escapeHtml(user.name)}${self ? ` <span class="muted">(вы)</span>` : ""}</h1>
        <div class="tag-row">${admin ? "" : postTags(user)}${tags}${checkinBadges(user)}</div>
        <p class="sp-meta">Логин <span class="code-chip">${escapeHtml(user.login)}</span>${user.phone ? ` · ${phoneLink(user.phone)}` : ""}</p>
        <div class="sp-now" id="staffNow"></div>
      </div>
    </section>
    <div class="sc-grid sp-grid">
      <div class="sp-main">
        <section class="card sc-block" id="staffWork">${staffWorkHtml()}</section>
        <section class="card sc-block">${staffWeekHtml(user)}</section>
        <section class="card sc-block" id="staffCheckins">${staffCheckinsHtml()}</section>
        <section class="card sc-block">${staffHistoryHtml()}</section>
      </div>
      <div class="sc-side">
        <section class="card sc-block">
          <h2 class="sc-title">${icon("pencil", "ic ic-sm")}Заметка</h2>
          <textarea id="staffNote" class="sp-note" rows="5" maxlength="2000"
            placeholder="Что ведёт, договорённости, контакты…">${escapeHtml(user.note || "")}</textarea>
          <p class="sc-note">Видит только администратор.</p>
          <button class="btn btn-ghost btn-sm" onclick="saveStaffNote()">Сохранить заметку</button>
        </section>
        <section class="card sc-block">
          <h2 class="sc-title">${icon("user", "ic ic-sm")}Настройки</h2>
          <div class="field"><label for="staffName">Имя</label>
            <input type="text" id="staffName" maxlength="120" value="${escapeHtml(user.name)}"></div>
          <div class="field"><label for="staffPhone">Телефон</label>
            <input type="tel" id="staffPhone" maxlength="30" autocomplete="off" placeholder="+998 90 123-45-67"
              value="${escapeHtml(user.phone || "")}"></div>
          ${admin ? "" : `<div class="field"><span class="field-label">Должности в школах</span>
            <div class="post-list" id="staffPosts"></div></div>`}
          <div class="user-checkin" id="staffCheckinField">
            <span class="field-label">Отметки в Telegram</span>
            <label class="check"><input type="checkbox" id="staffTracked" ${user.checkin_tracked ? "checked" : ""}>
              <span>Отмечается в боте <span class="muted">— геолокация и кругляшок на уроках</span></span></label>
            <div class="field"><label for="staffRate">Ставка, сум в час</label>
              <input type="text" id="staffRate" inputmode="numeric" autocomplete="off" placeholder="пусто — в отчёте только часы"
                value="${user.hourly_rate ?? ""}"></div>
          </div>
          <button class="btn btn-sm" onclick="saveStaffSettings()">Сохранить</button>
        </section>
        <section class="card sc-block">
          <h2 class="sc-title">${icon("key", "ic ic-sm")}Вход в панель</h2>
          <p class="sp-meta">Логин <span class="code-chip">${escapeHtml(user.login)}</span></p>
          ${admin ? "" : staffPasswordBox(user)}
          <div class="sp-row">
            ${self ? "" : `<button class="btn btn-ghost btn-sm" onclick="resetUserPassword(${user.id})">${icon("key", "ic ic-sm")}Новый пароль</button>`}
            ${user.avatar?.type === "photo" && !self ? `<button class="btn btn-ghost btn-sm" onclick="dropUserPhoto(${user.id})">Убрать фото</button>` : ""}
          </div>
        </section>
        <section class="card sc-block user-tg" id="staffTelegram"></section>
      </div>
    </div>`;
  // Должности — тот же редактор, что в окне «Новый сотрудник»
  userPostsAt = "page";
  userPosts = {};
  for (const [key, posts] of Object.entries(user.posts || {})) userPosts[key] = new Set(posts);
  if (!admin) renderUserPosts();
  else $("staffCheckinField").hidden = false;
  renderUserTelegram(user, $("staffTelegram"));
  renderStaffNow();
  if (staffData) watchMaps($("staffCheckins"), (box) => buildFeedMap(box, staffData.checkins));
}

/** «Сегодня»: на уроке, перемена, уроки закончились, отметка — как в списке сотрудников (bell.js). */
function renderStaffNow() {
  const user = staffUser();
  const host = $("staffNow");
  if (!user || !host) return;
  const now = new Date();
  const html = presenceHtml(user, presenceOf(user, isoDate(now), now.getHours() * 60 + now.getMinutes()));
  if (host.innerHTML !== html) host.innerHTML = html;
  host.hidden = !html;
}

function staffWorkHtml() {
  const month = staffMonth || staffThisMonth();
  const head = `
    <div class="sp-sec-head">
      <h2 class="sc-title">${icon("clock", "ic ic-sm")}Работа за месяц</h2>
      <div class="week-nav" role="group" aria-label="Месяц">
        <button class="icon-btn boxed" onclick="shiftStaffMonth(-1)" title="Предыдущий месяц" aria-label="Предыдущий месяц">${icon("chevron-left", "ic ic-sm")}</button>
        <button class="btn btn-ghost btn-sm" onclick="shiftStaffMonth(0)" title="К текущему месяцу">${escapeHtml(monthLabel(month))}</button>
        <button class="icon-btn boxed" onclick="shiftStaffMonth(1)" title="Следующий месяц" aria-label="Следующий месяц">${icon("chevron-right", "ic ic-sm")}</button>
      </div>
    </div>`;
  if (!staffData) return `${head}<p class="muted">Загружаем…</p>`;
  const s = staffData.summary;
  const tiles = [
    ["Засчитано", `${ckHours(s.hours)}<small>ч</small>`, "ok"],
    ["В неделю", weeklyTile(staffData.weekly), ""],
    ["Опоздания", s.late ? `${fmt(s.late)}<small>${fmt(s.late_minutes)} мин</small>` : "0", s.late ? "late" : ""],
    ["Ждут решения", fmt(s.pending), s.pending ? "review" : ""],
    ["Не засчитано", fmt(s.rejected), s.rejected ? "missing" : ""],
    ["К выплате", s.amount !== null && s.amount !== undefined ? ckMoney(s.amount) : "—", ""],
  ].map(([label, value, kind]) => `<div class="tile ck-tile ${kind}"><span>${label}</span><b>${value}</b></div>`).join("");
  const rate = s.rate !== null && s.rate !== undefined
    ? `Ставка ${fmt(s.rate)} сум в час.` : "Ставка не задана — сумма не считается.";
  // Уроки по дням — что уже было и сегодня; дни впереди не показываем, как в табеле
  const today = staffData.today;
  const days = new Map();
  for (const lesson of staffData.lessons.filter((l) => l.date <= today)) {
    if (!days.has(lesson.date)) days.set(lesson.date, []);
    days.get(lesson.date).push(lesson);
  }
  const list = days.size ? [...days].sort((a, b) => b[0].localeCompare(a[0])).map(([day, lessons]) => `
      <div class="me-day">${escapeHtml(formatDay(day, { weekday: true, year: false }))}</div>
      <div class="ck-list sp-lessons">${lessons.map((l) => lessonRow(l, { person: true })).join("")}</div>`).join("")
    : `<p class="me-empty">В этом месяце уроков ещё не было.</p>`;
  return `${head}
    <div class="tiles stat-tiles me-tiles">${tiles}</div>
    <p class="field-hint me-rules">${rate} ${weeklyNote(staffData.weekly)}</p>
    ${list}`;
}

function staffWeekHtml(user) {
  const week = staffWeek(state.schedule || [], user.id, isoDate(new Date()), state.classes || [], state.schools || []);
  const hours = staffData?.weekly?.hours;
  const head = `<h2 class="sc-title">${icon("calendar", "ic ic-sm")}Расписание недели${hours ? ` <span class="sp-count">${ckHours(hours)} ч в неделю</span>` : ""}</h2>`;
  if (!week.length) return `${head}<p class="me-empty">В расписании этой недели занятий нет.</p>`;
  return `${head}${week.map((day) => `
    <div class="sp-wday">
      <b class="sp-wname">${WEEKDAYS[day.weekday - 1]}</b>
      <div class="sp-wlessons">${day.lessons.map((l) => `
        <div class="sp-wl"><span class="sp-wtime">${l.start}–${l.end}</span>
          <span>${escapeHtml(l.school)} · ${escapeHtml(l.classes.join(", "))}${l.room ? ` · каб. ${escapeHtml(l.room)}` : ""}</span>
          ${l.tag ? tagChip(l.tag) : ""}</div>`).join("")}</div>
    </div>`).join("")}`;
}

function staffCheckinsHtml() {
  const head = `<h2 class="sc-title">${icon("pin", "ic ic-sm")}Отметки и кругляшки</h2>`;
  if (!staffData) return `${head}<p class="muted">Загружаем…</p>`;
  const items = staffData.checkins || [];
  if (!items.length) return `${head}<p class="me-empty">В этом месяце отметок нет.</p>`;
  const days = new Map();
  for (const item of items) {
    if (!days.has(item.date)) days.set(item.date, []);
    days.get(item.date).push(item);
  }
  return `${head}${[...days].map(([day, list]) => `
    <div class="me-day">${escapeHtml(formatDay(day, { weekday: true, year: false }))}</div>
    <div class="ck-feed">${list.map(ckFeedItem).join("")}</div>`).join("")}`;
}

function staffHistoryHtml() {
  const head = `<h2 class="sc-title">${icon("history", "ic ic-sm")}История правок</h2>`;
  if (!staffData) return `${head}<p class="muted">Загружаем…</p>`;
  const items = staffData.history || [];
  return items.length ? `${head}<div class="sp-history">${items.map(auditRow).join("")}</div>`
    : `${head}<p class="me-empty">Правок пока нет.</p>`;
}

/* ── Действия ─────────────────────────────────────────────── */

async function saveStaffNote() {
  const user = staffUser();
  if (!user) return;
  try {
    await api(`/api/users/${user.id}`, { method: "PATCH", json: { note: $("staffNote").value } });
    await loadState();
    loadStaffPage();
    toast("Заметка сохранена", "success");
  } catch (error) {
    toast(error.message, "error");
  }
}

async function saveStaffSettings() {
  const user = staffUser();
  if (!user) return;
  const name = $("staffName").value.trim();
  if (!name) return toast("Введите имя", "error");
  const admin = user.role === "superadmin";
  let checkin;
  try {
    checkin = { checkin_tracked: $("staffTracked").checked, hourly_rate: readRate("staffRate") };
  } catch (error) {
    return toast(error.message, "error");
  }
  const posts = postsPayload();
  if (!admin && !Object.values(posts).some((list) => list.includes("teacher"))) checkin = { checkin_tracked: false };
  const phone = $("staffPhone").value.trim();
  const json = admin ? { name, phone, ...checkin } : { name, phone, posts, ...checkin };
  try {
    await api(`/api/users/${user.id}`, { method: "PATCH", json });
    await loadState();
    loadStaffPage();
    toast("Сохранено", "success");
  } catch (error) {
    toast(error.message, "error");
  }
}

function staffWrite(id) {
  switchPage("chats");
  openDirect(id);
}

/** Задачи сотрудника: «Задачи» с фильтром по исполнителю (setDeskKind сбросил бы фильтр — его не зовём). */
function staffTasks(id) {
  deskKind = "task";
  deskBox = "all";
  deskState = "open";
  deskPerson = String(id);
  switchPage("tasks");
}
