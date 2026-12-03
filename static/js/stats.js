/* Вкладка «Статистика»: итоги школы за период, звёзды по неделям, классы,
   рейтинг учеников (школа · параллель · класс), «давно без звёзд», учителя.
   Во «Всех школах» — все школы с наградами вместе: классы по школам, рейтинг
   по всем · по школе · по классу. Видна всем ролям панели, каждому — по его школам.
   Подключается после teacher.js. */

let statsDays = 30;            // 7, 30, 90 или null — всё время
let statsData = null;
let statsScope = "school";     // рейтинг: school — все ученики показа | one — школа («Все школы») | parallel | class
let statsScopeValue = null;    // номер параллели или id класса
let statsRankBy = "earned";    // earned — за всё время, period — за выбранный период
let statsLoading = 0;

function setStatsPeriod(days) {
  statsDays = days;
  loadStats();
}

async function loadStats() {
  const host = $("statsHost");
  if (!host) return;
  document.querySelectorAll("#statsPeriod button").forEach((b) =>
    b.setAttribute("aria-checked", String(b.dataset.days === String(statsDays ?? ""))));
  if (!activeSchool && !allSchools()) {
    host.innerHTML = `<div class="card empty">${icon("school", "ic ic-xl")}<b>Школ пока нет</b></div>`;
    return;
  }
  const ticket = ++statsLoading;
  const key = activeSchool ?? "all";                // «Все школы» — без school_id
  if (!statsData || statsData.key !== key) host.innerHTML = `<div class="card empty">Считаем…</div>`;
  try {
    const params = [activeSchool ? `school_id=${activeSchool}` : "", statsDays ? `days=${statsDays}` : ""].filter(Boolean).join("&");
    const data = await api(`/api/stats${params ? `?${params}` : ""}`);
    if (ticket !== statsLoading) return;            // пока считали, выбрали другой период или школу
    // «Параллель» — только у одной школы, «Школа» — только у «Всех школ»
    if ((!data.school_id && statsScope === "parallel") || (data.school_id && statsScope === "one")) { statsScope = "school"; statsScopeValue = null; }
    statsData = { ...data, key };
    renderStats();
  } catch (error) {
    host.innerHTML = `<div class="card empty">${escapeHtml(error.message)}</div>`;
  }
}

function periodWord() {
  return statsDays ? `за ${statsDays} ${plural(statsDays, "день", "дня", "дней")}` : "за всё время";
}

/** Во «Всех школах» — несколько школ в одном счёте. */
function statsMulti(d = statsData) { return !d.school_id; }
function statsSchoolName(d, id) { return (d.schools || []).find((s) => s.id === id)?.name || schoolById(id)?.name || ""; }

function renderStats() {
  const d = statsData;
  const t = d.totals;
  const school = schoolById(d.school_id);
  const count = (d.schools || []).length;
  $("statsSub").textContent = statsMulti(d)
    ? `Все школы · ${count} ${plural(count, "школа", "школы", "школ")} · ${periodWord()}` : `${school?.name || ""} · ${periodWord()}`;
  const share = t.students ? Math.round((t.active / t.students) * 100) : 0;

  $("statsHost").innerHTML = `
    <div class="tiles stat-tiles">
      <div class="tile"><span>Учеников</span><b>${fmt(t.students)}</b><small>получали звёзды: ${fmt(t.active)} (${share}%)</small></div>
      <div class="tile"><span>Начислено звёзд</span><b>${fmt(t.awarded)} ★</b><small>${periodWord()}</small></div>
      <div class="tile"><span>Потрачено на призы</span><b>${fmt(t.spent)} ★</b><small>выдано призов: ${fmt(t.prizes)}</small></div>
      <div class="tile"><span>Уроков со звёздами</span><b>${fmt(t.lessons)}</b><small>${t.planned
        ? `по расписанию: ${t.held} из ${t.planned}` : "расписание не заполнено"}</small></div>
      <div class="tile"><span>Заходили в кабинет</span><b>${fmt(t.seen)}</b><small>учеников ${periodWord()}</small></div>
      <div class="tile"><span>Посещаемость</span><b>${t.attendance === null || t.attendance === undefined ? "—" : `${t.attendance}%`}</b>
        <small>${t.attendance === null || t.attendance === undefined ? "уроков не было" : `на уроках ${periodWord()}`}</small></div>
    </div>

    <section class="card stat-card">
      <h2 class="eyebrow">Звёзды по неделям</h2>
      ${weekBars(d.weeks, { tall: true })}
    </section>

    <div class="stat-cols">
      <section class="card stat-card">
        <h2 class="eyebrow">${statsMulti(d) ? "Классы по школам" : "Классы"}</h2>
        ${classTable(d.classes, statsMulti(d))}
      </section>
      <section class="card stat-card">
        <h2 class="eyebrow">Давно без звёзд</h2>
        ${idleList(d.students, d)}
      </section>
    </div>

    <section class="card stat-card">
      <div class="stat-head">
        <h2 class="eyebrow">Рейтинг учеников</h2>
        <div class="seg" role="radiogroup" aria-label="Уровень">
          ${(statsMulti(d) ? [["school", "Все школы"], ["one", "Школа"], ["class", "Класс"]]
            : [["school", "Школа"], ["parallel", "Параллель"], ["class", "Класс"]]).map(([k, n]) =>
            `<button role="radio" aria-checked="${statsScope === k}" onclick="setStatsScope('${k}')">${n}</button>`).join("")}
        </div>
        ${scopeSelect(d)}
        <div class="seg" role="radiogroup" aria-label="Считать">
          <button role="radio" aria-checked="${statsRankBy === "earned"}" onclick="setStatsRankBy('earned')">Всё время</button>
          <button role="radio" aria-checked="${statsRankBy === "period"}" onclick="setStatsRankBy('period')">${statsDays ? `${statsDays} дн.` : "Период"}</button>
        </div>
      </div>
      ${rankingTable(d)}
    </section>

    ${d.teachers.length && (isAdmin() || isSchoolAdmin()) ? `
    <section class="card stat-card">
      <h2 class="eyebrow">Учителя</h2>
      <div class="st-table">
        <div class="st-row st-headrow"><span>Учитель</span><span class="r">Уроков</span><span class="r">Звёзд</span></div>
        ${d.teachers.map((row) => `<div class="st-row"><span class="st-who">${row.user_id ? staffAvatar(staffById(row.user_id) || { name: row.name }, "sm") : ""}${escapeHtml(row.name || "не указан")}</span>
          <span class="r num">${row.lessons}</span><span class="r num">${fmt(row.stars)}</span></div>`).join("")}
      </div>
    </section>` : ""}`;
}

function classTable(classes, multi = false) {
  if (!classes.length) return `<p class="muted">Классов пока нет.</p>`;
  let lastParallel;
  let lastSchool;
  const rows = classes.map((c) => {
    // Во «Всех школах» — сначала школа, внутри — параллели
    const schoolHead = multi && c.school_id !== lastSchool
      ? `<div class="st-group st-school">${escapeHtml(c.school || "")}</div>` : "";
    if (schoolHead) lastParallel = undefined;
    lastSchool = c.school_id;
    const head = schoolHead + (c.parallel !== lastParallel
      ? `<div class="st-group">${c.parallel ? `${c.parallel} параллель` : "Без параллели"}</div>` : "");
    lastParallel = c.parallel;
    const lessons = String(c.lessons);
    const plan = c.planned ? `<small title="Проведено по расписанию">${c.held} из ${c.planned}</small>` : `<small>—</small>`;
    return `${head}<div class="st-row">
      <button class="link" onclick="openStatsClass(${c.id})">${escapeHtml(c.name)}</button>
      <span class="r num">${c.students}</span><span class="r num">${fmt(c.stars)}</span>
      <span class="r num">${c.avg}</span><span class="r num">${lessons}</span><span class="r num">${plan}</span>
      <span class="r num" title="${c.missed ? `пропусков: ${c.missed}` : ""}">${c.attendance === null || c.attendance === undefined ? "—" : `${c.attendance}%`}</span></div>`;
  }).join("");
  return `<div class="st-table cls">
    <div class="st-row st-headrow"><span>Класс</span><span class="r">Учеников</span><span class="r">Звёзд</span>
      <span class="r" title="Звёзд в среднем на ученика">В среднем</span><span class="r">Уроков</span>
      <span class="r" title="Проведено уроков из запланированных по расписанию">План</span>
      <span class="r" title="Доля уроков, на которых ученики были (опоздавшие — были)">Посещ.</span></div>${rows}</div>`;
}

/** «5-А» или во «Всех школах» — «5-А · Школа Бек». */
function statsClassLabel(s, d = statsData) {
  return statsMulti(d) && s.school_id ? `${s.class_name} · ${statsSchoolName(d, s.school_id)}` : s.class_name;
}

function idleList(students, d = statsData) {
  const idle = students.filter((s) => s.idle).sort((a, b) => b.idle_lessons - a.idle_lessons);
  if (!idle.length) return `<p class="muted">Все ученики получали звёзды на последних уроках.</p>`;
  return `<p class="muted st-note">${IDLE_LESSONS} и больше уроков подряд без звёзд. Повод поговорить с учеником — ребёнку эта метка не показывается.</p>
    <div class="st-table">${idle.slice(0, 12).map((s) => `<div class="st-row">
      <button class="link" onclick="openActivity(${s.id})">${escapeHtml(s.name)}</button>
      <span class="muted">${escapeHtml(statsClassLabel(s, d))}</span>
      <span class="r">${s.idle_lessons} ${plural(s.idle_lessons, "урок", "урока", "уроков")}</span></div>`).join("")}
    </div>${idle.length > 12 ? `<p class="muted st-note">и ещё ${idle.length - 12}</p>` : ""}`;
}

function scopeSelect(d) {
  if (statsScope === "one") {
    const schools = d.schools || [];
    if (!schools.some((s) => s.id === statsScopeValue)) statsScopeValue = schools[0]?.id ?? null;
    return `<select aria-label="Школа" onchange="setStatsScopeValue(this.value)">${schools.map((s) =>
      `<option value="${s.id}" ${s.id === statsScopeValue ? "selected" : ""}>${escapeHtml(s.name)}</option>`).join("")}</select>`;
  }
  if (statsScope === "class" && statsMulti(d)) {
    if (!d.classes.some((c) => c.id === statsScopeValue)) statsScopeValue = d.classes[0]?.id ?? null;
    return `<select aria-label="Класс" onchange="setStatsScopeValue(this.value)">${(d.schools || []).map((s) =>
      `<optgroup label="${escapeHtml(s.name)}">${d.classes.filter((c) => c.school_id === s.id).map((c) =>
        `<option value="${c.id}" ${c.id === statsScopeValue ? "selected" : ""}>${escapeHtml(c.name)}</option>`).join("")}</optgroup>`).join("")}</select>`;
  }
  if (statsScope === "parallel") {
    const grades = [...new Set(d.classes.map((c) => c.parallel).filter(Boolean))].sort((a, b) => a - b);
    if (!grades.includes(statsScopeValue)) statsScopeValue = grades[0] ?? null;
    return `<select aria-label="Параллель" onchange="setStatsScopeValue(this.value)">${grades.map((g) =>
      `<option value="${g}" ${g === statsScopeValue ? "selected" : ""}>${g} параллель</option>`).join("")}</select>`;
  }
  if (statsScope === "class") {
    if (!d.classes.some((c) => c.id === statsScopeValue)) statsScopeValue = d.classes[0]?.id ?? null;
    return `<select aria-label="Класс" onchange="setStatsScopeValue(this.value)">${d.classes.map((c) =>
      `<option value="${c.id}" ${c.id === statsScopeValue ? "selected" : ""}>${escapeHtml(c.name)}</option>`).join("")}</select>`;
  }
  return "";
}

function rankingTable(d) {
  let list = d.students.filter((s) => !s.hidden);
  if (statsScope === "one") list = list.filter((s) => s.school_id === statsScopeValue);
  if (statsScope === "parallel") list = list.filter((s) => s.parallel === statsScopeValue);
  if (statsScope === "class") list = list.filter((s) => s.class_id === statsScopeValue);
  const key = statsRankBy === "period" ? "period" : "earned";
  list.sort((a, b) => b[key] - a[key] || a.name.localeCompare(b.name, "ru"));
  if (!list.length) return `<p class="muted">Здесь пока никого нет.</p>`;
  const max = Math.max(1, list[0][key]);
  return `<div class="st-table rank">${list.slice(0, 30).map((s, i) => `
    <div class="st-row">
      <span class="num st-place">${i + 1}</span>
      <img src="${escapeHtml(avatarUrl(s))}" alt="" loading="lazy">
      <button class="link" onclick="openActivity(${s.id})">${escapeHtml(s.name)}</button>
      <span class="muted">${escapeHtml(statsClassLabel(s, d))}</span>
      <span class="meter" aria-hidden="true"><i style="width:${Math.round((s[key] / max) * 100)}%"></i></span>
      <span class="r num">${fmt(s[key])} ★</span>
    </div>`).join("")}</div>
    <p class="muted st-note">${statsRankBy === "earned" ? "Заработано за всё время: потраченные на призы звёзды тоже считаются." : `Заработано ${periodWord()}.`}
    ${list.length > 30 ? `Показаны первые 30 из ${list.length}.` : ""}</p>`;
}

function setStatsScope(scope) { statsScope = scope; statsScopeValue = null; renderStats(); }
function setStatsScopeValue(value) { statsScopeValue = parseInt(value); renderStats(); }
function setStatsRankBy(by) { statsRankBy = by; renderStats(); }
function openStatsClass(classId) { statsScope = "class"; statsScopeValue = classId; renderStats(); }
