/* «Главная» — рабочий стол учителя (MDs/08-teacher-desk.md, этап 1).

   Всё считается в браузере из уже загруженного: state (/api/state) и /api/checkin/my (часы).
   Чистые функции в начале файла получают данные и «сейчас» аргументами (today — «ГГГГ-ММ-ДД»,
   minutes — минуты от полуночи), не трогают DOM, state и часы — их проверяет tests/test_frontend.py
   через Node. Ниже — отрисовка страницы.

   «Мой урок» — занятие расписания, где учитель я; руководству центра — уроки всех учителей
   выбранной школы. Во «Всех школах» — по всем школам, где я веду уроки (у урока — его школа). Объединённые классы (одна клетка таблицы) — один урок, как на плитках журнала.
   Подключается после schedule.js, bell.js, checkin.js, checkin-page.js и cabinet.js. */

const HOME_MISSED_DAYS = 14;      // «Не отмечены» — за последние две недели
const HOME_ACTIVITY_WEEKS = 16;   // сетка «Активность»; на телефоне видны последние 8
const HOME_TODO_MAX = 8;          // «Что осталось сделать» — дальше «ещё N»
const HOME_MONTHS_SHORT = ["янв", "фев", "мар", "апр", "май", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];

let homeMonthOffset = 0;          // «Итоги месяца»: 0 — этот месяц, −1 — прошлый
let homeCheckin = null;           // /api/checkin/my за текущий месяц: { month, at, data } или { month, at, error }
let homeCheckinLoading = false;

/* ── Чистые функции ───────────────────────────────────────── */

/** Понедельник недели, в которую входит дата. */
function weekMonday(iso) {
  return shiftDay(iso, 1 - isoWeekday(iso));
}

/** Уроки по расписанию с from по to включительно.
 *  entries — занятия расписания (уже отобранные: мои или всей школы), lessons — записи журнала.
 *  На дату — занятия этого дня недели, действующие в эту дату (entryShownOn). Занятия одной клетки
 *  таблицы (один номер урока) — один общий урок. У урока:
 *    dueIds — классы, у которых занятие к этой дате уже было в расписании (как entryState:
 *             внесённое в среду не «пропущено» в понедельник);
 *    held   — у всех этих классов есть запись урока за дату. */
function homeOccurrences(entries, lessons, from, to) {
  const held = new Set((lessons || []).map((l) => `${l.class_id}|${l.date}`));
  const result = [];
  for (let day = from; day <= to; day = shiftDay(day, 1)) {
    const weekday = isoWeekday(day);
    const groups = new Map();
    for (const entry of entries || []) {
      if (entry.weekday !== weekday || !entryShownOn(entry, day)) continue;
      // Урок вдвоём в другое время — занятия обоих учителей, урок один
      const key = entry.lesson ? `cell${entry.lesson}` : `at${entry.class_id}|${entry.start}|${entry.end}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(entry);
    }
    for (const group of groups.values()) {
      const due = group.filter((e) => day >= String(e.created_at || "").slice(0, 10));
      result.push({
        date: day,
        start: group[0].start,
        end: group[0].end,
        lesson: group[0].lesson || null,
        entries: group,
        classIds: [...new Set(group.map((e) => e.class_id))],
        dueIds: [...new Set(due.map((e) => e.class_id))],
        held: due.length > 0 && due.every((e) => held.has(`${e.class_id}|${day}`)),
      });
    }
  }
  return result.sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start));
}

/** Урок по расписанию уже прошёл: дата раньше сегодняшней или сегодня, и время конца наступило. */
function isPassed(item, today, minutes) {
  return item.date < today || (item.date === today && clockMinutes(item.end) <= minutes);
}

/** Урок должен был пройти и считается в счётчиках: прошёл и занятие тогда уже было в расписании. */
function isDue(item, today, minutes) {
  return item.dueIds.length > 0 && isPassed(item, today, minutes);
}

/** Неотмеченные уроки за последние days дней (считая сегодня) — новые сверху. */
function missedLessons(occurrences, today, minutes, days = HOME_MISSED_DAYS) {
  const from = shiftDay(today, 1 - days);
  return occurrences.filter((o) => o.date >= from && isDue(o, today, minutes) && !o.held).reverse();
}

/** «X из Y» на этой неделе: сколько отмечено из уроков, которые по расписанию прошли
 *  с понедельника по сейчас. prev — то же на прошлой неделе к тому же дню и времени. */
function weekProgress(occurrences, today, minutes) {
  const count = (day) => {
    const due = occurrences.filter((o) => o.date >= weekMonday(day) && o.date <= day && isDue(o, day, minutes));
    return { due: due.length, done: due.filter((o) => o.held).length };
  };
  const now = count(today);
  const before = count(shiftDay(today, -7));
  return { done: now.done, due: now.due, prevDone: before.done, prevDue: before.due, delta: now.done - before.done };
}

/** Дней подряд: учебные дни (когда у меня были уроки), в которые отмечены все уроки.
 *  Дни без уроков (выходные) серию не прерывают. Сегодня засчитывается, когда отмечено всё,
 *  и не обрывает серию, пока не кончился. */
function markStreak(occurrences, today) {
  const byDay = new Map();
  for (const o of occurrences) {
    if (!o.dueIds.length || o.date > today) continue;
    if (!byDay.has(o.date)) byDay.set(o.date, []);
    byDay.get(o.date).push(o);
  }
  let streak = 0;
  for (const day of [...byDay.keys()].sort().reverse()) {
    const all = byDay.get(day).every((o) => o.held);
    if (day === today) {
      if (all) streak += 1;
      continue;
    }
    if (!all) break;
    streak += 1;
  }
  return streak;
}

/** Сетка «Активность»: weeks колонок-недель (с понедельника), в каждой 7 дней.
 *  count — сколько уроков отмечено в этот день (общий урок объединённых классов — один);
 *  level — ступень 0–4 от самого насыщенного дня; future — день ещё не наступил.
 *  month — «ГГГГ-ММ» у недели, где начинается месяц (и у первой колонки), иначе null. */
function activityGrid(lessons, today, weeks) {
  const counts = new Map();
  const seen = new Set();
  for (const lesson of lessons || []) {
    const key = lesson.group ? `g${lesson.group}` : `l${lesson.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    counts.set(lesson.date, (counts.get(lesson.date) || 0) + 1);
  }
  const first = shiftDay(weekMonday(today), -7 * (weeks - 1));
  const columns = [];
  let max = 0;
  for (let w = 0; w < weeks; w++) {
    const monday = shiftDay(first, 7 * w);
    const days = [];
    for (let i = 0; i < 7; i++) {
      const date = shiftDay(monday, i);
      const future = date > today;
      const count = future ? 0 : counts.get(date) || 0;
      max = Math.max(max, count);
      days.push({ date, count, future, level: 0 });
    }
    const start = days.find((d) => d.date.endsWith("-01"));
    columns.push({ monday, days, month: start ? start.date.slice(0, 7) : w === 0 ? monday.slice(0, 7) : null });
  }
  for (const column of columns) {
    for (const day of column.days) day.level = day.count ? Math.max(1, Math.ceil((day.count / max) * 4)) : 0;
  }
  return { columns, max, total: [...counts.entries()].filter(([d]) => d >= first && d <= today).reduce((s, [, n]) => s + n, 0) };
}

/** Следующий учебный день школы: days 5 — без субботы и воскресенья, 6 — с субботой. */
function nextSchoolDay(today, days) {
  let day = shiftDay(today, 1);
  while (isoWeekday(day) > (days || 5)) day = shiftDay(day, 1);
  return day;
}

/** «2-й урок» или время начала, если занятие не по звонкам. */
function homeLessonLabel(item) {
  return item.lesson ? lessonLabel(schoolById(item.school ?? activeSchool), item.lesson) : item.start;
}

/* ── Страница ─────────────────────────────────────────────── */

function homeNow() {
  const now = new Date();
  return { now, today: isoDate(now), minutes: now.getHours() * 60 + now.getMinutes() };
}

function homeMonthKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

/** Занятия «Главной» в школе: мои; руководству центра — всех учителей. */
function homeEntries(schoolId = activeSchool) {
  const all = schoolSchedule(schoolId);
  return isAdmin() ? all : all.filter((e) => e.user_id === state.me?.id);
}

/** Уроки по расписанию с from по to во всех школах «Главной» (выбранной или всех, где я веду
 *  уроки). Номера уроков у школ свои — уроки считаются по школам, у каждого — school. */
function homeItems(from, to) {
  return teachSchools()
    .flatMap((s) => homeOccurrences(homeEntries(s.id), state.lessons, from, to).map((o) => ({ ...o, school: s.id })))
    .sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start));
}

/** Классы школ «Главной» — для записей журнала и итогов месяца. */
function homeClassIds() {
  return new Set(teachSchools().flatMap((s) => sortedClasses(s.id)).map((c) => c.id));
}

/** Записи уроков, которые я отметил в этой школе (руководству центра — все). */
function homeMarked() {
  const ids = homeClassIds();
  return (state.lessons || []).filter((l) => ids.has(l.class_id) && (isAdmin() || l.user_id === state.me?.id));
}

/** Классы урока по порядку списка классов: «5-А + 5-Б». */
function homeClassNames(item) {
  const order = new Map(scopeClasses().map((c, i) => [c.id, i]));
  return entriesName([...item.entries].sort((a, b) => (order.get(a.class_id) ?? 0) - (order.get(b.class_id) ?? 0)));
}

/** Подпись урока: кабинет, номер урока, учитель (руководству центра). */
function homeLessonMeta(item, { withNumber = true } = {}) {
  const room = lessonRoom(item.entries);
  const teachers = isAdmin() ? [...new Set(item.entries.map((e) => staffName(e.user_id)).filter(Boolean))] : [];
  const tag = tagById(item.entries[0]?.tag)?.name || "";       // «Робототехника» — какой это урок
  const school = allSchools() ? schoolById(item.school)?.name || "" : "";   // во «Всех школах» — чей урок
  return [school, tag, withNumber && item.lesson ? homeLessonLabel(item) : "", room ? `каб. ${room}` : "", ...teachers]
    .filter(Boolean).map(escapeHtml).join(" · ");
}

async function loadHome() {
  renderHome();
  loadDeskHome();                   // «Задачи» на «Главной» — своим запросом, не ждёт отметок
  loadPlans();                      // план занятий школы — «По плану» в «Итогах месяца»
  const month = homeMonthKey(new Date());
  const fresh = homeCheckin && homeCheckin.month === month && Date.now() - homeCheckin.at < 5 * 60000;
  if (fresh || homeCheckinLoading) return;
  homeCheckinLoading = true;
  try {
    homeCheckin = { month, at: Date.now(), data: await api(`/api/checkin/my?month=${month}`) };
  } catch (error) {
    homeCheckin = { month, at: Date.now(), error: true };
  } finally {
    homeCheckinLoading = false;
  }
  if (currentPage() === "home") renderHome();
}

function pickHomeMonth(offset) {
  homeMonthOffset = offset;
  renderHome();
}

/** Открыть журнал класса (или общий урок) на дату урока. */
function openJournalAt(date, ids) {
  leaveDraftGuard(() => {
    // Класс другой школы (из «Всех школ» или задачи) — в его школу на время
    const school = classById(ids[0])?.school_id;
    if (school !== undefined && school !== activeSchool) visitSchool(school, { render: false });
    draft = {};
    draftMarks = {};
    jointClasses = null;
    journalView = "home";
    showPage("journal");
    setLessonDate(date);
    if (ids.length > 1) openJoint(ids);
    else selectClass(ids[0]);
  });
}

function renderHome() {
  if (!$("homeCounters")) return;
  const me = state.me || {};
  const schools = teachSchools();
  const school = schoolById(activeSchool);
  const { now, today, minutes } = homeNow();

  $("homeDate").textContent = formatDay(today, { weekday: true, year: false });
  $("homeGreeting").textContent = me.name ? `Здравствуйте, ${me.name}` : "Здравствуйте";
  $("homeSchool").textContent = allSchools()
    ? `Все школы · ${schools.length} ${plural(schools.length, "школа", "школы", "школ")}` : school?.name || "";
  $("homePosts").textContent = schools.length ? postsLabel(me) : "";
  renderBell($("homeBell"), bellSchool());

  if (!schools.length) {
    $("homeQuick").innerHTML = "";
    $("homeCounters").innerHTML = `<div class="tile home-note">${escapeHtml(isAdmin()
      ? "Школ пока нет — добавьте первую в меню «Школа»." : "Вам пока не открыта ни одна школа.")}</div>`;
    for (const id of ["homeTodo", "homeToday", "homeNext", "homeMonth", "homeActivity"]) $(id).innerHTML = "";
    renderHomeTasks();
    return;
  }

  // Уроки отмечаются в любой школе (в школе без наград — посещаемостью); звёзды и призы — только с наградами
  const withStars = rewardsHere();
  // Следующий учебный день — по самой длинной неделе среди школ (у одной из них может быть суббота)
  const nextDay = nextSchoolDay(today, Math.max(...schools.map((s) => s.days || 5)));
  const from = shiftDay(weekMonday(today), -7 * (HOME_ACTIVITY_WEEKS - 1));
  const occurrences = homeItems(from, nextDay);
  const missed = missedLessons(occurrences, today, minutes);
  const waiting = withStars ? schoolOrders("waiting").length : 0;

  renderHomeQuick(waiting);
  renderHomeCounters(occurrences, missed, { today, minutes, now });
  if (!schoolPlans()) loadPlans();  // сменили школу — план занятий этой школы
  renderHomeTodo(missed, waiting, today);
  renderHomeTasks();
  renderHomeDay($("homeToday"), occurrences.filter((o) => o.date === today), { today, minutes, open: true });
  $("homeNextTitle").textContent = nextDay === shiftDay(today, 1)
    ? "Уроки завтра" : `Уроки ${formatDay(nextDay, { weekday: true, year: false })}`;
  renderHomeDay($("homeNext"), occurrences.filter((o) => o.date === nextDay), { today, minutes, open: false });
  renderHomeMonth(now, withStars);
  renderHomeActivity(today);
}

function renderHomeQuick(waiting) {
  const tiles = [
    { page: "journal", icon: "book", title: "Журнал", hint: "звёзды и ученики" },
    { page: "schedule", icon: "clock", title: "Расписание", hint: "уроки по дням" },
    { page: "monitor", icon: "activity", title: "Опросы", hint: "мониторинг на уроке" },
  ];
  if (rewardsHere()) {
    tiles.push({ page: "prizes", icon: "gift", title: "Призы", alert: waiting > 0,
                 hint: waiting ? `${waiting} ${plural(waiting, "ждёт", "ждут", "ждут")} выдачи` : "витрина школы" });
  }
  if (!rewardsHere()) tiles[0].hint = "посещаемость и ученики";
  $("homeQuick").innerHTML = tiles.map((t) => `
    <button type="button" class="home-quick-btn ${t.alert ? "alert" : ""}" onclick="switchPage('${t.page}')">
      ${icon(t.icon)}<span><b>${escapeHtml(t.title)}</b><small>${escapeHtml(t.hint)}</small></span>
    </button>`).join("");
}

function renderHomeCounters(occurrences, missed, { today, minutes, now }) {
  const tiles = [];
  tiles.push(`<div class="tile">
    <span>Не отмечены</span><b>${missed.length}</b>
    ${missed.length ? `<small>проведены, но не отмечены в журнале</small>` : `<small class="home-ok">всё отмечено</small>`}
  </div>`);
  const week = weekProgress(occurrences, today, minutes);
  const share = week.due ? Math.round((week.done / week.due) * 100) : 0;
  const delta = week.delta > 0 ? `+${week.delta}` : week.delta < 0 ? `−${-week.delta}` : "0";
  tiles.push(`<div class="tile">
    <span>На этой неделе</span><b>${week.done} <span class="home-of">из ${week.due}</span></b>
    <span class="meter" role="img" aria-label="Отмечено ${week.done} из ${week.due}"><i style="width: ${share}%"></i></span>
    <small>к прошлой неделе ${delta}</small>
  </div>`);
  const streak = markStreak(occurrences, today);
  tiles.push(`<div class="tile">
    <span>Дней подряд</span><b>${streak}</b>
    <small>${streak ? "учебные дни, когда отмечены все уроки" : "отметьте все уроки дня"}</small>
  </div>`);
  tiles.push(homeHoursTile(now));
  $("homeCounters").innerHTML = tiles.join("");
}

/** Часы за месяц — по отметкам в боте; кто не отмечается (или ответа нет) — уроки по журналу. */
function homeHoursTile(now) {
  const data = homeCheckin && !homeCheckin.error && homeCheckin.month === homeMonthKey(now) ? homeCheckin.data : null;
  if (data && data.tracked && data.summary) {
    const late = data.summary.late || 0;
    return `<div class="tile">
      <span>Часы за месяц</span><b>${ckHours(data.summary.hours)} ч</b>
      <small>опозданий: ${late}</small>
    </div>`;
  }
  const work = monthWork(isAdmin() ? null : state.me?.id, now, homeClassIds());
  return `<div class="tile">
    <span>Уроков за месяц</span><b>${work.lessons}</b>
    <small>${work.classes ? `${work.classes} ${plural(work.classes, "класс", "класса", "классов")}` : "по журналу"}</small>
  </div>`;
}

function renderHomeTodo(missed, waiting, today) {
  // Задачи на сегодня и просроченные (руководству — новые просьбы); где не успеваем по плану занятий
  const rows = [...homeDeskTodo(), ...homePlanTodo(today)];
  if (waiting) {
    rows.push(`<div class="home-todo">
      <span class="home-todo-ic">${icon("gift")}</span>
      <span class="home-what"><b>${waiting} ${plural(waiting, "приз ждёт", "приза ждут", "призов ждут")} выдачи</b>
        <small>ученики купили сами — отдайте и отметьте выдачу</small></span>
      <button type="button" class="btn btn-ghost btn-sm" onclick="switchPage('prizes')">Призы</button>
    </div>`);
  }
  for (const item of missed) {
    const [, m, d] = item.date.split("-");
    const ids = item.dueIds.length ? item.dueIds : item.classIds;
    const teacher = isAdmin() ? [...new Set(item.entries.map((e) => staffName(e.user_id)).filter(Boolean))].join(", ") : "";
    const where = allSchools() ? schoolById(item.school)?.name || "" : "";      // во «Всех школах» — чей урок
    rows.push(`<div class="home-todo">
      <span class="home-todo-ic">${icon("book")}</span>
      <span class="home-what"><b>${escapeHtml(homeClassNames(item))} · ${d}.${m} · ${escapeHtml(homeLessonLabel(item))}</b>
        <small>${[where, teacher].filter(Boolean).map((t) => `${escapeHtml(t)} · `).join("")}урок не отмечен в журнале</small></span>
      <button type="button" class="btn btn-ghost btn-sm" onclick="openJournalAt('${item.date}', [${ids.join(",")}])">Открыть журнал</button>
    </div>`);
  }
  const shown = rows.slice(0, HOME_TODO_MAX);
  const more = rows.length - shown.length;
  $("homeTodo").innerHTML = shown.length
    ? shown.join("") + (more ? `<p class="home-more">ещё ${more}</p>` : "")
    : `<p class="home-empty home-all-done">${icon("check-circle")}Всё сделано</p>`;
}

function renderHomeDay(host, items, { today, minutes, open }) {
  if (!items.length) {
    host.innerHTML = `<p class="home-empty">Уроков нет</p>`;
    return;
  }
  host.innerHTML = items.map((item) => {
    let kind = lessonTileState(item.start, item.end, item.date, today, minutes, item.held);
    if (kind === "past" && !item.dueIds.length) kind = "later";
    const label = TILE_STATE[kind] || "";
    const ids = item.dueIds.length ? item.dueIds : item.classIds;
    const meta = homeLessonMeta(item);
    const inner = `
      <span class="home-time">${escapeHtml(item.start)}<small>–${escapeHtml(item.end)}</small></span>
      <span class="home-what"><b>${escapeHtml(homeClassNames(item))}</b>${meta ? `<small>${meta}</small>` : ""}</span>
      ${label ? `<span class="home-state ${kind}">${escapeHtml(label)}</span>` : "<span></span>"}`;
    return open && canEdit()
      ? `<button type="button" class="home-row" onclick="openJournalAt('${item.date}', [${ids.join(",")}])"
           title="Открыть журнал">${inner}</button>`
      : `<div class="home-row">${inner}</div>`;
  }).join("");
}

function renderHomeMonth(now, withStars) {
  const month = new Date(now.getFullYear(), now.getMonth() + homeMonthOffset, 1);
  const work = monthWork(isAdmin() ? null : state.me?.id, month, homeClassIds());
  // Средняя посещаемость моих уроков за месяц (руководству — всех уроков школы)
  const key = homeMonthKey(month);
  const sizes = Object.fromEntries([...homeClassIds()].map((id) => [id, classStudents(id).length]));
  const rate = averageAttendance(homeMarked().filter((l) => String(l.date).startsWith(key)), sizes);
  $("homeMonthSeg").querySelectorAll("button").forEach((button, i) =>
    button.setAttribute("aria-checked", String((i === 0 ? 0 : -1) === homeMonthOffset)));
  const tiles = [
    `<div class="tile"><span>Проведено уроков</span><b>${work.lessons}</b><small>${escapeHtml(monthLabel(homeMonthKey(month)))}</small></div>`,
    `<div class="tile"><span>Классов</span><b>${work.classes}</b><small>с отмеченными уроками</small></div>`,
  ];
  tiles.push(`<div class="tile"><span>Посещаемость</span><b>${rate === null ? "—" : `${rate}%`}</b>
    <small>${isAdmin() ? "на уроках школы" : "на моих уроках"}</small></div>`);
  if (withStars) {
    tiles.push(`<div class="tile"><span>Выдано звёзд</span><b class="nw">${fmt(work.stars)}&nbsp;★</b>
      <small>за отмеченные уроки</small></div>`);
  }
  // План занятий — по действующим планам на сегодня (не зависит от выбранного месяца)
  if (homeMonthOffset === 0) tiles.push(homePlanTile(homeNow().today));
  $("homeMonth").innerHTML = tiles.join("");
}

function renderHomeActivity(today) {
  const grid = activityGrid(homeMarked(), today, HOME_ACTIVITY_WEEKS);
  const dayNames = ["Пн", "", "Ср", "", "Пт", "", ""];
  const monthName = (ym) => HOME_MONTHS_SHORT[Number(ym.slice(5)) - 1];
  // На телефоне видны последние 8 недель — их первой колонке тоже нужна подпись месяца
  const phoneFirst = grid.columns.length - 8;
  const columns = grid.columns.map((column, i) => `
    <span class="home-act-col">
      ${column.month ? `<span class="home-act-month">${monthName(column.month)}</span>`
        : i === phoneFirst ? `<span class="home-act-month phone">${monthName(column.monday.slice(0, 7))}</span>`
        : `<span class="home-act-month"></span>`}
      ${column.days.map((day) => `<span class="home-act-cell l${day.level}${day.future ? " future" : ""}"${day.future ? ""
        : ` title="${escapeHtml(`${formatDay(day.date, { year: false })}: ${day.count} ${plural(day.count, "урок", "урока", "уроков")}`)}"`}></span>`).join("")}
    </span>`).join("");
  $("homeActivity").innerHTML = `
    <div class="home-act" role="img" aria-label="Отмечено уроков за ${HOME_ACTIVITY_WEEKS} недель: ${grid.total}">
      <span class="home-act-days" aria-hidden="true"><span></span>${dayNames.map((n) => `<span>${n}</span>`).join("")}</span>
      <span class="home-act-weeks">${columns}</span>
    </div>
    <div class="home-act-legend" aria-hidden="true">меньше
      ${[0, 1, 2, 3, 4].map((l) => `<span class="home-act-cell l${l}"></span>`).join("")}
      больше</div>`;
}
