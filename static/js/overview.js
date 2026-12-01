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
 *  lessons — уроки отчёта «Отметок» за месяц (сервер, service.month_report): и из бота, и по расписанию
 *  (source = "schedule": до даты «Часы по отметкам — с…» и у тех, кто в боте не отмечается).
 *  Засчитанные — их часы (hours), остальные — сколько ожидается: asHour — урок = час, иначе по длительности.
 *  Строки школ — каждая школа, где человек учитель (даже без часов): видно, что в школе нет его уроков.
 *  Замена (original_teacher) — отдельной строкой, а не в строке школы.
 *  Дни после today пустые: в табеле — только то, что уже было, и сегодняшний день. */
function timesheet({ lessons, schools, users, month, today, asHour = true }) {
  const days = monthDays(month).map((day) => ({ ...day, today: day.iso === today }));
  const at = new Map(days.map((day, i) => [day.iso, i]));
  const schoolName = new Map((schools || []).map((s) => [s.id, s.name]));
  const userOf = new Map((users || []).map((u) => [u.id, u]));
  const rows = new Map();

  const rowOf = (id, name) => {
    if (!rows.has(id)) {
      const user = userOf.get(id);
      const row = { user_id: id, name: user?.name || name || "", tracked: Boolean(user?.checkin_tracked),
                    cells: ovBlank(days.length), schools: new Map(), subs: null };
      // Все школы, где человек учитель — строкой, даже без уроков
      for (const [sid, posts] of Object.entries(user?.posts || {})) {
        const schoolId = Number(sid);
        if (posts.includes("teacher") && schoolName.has(schoolId)) {
          row.schools.set(schoolId, { school_id: schoolId, name: schoolName.get(schoolId), cells: ovBlank(days.length) });
        }
      }
      rows.set(id, row);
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

  for (const lesson of lessons || []) {
    const i = at.get(lesson.date);
    if (i === undefined || lesson.user_id === null || lesson.user_id === undefined) continue;
    if (today && lesson.date > today) continue;             // будущие дни пустые: этих часов ещё нет
    const row = rowOf(lesson.user_id, lesson.teacher);
    const expected = asHour ? 1 : (lesson.duration_minutes || 0) / 60;
    const counted = Number(lesson.hours) || 0;
    let kind, hours;
    if (counted > 0) { kind = "done"; hours = counted; }
    else if (lesson.state === "cancelled") continue;
    else if (lesson.hours_override === 0) continue;       // ручные 0 ч — урок не считается
    else if (lesson.state === "missing" || lesson.state === "review") { kind = "bad"; hours = expected; }
    else { kind = "ahead"; hours = expected; }
    put(row, i, kind, hours, { id: lesson.id ?? null, entry_ids: lesson.entry_ids || [], date: lesson.date,
                               source: lesson.source || "checkin", user_id: lesson.user_id,
                               start: lesson.start, end: lesson.end, school: lesson.school, cls: lesson.class,
                               state: lesson.state, label: lesson.status_label || "", sub: lesson.original_teacher || "" },
        lesson.school_id, lesson.school, Boolean(lesson.original_teacher));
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

/** Засчитанные часы человека за месяц — строка под именем в «Сейчас на занятии». */
function ovMonthHours(row) {
  return { hours: row ? row.total.done : 0, soft: false };
}

/* ── Данные ───────────────────────────────────────────────── */

let ovMonth = null;            // выбранный месяц табеля «ГГГГ-ММ»; null — текущий
let ovReports = {};            // месяц → уроки отчёта «Отметок» (или [] — если не загрузились)
let ovAsHour = true;           // настройка «Отметок» «Урок считается за час»
let ovSince = "";              // настройка «Часы по отметкам — с даты»: раньше — по расписанию
let ovWeekly = {};             // месяц → нагрузка в учебную неделю по расписанию (отчёт «Отметок»)
let ovHolidays = {};           // месяц → каникулы и праздники из календаря «Отметок» (kind = holiday)
let ovSheets = {};             // месяц → посчитанный табель
let ovLoadedAt = 0;

function ovToday() { return isoDate(new Date()); }
function ovThisMonth() { return ovToday().slice(0, 7); }

async function loadOverviewReport(month) {
  const last = monthDays(month).slice(-1)[0].iso;
  const [report, calendar] = await Promise.all([
    api(`/api/checkin/report?month=${month}`).catch(() => null),
    api(`/api/checkin/exceptions?date_from=${month}-01&date_to=${last}`).catch(() => null),
  ]);
  ovReports[month] = report ? report.lessons || [] : ovReports[month] || [];
  if (report) ovWeekly[month] = report.weekly || [];
  if (calendar) ovHolidays[month] = (calendar.exceptions || []).filter((e) => e.kind === "holiday");
  delete ovSheets[month];
}

const OV_SCOPES = { school: "школьные классы", kindergarten: "детские сады и группы" };

/** Каникулы и праздники на день: «Каникулы — все школы, школьные классы», «Навруз — Genesis»; пусто — учебный день. */
function holidayTitle(month, iso) {
  return (ovHolidays[month] || []).filter((h) => h.date_from <= iso && iso <= h.date_to)
    .map((h) => `${h.reason || "Каникулы"} — ${h.school || "все школы"}${OV_SCOPES[h.scope] ? `, ${OV_SCOPES[h.scope]}` : ""}`).join("; ");
}

/** Касаются ли каникулы этого дня школы: её саму (или всех) и её вида — «школьные классы» не про детский сад. */
function holidayFor(iso, schoolId) {
  const garden = isKindergarten(schoolById(schoolId));
  return (ovHolidays[iso.slice(0, 7)] || []).some((h) => h.date_from <= iso && iso <= h.date_to
    && (h.school_id === null || h.school_id === undefined || h.school_id === schoolId)
    && (!h.scope || (h.scope === "kindergarten") === garden));
}

async function loadOverview() {
  if (!isAdmin() || !$("page-overview")) return;
  ovLoadedAt = Date.now();
  const month = ovMonth || ovThisMonth();
  const jobs = [loadPresence(), loadOverviewReport(ovThisMonth()), refreshCheckinBadge()];
  if (month !== ovThisMonth()) jobs.push(loadOverviewReport(month));
  jobs.push(api("/api/checkin/settings").then((data) => {
    ovAsHour = data.values?.lesson_as_hour !== false;
    ovSince = data.values?.checkin_since || "";
  }).catch(() => {}));
  await Promise.all(jobs);
  ovSheets = {};
  renderOverview();
}

function overviewSheet(month) {
  if (!ovSheets[month]) {
    ovSheets[month] = timesheet({ lessons: ovReports[month] || [], schools: state.schools, users: state.users || [],
                                  month, today: ovToday(), asHour: ovAsHour });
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
  const { hours } = ovMonthHours(row);
  return `${ovNum(hours)} ч в ${OV_IN_MONTH[Number(ovToday().slice(5, 7)) - 1]}`;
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
      <small>${grand.ahead || grand.bad ? `засчитано; впереди и без отметки — ещё ${ovNum(grand.ahead + grand.bad)}` : "засчитано"}</small></div>
    <button type="button" class="tile tile-btn" onclick="switchPage('prizes')"><span>Призы ждут выдачи</span><b>${waiting}</b>
      <small>${waiting ? "ученики купили сами" : "покупок нет"}</small></button>`;

  const rows = g.lesson.map((item) => {
    const lesson = item.p.moment.lesson;
    return `
      <div class="ov-row">
        ${staffAvatar(item.user)}
        <span class="ov-who"><button type="button" class="link" onclick="openStaffPage(${item.user.id})">${escapeHtml(item.user.name)}</button><small>${ovHoursLine(item.row)}</small></span>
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

/** schoolIds — школы строки: клетка заштрихована, если каникулы касаются их всех (null — по шапке дня). */
function ovCells(cells, days, userId = null, schoolIds = null) {
  return cells.map((cell, i) => {
    const day = days[i];
    const kind = ovCellKind(cell);
    const hol = day.hol && (!schoolIds || (schoolIds.length > 0 && schoolIds.every((id) => holidayFor(day.iso, id))));
    const cls = `c ${kind} ${day.today ? "today" : ""} ${day.wd >= 6 ? "we" : ""} ${hol ? "hol" : ""}`;
    if (!kind) return `<td class="${cls}"></td>`;
    const text = ovNum(ovAll(cell));
    const title = escapeHtml(ovCellTitle(cell, day));
    return userId === null
      ? `<td class="${cls}" title="${title}">${text}</td>`
      : `<td class="${cls}"><button type="button" title="${title}" onclick="openSheetDay(${userId}, '${day.iso}')">${text}</button></td>`;
  }).join("");
}

/** Нагрузка в учебную неделю по расписанию (по ней считается зарплата): человек целиком или одна школа. */
function ovWeekHours(month, userId, schoolId = null) {
  const row = (ovWeekly[month] || []).find((w) => w.user_id === userId);
  if (!row) return 0;
  return schoolId === null ? row.hours : (row.schools.find((s) => s.school_id === schoolId) || {}).hours || 0;
}

function ovWeekCell(hours, strong) {
  const text = hours ? `${ovNum(hours)}&nbsp;ч` : "—";
  return `<td class="ov-week">${strong && hours ? `<b>${text}</b>` : text}</td>`;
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
  // Занятия, записанные на администратора (старое умолчание расписания), в часах не считаются
  const admins = new Set((state.users || []).filter((u) => u.role === "superadmin").map((u) => u.id));
  const onAdminCount = (state.schedule || []).filter((e) => admins.has(e.user_id) && !(e.valid_to && e.valid_to < ovToday())).length;
  $("ovLegendNote").textContent = `В клетке — часы за день: ${ovAsHour ? "урок = час" : "по длительности уроков"}.`
    + " «В неделю» — часы в учебную неделю по действующему расписанию: по ним считается зарплата."
    + (ovSince ? ` До ${dotted(ovSince)} — по действующему расписанию, с этого дня — по отметкам в боте.` : "")
    + " Кто в боте не отмечается — по расписанию. Нажмите на клетку — уроки этого дня."
    + (onAdminCount ? ` В расписании ${onAdminCount} ${plural(onAdminCount, "занятие записано", "занятия записаны", "занятий записано")}`
      + " на администратора — они не считаются: поставьте учителя в «Расписании»." : "");
  $("ovExcel").href = `${BASE}/api/checkin/report.xlsx?month=${month}`;
  if (!sheet.rows.length) {
    host.innerHTML = `<div class="card empty">${icon("users", "ic ic-xl")}<b>Учителей пока нет</b>Добавьте сотрудников в разделе «Школы».</div>`;
    return;
  }
  // Каникулы и праздники — день отмечен в шапке и бледной колонкой; часы в эти дни не считаются
  const days = sheet.days.map((day) => ({ ...day, hol: holidayTitle(month, day.iso) }));
  sheet.days = days;
  const head = days.map((day) => `<th class="d ${day.today ? "today" : ""} ${day.wd >= 6 ? "we" : ""} ${day.hol ? "hol" : ""}" scope="col"
      ${day.hol ? `title="${escapeHtml(day.hol)}"` : ""}>
      <span>${OV_WEEKDAYS[day.wd - 1]}</span><b>${day.d}</b>${day.hol ? `<i class="hol-mark" aria-label="${escapeHtml(day.hol)}"></i>` : ""}</th>`).join("");
  const body = sheet.rows.map((row) => {
    const single = row.schools.length === 1 && !row.subs ? row.schools[0].name : "";
    const note = [single, row.tracked ? "" : "по расписанию"].filter(Boolean).join(" · ");
    const subRows = single ? "" : row.schools.map((s) => `
      <tr class="ov-s"><th class="ov-name" scope="row">${escapeHtml(s.name)}</th>${ovCells(s.cells, sheet.days, null, [s.school_id])}${ovWeekCell(ovWeekHours(month, row.user_id, s.school_id), false)}${ovTotalCell(s.total, false)}</tr>`).join("");
    const subs = row.subs ? `
      <tr class="ov-s sub"><th class="ov-name" scope="row">замена</th>${ovCells(row.subs.cells, sheet.days)}<td class="ov-week"></td>${ovTotalCell(row.subs.total, false)}</tr>` : "";
    return `
      <tr class="ov-t"><th class="ov-name" scope="row"><b><button type="button" class="link ov-person" onclick="openStaffPage(${row.user_id})">${escapeHtml(row.name)}</button></b>${note ? `<small>${escapeHtml(note)}</small>` : ""}</th>
        ${ovCells(row.cells, sheet.days, row.user_id, row.schools.map((s) => s.school_id))}${ovWeekCell(ovWeekHours(month, row.user_id), true)}${ovTotalCell(row.total, true)}</tr>${subRows}${subs}`;
  }).join("");
  host.innerHTML = `
    <div class="card ov-sheet-wrap" id="ovSheetWrap" tabindex="0" role="region" aria-label="Табель за ${escapeHtml(monthLabel(month))}">
      <table class="ov-sheet">
        <thead><tr><th class="ov-name" scope="col">Преподаватель</th>${head}<th class="ov-week" scope="col" title="Часов в учебную неделю по расписанию — по ним считается зарплата" aria-label="В неделю"><span class="ov-wide">В неделю</span><span class="ov-narrow" aria-hidden="true">Нед.</span></th><th class="ov-sum" scope="col">Итого</th></tr></thead>
        <tbody>${body}</tbody>
        <tfoot><tr><th class="ov-name" scope="row">Всего за день</th>${ovCells(sheet.totals, sheet.days)}${ovWeekCell((ovWeekly[month] || []).reduce((sum, w) => sum + w.hours, 0), true)}${ovTotalCell(sheet.grand, true)}</tr></tfoot>
      </table>
    </div>`;
  // К сегодняшнему дню: он не должен прятаться за закреплённой колонкой с именами
  const wrap = $("ovSheetWrap"), today = wrap.querySelector("th.d.today"), name = wrap.querySelector("th.ov-name");
  if (today && name) wrap.scrollLeft = Math.max(0, today.offsetLeft - name.offsetWidth - today.offsetWidth * 3);
}

let ovDay = null;              // открытый день табеля: { userId, iso, lessons } — для «Передать» и «Убрать»

/** Уроки учителя за день — по нажатию на клетку: передать урок другому, убрать, подробнее. */
function openSheetDay(userId, iso) {
  const sheet = overviewSheet(iso.slice(0, 7));
  const row = sheet.rows.find((r) => r.user_id === userId);
  const cell = row?.cells[Number(iso.slice(8, 10)) - 1];
  if (!cell) return;
  const chip = { done: "ok", bad: "missing", ahead: "", soft: "" };
  const lessons = cell.lessons.slice().sort((a, b) => clockMinutes(a.start) - clockMinutes(b.start));
  ovDay = { userId, iso, name: row.name, lessons };
  const list = lessons.map((l, i) => `
    <div class="ov-day-row">
      <span class="ov-day-time">${escapeHtml(l.start)}–${escapeHtml(l.end)}</span>
      <span class="ov-day-what"><b>${escapeHtml(l.cls || "Урок")}</b><small>${escapeHtml(l.school)}${l.sub ? ` · замена за: ${escapeHtml(l.sub)}` : ""}</small></span>
      <span class="ck-chip ${chip[l.kind]}">${escapeHtml(l.label || "по плану")}</span>
      <span class="ov-day-h">${ovNum(l.hours)}&nbsp;ч</span>
      <span class="ov-day-acts">
        <button type="button" class="btn btn-ghost btn-sm" onclick="openSheetAction('transfer', ${i})">${icon("users", "ic ic-sm")}Передать…</button>
        <button type="button" class="btn btn-danger-quiet btn-sm" onclick="openSheetAction('void', ${i})">${icon("trash", "ic ic-sm")}Убрать</button>
        ${l.id ? `<button type="button" class="btn btn-link btn-sm" onclick="openSheetLesson(${l.id})">Подробнее</button>` : ""}
      </span>
    </div>`).join("");
  showInfo(`${row.name} · ${formatDay(iso, { weekday: true, year: false })}`, `
    <div class="ov-day">${list}</div>
    <p class="field-hint">«Передать» — урок провёл другой учитель, час уходит ему. «Убрать» — урок не считается.
      ${lessons.some((l) => l.source === "schedule") ? "Уроки «по расписанию» — без отметки в боте." : ""}</p>
    <button class="btn btn-ghost btn-sm" onclick="openOverviewDay('${iso}')">${icon("check-circle", "ic ic-sm")}Открыть этот день в «Отметках»</button>`);
}

/* ── Каникулы и праздники (календарь «Отметок», kind = holiday) ── */

function renderSheetHolidays() {
  const month = ovMonth || ovThisMonth();
  const list = (ovHolidays[month] || []).slice().sort((a, b) => a.date_from.localeCompare(b.date_from));
  $("sheetHolList").innerHTML = list.length ? list.map((h) => `
    <div class="ov-hol-row">
      <span><b>${escapeHtml(h.reason || "Каникулы")}</b>
        <small>${escapeHtml(dotted(h.date_from))}${h.date_to !== h.date_from ? `–${escapeHtml(dotted(h.date_to))}` : ""} · ${escapeHtml(h.school || "все школы")} · ${escapeHtml(OV_SCOPES[h.scope] || "для всех")}</small></span>
      <button type="button" class="btn btn-danger-quiet btn-sm" onclick="deleteSheetHoliday(${h.id})">${icon("trash", "ic ic-sm")}Убрать</button>
    </div>`).join("") : `<p class="cp-hint">В ${OV_IN_MONTH[Number(month.slice(5, 7)) - 1]} каникул нет.</p>`;
}

function openSheetHoliday() {
  const month = ovMonth || ovThisMonth();
  $("sheetHolName").value = "Каникулы";
  $("sheetHolFrom").value = "";
  $("sheetHolTo").value = "";
  $("sheetHolSchool").innerHTML = `<option value="">Все школы и сады</option>` +
    (state.schools || []).map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join("");
  $("sheetHolScope").value = "school";
  $("sheetHolFrom").min = `${month}-01`;
  renderSheetHolidays();
  openModal("modalSheetHoliday");
  $("sheetHolFrom").focus();
}

async function refreshSheetMonth() {
  const month = ovMonth || ovThisMonth();
  await loadOverviewReport(month);
  if (month !== ovThisMonth()) await loadOverviewReport(ovThisMonth());
  renderOverview();
  if ($("modalSheetHoliday").classList.contains("open")) renderSheetHolidays();
}

async function saveSheetHoliday() {
  const from = $("sheetHolFrom").value;
  const to = $("sheetHolTo").value || from;
  const reason = $("sheetHolName").value.trim() || "Каникулы";
  if (!from) return toast("Укажите, с какого дня каникулы", "error");
  if (to < from) return toast("«По» не может быть раньше «с»", "error");
  const school = $("sheetHolSchool").value;
  try {
    await api("/api/checkin/exceptions", {
      method: "POST",
      json: { kind: "holiday", date_from: from, date_to: to, school_id: school ? parseInt(school, 10) : null, reason,
              scope: $("sheetHolScope").value },
    });
    $("sheetHolFrom").value = "";
    $("sheetHolTo").value = "";
    await refreshSheetMonth();
    toast(`${reason}: ${dotted(from)}${to !== from ? `–${dotted(to)}` : ""} — часы не считаются`, "success");
  } catch (error) {
    toast(error.message, "error");
  }
}

async function deleteSheetHoliday(id) {
  try {
    await api(`/api/checkin/exceptions/${id}`, { method: "DELETE" });
    await refreshSheetMonth();
    toast("Каникулы убраны — часы в эти дни снова считаются", "success");
  } catch (error) {
    toast(error.message, "error");
  }
}

function openSheetLesson(id) {
  closeModal("modalInfo");                   // окно урока из «Отметок» — поверх, а не под ним
  openCheckinLesson(id);
}

/** Учителя, кому можно передать урок: с должностью «учитель», без администратора. */
function sheetTeachers(exceptId) {
  return (state.users || []).filter((u) => u.role !== "superadmin" && u.id !== exceptId
    && Object.values(u.posts || {}).some((posts) => posts.includes("teacher")))
    .sort((a, b) => String(a.name).localeCompare(String(b.name), "ru"));
}

let ovAction = null;           // { kind: "transfer" | "void", lesson }

function openSheetAction(kind, index) {
  const lesson = ovDay?.lessons[index];
  if (!lesson) return;
  ovAction = { kind, lesson };
  closeModal("modalInfo");
  const what = `${ovDay.name}, ${formatDay(lesson.date, { weekday: true, year: false })} ${lesson.start}–${lesson.end} · ${lesson.cls || "урок"} · ${lesson.school}`;
  $("sheetActTitle").textContent = kind === "transfer" ? "Передать урок другому учителю" : "Убрать урок из табеля";
  $("sheetActSub").textContent = kind === "transfer"
    ? `${what}. Сейчас урок записан на: ${ovDay.name}. Час уйдёт выбранному учителю.`
    : `${what}. Урок не будет считаться; вернуть — в «Отметках».`;
  $("sheetActTeacherField").hidden = kind !== "transfer";
  $("sheetActTeacher").innerHTML = sheetTeachers(lesson.user_id)
    .map((u) => `<option value="${u.id}">${escapeHtml(u.name)}</option>`).join("");
  $("sheetActReason").value = "";
  $("sheetActSave").textContent = kind === "transfer" ? "Передать" : "Убрать";
  $("sheetActSave").className = kind === "transfer" ? "btn" : "btn btn-danger";
  openModal("modalSheetAction");
  (kind === "transfer" ? $("sheetActTeacher") : $("sheetActReason")).focus();
}

async function saveSheetAction() {
  if (!ovAction) return;
  const { kind, lesson } = ovAction;
  const reason = $("sheetActReason").value.trim();
  if (!reason) return toast("Укажите причину — она попадёт в историю правок", "error");
  const json = lesson.id ? { lesson_id: lesson.id, reason } : { entry_ids: lesson.entry_ids, date: lesson.date, reason };
  if (kind === "transfer") {
    json.user_id = parseInt($("sheetActTeacher").value, 10);
    if (!json.user_id) return toast("Выберите учителя", "error");
  }
  try {
    await api(`/api/checkin/timesheet/${kind}`, { method: "POST", json });
    closeModal("modalSheetAction");
    const month = lesson.date.slice(0, 7);
    await loadOverviewReport(month);
    if (month !== ovThisMonth()) await loadOverviewReport(ovThisMonth());
    renderOverview();
    toast(kind === "transfer" ? `Урок передан: ${$("sheetActTeacher").selectedOptions[0]?.textContent || ""}` : "Урок убран из табеля", "success");
  } catch (error) {
    toast(error.message, "error");
  }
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
