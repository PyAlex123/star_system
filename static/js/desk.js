/* «Задачи» (#tasks): задачи руководства центра учителям и просьбы учителей руководству.
   Сервер — /api/desk (backend/routers/desk.py), правила — backend/desk/logic.py; ТЗ — MDs/08-teacher-desk.md §5.
   Учитель видит то, что поручили ему, и свои просьбы; руководство центра (администратор) — всё.
   Администрация школы без уроков раздела не видит (.desk-only).
   Корзины («просрочены · сегодня · позже») считает сервер по часам школ; здесь — только слова. */

const DESK_STATUS = { open: "в работе", done: "выполнена", new: "новая", in_work: "в работе", declined: "отклонена" };
const DESK_STATUS_TAG = { open: "tag-accent", done: "tag-ok", new: "tag-star", in_work: "tag-accent", declined: "" };
const DESK_BOXES = [["all", "Все"], ["overdue", "Просрочены"], ["today", "Сегодня"], ["later", "Позже"]];
// У просьб срока нет — плитки по состоянию (считаются здесь, из открытых)
const DESK_REQUEST_BOXES = [["all", "Все"], ["new", "Новые"], ["in_work", "В работе"]];
const DESK_HOME_MAX = 3;            // «Главная»: три ближайшие открытые
const DESK_COUNT_EVERY = 20000;     // значок в меню — не чаще раза в 20 секунд (и раз в минуту сам)

let deskKind = "task";              // "task" — задачи, "request" — просьбы
let deskBox = "all";
let deskState = "open";             // "open" | "closed"
let deskQuery = "";
let deskSchool = "";                // фильтры руководства: школа и сотрудник
let deskPerson = "";
let deskData = null;                // ответ /api/desk/tasks: { tasks, counts, closed }
let deskRequestCounts = { all: 0, new: 0, in_work: 0 };   // плитки просьб — по последнему списку открытых
let deskSeq = 0;                    // последний запрос списка (старые ответы не перерисовывают)
let deskCount = 0;
let deskCountAt = 0;
let deskHome = null;                // для «Главной»: { kind, tasks, counts, fresh }
let deskHomeAt = 0;
let deskView = null;                // открытая задача: { task, comments, can }
let deskEditId = null;              // окно задачи: id правки или null — новая
let deskPicked = new Set();         // исполнители в окне задачи
let deskSearchTimer = null;

/* ── Чистые помощники (проверяются в tests/test_frontend.py) ── */

/** Раздел виден руководству центра и тому, кто учит хотя бы в одной школе. */
function canDesk(me) {
  if (!me) return false;
  if (me.role === "superadmin") return true;
  return Object.values(me.posts || {}).some((posts) => (posts || []).includes("teacher"));
}

/** Дата «ГГГГ-ММ-ДД» по местным часам. */
function deskIso(date) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Сколько дней от a до b (обе «ГГГГ-ММ-ДД»). */
function deskDays(a, b) {
  const utc = (iso) => { const [y, m, d] = iso.split("-").map(Number); return Date.UTC(y, m - 1, d); };
  return Math.round((utc(b) - utc(a)) / 86400000);
}

/** Срок словами: «сегодня до 15:00», «завтра до 09:00», «до 30.11, 15:00», «просрочено на 2 дня»,
 *  «просрочено с 15:00»; срок «до конца дня» (23:59) — без времени. due — «ГГГГ-ММ-ДДTЧЧ:ММ»
 *  по часам школы (так присылает сервер), now — Date. late — показывать цветом опасности. */
function deskDueText(due, now) {
  if (!due) return { text: "без срока", late: false };
  const [day, time] = due.split("T");
  const today = deskIso(now);
  const clock = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  const allDay = time === "23:59";
  if (day < today || (day === today && time <= clock)) {
    const days = deskDays(day, today);
    if (days >= 1) return { text: `просрочено на ${days} ${plural(days, "день", "дня", "дней")}`, late: true };
    return { text: `просрочено с ${time}`, late: true };
  }
  if (day === today) return { text: allDay ? "сегодня" : `сегодня до ${time}`, late: false };
  if (deskDays(today, day) === 1) return { text: allDay ? "завтра" : `завтра до ${time}`, late: false };
  const [y, m, d] = day.split("-");
  const date = `${d}.${m}${y === today.slice(0, 4) ? "" : `.${y}`}`;
  return { text: allDay ? `до ${date}` : `до ${date}, ${time}`, late: false };
}

/** Состояние словами: у задачи «в работе · выполнена», у просьбы «новая · в работе · выполнена · отклонена». */
function deskStatusText(task) { return DESK_STATUS[task?.status] || ""; }

/** «Школа № 1 · 5-Б · Иванов Артём» — что указано. */
function deskLinksText(task) {
  return [task.school_name, task.class_name, task.student_name].filter(Boolean).join(" · ");
}

/** Кому или от кого — с точки зрения того, кто смотрит. */
function deskWho(task, admin) {
  if (task.kind === "task") return admin ? `исполнитель: ${task.assignee_name || "—"}` : `от ${task.author_name || "руководства"}`;
  return admin ? `от ${task.author_name || "—"}` : "руководству центра";
}

/** Момент (секунды UTC) по местным часам: «28.11 15:04». */
function deskStamp(ts) {
  if (!ts) return "";
  const date = new Date(ts * 1000);
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(date.getDate())}.${pad(date.getMonth() + 1)} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Учителя для окна задачи: не администратор и учитель хотя бы в одной школе; по имени. */
function deskTeachers(users) {
  return (users || [])
    .filter((u) => u.role !== "superadmin" && Object.values(u.posts || {}).some((p) => (p || []).includes("teacher")))
    .sort((a, b) => String(a.name).localeCompare(String(b.name), "ru"));
}

/* ── Значок в меню ──────────────────────────────────────────── */

/** Число в меню: учителю — открытые задачи, руководству — новые просьбы. */
async function refreshDeskBadge(force = false) {
  if (!canDesk(state.me)) return;
  if (!force && Date.now() - deskCountAt < DESK_COUNT_EVERY) return;
  deskCountAt = Date.now();
  try {
    deskCount = (await api("/api/desk/count")).count || 0;
  } catch {
    return;
  }
  const text = deskCount > 99 ? "99+" : String(deskCount);
  for (const el of document.querySelectorAll("[data-desk-count]")) {
    el.textContent = text;
    el.hidden = !deskCount;
  }
  syncMoreCount();
}

/** На телефоне разделы с числами спрятаны в «Ещё» — сумма их чисел на самой кнопке. */
function syncMoreCount() {
  const badge = $("navMoreCount");
  if (!badge) return;
  let total = 0;
  for (const el of $("navRest").querySelectorAll(".nav-count")) {
    const button = el.closest("button");
    if (el.hidden || !button || getComputedStyle(button).display === "none") continue;
    total += parseInt(el.textContent, 10) || 0;
  }
  badge.textContent = total > 99 ? "99+" : String(total);
  badge.hidden = !total;
}

/* ── Страница ───────────────────────────────────────────────── */

/** «Все задачи» с «Главной»: раздел и, если нужно, вид. */
function openDeskList(kind = null) {
  if (kind) { deskKind = kind; deskBox = "all"; deskState = "open"; }
  switchPage("tasks");
}

function setDeskKind(kind) {
  if (kind === deskKind) return;
  deskKind = kind;
  deskBox = "all";
  deskState = "open";
  deskPerson = "";
  loadDesk();
}

function setDeskBox(box) {
  deskBox = box;
  deskState = "open";
  loadDesk();
}

function setDeskState(value) {
  deskState = value;
  if (value === "closed") deskBox = "all";
  loadDesk();
}

function onDeskQuery() {
  clearTimeout(deskSearchTimer);
  deskSearchTimer = setTimeout(() => { deskQuery = $("deskQuery").value; loadDesk(); }, 250);
}

function onDeskFilter() {
  deskSchool = $("deskSchoolFilter").value;
  deskPerson = $("deskPersonFilter").value;
  loadDesk();
}

async function loadDesk() {
  if (!canDesk(state.me)) return;
  renderDeskHead();
  const box = deskKind === "request" ? "all" : deskBox;
  const params = new URLSearchParams({ kind: deskKind, box, status: deskState });
  if (deskQuery.trim()) params.set("q", deskQuery.trim());
  if (isAdmin() && deskSchool) params.set("school_id", deskSchool);
  if (isAdmin() && deskPerson) params.set("assignee_id", deskPerson);
  const seq = ++deskSeq;
  if (!deskData) $("deskList").innerHTML = `<p class="home-empty">Загружаем…</p>`;
  try {
    const data = await api(`/api/desk/tasks?${params}`);
    if (seq !== deskSeq) return;
    deskData = data;
  } catch (error) {
    if (seq !== deskSeq) return;
    $("deskList").innerHTML = `<p class="home-empty">${icon("warning")}${escapeHtml(error.message)}</p>`;
    return;
  }
  renderDesk();
}

/** Заголовок, переключатель и фильтры — без списка (он ждёт ответа). */
function renderDeskHead() {
  const admin = isAdmin();
  $("deskSub").textContent = admin ? "Задачи учителям и их просьбы" : "Что вам поручили и о чём вы просили";
  $("deskAdd").innerHTML = admin ? `${icon("plus")}Поставить задачу` : `${icon("plus")}Написать просьбу`;
  const kinds = admin
    ? [["task", "Задачи учителям", false], ["request", "Просьбы учителей", true]]
    : [["task", "Мне поручили", true], ["request", "Мои просьбы", false]];
  const countText = deskCount > 99 ? "99+" : String(deskCount);
  $("deskKinds").innerHTML = kinds.map(([kind, label, counted]) => `
    <button type="button" role="radio" aria-checked="${kind === deskKind}" onclick="setDeskKind('${kind}')">${escapeHtml(label)}${
      counted ? `<span class="nav-count" data-desk-count ${deskCount ? "" : "hidden"}>${countText}</span>` : ""}</button>`).join("");
  $("deskStateSeg").querySelectorAll("button").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.state === deskState)));
  $("deskStateSeg").querySelector('[data-state="closed"]').textContent = deskKind === "request" ? "Закрытые" : "Выполненные";
  if ($("deskQuery").value !== deskQuery) $("deskQuery").value = deskQuery;
  $("deskQuery").placeholder = admin ? "Название, учитель, ученик" : "Название, ученик, класс";
  const schools = $("deskSchoolFilter");
  schools.innerHTML = `<option value="">Все школы</option>` + state.schools
    .map((s) => `<option value="${s.id}" ${String(s.id) === deskSchool ? "selected" : ""}>${escapeHtml(s.name)}</option>`).join("");
  const people = $("deskPersonFilter");
  people.innerHTML = `<option value="">${deskKind === "task" ? "Все исполнители" : "Все учителя"}</option>` + deskTeachers(state.users)
    .map((u) => `<option value="${u.id}" ${String(u.id) === deskPerson ? "selected" : ""}>${escapeHtml(u.name)}</option>`).join("");
  people.setAttribute("aria-label", deskKind === "task" ? "Исполнитель" : "Учитель");
}

function renderDesk() {
  if (!$("deskList")) return;
  renderDeskHead();
  const data = deskData || { tasks: [], counts: { all: 0, overdue: 0, today: 0, later: 0 }, closed: 0 };
  const requests = deskKind === "request";
  let tasks = data.tasks;
  let counts = data.counts;
  if (requests) {
    if (deskState === "open") {
      deskRequestCounts = { all: tasks.length, new: tasks.filter((t) => t.status === "new").length,
                            in_work: tasks.filter((t) => t.status === "in_work").length };
      if (deskBox !== "all") tasks = tasks.filter((t) => t.status === deskBox);
    }
    counts = deskRequestCounts;
  }
  const boxes = requests ? DESK_REQUEST_BOXES : DESK_BOXES;
  $("deskTiles").classList.toggle("three", requests);
  $("deskTiles").innerHTML = boxes.map(([box, label]) => {
    const n = counts[box] || 0;
    const on = deskState === "open" && deskBox === box;
    const warn = n && (box === "overdue" || (box === "new" && isAdmin()));   // новые просьбы ждут руководство
    return `<button type="button" class="tile tile-btn desk-tile ${warn ? "warn" : ""}" aria-pressed="${on}"
      onclick="setDeskBox('${box}')"><span>${label}</span><b>${n}</b></button>`;
  }).join("");
  const now = new Date();
  const admin = isAdmin();
  if (!tasks.length) {
    const searching = deskQuery.trim() || (admin && (deskSchool || deskPerson));
    const what = deskKind === "task" ? "задач" : "просьб";
    const text = searching ? "Ничего не нашлось — попробуйте другой запрос"
      : deskState === "closed" ? (deskKind === "task" ? "Выполненных задач пока нет" : "Закрытых просьб пока нет")
      : deskBox !== "all" ? `В этой группе открытых ${what} нет`
      : deskKind === "task" ? "Открытых задач нет — всё выполнено" : "Открытых просьб нет";
    $("deskList").innerHTML = `<p class="home-empty ${searching ? "" : "home-all-done"}">${searching ? icon("info") : icon("check-circle")}${escapeHtml(text)}</p>`;
    return;
  }
  $("deskList").innerHTML = tasks.map((task) => deskRowHtml(task, now, admin)).join("");
}

function deskRowHtml(task, now, admin) {
  // Срок — у задачи; у просьбы — когда написана; у закрытой — когда закрыта
  const due = !task.open ? { text: `закрыта ${deskStamp(task.closed_at)}`, late: false }
    : task.kind === "request" ? { text: `написана ${deskStamp(task.created_at)}`, late: false }
    : deskDueText(task.due, now);
  const links = deskLinksText(task);
  const meta = [deskWho(task, admin), links].filter(Boolean).map(escapeHtml).join(" · ");
  return `<button type="button" class="desk-row ${task.unseen ? "unseen" : ""}" onclick="openDeskTask(${task.id})">
    <span class="desk-dot" aria-hidden="true"></span>
    <span class="home-what"><b>${escapeHtml(task.title)}</b><small>${meta}</small></span>
    <span class="desk-due ${due.late ? "late" : ""}">${icon(due.late ? "warning" : "clock", "ic ic-sm")}${escapeHtml(due.text)}</span>
    <span class="desk-comments">${task.comments
      ? `${icon("message", "ic ic-sm")}<span aria-label="Комментариев: ${task.comments}">${task.comments}</span>` : ""}</span>
    <span class="tag ${DESK_STATUS_TAG[task.status] || ""}">${escapeHtml(deskStatusText(task))}</span>
    ${task.unseen ? `<span class="sr-only">новое</span>` : ""}
  </button>`;
}

/** После любого изменения: список, значок и «Главная». */
function deskChanged() {
  refreshDeskBadge(true);
  if (currentPage() === "tasks") loadDesk();
  if (currentPage() === "home") loadDeskHome(true);
}

/* ── «Главная» ──────────────────────────────────────────────── */

/** Открытые для «Главной»: учителю — его задачи, руководству — просьбы учителей. */
async function loadDeskHome(force = false) {
  if (!canDesk(state.me)) return;
  if (!force && deskHome && Date.now() - deskHomeAt < DESK_COUNT_EVERY) return;
  deskHomeAt = Date.now();
  const kind = isAdmin() ? "request" : "task";
  try {
    const data = await api(`/api/desk/tasks?kind=${kind}`);
    deskHome = { kind, ...data };
  } catch {
    return;
  }
  if (currentPage() === "home") renderHome();
}

/** Строки «Что осталось сделать»: просроченные и сегодняшние задачи; руководству — новые просьбы. */
function homeDeskTodo() {
  if (!deskHome || !canDesk(state.me)) return [];
  const now = new Date();
  if (deskHome.kind === "request") {
    const fresh = deskHome.tasks.filter((t) => t.status === "new").length;
    return fresh ? [`<div class="home-todo">
      <span class="home-todo-ic">${icon("clipboard")}</span>
      <span class="home-what"><b>Новых просьб: ${fresh}</b><small>учителя ждут ответа</small></span>
      <button type="button" class="btn btn-ghost btn-sm" onclick="openDeskList('request')">Просьбы</button>
    </div>`] : [];
  }
  return deskHome.tasks.filter((t) => t.box === "overdue" || t.box === "today").map((task) => {
    const due = deskDueText(task.due, now);
    return `<div class="home-todo">
      <span class="home-todo-ic ${due.late ? "late" : ""}">${icon("clipboard")}</span>
      <span class="home-what"><b>${escapeHtml(task.title)}</b>
        <small><span class="${due.late ? "desk-late" : ""}">${escapeHtml(due.text)}</span> · ${escapeHtml(deskWho(task, false))}</small></span>
      <button type="button" class="btn btn-ghost btn-sm" onclick="openDeskTask(${task.id})">Открыть</button>
    </div>`;
  });
}

/** Блок «Задачи» на «Главной»: три ближайшие открытые и «Все задачи». */
function renderHomeTasks() {
  const host = $("homeTasks");
  if (!host) return;
  const sec = $("homeTasksSec");
  sec.hidden = !canDesk(state.me);
  if (sec.hidden) return;
  const admin = isAdmin();
  $("homeTasksTitle").textContent = admin ? "Просьбы учителей" : "Задачи";
  if (!deskHome) {
    host.innerHTML = `<p class="home-empty">Загружаем…</p>`;
    return;
  }
  const now = new Date();
  const items = deskHome.tasks.slice(0, DESK_HOME_MAX);
  if (!items.length) {
    host.innerHTML = `<p class="home-empty home-all-done">${icon("check-circle")}${admin ? "Новых просьб нет" : "Открытых задач нет — всё выполнено"}</p>`;
    return;
  }
  const more = deskHome.tasks.length - items.length;
  host.innerHTML = items.map((task) => {
    const due = deskDueText(task.due, now);
    const meta = [admin ? deskWho(task, true) : due.text, deskLinksText(task)].filter(Boolean).map(escapeHtml).join(" · ");
    return `<button type="button" class="home-row desk-home-row" onclick="openDeskTask(${task.id})">
      <span class="home-what"><b>${escapeHtml(task.title)}</b><small class="${!admin && due.late ? "desk-late" : ""}">${meta}</small></span>
      <span class="tag ${DESK_STATUS_TAG[task.status] || ""}">${escapeHtml(deskStatusText(task))}</span>
    </button>`;
  }).join("") + (more ? `<p class="home-more">ещё ${more}</p>` : "");
}

/* ── Окно задачи ────────────────────────────────────────────── */

async function openDeskTask(id) {
  try {
    deskView = await api(`/api/desk/tasks/${id}`);
  } catch (error) {
    toast(error.message, "error");
    return;
  }
  renderDeskView();
  if (!$("modalDeskView").classList.contains("open")) openModal("modalDeskView");
  // Открыли — «новое» прочитано: значок и строка списка
  if (currentPage() === "tasks" && deskData) {
    const row = deskData.tasks.find((t) => t.id === id);
    if (row?.unseen) { row.unseen = false; renderDesk(); }
  }
}

function renderDeskView() {
  const { task, comments, can } = deskView;
  const now = new Date();
  $("deskViewTitle").textContent = task.title;
  $("deskViewKind").textContent = task.kind === "task" ? "Задача" : "Просьба";
  $("deskViewStatus").className = `tag ${DESK_STATUS_TAG[task.status] || ""}`;
  $("deskViewStatus").textContent = deskStatusText(task);

  const rows = [];
  if (task.kind === "task") {
    rows.push(["Исполнитель", escapeHtml(task.assignee_name || "—")]);
    rows.push(["Поставил(а)", `${escapeHtml(task.author_name || "—")} · ${deskStamp(task.created_at)}`]);
  } else {
    rows.push(["От", `${escapeHtml(task.author_name || "—")} · ${deskStamp(task.created_at)}`]);
  }
  const links = deskLinksText(task);
  if (links) {
    const journal = deskJournalTarget(task)
      ? ` <button type="button" class="btn btn-link btn-sm desk-journal" onclick="openDeskJournal()">Открыть в журнале</button>` : "";
    rows.push(["Где", `${escapeHtml(links)}${journal}`]);
  }
  if (task.kind === "task") {
    const due = task.open ? deskDueText(task.due, now) : null;
    const when = task.due ? task.due.replace(/^(\d{4})-(\d\d)-(\d\d)T(\d\d:\d\d)$/, "$3.$2.$1, $4").replace(", 23:59", "") : "без срока";
    rows.push(["Срок", `${escapeHtml(when)}${due?.late ? ` · <span class="desk-late">${escapeHtml(due.text)}</span>` : ""}`]);
  }
  if (!task.open && task.closed_at) {
    rows.push([task.status === "declined" ? "Отклонил(а)" : "Закрыл(а)",
      `${escapeHtml(task.closed_by_name || "—")} · ${deskStamp(task.closed_at)}`]);
  }
  $("deskViewMeta").innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("");
  $("deskViewBody").hidden = !task.body;
  $("deskViewBody").textContent = task.body || "";

  // Ответ на просьбу: виден всем; руководство меняет состояние и пишет ответ
  const reply = $("deskViewReply");
  reply.hidden = task.kind !== "request" || (!task.reply && !can.answer);
  if (!reply.hidden) {
    reply.innerHTML = can.answer
      ? `<div class="field"><label for="deskReply">Ответ учителю</label>
           <textarea id="deskReply" rows="2" maxlength="1000" placeholder="Например: привезём в понедельник">${escapeHtml(task.reply || "")}</textarea>
           <p class="field-hint">Учитель увидит ответ здесь и в Telegram. Чтобы отклонить, напишите почему.</p></div>
         <div class="row desk-answer">
           ${task.status === "new" ? `<button type="button" class="btn btn-ghost btn-sm" onclick="answerDeskRequest('in_work')">Взять в работу</button>` : ""}
           ${task.status !== "done" ? `<button type="button" class="btn btn-sm" onclick="answerDeskRequest('done')">${icon("check", "ic ic-sm")}Выполнена</button>` : ""}
           ${task.status !== "declined" ? `<button type="button" class="btn btn-ghost btn-sm" onclick="answerDeskRequest('declined')">Отклонить</button>` : ""}
           ${!task.open ? "" : `<button type="button" class="btn btn-ghost btn-sm" onclick="answerDeskRequest(null)">Сохранить ответ</button>`}
         </div>`
      : `<span class="field-label">Ответ руководства</span><p class="desk-reply">${escapeHtml(task.reply)}</p>`;
  }

  $("deskViewComments").innerHTML = comments.length
    ? comments.map((c) => `<li class="desk-comment ${c.author_id === state.me?.id ? "mine" : ""}">
        <span class="desk-comment-head"><b>${escapeHtml(c.author_name || "—")}</b><small>${deskStamp(c.created_at)}</small></span>
        <span class="desk-comment-body">${escapeHtml(c.body)}</span></li>`).join("")
    : `<li class="desk-comment-empty">Комментариев пока нет</li>`;
  $("deskCommentBox").hidden = !can.comment;
  $("deskComment").placeholder = can.finish ? "Комментарий — можно приложить к «Выполнено»" : "Комментарий";

  const actions = [];
  if (can.delete) actions.push(`<button type="button" class="btn btn-ghost desk-del" onclick="deleteDeskTask()">${icon("trash", "ic ic-sm")}Удалить</button>`);
  actions.push(`<span class="desk-gap"></span>`);
  if (can.edit) actions.push(`<button type="button" class="btn btn-ghost" onclick="editDeskTask()">${icon("pencil", "ic ic-sm")}Изменить</button>`);
  if (can.reopen) actions.push(`<button type="button" class="btn btn-ghost" onclick="reopenDeskTask()">${icon("undo", "ic ic-sm")}Вернуть в работу</button>`);
  if (can.finish) actions.push(`<button type="button" class="btn" onclick="finishDeskTask()">${icon("check", "ic ic-sm")}Выполнено</button>`);
  if (!can.finish) actions.push(`<button type="button" class="btn btn-ghost" onclick="closeModal('modalDeskView')">Закрыть</button>`);
  $("deskViewActions").innerHTML = actions.join("");
}

/** Куда ведёт «Открыть в журнале»: класс задачи, если человек ведёт уроки в его школе. */
function deskJournalTarget(task) {
  const cls = task.class_id ? classById(task.class_id) : null;
  if (!cls || !teachesHere(cls.school_id)) return null;
  return cls;
}

function openDeskJournal() {
  const task = deskView?.task;
  const cls = task && deskJournalTarget(task);
  if (!cls) return;
  closeModal("modalDeskView");
  if (activeSchool !== cls.school_id) useSchool(cls.school_id);
  openJournalAt(localToday(), [cls.id]);
  if (task.student_id && studentById(task.student_id)) openPanel(task.student_id);
}

async function sendDeskComment() {
  const body = $("deskComment").value.trim();
  if (!body) return $("deskComment").focus();
  try {
    const data = await api(`/api/desk/tasks/${deskView.task.id}/comments`, { method: "POST", json: { body } });
    deskView.comments = data.comments;
    $("deskComment").value = "";
    renderDeskView();
    deskChanged();
  } catch (error) {
    toast(error.message, "error");
  }
}

async function finishDeskTask() {
  const comment = $("deskComment").value.trim();
  try {
    await api(`/api/desk/tasks/${deskView.task.id}/done`, { method: "POST", json: { comment } });
    $("deskComment").value = "";
    closeModal("modalDeskView");
    toast("Задача выполнена", "success", "check");
    deskChanged();
  } catch (error) {
    toast(error.message, "error");
  }
}

async function reopenDeskTask() {
  try {
    await api(`/api/desk/tasks/${deskView.task.id}/reopen`, { method: "POST" });
    await openDeskTask(deskView.task.id);
    toast("Снова в работе", "success", "undo");
    deskChanged();
  } catch (error) {
    toast(error.message, "error");
  }
}

/** Руководство отвечает на просьбу: состояние (или только ответ — status null). */
async function answerDeskRequest(status) {
  const reply = $("deskReply").value.trim();
  if (status === "declined" && !reply) {
    toast("Напишите, почему просьба отклонена", "error");
    return $("deskReply").focus();
  }
  const json = { reply };
  if (status) json.status = status;
  try {
    await api(`/api/desk/tasks/${deskView.task.id}`, { method: "PATCH", json });
    await openDeskTask(deskView.task.id);
    toast(status ? `Просьба: ${DESK_STATUS[status]}` : "Ответ сохранён", "success", "check");
    deskChanged();
  } catch (error) {
    toast(error.message, "error");
  }
}

function deleteDeskTask() {
  const task = deskView.task;
  confirmAction(task.kind === "task" ? "Удалить задачу?" : "Удалить просьбу?",
    `${escapeHtml(quoted(task.title))} исчезнет вместе с комментариями.`,
    async () => {
      await api(`/api/desk/tasks/${task.id}`, { method: "DELETE" });
      closeModal("modalDeskView");
      toast("Удалено", "success", "trash");
      deskChanged();
    }, "Удалить");
}

/* ── Окна «Новая задача» и «Просьба» ────────────────────────── */

/** Школа → класс → ученик (необязательно): списки зависят друг от друга. prefix — "deskTask" или "deskReq". */
function fillDeskLinks(prefix, { school_id = null, class_id = null, student_id = null } = {}) {
  const school = $(`${prefix}School`), cls = $(`${prefix}Class`), student = $(`${prefix}Student`);
  school.innerHTML = `<option value="">Не указана</option>` + state.schools
    .map((s) => `<option value="${s.id}" ${s.id === school_id ? "selected" : ""}>${escapeHtml(s.name)}</option>`).join("");
  const classes = school_id ? sortedClasses(school_id) : [];
  cls.innerHTML = `<option value="">${school_id ? "Не указан" : "Сначала школа"}</option>` + classes
    .map((c) => `<option value="${c.id}" ${c.id === class_id ? "selected" : ""}>${escapeHtml(c.name)}</option>`).join("");
  cls.disabled = !school_id;
  const students = class_id ? classStudents(class_id) : [];
  student.innerHTML = `<option value="">${class_id ? "Не указан" : "Сначала класс"}</option>` + students
    .map((s) => `<option value="${s.id}" ${s.id === student_id ? "selected" : ""}>${escapeHtml(s.name)}</option>`).join("");
  student.disabled = !class_id;
}

function deskLinksValue(prefix) {
  const num = (id) => ($(id).value ? Number($(id).value) : null);
  return { school_id: num(`${prefix}School`), class_id: num(`${prefix}Class`), student_id: num(`${prefix}Student`) };
}

/** Сменили школу или класс — нижние списки заново. */
function onDeskLinks(prefix, level) {
  const value = deskLinksValue(prefix);
  if (level === "school") { value.class_id = null; value.student_id = null; }
  if (level === "class") value.student_id = null;
  fillDeskLinks(prefix, value);
}

/** Окно задачи: новая (несколько исполнителей) или правка (один исполнитель). */
function openDeskNew() {
  if (!isAdmin()) return openDeskRequest();
  deskEditId = null;
  deskPicked = new Set();
  $("deskTaskTitle").textContent = "Новая задача";
  $("deskTaskSave").textContent = "Поставить задачу";
  $("deskTaskName").value = "";
  $("deskTaskBody").value = "";
  $("deskPickQuery").value = "";
  $("deskDueDate").value = "";
  $("deskDueTime").value = "";
  fillDeskLinks("deskTask");
  renderDeskPick();
  openModal("modalDeskTask");
}

function editDeskTask() {
  const task = deskView.task;
  deskEditId = task.id;
  deskPicked = new Set(task.assignee_id ? [task.assignee_id] : []);
  $("deskTaskTitle").textContent = "Изменить задачу";
  $("deskTaskSave").textContent = "Сохранить";
  $("deskTaskName").value = task.title;
  $("deskTaskBody").value = task.body || "";
  $("deskPickQuery").value = "";
  const [day = "", time = ""] = (task.due || "").split("T");
  $("deskDueDate").value = day;
  $("deskDueTime").value = time === "23:59" ? "" : time;
  fillDeskLinks("deskTask", task);
  renderDeskPick();
  closeModal("modalDeskView");
  openModal("modalDeskTask");
}

/** Исполнители: поиск по имени; в новой задаче — несколько, в правке — один. */
function renderDeskPick() {
  const needle = $("deskPickQuery").value.trim().toLowerCase();
  const single = deskEditId !== null;
  const people = deskTeachers(state.users);
  const shown = people.filter((u) => !needle || String(u.name).toLowerCase().includes(needle) || deskPicked.has(u.id));
  $("deskPickList").innerHTML = shown.length
    ? shown.map((u) => {
        const schools = Object.entries(u.posts || {}).filter(([, p]) => (p || []).includes("teacher"))
          .map(([id]) => schoolById(Number(id))?.name).filter(Boolean).join(", ");
        return `<label class="check desk-pick">
          <input type="${single ? "radio" : "checkbox"}" name="deskPick" value="${u.id}" ${deskPicked.has(u.id) ? "checked" : ""}
            onchange="toggleDeskPick(${u.id}, this.checked)">
          <span class="desk-pick-name"><b>${escapeHtml(u.name)}</b>${schools ? `<small>${escapeHtml(schools)}</small>` : ""}</span>
        </label>`;
      }).join("")
    : `<p class="field-hint">${people.length ? "Никого не нашли" : "Учителей пока нет — добавьте их в «Сотрудниках»"}</p>`;
  const n = deskPicked.size;
  $("deskPickHint").textContent = single ? "Исполнитель — один. Чтобы поручить ещё кому-то, поставьте новую задачу."
    : n > 1 ? `Выбрано: ${n} — каждому своя задача` : "Можно выбрать нескольких — каждому своя задача";
}

function toggleDeskPick(id, on) {
  if (deskEditId !== null) deskPicked = new Set();
  if (on) deskPicked.add(id); else deskPicked.delete(id);
  renderDeskPick();
}

/** Срок из полей формы: «ГГГГ-ММ-ДДTЧЧ:ММ», только дата — до конца дня, пусто — без срока. */
function deskDueValue(day, time) {
  if (!day) return null;
  return time ? `${day}T${time}` : day;
}

async function saveDeskTask() {
  const title = $("deskTaskName").value.trim();
  if (!title) { toast("Напишите, что нужно сделать", "error"); return $("deskTaskName").focus(); }
  if (!deskPicked.size) { toast("Выберите исполнителя", "error"); return $("deskPickQuery").focus(); }
  if ($("deskDueTime").value && !$("deskDueDate").value) { toast("Укажите день срока", "error"); return $("deskDueDate").focus(); }
  const json = { title, body: $("deskTaskBody").value.trim(), ...deskLinksValue("deskTask"),
                 due: deskDueValue($("deskDueDate").value, $("deskDueTime").value) };
  const button = $("deskTaskSave");
  button.disabled = true;
  try {
    if (deskEditId === null) {
      const data = await api("/api/desk/tasks", { method: "POST", json: { ...json, assignee_ids: [...deskPicked] } });
      const n = data.tasks.length;
      toast(n > 1 ? `Поставлено задач: ${n}` : "Задача поставлена", "success", "check");
    } else {
      await api(`/api/desk/tasks/${deskEditId}`, { method: "PATCH", json: { ...json, assignee_id: [...deskPicked][0] } });
      toast("Задача сохранена", "success", "check");
    }
    closeModal("modalDeskTask");
    if (deskEditId === null && (deskKind !== "task" || deskState !== "open")) { deskKind = "task"; deskState = "open"; deskBox = "all"; }
    deskChanged();
  } catch (error) {
    toast(error.message, "error");
  } finally {
    button.disabled = false;
  }
}

function openDeskRequest() {
  if (isAdmin()) return openDeskNew();
  $("deskReqName").value = "";
  $("deskReqBody").value = "";
  const school = schoolById(activeSchool) ? activeSchool : null;
  fillDeskLinks("deskReq", { school_id: school });
  openModal("modalDeskRequest");
}

async function saveDeskRequest() {
  const title = $("deskReqName").value.trim();
  if (!title) { toast("Напишите, о чём просите", "error"); return $("deskReqName").focus(); }
  const button = $("deskReqSave");
  button.disabled = true;
  try {
    await api("/api/desk/requests", { method: "POST", json: { title, body: $("deskReqBody").value.trim(), ...deskLinksValue("deskReq") } });
    closeModal("modalDeskRequest");
    toast("Просьба отправлена руководству центра", "success", "send");
    deskKind = "request"; deskState = "open"; deskBox = "all";
    deskChanged();
  } catch (error) {
    toast(error.message, "error");
  } finally {
    button.disabled = false;
  }
}
