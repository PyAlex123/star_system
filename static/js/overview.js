/* «Обзор» — стартовая страница руководства центра (только администратор).

   1. Кто из учителей сейчас на занятии: где, до скольки, сколько осталось, отметка в боте
      и сколько часов у человека за месяц.
   2. Табель за месяц — вместо таблицы «преподаватель × дни»: в клетке часы за день,
      строки по школам (если их несколько) и строка «замена».

   Данные — готовые: уроки дня и месяца из «Отметок» (/api/checkin/day, /api/checkin/report),
   расписание и сотрудники — из /api/state. У кого отметок в боте нет — часы по расписанию,
   бледно. «Где человек сейчас» считает bell.js (presenceOf).
   Подключается после schedule.js, bell.js, checkin.js и checkin-page.js. */

const OV_WEEKDAYS = ["пн", "вт", "ср", "чт", "пт", "сб", "вс"];
const OV_IN_MONTH = ["январе", "феврале", "марте", "апреле", "мае", "июне", "июле", "августе",
  "сентябре", "октябре", "ноябре", "декабре"];
const OV_KINDS = ["done", "ahead", "bad", "soft"];

/* ── Чистые функции (проверки — tests/test_frontend.py) ────── */

/** Дни месяца «ГГГГ-ММ»: [{iso, d, wd}] (wd: 1 — пн … 7 — вс). */
function monthDays(month) {
  const [y, m] = month.split("-").map(Number);
  const count = new Date(y, m, 0).getDate();
  return Array.from({ length: count }, (_, i) => {
    const iso = `${month}-${String(i + 1).padStart(2, "0")}`;
    return { iso, d: i + 1, wd: isoWeekday(iso) };
  });
}

/** Число в клетке: целое или с запятой — «5», «3,75». */
function ovNum(value) { return String(Math.round(Number(value || 0) * 100) / 100).replace(".", ","); }

function ovBlank(count) {
  return Array.from({ length: count }, () => ({ done: 0, ahead: 0, bad: 0, soft: 0, lessons: [] }));
}

function ovSum(cells) {
  const total = { done: 0, ahead: 0, bad: 0, soft: 0 };
  for (const cell of cells) for (const kind of OV_KINDS) total[kind] += cell[kind];
  return total;
}

function ovAll(cell) { return cell.done + cell.ahead + cell.bad + cell.soft; }

/** Чем закрашена клетка: bad — есть урок без отметки, отклонённый или на проверке;
 *  done — засчитано; ahead — впереди по плану; soft — по расписанию (без отметок в боте). */
function ovCellKind(cell) {
  if (cell.bad > 0) return "bad";
  if (cell.done > 0) return "done";
  if (cell.ahead > 0) return "ahead";
  return cell.soft > 0 ? "soft" : "";
}

/** Табель за месяц.
 *  lessons — уроки из отчёта «Отметок» (у кого есть отметки в боте): засчитанные — их часы (hours),
 *  остальные — сколько ожидается: asHour — урок = час, иначе по длительности.
 *  У кого уроков из «Отметок» на день нет — по расписанию: сегодня и будущие дни отмечающегося — «впереди»,
 *  все дни не отмечающегося — «по расписанию» (soft). Прошедший день отмечающегося без уроков — пусто.
 *  Замена (original_teacher) — отдельной строкой, а не в строке школы. */
function timesheet({ lessons, schedule, classes, schools, users, month, today, asHour = true }) {
  const days = monthDays(month).map((day) => ({ ...day, today: day.iso === today }));
  const at = new Map(days.map((day, i) => [day.iso, i]));
  const classOf = new Map((classes || []).map((c) => [c.id, c]));
  const schoolName = new Map((schools || []).map((s) => [s.id, s.name]));
  const userOf = new Map((users || []).map((u) => [u.id, u]));
  const rows = new Map();

  const rowOf = (id, name) => {
    if (!rows.has(id)) {
      const user = userOf.get(id);
      rows.set(id, { user_id: id, name: user?.name || name || "", tracked: Boolean(user?.checkin_tracked),
                     cells: ovBlank(days.length), schools: new Map(), subs: null });
    }
    return rows.get(id);
  };
  const put = (row, i, kind, hours, info, schoolId, school, sub) => {
    row.cells[i][kind] += hours;
    row.cells[i].lessons.push({ ...info, kind, hours });
    if (sub) {
      row.subs = row.subs || { cells: ovBlank(days.length) };
      row.subs.cells[i][kind] += hours;
      return;
    }
    if (!row.schools.has(schoolId)) row.schools.set(schoolId, { school_id: schoolId, name: school, cells: ovBlank(days.length) });
    row.schools.get(schoolId).cells[i][kind] += hours;
  };

  for (const user of users || []) {
    const teaches = Object.values(user.posts || {}).some((posts) => posts.includes("teacher"));
    if (user.role !== "superadmin" && teaches) rowOf(user.id);
  }

  const planned = new Set();          // «учитель|дата» — на этот день есть уроки из «Отметок»
  for (const lesson of lessons || []) {
    const i = at.get(lesson.date);
    if (i === undefined || lesson.user_id === null || lesson.user_id === undefined) continue;
    const row = rowOf(lesson.user_id, lesson.teacher);
    planned.add(`${lesson.user_id}|${lesson.date}`);
    const expected = asHour ? 1 : (lesson.duration_minutes || 0) / 60;
    const counted = Number(lesson.hours) || 0;
    let kind, hours;
    if (counted > 0) { kind = "done"; hours = counted; }
    else if (lesson.state === "cancelled") continue;
    else if (lesson.state === "missing" || lesson.state === "review") { kind = "bad"; hours = expected; }
    else { kind = "ahead"; hours = expected; }
    put(row, i, kind, hours, { start: lesson.start, end: lesson.end, school: lesson.school, cls: lesson.class,
                               state: lesson.state, label: lesson.status_label || "", sub: lesson.original_teacher || "" },
        lesson.school_id, lesson.school, Boolean(lesson.original_teacher));
  }

  for (const row of rows.values()) {
    const mine = (schedule || []).filter((e) => e.user_id === row.user_id);
    if (!mine.length) continue;
    for (const [i, day] of days.entries()) {
      if (planned.has(`${row.user_id}|${day.iso}`)) continue;
      if (row.tracked && day.iso < today) continue;
      const groups = new Map();       // объединённые классы одной клетки расписания — один урок
      for (const entry of mine) {
        if (entry.weekday !== day.wd || !entryShownOn(entry, day.iso)) continue;
        const cls = classOf.get(entry.class_id);
        if (!cls) continue;
        const key = `${cls.school_id}|${entry.start}|${entry.end}`;
        if (!groups.has(key)) groups.set(key, { entry, school_id: cls.school_id, names: [] });
        groups.get(key).names.push(cls.name);
      }
      for (const group of groups.values()) {
        const minutes = clockMinutes(group.entry.end) - clockMinutes(group.entry.start);
        const school = schoolName.get(group.school_id) || "";
        put(row, i, row.tracked ? "ahead" : "soft", asHour ? 1 : Math.max(0, minutes) / 60,
            { start: group.entry.start, end: group.entry.end, school, cls: group.names.join(" + "),
              state: "schedule", label: "по расписанию", sub: "" }, group.school_id, school, false);
      }
    }
  }

  const list = [...rows.values()].map((row) => ({
    ...row,
    total: ovSum(row.cells),
    schools: [...row.schools.values()].map((s) => ({ ...s, total: ovSum(s.cells) }))
      .sort((a, b) => a.name.localeCompare(b.name, "ru")),
    subs: row.subs ? { ...row.subs, total: ovSum(row.subs.cells) } : null,
  })).sort((a, b) => a.name.localeCompare(b.name, "ru"));

  const totals = ovBlank(days.length);
  for (const row of list) row.cells.forEach((cell, i) => { for (const kind of OV_KINDS) totals[i][kind] += cell[kind]; });
  return { month, days, rows: list, totals, grand: ovSum(totals) };
}

/** Часы человека за месяц до сегодняшнего дня включительно — строка под именем в «Сейчас на занятии». */
function ovMonthHours(row, today) {
  if (!row) return { hours: 0, soft: false };
  if (row.tracked) return { hours: row.total.done, soft: false };
  const upTo = Number(today.slice(8, 10));
  return { hours: row.cells.slice(0, upTo).reduce((sum, cell) => sum + cell.soft + cell.done, 0), soft: true };
}

/* ── Данные ───────────────────────────────────────────────── */

let ovMonth = null;            // выбранный месяц табеля «ГГГГ-ММ»; null — текущий
let ovReports = {};            // месяц → уроки отчёта «Отметок» (или [] — если не загрузились)
let ovAsHour = true;           // настройка «Отметок» «Урок считается за час»
let ovSheets = {};             // месяц → посчитанный табель
let ovLoadedAt = 0;

function ovToday() { return isoDate(new Date()); }
function ovThisMonth() { return ovToday().slice(0, 7); }

async function loadOverviewReport(month) {
  try {
    const report = await api(`/api/checkin/report?month=${month}`);
    ovReports[month] = report.lessons || [];
  } catch {
    ovReports[month] = ovReports[month] || [];   // без «Отметок» табель строится по расписанию
  }
  delete ovSheets[month];
}

async function loadOverview() {
  if (!isAdmin() || !$("page-overview")) return;
  ovLoadedAt = Date.now();
  const month = ovMonth || ovThisMonth();
  const jobs = [loadPresence(), loadOverviewReport(ovThisMonth()), refreshCheckinBadge()];
  if (month !== ovThisMonth()) jobs.push(loadOverviewReport(month));
  jobs.push(api("/api/checkin/settings").then((data) => { ovAsHour = data.values?.lesson_as_hour !== false; }).catch(() => {}));
  await Promise.all(jobs);
  ovSheets = {};
  renderOverview();
}

function overviewSheet(month) {
  if (!ovSheets[month]) {
    ovSheets[month] = timesheet({ lessons: ovReports[month] || [], schedule: state.schedule || [], classes: state.classes,
                                  schools: state.schools, users: state.users || [], month, today: ovToday(), asHour: ovAsHour });
  }
  return ovSheets[month];
}

async function shiftOverviewMonth(step) {
  if (!step) ovMonth = null;
  else {
    const [y, m] = (ovMonth || ovThisMonth()).split("-").map(Number);
    const next = new Date(y, m - 1 + step, 1);
    ovMonth = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}`;
    if (ovMonth === ovThisMonth()) ovMonth = null;
  }
  const month = ovMonth || ovThisMonth();
  if (!ovReports[month]) await loadOverviewReport(month);
  renderOverviewSheet();
}

/* ── Сейчас на занятии ────────────────────────────────────── */

/** Сотрудники по тому, что у них сейчас: lesson, break, before, done, none. */
function overviewNow(now = new Date()) {
  const day = isoDate(now), minutes = now.getHours() * 60 + now.getMinutes();
  const groups = { lesson: [], break: [], before: [], done: [], none: [] };
  const sheet = overviewSheet(ovThisMonth());
  for (const row of sheet.rows) {
    const user = (state.users || []).find((u) => u.id === row.user_id);
    if (!user) continue;
    const p = presenceOf(user, day, minutes);
    groups[p.moment.kind].push({ user, p, row });
  }
  const byTime = (field) => (a, b) => clockMinutes(a.p.moment.lesson[field]) - clockMinutes(b.p.moment.lesson[field]);
  groups.lesson.sort(byTime("end"));
  groups.break.sort(byTime("start"));
  groups.before.sort(byTime("start"));
  return groups;
}

function ovWhere(lesson) {
  return [lesson.school, lesson.class, lesson.room ? `каб. ${lesson.room}` : ""].filter(Boolean).map(escapeHtml).join(" · ");
}

function ovHoursLine(row) {
  const { hours, soft } = ovMonthHours(row, ovToday());
  const month = OV_IN_MONTH[Number(ovToday().slice(5, 7)) - 1];
  return soft ? `≈ ${ovNum(hours)} ч в ${month} · по расписанию` : `${ovNum(hours)} ч в ${month}`;
}

function ovMarkChip(item) {
  // Отметка по каждой школе дня: пропуск во второй школе не прячется за отметкой в первой
  if (item.p.marks?.length) return item.p.marks.map((m) => `<span class="ck-chip ${m.cls}">${escapeHtml(m.text)}</span>`).join("");
  return item.user.checkin_tracked ? "" : `<span class="ck-chip">не отмечается в боте</span>`;
}

function renderOverviewNow() {
  const host = $("ovNow");
  if (!host) return;
  const g = overviewNow();
  const teachers = g.lesson.length + g.break.length + g.before.length + g.done.length + g.none.length;
  const schoolsNow = new Set(g.lesson.map((item) => item.p.moment.lesson.school)).size;
  const waiting = (state.orders || []).filter((o) => o.status === "waiting").length;
  const queue = ckOverview?.counts?.queue || 0;
  const grand = overviewSheet(ovThisMonth()).grand;

  $("ovTiles").innerHTML = `
    <div class="tile"><span>Сейчас на уроках</span><b>${g.lesson.length}</b>
      <small>из ${teachers} ${plural(teachers, "учителя", "учителей", "учителей")}${schoolsNow ? ` · ${schoolsNow} ${plural(schoolsNow, "школа", "школы", "школ")}` : ""}</small></div>
    <button type="button" class="tile tile-btn ${queue ? "warn" : ""}" onclick="openOverviewQueue()"><span>Ждут решения</span><b>${queue}</b>
      <small>${queue ? "нет отметки или спорные — открыть" : "очередь пуста"}</small></button>
    <div class="tile"><span>Часов за месяц</span><b>${ovNum(grand.done)}</b>
      <small>${grand.ahead || grand.soft ? `впереди и по расписанию — ещё ${ovNum(grand.ahead + grand.soft)}` : "засчитано по отметкам"}</small></div>
    <button type="button" class="tile tile-btn" onclick="switchPage('prizes')"><span>Призы ждут выдачи</span><b>${waiting}</b>
      <small>${waiting ? "ученики купили сами" : "покупок нет"}</small></button>`;

  const rows = g.lesson.map((item) => {
    const lesson = item.p.moment.lesson;
    return `
      <div class="ov-row">
        ${staffAvatar(item.user)}
        <span class="ov-who"><b>${escapeHtml(item.user.name)}</b><small>${ovHoursLine(item.row)}</small></span>
        <span class="ov-where">${ovWhere(lesson)}</span>
        <span class="ov-mark">${ovMarkChip(item)}</span>
        <span class="ov-end"><span>до&nbsp;${escapeHtml(lesson.end)}</span><b class="ov-left" data-end="${escapeHtml(lesson.end)}"></b></span>
      </div>`;
  }).join("");

  const next = [...g.break, ...g.before][0];
  const empty = `<div class="j-empty">${icon("clock")}<span>Сейчас уроков нет${next
    ? `. Ближайший — в&nbsp;${escapeHtml(next.p.moment.lesson.start)}: ${escapeHtml(next.user.name)}, ${ovWhere(next.p.moment.lesson)}` : "."}</span></div>`;

  const fold = (title, items, line) => items.length ? `
    <details class="ov-fold"><summary>${title} · ${items.length}</summary>
      <div class="ov-mini">${items.map((item) => `<div class="ov-mini-row"><b>${escapeHtml(item.user.name)}</b><span>${line(item)}</span></div>`).join("")}</div>
    </details>` : "";

  host.innerHTML = `
    ${rows ? `<div class="card ov-list">${rows}</div>` : empty}
    ${fold("На перемене", g.break, (item) => `следующий в&nbsp;${escapeHtml(item.p.moment.lesson.start)} · ${ovWhere(item.p.moment.lesson)}`)}
    ${fold("Начнут позже", g.before, (item) => `в&nbsp;${escapeHtml(item.p.moment.lesson.start)} · ${ovWhere(item.p.moment.lesson)}`)}
    ${fold("Уроки закончились", g.done, (item) => `последний до&nbsp;${escapeHtml(item.p.moment.lesson.end)} · ${ovHoursLine(item.row)}`)}
    ${g.none.length ? `<details class="ov-fold"><summary>Сегодня без уроков · ${g.none.length}</summary>
      <p class="ov-names">${g.none.map((item) => escapeHtml(item.user.name)).join(", ")}</p></details>` : ""}`;
  tickOverview();
}

/** Раз в секунду: «осталось 12:40». Урок кончился — блок заново. */
function tickOverview() {
  const now = new Date();
  const sec = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
  let over = false;
  document.querySelectorAll("#ovNow .ov-left").forEach((el) => {
    const left = clockMinutes(el.dataset.end) * 60 - sec;
    if (left <= 0) over = true;
    else el.textContent = leftText(left);
  });
  return over;
}

function openOverviewQueue() {
  switchPage("checkin");
  setCheckinTab("queue");
}

/* ── Табель ───────────────────────────────────────────────── */

function ovCellTitle(cell, day) {
  const parts = [];
  if (cell.done) parts.push(`засчитано ${ovNum(cell.done)} ч`);
  if (cell.bad) parts.push(`без отметки или на проверке ${ovNum(cell.bad)} ч`);
  if (cell.ahead) parts.push(`впереди ${ovNum(cell.ahead)} ч`);
  if (cell.soft) parts.push(`по расписанию ${ovNum(cell.soft)} ч`);
  return `${formatDay(day.iso, { year: false })}: ${parts.join(", ")}`;
}

function ovCells(cells, days, userId = null) {
  return cells.map((cell, i) => {
    const day = days[i];
    const kind = ovCellKind(cell);
    const cls = `c ${kind} ${day.today ? "today" : ""} ${day.wd >= 6 ? "we" : ""}`;
    if (!kind) return `<td class="${cls}"></td>`;
    const text = ovNum(ovAll(cell));
    const title = escapeHtml(ovCellTitle(cell, day));
    return userId === null
      ? `<td class="${cls}" title="${title}">${text}</td>`
      : `<td class="${cls}"><button type="button" title="${title}" onclick="openSheetDay(${userId}, '${day.iso}')">${text}</button></td>`;
  }).join("");
}

function ovTotalCell(total, strong) {
  const rest = total.ahead + total.bad + total.soft;
  const main = total.done || !rest ? `${ovNum(total.done)}` : `≈ ${ovNum(rest)}`;
  const note = total.done && rest ? `<small>ещё ${ovNum(rest)}</small>` : "";
  return `<td class="ov-sum">${strong ? `<b>${main}&nbsp;ч</b>` : main}${note}</td>`;
}

function renderOverviewSheet() {
  const host = $("ovSheet");
  if (!host) return;
  const month = ovMonth || ovThisMonth();
  const sheet = overviewSheet(month);
  $("ovMonthLabel").textContent = monthLabel(month);
  $("ovExcel").href = `${BASE}/api/checkin/report.xlsx?month=${month}`;
  if (!sheet.rows.length) {
    host.innerHTML = `<div class="card empty">${icon("users", "ic ic-xl")}<b>Учителей пока нет</b>Добавьте сотрудников в разделе «Школы».</div>`;
    return;
  }
  const head = sheet.days.map((day) => `<th class="d ${day.today ? "today" : ""} ${day.wd >= 6 ? "we" : ""}" scope="col">
      <span>${OV_WEEKDAYS[day.wd - 1]}</span><b>${day.d}</b></th>`).join("");
  const body = sheet.rows.map((row) => {
    const single = row.schools.length === 1 && !row.subs ? row.schools[0].name : "";
    const note = [single, row.tracked ? "" : "по расписанию"].filter(Boolean).join(" · ");
    const subRows = single ? "" : row.schools.map((s) => `
      <tr class="ov-s"><th class="ov-name" scope="row">${escapeHtml(s.name)}</th>${ovCells(s.cells, sheet.days)}${ovTotalCell(s.total, false)}</tr>`).join("");
    const subs = row.subs ? `
      <tr class="ov-s sub"><th class="ov-name" scope="row">замена</th>${ovCells(row.subs.cells, sheet.days)}${ovTotalCell(row.subs.total, false)}</tr>` : "";
    return `
      <tr class="ov-t ${row.tracked ? "" : "soft"}"><th class="ov-name" scope="row"><b>${escapeHtml(row.name)}</b>${note ? `<small>${escapeHtml(note)}</small>` : ""}</th>
        ${ovCells(row.cells, sheet.days, row.user_id)}${ovTotalCell(row.total, true)}</tr>${subRows}${subs}`;
  }).join("");
  host.innerHTML = `
    <div class="card ov-sheet-wrap" id="ovSheetWrap" tabindex="0" role="region" aria-label="Табель за ${escapeHtml(monthLabel(month))}">
      <table class="ov-sheet">
        <thead><tr><th class="ov-name" scope="col">Преподаватель</th>${head}<th class="ov-sum" scope="col">Итого</th></tr></thead>
        <tbody>${body}</tbody>
        <tfoot><tr><th class="ov-name" scope="row">Всего за день</th>${ovCells(sheet.totals, sheet.days)}${ovTotalCell(sheet.grand, true)}</tr></tfoot>
      </table>
    </div>`;
  // К сегодняшнему дню: он не должен прятаться за закреплённой колонкой с именами
  const wrap = $("ovSheetWrap"), today = wrap.querySelector("th.d.today"), name = wrap.querySelector("th.ov-name");
  if (today && name) wrap.scrollLeft = Math.max(0, today.offsetLeft - name.offsetWidth - today.offsetWidth * 3);
}

/** Уроки учителя за день — по нажатию на клетку. */
function openSheetDay(userId, iso) {
  const sheet = overviewSheet(iso.slice(0, 7));
  const row = sheet.rows.find((r) => r.user_id === userId);
  const cell = row?.cells[Number(iso.slice(8, 10)) - 1];
  if (!cell) return;
  const chip = { done: "ok", bad: "missing", ahead: "", soft: "" };
  const list = cell.lessons.slice().sort((a, b) => clockMinutes(a.start) - clockMinutes(b.start)).map((l) => `
    <div class="ov-day-row">
      <span class="ov-day-time">${escapeHtml(l.start)}–${escapeHtml(l.end)}</span>
      <span class="ov-day-what"><b>${escapeHtml(l.cls || "Урок")}</b><small>${escapeHtml(l.school)}${l.sub ? ` · замена за: ${escapeHtml(l.sub)}` : ""}</small></span>
      <span class="ck-chip ${chip[l.kind]}">${escapeHtml(l.label || "по плану")}</span>
      <span class="ov-day-h">${ovNum(l.hours)}&nbsp;ч</span>
    </div>`).join("");
  showInfo(`${row.name} · ${formatDay(iso, { weekday: true, year: false })}`, `
    <div class="ov-day">${list}</div>
    <p class="field-hint">${row.tracked ? "Статусы — из раздела «Отметки»." : "Учитель не отмечается в боте — уроки по расписанию, без подтверждения."}</p>
    <button class="btn btn-ghost btn-sm" onclick="openOverviewDay('${iso}')">${icon("check-circle", "ic ic-sm")}Открыть этот день в «Отметках»</button>`);
}

function openOverviewDay(iso) {
  closeModal("modalInfo");
  ckDay = iso;
  switchPage("checkin");
  setCheckinTab("today");
}

/* ── Страница ─────────────────────────────────────────────── */

function renderOverview() {
  if (!isAdmin() || !$("page-overview") || currentPage() !== "overview") return;
  const now = new Date();
  $("ovSub").textContent = `${formatDay(isoDate(now), { weekday: true })} · все школы`;
  renderOverviewNow();
  renderOverviewSheet();
}

let ovTicks = 0;
let ovTimer = null;

/** Запускается из teacher.js вместе со звонком: отсчёт — раз в секунду. */
function startOverviewClock() {
  if (ovTimer) return;
  ovTimer = setInterval(() => {
    if (document.hidden || typeof state === "undefined" || !state.me || currentPage() !== "overview") return;
    ovTicks += 1;
    const over = tickOverview();
    if (Date.now() - ovLoadedAt > 120000) loadOverview();        // отметки и табель — раз в две минуты
    else if (over || ovTicks % 30 === 0) renderOverviewNow();    // кто на уроке — раз в полминуты
  }, 1000);
}
