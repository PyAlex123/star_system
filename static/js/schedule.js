/* Расписание занятий в панели: таблица «дни недели × уроки школы», окошко ячейки,
   окно «Время уроков», занятия в другое время и полоска «сегодня по расписанию»
   в журнале. Подключается после teacher.js и пользуется его state, activeSchool,
   api(), openModal() и т. п. Менять расписание могут учитель и администратор;
   администрация школы только смотрит (сервер проверяет сам).

   Занятие стоит в ячейке таблицы, если его время совпало с уроком школы:
   entry.lesson — номер урока (с 1), иначе null — «в другое время».
   В ячейке один урок; объединённые классы — несколько занятий в одной ячейке
   (по одному на класс) с общими учителем и кабинетом, урок вдвоём — по занятию на учителя.
   У школы может быть второе время уроков (school.bells2, например «Детский сад»): номера его
   уроков — 101, 102, …; строки таблицы обоих наборов идут вместе, по времени. */

const WEEKDAYS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
const WEEKDAYS_FULL = ["понедельник", "вторник", "среда", "четверг", "пятница", "суббота", "воскресенье"];
const MAX_BELLS = 12;
const BELLS2_FROM = 100;      // номера уроков второго времени школы (school.bells2): 101, 102, …

let scheduleClass = null;     // фильтр на вкладке «Расписание»: null — все классы
let scheduleTag = null;       // фильтр по метке урока: null — все
let scheduleTarget = null;    // занятие в окне правки; null — новое
let scheduleDays = new Set();
let scheduleTeacherPicks = new Set();   // учителя нового занятия в другое время (по умолчанию — учителя школы)
let scheduleTagPick = null;             // метка урока в окне занятия
let cellPick = null;          // открытая ячейка: { school, weekday, lesson, date, combine, draft }
                              // date — день открытой недели, combine — выбор нескольких классов,
                              // draft — отмеченные id
let bellsDraft = [];          // время уроков в окне «Время уроков»
let bells2Draft = { on: false, name: "", bells: [] };   // второе время уроков в том же окне
let scheduleWeek = 0;         // 0 — эта неделя, −1 — прошлая, 1 — следующая
let scheduleView = "table";   // "table" — таблица уроков, "plan" — план занятий (plans.js), адрес #schedule/plan;
                              // во «Всех школах»: "mine" — моя неделя, "teachers" — учителя (#schedule/teachers)
let scheduleTeacher = null;   // «Учителя»: открытая неделя учителя (id) или null — все учителя
let scheduleSplit = false;    // окно занятия в режиме «новое время с даты»

/** День недели ISO-даты: 1 — понедельник … 7 — воскресенье. */
function isoWeekday(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return ((new Date(y, m - 1, d).getDay() + 6) % 7) + 1;
}

function isoDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Даты недели: понедельник … воскресенье. offset — сколько недель от текущей. */
function thisWeekDates(offset = 0) {
  const now = new Date();
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7) + offset * 7);
  return Array.from({ length: 7 }, (_, i) => isoDate(new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i)));
}

const MONTHS_GEN = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа",
                    "сентября", "октября", "ноября", "декабря"];

/** «23–29 ноября» или «30 ноября – 6 декабря». */
function weekRangeLabel(dates) {
  const [, m1, d1] = dates[0].split("-").map(Number);
  const [, m2, d2] = dates[6].split("-").map(Number);
  return m1 === m2 ? `${d1}–${d2} ${MONTHS_GEN[m2 - 1]}` : `${d1} ${MONTHS_GEN[m1 - 1]} – ${d2} ${MONTHS_GEN[m2 - 1]}`;
}

function shiftScheduleWeek(step) {
  scheduleWeek = step === 0 ? 0 : scheduleWeek + step;
  closeCellPop();
  renderSchedule();
}

/* ── Время уроков: чистые функции (проверяются через Node) ───── */

function clockMinutes(text) {
  const [h, m] = String(text).split(":").map(Number);
  return h * 60 + m;
}

function clockText(minutes) {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

/** Уроки по порядку: первый в first, каждый length минут, перемены pause минут.
 *  За полночь не уходим — лишние уроки отбрасываются. */
function makeBells(first, length, pause, count) {
  const bells = [];
  let start = clockMinutes(first);
  for (let i = 0; i < count; i++) {
    const end = start + length;
    if (end > 24 * 60 - 1) break;
    bells.push({ start: clockText(start), end: clockText(end) });
    start = end + pause;
  }
  return bells;
}

/** Что не так со временем уроков — текст ошибки или "" . */
function bellsError(bells) {
  if (!bells.length) return "Нужен хотя бы один урок";
  for (let i = 0; i < bells.length; i++) {
    const { start, end } = bells[i];
    const n = i + 1;
    if (!start || !end) return `Заполните время ${n}-го урока`;
    if (end <= start) return `${n}-й урок должен заканчиваться позже, чем начинается`;
    if (i > 0 && start < bells[i - 1].end) return `${n}-й урок начинается раньше, чем закончится ${n - 1}-й`;
  }
  return "";
}

/** Короткое имя объединённых классов: «7-А», «8-АБВ», «7-АВ + 9-Б».
 *  Классы вида «число-буква» одной параллели сливаются, остальные — как есть. */
function combinedName(names) {
  const parts = [];
  const grades = new Map();
  for (const name of names) {
    const m = /^(\d{1,2})\s*-?\s*([А-ЯЁA-Z])$/i.exec(String(name).trim());
    if (!m) { parts.push(name); continue; }
    if (!grades.has(m[1])) {
      grades.set(m[1], []);
      parts.push(grades.get(m[1]));
    }
    grades.get(m[1]).push(m[2]);
    grades.get(m[1]).grade = m[1];
  }
  return parts.map((p) => (typeof p === "string" ? p : `${p.grade}-${p.join("")}`)).join(" + ");
}

/** Сколько дней показать: учебные дни школы, но не меньше дня, на котором уже есть занятия. */
function visibleDays(days, entries) {
  return Math.max(days || 5, ...entries.map((e) => e.weekday));
}

/* ── Данные школы ─────────────────────────────────────────── */

/** Занятия школы (по умолчанию — выбранной; во «Всех школах» выбранной нет — пусто). */
function schoolSchedule(schoolId = activeSchool) {
  const ids = new Set(sortedClasses(schoolId).map((c) => c.id));
  return (state.schedule || []).filter((e) => ids.has(e.class_id))
    .sort((a, b) => a.weekday - b.weekday || a.start.localeCompare(b.start));
}

/** Занятия открытой в таблице недели: каждое — если действует в свой день этой недели. */
function weekSchedule(dates = thisWeekDates(scheduleWeek)) {
  return schoolSchedule().filter((e) => entryShownOn(e, dates[e.weekday - 1]));
}

/** Строки таблицы: уроки основного и второго времени по началу (при равном — основное первым).
 *  { lesson — номер в занятиях, n — номер в своём наборе, start, end, set — название второго времени или "" }. */
function bellRows(school) {
  const main = (school?.bells || []).map((b, i) => ({ lesson: i + 1, n: i + 1, start: b.start, end: b.end, set: "" }));
  const name = school?.bells2?.name || "";
  const second = (school?.bells2?.bells || []).map((b, i) => ({ lesson: BELLS2_FROM + i + 1, n: i + 1, start: b.start, end: b.end, set: name }));
  return [...main, ...second].sort((a, b) => clockMinutes(a.start) - clockMinutes(b.start) || (a.set ? 1 : 0) - (b.set ? 1 : 0));
}

/* ── Метки уроков: «Инф гос», «Инф кружок», «Робототехника» (state.lesson_tags) ── */

const LESSON_TAGS_DEFAULT = [{ id: "t1", name: "Инф гос", short: "Гос" },
                             { id: "t2", name: "Инф кружок", short: "Кружок" },
                             { id: "t3", name: "Робототехника", short: "Робо" }];

function lessonTags() {
  return typeof state !== "undefined" && state.lesson_tags?.length ? state.lesson_tags : LESSON_TAGS_DEFAULT;
}

function tagById(id) { return lessonTags().find((t) => t.id === id) || null; }

/** Чип метки: цветная точка и подпись (short в клетке, полное имя — в подсказке). */
function tagChip(id, { full = false } = {}) {
  const tag = tagById(id);
  if (!tag) return "";
  return `<span class="tag-chip" data-tag="${tag.id}" title="${escapeHtml(tag.name)}"><i class="tag-dot" aria-hidden="true"></i>${escapeHtml(full ? tag.name : tag.short)}</span>`;
}

/** Метка нового урока класса — самая частая среди его занятий (как на сервере). */
function classDefaultTag(classId) {
  const counts = new Map();
  const today = isoDate(new Date());
  for (const e of (typeof state !== "undefined" && state.schedule) || []) {
    if (e.class_id !== classId || !e.tag || (e.valid_to && e.valid_to < today)) continue;
    counts.set(e.tag, (counts.get(e.tag) || 0) + 1);
  }
  let best = null;
  for (const [tag, n] of counts) if (best === null || n > counts.get(best)) best = tag;
  return best;
}

/** Урок школы по номеру из любого набора. */
function bellOf(school, lesson) {
  return bellRows(school).find((row) => row.lesson === lesson) || null;
}

/** «2-й урок» или «2-й урок · Детский сад» — у второго времени уроков. */
function lessonLabel(school, lesson) {
  if (!lesson) return "";
  if (lesson <= BELLS2_FROM) return `${lesson}-й урок`;
  return `${lesson - BELLS2_FROM}-й урок · ${school?.bells2?.name || "второе время"}`;
}

/** Занятия ячейки — классы урока в порядке списка классов. */
function cellEntries(weekday, lesson, all = weekSchedule()) {
  const order = new Map(scopeClasses().map((c, i) => [c.id, i]));
  return all.filter((e) => e.weekday === weekday && e.lesson === lesson)
    .sort((a, b) => (order.get(a.class_id) ?? 0) - (order.get(b.class_id) ?? 0));
}

/** Занятия по одному на класс: урок вдвоём — по занятию на учителя, а класс в нём один. */
function uniqueClasses(entries) {
  const seen = new Set();
  return entries.filter((e) => !seen.has(e.class_id) && seen.add(e.class_id));
}

function entriesName(entries) {
  return combinedName(uniqueClasses(entries).map((e) => classById(e.class_id)?.name || ""));
}

/** Кабинет урока: свой у занятия, иначе — кабинет класса (у объединённых — первый указанный).
 *  В базу занятия кабинет класса не копируется. */
function lessonRoom(entries) {
  return entries.find((e) => e.room)?.room
    || entries.map((e) => classById(e.class_id)?.room).find(Boolean) || "";
}

function lessonHeld(classId, day) {
  return (state.lessons || []).some((l) => l.class_id === classId && l.date === day);
}

/** Проведено ли занятие в эту дату; «не отмечен» — только за прошедшие дни, когда занятие
 *  уже было в расписании (добавленное в среду не «пропущено» в понедельник). */
function entryState(entry, date, today) {
  const done = date <= today && lessonHeld(entry.class_id, date);
  // «Не отмечен» — нет записи урока; в школе без наград урок отмечается посещаемостью
  const missed = !done && date < today && date >= String(entry.created_at || "").slice(0, 10);
  return { done, missed };
}

/* ── Кто изменил ──────────────────────────────────────────── */

/** Расписание меняют все сотрудники школы: учитель, администратор, администрация школы. */
function scheduleEditable() { return Boolean(state.me); }

const AUTHOR_ROLES = { superadmin: "администратор", teacher: "учитель", school_admin: "администрация школы" };

/** «26.11, 14:05» — по часам этого компьютера (на сервере время с часовым поясом). */
function changedAt(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const today = new Date();
  const time = d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  if (d.toDateString() === today.toDateString()) return `сегодня, ${time}`;
  return `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}, ${time}`;
}

/** «Изменил: Каримова (администрация школы), сегодня, 14:05» — у занятия, если его меняли. */
function entryAuthor(entry) {
  if (!entry?.updated_by_name) return "";
  const role = AUTHOR_ROLES[entry.updated_by_role] || "";
  return `Изменено: ${entry.updated_by_name}${role ? ` (${role})` : ""}, ${changedAt(entry.updated_at)}`;
}

function openScheduleLog() {
  const school = schoolById(activeSchool);
  const rows = (state.schedule_log || []).filter((r) => r.school_id === activeSchool);
  $("schedLogSub").textContent = `${school?.name || ""} · последние изменения, новые сверху. Кто, когда и что было → что стало.`;
  $("schedLogList").innerHTML = rows.length ? rows.map((r) => `
    <div class="sched-log-row">
      <span class="sl-when">${escapeHtml(changedAt(r.at))}</span>
      <span class="sl-text">${escapeHtml(r.text)}</span>
      <span class="sl-who">${escapeHtml(r.user_name)}${AUTHOR_ROLES[r.role] ? ` · ${AUTHOR_ROLES[r.role]}` : ""}</span>
    </div>`).join("")
    : `<p class="muted">Изменений пока нет. Здесь появится каждая правка: кто поставил, заменил или убрал урок.</p>`;
  openModal("modalScheduleLog");
}

/* ── Полоска в журнале ────────────────────────────────────── */

function renderTodayStrip() {
  const host = $("todayStrip");
  if (!host) return;
  const day = lessonDay();
  const entries = schoolSchedule().filter((e) => e.weekday === isoWeekday(day) && entryShownOn(e, day));
  host.hidden = !entries.length || !canEdit();
  if (host.hidden) return;
  const joint = typeof jointClasses !== "undefined" ? jointClasses : null;
  host.innerHTML = `<span class="caps">По расписанию на ${escapeHtml(dotted(day))}</span>` + todayLessons(entries).map((group) => {
    const ids = group.map((e) => e.class_id);
    const done = ids.every((id) => lessonHeld(id, day));
    const room = lessonRoom(group);
    const together = ids.length > 1;
    const inClass = typeof journalView === "undefined" || journalView === "class";
    const on = inClass && (together ? joint?.join() === ids.join() : !joint && ids[0] === activeClass);
    const names = group.map((e) => classById(e.class_id)?.name || "").join(", ");
    return `<button class="ts-chip ${on ? "on" : ""} ${done ? "done" : ""}"
        onclick="${together ? `openJoint([${ids.join(",")}])` : `selectClass(${ids[0]})`}"
        title="${done ? "Урок проведён" : together ? `Открыть общий журнал: ${escapeHtml(names)}` : "Открыть журнал класса"}">
      <span class="ts-time">${escapeHtml(group[0].start)}</span>${together ? icon("users", "ic ic-xs") : ""}<b>${escapeHtml(entriesName(group))}</b>
      ${tagChip(group[0].tag)}
      ${room ? `<span class="ts-room">каб. ${escapeHtml(room)}</span>` : ""}
      ${done ? icon("check", "ic ic-xs") : ""}</button>`;
  }).join("");
}

/** Состояние плитки урока на дату date: done — проведён; past — время прошло, урок
 *  не отмечен; now — идёт сейчас; later — впереди. nowMinutes — минуты от полуночи. */
function lessonTileState(start, end, date, today, nowMinutes, held) {
  if (held) return "done";
  if (date < today) return "past";
  if (date > today) return "later";
  if (nowMinutes >= clockMinutes(end)) return "past";
  return nowMinutes >= clockMinutes(start) ? "now" : "later";
}

/** Занятия дня по урокам: объединённые классы одной клетки таблицы — вместе; урок вдвоём —
 *  один (по занятию на класс). */
function todayLessons(entries) {
  const groups = [];
  for (const e of entries) {
    const same = e.lesson ? groups.find((g) => g[0].lesson === e.lesson)
      : groups.find((g) => !g[0].lesson && g[0].class_id === e.class_id && g[0].start === e.start && g[0].end === e.end);
    if (same) same.push(e);
    else groups.push([e]);
  }
  return groups.map((g) => uniqueClasses(g.length > 1 && g[0].lesson ? cellEntries(g[0].weekday, g[0].lesson, g) : g));
}

/* ── Вкладка «Расписание» ─────────────────────────────────── */

/** Виды страницы: в школе — «Таблица · План занятий»; во «Всех школах» таблицы школы нет —
 *  «Моя неделя» (кто ведёт уроки), «Учителя» (администратор и руководство) и «План занятий».
 *  «Моя неделя» — всегда по всем моим школам: в школе она тоже есть, если у меня есть уроки. */
function scheduleViews() {
  const mine = (state.schedule || []).some((e) => e.user_id === state.me?.id);
  if (!allSchools()) return [["table", "Таблица"], ...(mine ? [["mine", "Моя неделя"]] : []), ["plan", "План занятий"]];
  const views = [];
  if (mine || (!isAdmin() && teachesHere(null))) views.push(["mine", "Моя неделя"]);
  // Администратору первой — неделя учителей (его дело — смотреть за всеми), руководству-учителю — своя
  if (isAdmin()) views.unshift(["teachers", "Учителя"]);
  else if (managesHere(null)) views.push(["teachers", "Учителя"]);
  views.push(["plan", "План занятий"]);
  return views;
}

/** Открытый вид: выбранный, если он есть в этом режиме, иначе первый (во «Всех школах» «Таблица»
 *  из адреса #schedule — это «Моя неделя» или «Учителя»). */
function currentScheduleView() {
  const views = scheduleViews().map(([key]) => key);
  return views.includes(scheduleView) ? scheduleView : views[0];
}

/** Переключатель видов вверху страницы «Расписание». */
function setScheduleView(view) {
  if (view === currentScheduleView()) return;
  scheduleView = view;
  scheduleTeacher = null;
  closeMenus();
  if (view === "plan" && plansData) plansData.at = 0;    // расписание могли поменять — пересчитать
  renderSchedule();
  setRoute();
}

/** «Моя неделя» из кабинета. */
function openMyWeek() {
  scheduleView = "mine";
  scheduleWeek = 0;
  switchPage("schedule");
}

function renderSchedule() {
  const grid = $("weekGrid");
  if (!grid) return;
  const page = $("page-schedule");
  const view = currentScheduleView();
  page.dataset.view = view;
  $("scheduleViews").innerHTML = scheduleViews().map(([key, name]) =>
    `<button type="button" role="radio" data-view="${key}" aria-checked="${key === view}" onclick="setScheduleView('${key}')">${name}</button>`).join("");
  if (view === "mine" || view === "teachers") {
    closeCellPop();
    renderWeekViews(view);
    return;
  }
  if (view === "plan") {
    $("scheduleHint").textContent = "Сколько уроков должно пройти у класса за период, хватает ли расписания и успеваем ли.";
    closeCellPop();
    renderPlans();
    return;
  }
  const classes = sortedClasses(activeSchool);
  if (scheduleClass && !classes.some((c) => c.id === scheduleClass)) scheduleClass = null;
  if (cellPick && cellPick.school !== activeSchool) cellPick = null;
  $("scheduleClasses").innerHTML = [`<button role="tab" aria-selected="${scheduleClass === null}" onclick="pickScheduleClass(null)">Все</button>`]
    .concat(classes.map((c) => `<button role="tab" aria-selected="${c.id === scheduleClass}" onclick="pickScheduleClass(${c.id})">${escapeHtml(c.name)}</button>`))
    .join("");
  $("scheduleClasses").hidden = classes.length < 2;
  $("scheduleTags").innerHTML = [`<button type="button" role="radio" aria-checked="${scheduleTag === null}" onclick="pickScheduleTag(null)">Все</button>`]
    .concat(lessonTags().map((t) => `<button type="button" role="radio" aria-checked="${scheduleTag === t.id}" data-tag="${t.id}"
        title="${escapeHtml(t.name)}" onclick="pickScheduleTag('${t.id}')"><i class="tag-dot" aria-hidden="true"></i>${escapeHtml(t.short)}</button>`))
    .join("");
  $("scheduleHint").textContent = scheduleEditable()
    ? "Нажмите на клетку, чтобы поставить класс на урок. Журнал подсказывает, какие уроки сегодня, а ученик видит свой следующий урок."
    : "Уроки школы по дням недели.";

  if (!activeSchool) {
    grid.innerHTML = `<div class="empty">${icon("school", "ic ic-xl")}<b>Школ пока нет</b></div>`;
    $("schedExtra").hidden = true;
    closeCellPop();
    return;
  }
  const dates = thisWeekDates(scheduleWeek);
  const all = weekSchedule(dates);
  const school = schoolById(activeSchool);
  const days = visibleDays(school?.days, all);
  const today = isoDate(new Date());
  const range = weekRangeLabel(dates);
  $("weekLabel").textContent = scheduleWeek === 0 ? `Эта неделя · ${range}` : range;
  $("weekLabel").setAttribute("aria-current", String(scheduleWeek === 0));
  grid.style.setProperty("--days", days);

  const head = `<div class="sg-row sg-head" role="row">
      <div class="sg-corner" role="columnheader"><span class="caps">Урок</span></div>
      ${Array.from({ length: days }, (_, i) => {
        const [, m, d] = dates[i].split("-");
        return `<div class="sg-day ${dates[i] === today ? "today" : ""}" role="columnheader" aria-label="${WEEKDAYS_FULL[i]}">
          <b>${WEEKDAYS[i]}</b><span>${d}.${m}</span></div>`;
      }).join("")}
    </div>`;
  // Уроки второго времени (детский сад) — своими строками между обычными, по времени
  const rows = bellRows(school).map((row) => `<div class="sg-row ${row.set ? "sg-second" : ""}" role="row">
      <div class="sg-num" role="rowheader" ${row.set ? `aria-label="${escapeHtml(lessonLabel(school, row.lesson))}, ${escapeHtml(row.start)}–${escapeHtml(row.end)}"` : ""}>
        <b>${row.n}</b><span>${escapeHtml(row.start)}<span class="sg-end">–${escapeHtml(row.end)}</span></span>
        ${row.set ? `<span class="sg-set" title="${escapeHtml(row.set)}">${escapeHtml(row.set)}</span>` : ""}</div>
      ${Array.from({ length: days }, (_, d) => scheduleCell(d + 1, row.lesson, all, dates[d], today)).join("")}
    </div>`).join("");
  grid.innerHTML = head + rows;

  // Урок вдвоём — одна карточка (учителя через запятую)
  const seenLesson = new Set();
  const extra = all.filter((e) => !e.lesson && (scheduleClass === null || e.class_id === scheduleClass))
    .filter((e) => {
      const key = [e.class_id, e.weekday, e.start, e.end, e.valid_from || "", e.valid_to || ""].join("|");
      return !seenLesson.has(key) && seenLesson.add(key);
    });
  $("schedExtra").hidden = !extra.length && !scheduleEditable();
  $("extraList").innerHTML = extra.length
    ? extra.map((e) => scheduleCard(e, dates[e.weekday - 1], today)).join("")
    : `<p class="sched-extra-empty">Если занятие не совпадает со временем уроков школы, добавьте его здесь.</p>`;

  if (cellPick) renderCellPop();
}

function scheduleCell(weekday, lesson, all, date, today) {
  const entries = cellEntries(weekday, lesson, all);
  const where = `${WEEKDAYS_FULL[weekday - 1]}, ${lessonLabel(schoolById(activeSchool), lesson)}`;
  const open = cellPick?.weekday === weekday && cellPick?.lesson === lesson;
  const tag = entries[0]?.tag || null;
  const dim = (scheduleClass !== null && !entries.some((e) => e.class_id === scheduleClass))
    || (scheduleTag !== null && tag !== scheduleTag);
  let inner;
  let label;
  if (entries.length) {
    const name = entriesName(entries);
    const classes = uniqueClasses(entries);
    const full = classes.map((e) => classById(e.class_id)?.name || "").join(", ");
    // Объединённый урок проведён, когда отмечены все его классы
    const states = classes.map((e) => entryState(e, date, today));
    const done = states.every((s) => s.done);
    const missed = !done && states.some((s) => s.missed);
    const room = entries.find((e) => e.room)?.room || "";
    const teachers = [...new Set(entries.map((e) => staffName(e.user_id)).filter(Boolean))].join(", ");
    const meta = [room ? `каб. ${escapeHtml(room)}` : "", escapeHtml(teachers)].filter(Boolean).join(" · ");
    const bounds = entries.map((e) => entryBoundsLabel(e, today)).find(Boolean) || "";
    inner = `<span class="sg-fill ${done ? "done" : ""}">
      <b class="sg-class ${classes.length > 1 ? "joint" : ""}" title="${escapeHtml(full)}">${escapeHtml(name)}</b>
      ${tagChip(tag)}
      ${meta ? `<span class="sg-meta">${meta}</span>` : ""}
      ${bounds ? `<span class="sg-valid">${escapeHtml(bounds)}</span>` : ""}
      ${done ? `<span class="sg-state ok">${icon("check", "ic ic-xs")}проведён</span>`
        : missed ? `<span class="sg-state">не отмечен</span>` : ""}</span>`;
    const tagName = tagById(tag)?.name || "";
    label = `${where}: ${classes.length > 1 ? "вместе " : ""}${full}${tagName ? `, ${tagName}` : ""}${teachers ? `, ${teachers}` : ""}${bounds ? `, ${bounds}` : ""}${done ? ", проведён" : ""}`;
  } else {
    inner = scheduleEditable() ? `<span class="sg-add">${icon("plus", "ic ic-sm")}</span>` : "";
    label = `${where}: свободно`;
  }
  const cls = `sg-cell ${dim ? "dim" : ""}`;
  const body = scheduleEditable()
    ? `<button type="button" class="${cls}" data-cell="${weekday}-${lesson}" aria-label="${escapeHtml(label)}"
         aria-haspopup="dialog" aria-expanded="${open}" onclick="openCell(event, ${weekday}, ${lesson})">${inner}</button>`
    : `<div class="${cls}" aria-label="${escapeHtml(label)}">${inner}</div>`;
  return `<div class="sg-slot ${date === today ? "today" : ""}" role="cell">${body}</div>`;
}

function scheduleCard(entry, date, today) {
  const cls = classById(entry.class_id);
  const { done, missed } = entryState(entry, date, today);
  const teacher = lessonTeachers(entry).map((id) => staffName(id)).filter(Boolean).join(", ");
  const tag = done ? `<span class="sch-state ok">${icon("check", "ic ic-xs")}проведён</span>`
    : missed ? `<span class="sch-state">не отмечен</span>` : "";
  const bounds = entryBoundsLabel(entry, today);
  const inner = `
    <span class="sch-time">${WEEKDAYS[entry.weekday - 1]} · ${escapeHtml(entry.start)}–${escapeHtml(entry.end)}${bounds ? `<span class="sch-valid">${escapeHtml(bounds)}</span>` : ""}</span>
    <span class="sch-class">${escapeHtml(cls?.name || "")}${tagChip(entry.tag, { full: true })}</span>
    <span class="sch-meta">${entry.room ? `каб. ${escapeHtml(entry.room)}` : ""}${entry.room && teacher ? " · " : ""}${escapeHtml(teacher)}</span>
    ${tag}`;
  return scheduleEditable()
    ? `<button class="sch-card ${done ? "done" : ""}" onclick="openScheduleEntry(${entry.id})" title="Изменить занятие">${inner}</button>`
    : `<div class="sch-card ${done ? "done" : ""}">${inner}</div>`;
}

function pickScheduleClass(id) {
  scheduleClass = id;
  renderSchedule();
}

function pickScheduleTag(id) {
  scheduleTag = id;
  renderSchedule();
}

/* ── «Все школы»: одно расписание учителя ─────────────────── */

/** Сколько колонок дней: Пн–Пт, суббота — если учатся в субботу или есть уроки; воскресенье — если есть уроки. */
function weekDayCount(weeks, schools = scopeSchools()) {
  const used = new Set(weeks.flatMap((week) => week.map((d) => d.weekday)));
  if (used.has(7)) return 7;
  return used.has(6) || schools.some((s) => (s.days || 5) >= 6) ? 6 : 5;
}

/** Урок в колонке дня: время, классы, школа и кабинет, метка; учителю школы урока — открыть журнал
 *  (сегодня и раньше). withSchool — подписать школу (у кого школ несколько). */
function weekLessonHtml(lesson, date, today, { withSchool = true, open = true } = {}) {
  const school = schoolById(lesson.school_id);
  const number = lesson.lesson ? lessonLabel(school, lesson.lesson) : "";
  const meta = [withSchool ? lesson.school : "", number, lesson.room ? `каб. ${lesson.room}` : ""].filter(Boolean);
  const inner = `<span class="sw-time">${escapeHtml(lesson.start)}–${escapeHtml(lesson.end)}</span>
    <b class="sw-class">${escapeHtml(combinedName(lesson.classes))}</b>
    ${meta.length ? `<span class="sw-meta">${escapeHtml(meta.join(" · "))}</span>` : ""}
    ${lesson.tag ? tagChip(lesson.tag) : ""}`;
  return open && date <= today && teachesHere(lesson.school_id)
    ? `<button type="button" class="sw-lesson" onclick="openJournalAt('${date}', [${lesson.class_ids.join(",")}])"
        title="Открыть журнал">${inner}</button>`
    : `<div class="sw-lesson">${inner}</div>`;
}

/** Неделя колонками (staffWeek): дни слева направо, уроки по времени, сегодня выделено, внизу — сколько уроков. */
function weekColumnsHtml(week, dates, today, { empty = "", withSchool = true, open = true, schools = scopeSchools() } = {}) {
  const total = week.reduce((sum, d) => sum + d.lessons.length, 0);
  if (!total) return `<p class="me-empty">${escapeHtml(empty || "На этой неделе уроков по расписанию нет.")}</p>`;
  const byDay = new Map(week.map((d) => [d.weekday, d]));
  const count = weekDayCount([week], schools);
  const columns = Array.from({ length: count }, (_, i) => {
    const date = dates[i];
    const day = byDay.get(i + 1);
    const [, m, d] = date.split("-");
    return `<section class="sw-day ${date === today ? "today" : ""} ${day ? "" : "free"}" aria-label="${WEEKDAYS_FULL[i]}, ${d}.${m}">
      <h3 class="sw-head"><b>${WEEKDAYS[i]}</b><span>${d}.${m}</span>${date === today ? `<small>сегодня</small>` : ""}</h3>
      ${day ? day.lessons.map((l) => weekLessonHtml(l, date, today, { withSchool, open })).join("") : `<p class="sw-none">нет уроков</p>`}
    </section>`;
  }).join("");
  return `<div class="sw-grid" style="--days: ${count}">${columns}</div>
    <p class="sw-total">${total} ${plural(total, "урок", "урока", "уроков")} в неделю</p>`;
}

/** Учителя, у кого есть уроки в школах показа (по расписанию), — по имени. */
function scheduleTeacherIds() {
  const ids = new Set(scopeClasses().map((c) => c.id));
  const users = new Set((state.schedule || []).filter((e) => e.user_id && ids.has(e.class_id)).map((e) => e.user_id));
  return [...users].sort((a, b) => (staffName(a) || "").localeCompare(staffName(b) || "", "ru"));
}

function pickScheduleTeacher(id) {
  scheduleTeacher = id;
  renderSchedule();
  window.scrollTo(0, 0);
}

/** «Моя неделя» и «Учителя» на странице «Расписание» («Все школы»). */
function renderWeekViews(view) {
  const dates = thisWeekDates(scheduleWeek);
  const today = isoDate(new Date());
  const range = weekRangeLabel(dates);
  $("weekLabel").textContent = scheduleWeek === 0 ? `Эта неделя · ${range}` : range;
  $("weekLabel").setAttribute("aria-current", String(scheduleWeek === 0));
  const editable = isAdmin() || teachesHere(null) || managesHere(null);
  const change = editable ? " Чтобы изменить расписание, выберите школу в шапке." : "";
  const classes = scopeClasses();
  if (view === "mine") {
    // Моё расписание — по всем моим школам, даже если в шапке выбрана одна
    const multi = multiSchool();
    $("scheduleHint").textContent = multi ? `Ваши уроки во всех школах — одно расписание.${allSchools() ? change : ""}` : "Ваши уроки на неделе.";
    $("myWeek").innerHTML = weekColumnsHtml(staffWeek(state.schedule, state.me?.id, dates[0], state.classes, state.schools),
      dates, today, { empty: "На этой неделе у вас нет уроков по расписанию.", withSchool: multi, schools: state.schools });
    return;
  }
  const host = $("teachersWeekHost");
  if (scheduleTeacher && !scheduleTeacherIds().includes(scheduleTeacher)) scheduleTeacher = null;
  if (scheduleTeacher) {
    const user = staffById(scheduleTeacher);
    const week = staffWeek(state.schedule, scheduleTeacher, dates[0], classes, state.schools);
    $("scheduleHint").textContent = `Уроки учителя во всех школах — одно расписание.${change}`;
    host.innerHTML = `<div class="tw-person">
        <button class="btn btn-ghost btn-md j-back" onclick="pickScheduleTeacher(null)">${icon("arrow-left", "ic ic-sm")}<span>Все учителя</span></button>
        ${staffAvatar(user || { name: staffName(scheduleTeacher) })}
        <b class="tw-person-name">${escapeHtml(user?.name || staffName(scheduleTeacher) || "Сотрудник")}</b>
        ${isAdmin() && typeof openStaffPage === "function" && staffUser(scheduleTeacher)
          ? `<button class="btn btn-ghost btn-sm" onclick="openStaffPage(${scheduleTeacher})">${icon("users", "ic ic-sm")}Страница сотрудника</button>` : ""}
      </div>
      ${weekColumnsHtml(week, dates, today, { empty: "На этой неделе у учителя нет уроков по расписанию." })}`;
    return;
  }
  $("scheduleHint").textContent = `Уроки учителей во всех школах: у каждого — одна строка на неделю. Нажмите на имя — его неделя колонками.${change}`;
  const rows = teachersWeek(state.schedule, scheduleTeacherIds(), dates[0], classes, state.schools);
  if (!rows.length) {
    host.innerHTML = `<p class="me-empty">На этой неделе уроков по расписанию нет.</p>`;
    return;
  }
  const count = weekDayCount(rows.map((r) => r.days));
  const headDays = Array.from({ length: count }, (_, i) => {
    const [, m, d] = dates[i].split("-");
    return `<th scope="col" class="tw-d ${dates[i] === today ? "today" : ""}"><span>${WEEKDAYS[i]}</span><b>${d}.${m}</b></th>`;
  }).join("");
  const body = rows.map((row) => {
    const user = staffById(row.user_id);
    const name = user?.name || staffName(row.user_id) || "Сотрудник";
    const byDay = new Map(row.days.map((d) => [d.weekday, d]));
    const cells = Array.from({ length: count }, (_, i) => {
      const day = byDay.get(i + 1);
      return `<td class="${dates[i] === today ? "today" : ""}">${day ? day.lessons.map((l) => `
        <span class="tw-l"><b>${escapeHtml(l.start)}</b> ${escapeHtml(combinedName(l.classes))}<small>${escapeHtml(l.school)}</small></span>`).join("") : ""}</td>`;
    }).join("");
    return `<tr><th scope="row" class="tw-name">
        <button type="button" class="tw-who" onclick="pickScheduleTeacher(${row.user_id})" title="Неделя учителя колонками">
          ${staffAvatar(user || { name }, "sm")}<span><b>${escapeHtml(name)}</b><small>${row.lessons} ${plural(row.lessons, "урок", "урока", "уроков")}</small></span>
        </button></th>${cells}</tr>`;
  }).join("");
  host.innerHTML = `<div class="card tw-wrap"><table class="tw-table">
      <thead><tr><th scope="col" class="tw-name">Учитель</th>${headDays}</tr></thead>
      <tbody>${body}</tbody></table></div>`;
}

/* ── Названия меток (администратор) ───────────────────────── */

function openLessonTags() {
  $("lessonTagsList").innerHTML = lessonTags().map((t, i) => `
    <div class="tag-name-row" data-tag="${t.id}">
      <i class="tag-dot" aria-hidden="true"></i>
      <div class="field"><label for="tagName${i}">Название</label>
        <input type="text" id="tagName${i}" maxlength="30" value="${escapeHtml(t.name)}"></div>
      <div class="field"><label for="tagShort${i}">Коротко</label>
        <input type="text" id="tagShort${i}" maxlength="8" value="${escapeHtml(t.short)}"></div>
    </div>`).join("");
  openModal("modalLessonTags");
}

async function saveLessonTags() {
  const tags = lessonTags().map((t, i) => ({ id: t.id, name: $(`tagName${i}`).value.trim(), short: $(`tagShort${i}`).value.trim() }));
  if (tags.some((t) => !t.name || !t.short)) return toast("У каждой метки нужны название и короткая подпись", "error");
  try {
    await api("/api/schedule/tags", { method: "PUT", json: { tags } });
    closeModal("modalLessonTags");
    await loadState();
    toast("Названия меток сохранены", "success");
  } catch (error) {
    toast(error.message, "error");
  }
}

/* ── Окошко ячейки: класс и учитель ───────────────────────── */

function cellPopOpen() { return Boolean(cellPick); }

function openCell(event, weekday, lesson) {
  event?.stopPropagation();
  if (cellPick?.weekday === weekday && cellPick?.lesson === lesson) return closeCellPop();
  closeMenus();
  if (!sortedClasses(activeSchool).length) return toast("Сначала добавьте классы", "error");
  const entries = cellEntries(weekday, lesson);
  const ids = [...new Set(entries.map((e) => e.class_id))];
  const date = thisWeekDates(scheduleWeek)[weekday - 1];
  // tag: метка урока; undefined — у пустой клетки «как у класса» (подставит сервер)
  cellPick = { school: activeSchool, weekday, lesson, date, combine: ids.length > 1, draft: new Set(ids),
               teachers: new Set(cellTeacherIds(entries)), tag: entries.length ? entries[0].tag || null : undefined };
  document.querySelectorAll("#weekGrid .sg-cell[aria-expanded]").forEach((b) =>
    b.setAttribute("aria-expanded", String(b.dataset.cell === `${weekday}-${lesson}`)));
  renderCellPop();
  $("cellPop").querySelector('[aria-checked="true"], .cp-classes button')?.focus({ preventScroll: true });
}

function closeCellPop() {
  if (!cellPick) return;
  const anchor = document.querySelector(`#weekGrid [data-cell="${cellPick.weekday}-${cellPick.lesson}"]`);
  cellPick = null;
  $("cellPop").hidden = true;
  document.querySelectorAll('#weekGrid .sg-cell[aria-expanded="true"]').forEach((b) => b.setAttribute("aria-expanded", "false"));
  if (anchor && document.activeElement?.closest?.("#cellPop")) anchor.focus({ preventScroll: true });
}

function renderCellPop() {
  const pop = $("cellPop");
  const { weekday, lesson, combine, draft } = cellPick;
  const school = schoolById(activeSchool);
  const bell = bellOf(school, lesson);
  if (!bell) return closeCellPop();
  const entries = cellEntries(weekday, lesson);
  const entry = entries[0] || null;
  const together = new Set(entries.map((e) => e.class_id)).size > 1;
  const teachers = scheduleTeachers();
  const picks = cellPick.teachers;
  const classes = sortedClasses(activeSchool);
  const buttons = combine
    ? classes.map((c) => `<button type="button" role="checkbox" aria-checked="${draft.has(c.id)}" data-class="${c.id}"
          title="${escapeHtml(c.name)}" onclick="toggleCellClass(${c.id})">${escapeHtml(c.name)}</button>`)
    : classes.map((c) => `<button type="button" role="radio" aria-checked="${entry?.class_id === c.id}" data-class="${c.id}"
          title="${escapeHtml(c.name)}" onclick="pickCellClass(${c.id})">${escapeHtml(c.name)}</button>`);
  const picked = classes.filter((c) => draft.has(c.id)).map((c) => c.name);
  const changed = combine && (!sameIds(draft, entries.map((e) => e.class_id))
    || (entries.length > 0 && !sameIds(picks, cellTeacherIds(entries)))
    || (entries.length > 0 && (cellPick.tag || null) !== (entry.tag || null)));
  const tagButtons = lessonTags().map((t) => `<button type="button" role="radio" aria-checked="${cellPick.tag === t.id}"
      data-tag="${t.id}" title="${escapeHtml(t.name)}" onclick="pickCellTag('${t.id}')"><i class="tag-dot" aria-hidden="true"></i><span>${escapeHtml(t.name)}</span></button>`).join("");
  const comboFoot = `<div class="cp-combo">
      <span class="cp-hint">${picked.length > 1 ? `Вместе: <b>${escapeHtml(combinedName(picked))}</b>`
        : picked.length ? "Отметьте ещё класс, который занимается вместе с этим." : "Отметьте классы, которые занимаются вместе."}</span>
      <button type="button" class="btn btn-sm" onclick="saveCellCombo()" ${changed ? "" : "disabled"}>${icon("check", "ic ic-sm")}Сохранить</button>
    </div>`;
  pop.innerHTML = `
    <div class="cp-head"><b id="cellPopTitle">${WEEKDAYS[weekday - 1]} · ${escapeHtml(lessonLabel(school, lesson))}</b>
      <span>${escapeHtml(bell.start)}–${escapeHtml(bell.end)}</span></div>
    ${cellPick.date > isoDate(new Date()) && scheduleWeek > 0
      ? `<p class="cp-hint">Правка действует с ${escapeHtml(dotted(cellPick.date))}; прошлые недели не меняются.</p>` : ""}
    <div class="cp-classes" role="${combine ? "group" : "radiogroup"}" aria-label="${combine ? "Классы урока" : "Класс"}">
      ${buttons.join("")}
    </div>
    ${combine ? comboFoot : classes.length > 1
      ? `<button type="button" class="btn btn-link btn-sm cp-join" onclick="startCombine()">${icon("users", "ic ic-sm")}Объединить классы</button>` : ""}
    <div class="field">
      <span class="cp-label" id="cpTeachersLabel">${picks.size > 1 ? "Учителя — ведут вместе" : "Учитель"}${together ? " (у классов общие)" : ""}</span>
      <div class="cp-teachers" role="group" aria-labelledby="cpTeachersLabel">
        ${teachers.map((u) => `<button type="button" role="checkbox" aria-checked="${picks.has(u.id)}" data-teacher="${u.id}"
            onclick="toggleCellTeacher(${u.id})">${icon("check", "ic ic-sm")}<span>${escapeHtml(u.name)}</span></button>`).join("")}
      </div>
      ${onAdmin(entries) ? `<p class="cp-hint"><b>Урок записан на администратора</b> — он уроков не ведёт, часы не считаются. Отметьте учителя.</p>` : ""}
      ${teachers.length ? (picks.size || onAdmin(entries) ? "" : `<p class="cp-hint">Без учителя: урок не попадёт в отметки и табель.</p>`)
        : `<p class="cp-hint">В школе пока нет учителей — назначьте их в разделе «Сотрудники».</p>`}
    </div>
    <div class="field">
      <span class="cp-label" id="cpTagLabel">Метка урока</span>
      <div class="cp-tags" role="radiogroup" aria-labelledby="cpTagLabel">${tagButtons}</div>
      ${cellPick.tag === undefined ? `<p class="cp-hint">Не выбрана — как у других уроков класса.</p>` : ""}
    </div>
    ${entry && entryAuthor(entry) ? `<p class="cp-author">${icon("history", "ic ic-xs")}${escapeHtml(entryAuthor(entry))}</p>` : ""}
    ${entry ? `<div class="cp-foot">
      <button type="button" class="btn btn-link btn-sm" onclick="editCellEntry(${entry.id})">${icon("pencil", "ic ic-sm")}Кабинет и другое…</button>
      <button type="button" class="btn btn-danger-quiet btn-sm" onclick="pickCellClass(null)">${icon("trash", "ic ic-sm")}Убрать</button>
    </div>` : combine ? "" : `<p class="cp-hint">Выберите класс — урок сохранится сразу.</p>`}`;
  pop.hidden = false;
  placeCellPop();
}

function sameIds(set, ids) {
  return set.size === new Set(ids).size && ids.every((id) => set.has(id));
}

/** Режим «несколько классов»: отмечаем классы, потом «Сохранить». */
function startCombine() {
  if (!cellPick) return;
  cellPick.combine = true;
  renderCellPop();
  $("cellPop").querySelector(".cp-classes button")?.focus({ preventScroll: true });
}

function toggleCellClass(classId) {
  if (!cellPick) return;
  const { draft } = cellPick;
  if (draft.has(classId)) draft.delete(classId);
  else draft.add(classId);
  renderCellPop();
  $("cellPop").querySelector(`.cp-classes [data-class="${classId}"]`)?.focus({ preventScroll: true });
}

async function saveCellCombo() {
  if (!cellPick) return;
  const { weekday, lesson, draft } = cellPick;
  const classes = sortedClasses(activeSchool).filter((c) => draft.has(c.id));
  try {
    await saveCell(classes.map((c) => c.id));
    closeCellPop();
    await loadState();
    toast(classes.length ? `${combinedName(classes.map((c) => c.name))}: ${WEEKDAYS_FULL[weekday - 1]}, ${lessonLabel(schoolById(activeSchool), lesson)}`
      : `Урок убран: ${WEEKDAYS_FULL[weekday - 1]}, ${lessonLabel(schoolById(activeSchool), lesson)}`, "success");
  } catch (error) {
    toast(error.message, "error");
  }
}

/** Окошко — у нажатой ячейки: снизу, а если не помещается — сверху; в пределах экрана. */
function placeCellPop() {
  const pop = $("cellPop");
  const anchor = document.querySelector(`#weekGrid [data-cell="${cellPick.weekday}-${cellPick.lesson}"]`);
  const a = anchor?.getBoundingClientRect();
  if (!a || !a.width) { closeCellPop(); return; }
  const gap = 6;
  const top0 = popTopEdge() + gap;
  const h = pop.offsetHeight;
  const w = pop.offsetWidth;
  let top = a.bottom + gap;
  if (top + h > window.innerHeight - gap && a.top - gap - h >= top0) top = a.top - gap - h;
  top = Math.max(top0, Math.min(top, window.innerHeight - gap - h));
  const left = Math.max(gap, Math.min(a.left, window.innerWidth - gap - w));
  pop.style.top = `${top}px`;
  pop.style.left = `${left}px`;
}

/** Учителя школы по должности, без администратора: они учителя нового урока по умолчанию
 *  (обычно один; двое ведут вместе — лишнего снимают в клетке). */
function schoolTeachers(school = activeSchool) {
  return staffList().filter((u) => u.role !== "superadmin" && postsOf(u, school).includes("teacher"))
    .sort((a, b) => String(a.name).localeCompare(String(b.name), "ru"));
}

/** Учителя клетки: у занятой — её учителя, у пустой — все учителя школы. */
function cellTeacherIds(entries) {
  const admins = new Set(staffList().filter((u) => u.role === "superadmin").map((u) => u.id));
  if (entries.length) {
    return [...new Set(entries.map((e) => e.user_id).filter((id) => id !== null && id !== undefined && !admins.has(id)))];
  }
  return schoolTeachers().map((u) => u.id);
}

/** Отмеченные учителя — в порядке списка. */
function cellTeachersPicked() {
  return scheduleTeachers().map((u) => u.id).filter((id) => cellPick.teachers.has(id));
}

/** Классы урока целиком ([] — убрать урок) и отмеченные учителя. */
async function saveCell(classIds) {
  const { weekday, lesson, date, tag } = cellPick;
  const json = { school_id: activeSchool, weekday, lesson, date, class_ids: classIds, user_ids: cellTeachersPicked() };
  if (tag !== undefined) json.tag = tag;            // не выбрана у новой клетки — метка класса
  await api("/api/schedule/cell", { method: "PUT", json });
}

/** Метка урока: повторное нажатие снимает. У занятой клетки — сохраняется сразу. */
async function pickCellTag(id) {
  if (!cellPick) return;
  const entries = cellEntries(cellPick.weekday, cellPick.lesson);
  const before = cellPick.tag;
  cellPick.tag = before === id ? (entries.length ? null : undefined) : id;
  if (!entries.length || cellPick.combine) {
    renderCellPop();
    $("cellPop").querySelector(`.cp-tags [data-tag="${id}"]`)?.focus({ preventScroll: true });
    return;
  }
  try {
    await saveCell([...new Set(entries.map((e) => e.class_id))]);
    await loadState();
    toast(cellPick?.tag ? `Метка: ${tagById(cellPick.tag)?.name}` : "Метка снята", "success");
  } catch (error) {
    if (cellPick) cellPick.tag = before;
    renderCellPop();
    toast(error.message, "error");
  }
  $("cellPop").querySelector(`.cp-tags [data-tag="${id}"]`)?.focus({ preventScroll: true });
}

async function pickCellClass(classId) {
  if (!cellPick) return;
  const { weekday, lesson } = cellPick;
  const entries = cellEntries(weekday, lesson);
  const ids = [...new Set(entries.map((e) => e.class_id))];
  if (ids.length === 1 && ids[0] === classId && sameIds(cellPick.teachers, cellTeacherIds(entries))
      && (cellPick.tag || null) === (entries[0].tag || null)) return closeCellPop();
  try {
    await saveCell(classId ? [classId] : []);
    closeCellPop();
    await loadState();
    toast(classId ? `${classById(classId)?.name || "Класс"}: ${WEEKDAYS_FULL[weekday - 1]}, ${lessonLabel(schoolById(activeSchool), lesson)}`
      : `Урок убран: ${WEEKDAYS_FULL[weekday - 1]}, ${lessonLabel(schoolById(activeSchool), lesson)}`, "success");
  } catch (error) {
    toast(error.message, "error");
  }
}

/** Галочка учителя. Пустая клетка — выбор применится вместе с классом; в режиме «несколько
 *  классов» — по «Сохранить»; у занятой клетки — сохраняется сразу. */
async function toggleCellTeacher(id) {
  if (!cellPick) return;
  const picks = cellPick.teachers;
  if (picks.has(id)) picks.delete(id);
  else picks.add(id);
  const entries = cellEntries(cellPick.weekday, cellPick.lesson);
  if (!entries.length || cellPick.combine) {
    renderCellPop();
    $("cellPop").querySelector(`[data-teacher="${id}"]`)?.focus({ preventScroll: true });
    return;
  }
  try {
    await saveCell([...new Set(entries.map((e) => e.class_id))]);
    await loadState();
    toast(picks.size > 1 ? "Учителя сохранены" : "Учитель сохранён", "success");
  } catch (error) {
    if (picks.has(id)) picks.delete(id);
    else picks.add(id);
    renderCellPop();
    toast(error.message, "error");
  }
  $("cellPop").querySelector(`[data-teacher="${id}"]`)?.focus({ preventScroll: true });
}

function editCellEntry(id) {
  closeCellPop();
  openScheduleEntry(id);
}

/* ── Окно «Время уроков» ──────────────────────────────────── */

function lessonsInUse() {
  const today = isoDate(new Date());
  return new Set(schoolSchedule().filter((e) => e.lesson && !(e.valid_to && e.valid_to < today)).map((e) => e.lesson));
}

/* Окно на два набора: set 1 — основное время (bellsDraft), set 2 — второе (bells2Draft.bells,
   номера уроков в занятиях — BELLS2_FROM + место). Поля быстрого заполнения: bq… и bq2…. */
const BELLS_UI = {
  1: { list: "bellsList", add: "bellsAdd", q: "bq", from: 0 },
  2: { list: "bells2List", add: "bells2Add", q: "bq2", from: BELLS2_FROM },
};

function bellsOf(set) { return set === 2 ? bells2Draft.bells : bellsDraft; }

function fillQuick(set, bells) {
  const q = BELLS_UI[set].q;
  if (!bells.length) return;
  $(`${q}First`).value = bells[0].start;
  $(`${q}Length`).value = clockMinutes(bells[0].end) - clockMinutes(bells[0].start);
  if (bells.length > 1) $(`${q}Pause`).value = Math.max(0, clockMinutes(bells[1].start) - clockMinutes(bells[0].end));
  $(`${q}Count`).value = bells.length;
}

function openBells() {
  const school = schoolById(activeSchool);
  if (!school) return toast("Сначала выберите школу", "error");
  bellsDraft = (school.bells || []).map((b) => ({ ...b }));
  const second = school.bells2;
  bells2Draft = { on: Boolean(second?.bells?.length), name: second?.name || "Детский сад",
                  bells: (second?.bells || []).map((b) => ({ ...b })) };
  $("bellsSchool").textContent = school.name;
  $("bellsSaturday").checked = (school.days || 5) >= 6;
  fillQuick(1, bellsDraft);
  fillQuick(2, bells2Draft.bells);
  $("bells2On").checked = bells2Draft.on;
  $("bells2Name").value = bells2Draft.name;
  $("bells2Box").hidden = !bells2Draft.on;
  renderBells(1);
  renderBells(2);
  openModal("modalBells");
}

/** Второе время уроков: включить (пусто — сразу заполняем по полям быстрого заполнения) или убрать. */
function toggleBells2(on) {
  if (!on && [...lessonsInUse()].some((n) => n > BELLS2_FROM)) {
    $("bells2On").checked = true;
    return toast("На уроках второго времени стоят занятия — сначала уберите их из таблицы", "error");
  }
  bells2Draft.on = on;
  $("bells2Box").hidden = !on;
  if (on && !bells2Draft.bells.length) fillBells(2);
  if (on) $("bells2Name").focus();
}

function renderBells(set = 1) {
  const ui = BELLS_UI[set];
  const bells = bellsOf(set);
  const used = lessonsInUse();
  const last = bells.length - 1;
  $(ui.list).innerHTML = bells.map((b, i) => `
    <div class="bell-row">
      <b class="bell-n">${i + 1}</b>
      <input type="time" value="${escapeHtml(b.start)}" aria-label="${i + 1}-й урок: начало" onchange="setBell(${i}, 'start', this.value, ${set})">
      <span class="bell-dash">–</span>
      <input type="time" value="${escapeHtml(b.end)}" aria-label="${i + 1}-й урок: конец" onchange="setBell(${i}, 'end', this.value, ${set})">
      ${i === last && last > 0
        ? `<button type="button" class="icon-btn" onclick="removeBell(${set})"
             title="${used.has(ui.from + i + 1) ? "На этом уроке стоят занятия" : "Убрать урок"}" aria-label="Убрать ${i + 1}-й урок">${icon("trash", "ic ic-sm")}</button>`
        : "<span></span>"}
    </div>`).join("");
  $(ui.add).disabled = bells.length >= MAX_BELLS;
}

function setBell(index, field, value, set = 1) {
  bellsOf(set)[index][field] = value;
}

function addBell(set = 1) {
  const bells = bellsOf(set);
  if (bells.length >= MAX_BELLS) return;
  const last = bells[bells.length - 1];
  const prev = bells[bells.length - 2];
  const length = last ? clockMinutes(last.end) - clockMinutes(last.start) : 45;
  const pause = last && prev ? clockMinutes(last.start) - clockMinutes(prev.end) : 10;
  const next = makeBells(last ? clockText(clockMinutes(last.end) + Math.max(0, pause)) : "08:00", length > 0 ? length : 45, 0, 1)[0];
  if (!next) return toast("Следующий урок уже не помещается в сутки", "error");
  bells.push(next);
  renderBells(set);
}

function removeBell(set = 1) {
  const bells = bellsOf(set);
  if (bells.length < 2) return;
  if (lessonsInUse().has(BELLS_UI[set].from + bells.length)) {
    return toast(`На ${bells.length}-м уроке стоят занятия — сначала уберите их из таблицы`, "error");
  }
  bells.pop();
  renderBells(set);
}

function fillBells(set = 1) {
  const q = BELLS_UI[set].q;
  const first = $(`${q}First`).value;
  const length = parseInt($(`${q}Length`).value, 10);
  const pause = parseInt($(`${q}Pause`).value, 10);
  const count = parseInt($(`${q}Count`).value, 10);
  if (!first) return toast("Укажите начало первого урока", "error");
  if (!(length >= 10 && length <= 180)) return toast("Длина урока — от 10 до 180 минут", "error");
  if (!(pause >= 0 && pause <= 120)) return toast("Перемена — от 0 до 120 минут", "error");
  if (!(count >= 1 && count <= MAX_BELLS)) return toast(`Уроков — от 1 до ${MAX_BELLS}`, "error");
  const from = BELLS_UI[set].from;
  const busy = Math.max(0, ...[...lessonsInUse()].filter((n) => (n > BELLS2_FROM) === (set === 2)).map((n) => n - from));
  if (count < busy) return toast(`На ${busy}-м уроке стоят занятия — уроков нужно не меньше ${busy}`, "error");
  const bells = makeBells(first, length, pause, count);
  if (bells.length < count) return toast("Столько уроков не помещается до полуночи", "error");
  if (set === 2) bells2Draft.bells = bells;
  else bellsDraft = bells;
  renderBells(set);
}

async function saveBells() {
  const error = bellsError(bellsDraft);
  if (error) return toast(error, "error");
  let bells2 = null;
  if (bells2Draft.on) {
    const name = $("bells2Name").value.trim();
    if (!name) return toast("Назовите второе время уроков, например «Детский сад»", "error");
    const error2 = bellsError(bells2Draft.bells);
    if (error2) return toast(`${name}: ${error2.charAt(0).toLowerCase()}${error2.slice(1)}`, "error");
    const twin = bells2Draft.bells.find((b) => bellsDraft.some((m) => m.start === b.start && m.end === b.end));
    if (twin) return toast(`Урок ${twin.start}–${twin.end} есть и в основном времени, и в «${name}» — сдвиньте его хотя бы на минуту`, "error");
    bells2 = { name, bells: bells2Draft.bells };
  }
  try {
    await api(`/api/schedule/bells/${activeSchool}`, {
      method: "PUT",
      json: { bells: bellsDraft, days: $("bellsSaturday").checked ? 6 : 5, bells2 },
    });
    closeModal("modalBells");
    await loadState();
    toast("Время уроков сохранено", "success");
  } catch (err) {
    toast(err.message, "error");
  }
}

/* ── Окно занятия ─────────────────────────────────────────── */

/** Кого можно поставить учителем: учителя школы. Администратор уроков не ведёт. */
function scheduleTeachers() {
  return schoolTeachers();
}

/** Занятия, записанные на администратора (старое умолчание): они не считаются в часах. */
function onAdmin(entries) {
  return entries.some((e) => staffList().find((u) => u.id === e.user_id)?.role === "superadmin");
}

function renderDayPick() {
  $("schDays").innerHTML = WEEKDAYS.map((name, i) => {
    const on = scheduleDays.has(i + 1);
    return `<button type="button" class="${on ? "on" : ""}" aria-pressed="${on}" onclick="toggleScheduleDay(${i + 1})"
      title="${WEEKDAYS_FULL[i]}">${name}</button>`;
  }).join("");
}

function toggleScheduleDay(day) {
  if (scheduleTarget) scheduleDays = new Set([day]);          // у существующего занятия день один
  else if (scheduleDays.has(day)) scheduleDays.delete(day);
  else scheduleDays.add(day);
  renderDayPick();
}

function openScheduleEntry(id = null) {
  if (!activeSchool) return toast("Сначала выберите школу", "error");
  const classes = sortedClasses(activeSchool);
  if (!classes.length) return toast("Сначала добавьте классы", "error");
  scheduleTarget = id;
  scheduleSplit = false;
  const entry = id ? (state.schedule || []).find((e) => e.id === id) : null;
  $("scheduleTitle").textContent = entry ? "Занятие" : "Занятие в другое время";
  const together = entry?.lesson ? uniqueClasses(cellEntries(entry.weekday, entry.lesson)) : [];
  const pair = entry ? lessonTeachers(entry) : [];
  $("scheduleAuthor").textContent = entryAuthor(entry);
  $("scheduleAuthor").hidden = !entryAuthor(entry);
  $("scheduleSub").textContent = together.length > 1
    ? `Объединённый урок: ${together.map((e) => classById(e.class_id)?.name || "").join(", ")}. Кабинет и учитель у классов общие.`
    : pair.length > 1 ? `Урок ведут вместе: ${pair.map((id) => staffName(id)).join(", ")}. Время и кабинет у них общие, учитель — у каждого свой.`
    : entry ? "Изменения увидят ученики класса в своём кабинете."
    : "Для уроков не по звонкам. Если время совпадёт с уроком школы, занятие встанет в таблицу.";
  $("schClass").innerHTML = classes.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join("");
  $("schClass").value = String(entry?.class_id || scheduleClass || activeClass || classes[0].id);
  $("schClass").disabled = Boolean(entry);
  scheduleDays = new Set(entry ? [entry.weekday] : [isoWeekday(lessonDay())]);
  renderDayPick();
  $("schStart").value = entry?.start || "14:00";
  $("schEnd").value = entry?.end || "14:45";
  $("schRoom").value = entry?.room || "";
  // Учителя урока: у нового — учителя школы, у существующего — кто его ведёт
  scheduleTeacherPicks = new Set(entry ? lessonTeachers(entry) : schoolTeachers().map((u) => u.id));
  renderScheduleTeachers();
  // Метка: у существующего — его, у нового — частая метка класса (меняется вместе с классом)
  scheduleTagPick = entry ? entry.tag || null : classDefaultTag(parseInt($("schClass").value));
  $("schClass").onchange = entry ? null : () => { scheduleTagPick = classDefaultTag(parseInt($("schClass").value)); renderScheduleTags(); };
  renderScheduleTags();
  $("schFromLabel").textContent = "Действует с";
  $("schFrom").value = entry?.valid_from || "";
  $("schTo").value = entry?.valid_to || "";
  $("schDatesHint").textContent = entry && !entry.valid_from && entry.created_at
    ? `Пусто — с ${dotted(entry.created_at.slice(0, 10))}, когда занятие внесли, и без конца.`
    : "Пусто — с сегодняшнего дня и без конца.";
  $("schDelete").hidden = !entry;
  $("schSplit").hidden = !entry;
  openModal("modalSchedule");
}

/** Занятие в окне стоит в клетке таблицы — его учителей меняют там (у классов урока они общие). */
function scheduleInGrid() {
  return Boolean(scheduleTarget && (state.schedule || []).find((e) => e.id === scheduleTarget)?.lesson);
}

function renderScheduleTeachers() {
  const teachers = scheduleTeachers();
  $("schTeachersLabel").textContent = scheduleTeacherPicks.size > 1 ? "Учителя — ведут вместе" : "Учитель";
  if (scheduleInGrid() && !scheduleSplit) {
    const names = [...scheduleTeacherPicks].map((id) => staffName(id)).filter(Boolean).join(", ");
    $("schTeachers").innerHTML = `<p class="cp-hint"><b>${escapeHtml(names || "Без учителя")}</b>. Учителей урока меняют в клетке таблицы.</p>`;
    return;
  }
  $("schTeachers").innerHTML = teachers.length
    ? teachers.map((u) => `<button type="button" role="checkbox" aria-checked="${scheduleTeacherPicks.has(u.id)}"
        data-teacher="${u.id}" onclick="toggleScheduleTeacher(${u.id})">${icon("check", "ic ic-sm")}<span>${escapeHtml(u.name)}</span></button>`).join("")
    : `<p class="cp-hint">В школе пока нет учителей.</p>`;
}

function renderScheduleTags() {
  $("schTags").innerHTML = lessonTags().map((t) => `<button type="button" role="radio" aria-checked="${scheduleTagPick === t.id}"
      data-tag="${t.id}" onclick="toggleScheduleTag('${t.id}')"><i class="tag-dot" aria-hidden="true"></i><span>${escapeHtml(t.name)}</span></button>`).join("");
}

function toggleScheduleTag(id) {
  scheduleTagPick = scheduleTagPick === id ? null : id;
  renderScheduleTags();
  $("schTags").querySelector(`[data-tag="${id}"]`)?.focus();
}

/** Отмеченные в окне учителя — в порядке списка. */
function scheduleTeachersPicked() {
  return scheduleTeachers().map((u) => u.id).filter((id) => scheduleTeacherPicks.has(id));
}

function toggleScheduleTeacher(id) {
  if (scheduleTeacherPicks.has(id)) scheduleTeacherPicks.delete(id);
  else scheduleTeacherPicks.add(id);
  renderScheduleTeachers();
  $("schTeachers").querySelector(`[data-teacher="${id}"]`)?.focus();
}

/** Учителя урока, которому принадлежит занятие: урок вдвоём — занятия того же класса, дня,
 *  времени и срока у других учителей. */
function lessonEntries(entry) {
  const same = (e) => e.class_id === entry.class_id && e.weekday === entry.weekday && e.start === entry.start
    && e.end === entry.end && (e.valid_from || null) === (entry.valid_from || null) && (e.valid_to || null) === (entry.valid_to || null);
  return (state.schedule || []).filter(same);
}

function lessonTeachers(entry) {
  return [...new Set(lessonEntries(entry).map((e) => e.user_id).filter((id) => id !== null && id !== undefined))];
}

/** Ближайший после сегодняшнего день с этим днём недели — «с какого дня» по умолчанию. */
function nextWeekdayDate(weekday) {
  const now = new Date();
  const ahead = ((weekday - (((now.getDay() + 6) % 7) + 1)) + 7) % 7 || 7;
  return isoDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + ahead));
}

/** Окно переходит в «новое время с даты»: старое занятие закроется накануне, новое начнётся с даты. */
function startScheduleSplit() {
  const entry = (state.schedule || []).find((e) => e.id === scheduleTarget);
  if (!entry) return;
  scheduleSplit = true;
  $("scheduleTitle").textContent = "Новое время с даты";
  $("scheduleSub").textContent = "Старое занятие будет действовать до этого дня, новое — с него. "
    + "Прошедшие уроки и отметки не изменятся.";
  $("schFromLabel").textContent = "С какого дня";
  $("schFrom").value = nextWeekdayDate(entry.weekday);
  $("schTo").value = "";
  $("schDatesHint").textContent = "«По» — если новое время тоже временное. Пусто — без конца.";
  $("schSplit").hidden = true;
  $("schDelete").hidden = true;
  renderScheduleTeachers();                  // новое время — с выбором учителей и у урока из таблицы
  $("schStart").focus();
}

async function saveScheduleEntry() {
  const start = $("schStart").value;
  const end = $("schEnd").value;
  if (!scheduleDays.size) return toast("Отметьте хотя бы один день недели", "error");
  if (!start || !end || end <= start) return toast("Конец занятия должен быть позже начала", "error");
  const userIds = scheduleTeachersPicked();
  const validFrom = $("schFrom").value || null;
  const validTo = $("schTo").value || null;
  if (validFrom && validTo && validTo < validFrom) return toast("«По» не может быть раньше «с»", "error");
  const room = $("schRoom").value.trim();
  try {
    if (scheduleSplit) {
      await splitScheduleEntry({ start, end, room, user_ids: userIds, tag: scheduleTagPick,
                                 valid_from: validFrom, valid_to: validTo });
    } else if (scheduleTarget) {
      const fields = { weekday: [...scheduleDays][0], start, end, room, tag: scheduleTagPick,
                       valid_from: validFrom, valid_to: validTo };
      if (!scheduleInGrid()) fields.user_ids = userIds;
      await api(`/api/schedule/${scheduleTarget}`, { method: "PATCH", json: fields });
    } else {
      await api("/api/schedule", {
        method: "POST",
        json: { class_id: parseInt($("schClass").value), weekdays: [...scheduleDays], start, end, room,
                user_ids: userIds, tag: scheduleTagPick, valid_from: validFrom, valid_to: validTo },
      });
    }
    closeModal("modalSchedule");
    await loadState();
    if (!scheduleSplit) toast("Расписание сохранено", "success");
  } catch (error) {
    toast(error.message, "error");
  }
}

/** Смена с даты: старому занятию — «по» накануне, затем новое с даты.
    Не сохранилось новое — старому возвращаем прежний срок, ничего не теряется. */
async function splitScheduleEntry(fields) {
  const old = (state.schedule || []).find((e) => e.id === scheduleTarget);
  if (!old) throw new Error("Занятие не найдено");
  if (!fields.valid_from) throw new Error("Укажите, с какого дня новое время");
  const oldFrom = old.valid_from || (old.created_at || "").slice(0, 10);
  if (oldFrom && fields.valid_from <= oldFrom) {
    throw new Error("Новое время должно начинаться позже, чем действует старое — или просто измените занятие");
  }
  const until = dayBefore(fields.valid_from);
  await api(`/api/schedule/${old.id}`, { method: "PATCH", json: { valid_to: until } });
  try {
    await api("/api/schedule", {
      method: "POST",
      json: { class_id: old.class_id, weekdays: [...scheduleDays], ...fields },
    });
  } catch (error) {
    await api(`/api/schedule/${old.id}`, { method: "PATCH", json: { valid_to: old.valid_to ?? null } }).catch(() => {});
    throw error;
  }
  toast(`Старое время — по ${dotted(until)}, новое — с ${dotted(fields.valid_from)}`, "success");
}

function removeScheduleEntry() {
  const entry = (state.schedule || []).find((e) => e.id === scheduleTarget);
  if (!entry) return;
  closeModal("modalSchedule");
  confirmAction("Удалить занятие?",
    `${escapeHtml(classById(entry.class_id)?.name || "")}, ${WEEKDAYS_FULL[entry.weekday - 1]} ${escapeHtml(entry.start)}. ` +
    "Проведённые уроки и звёзды останутся.",
    async () => {
      // Урок вдвоём — удаляются занятия обоих учителей
      const ids = lessonEntries(entry).map((e) => e.id);
      for (const id of ids) await api(`/api/schedule/${id}`, { method: "DELETE" });
      await loadState();
      toast("Занятие удалено", "success");
    }, "Удалить");
}
