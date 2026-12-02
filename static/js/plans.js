/* «План занятий» (#schedule/plan) — вид страницы «Расписание»: сколько уроков должно пройти
   у класса за период и хватает ли расписания. Сервер — /api/plans (backend/routers/plans.py),
   счёт — stats.plan_status (праздники и отмены «Отметок» вычтены); ТЗ — MDs/08-teacher-desk.md §6.
   Читают все, у кого есть должность в школе; задаёт, меняет и удаляет — руководство центра.
   Во «Всех школах» — планы всех школ (/api/plans без school_id), по школам. */

const PLANS_FRESH_MS = 60000;     // список планов школы — не чаще раза в минуту (и после каждого изменения)

let plansData = null;             // { school, plans, today, at } — ответ /api/plans; school — id или "all"
let plansLoading = null;          // id школы (или "all"), для которой идёт запрос
let planSchool = null;            // школа окна «Задать план»
let plansView = "class";          // "class" — по классам, "teacher" — по учителям
let plansClass = "";              // фильтр: id класса или ""
let plansQuery = "";
let planEditId = null;            // окно плана: id правки или null — новый
let planPicked = new Set();       // классы в окне нового плана
let planHintTimer = null;

/* ── Чистые помощники (проверяются в tests/test_frontend.py) ── */

/** «01.09 – 31.10.2026»; через Новый год — с обоими годами. */
function planDates(from, to) {
  const [fy, fm, fd] = String(from).split("-");
  const [ty, tm, td] = String(to).split("-");
  return fy === ty ? `${fd}.${fm} – ${td}.${tm}.${ty}` : `${fd}.${fm}.${fy} – ${td}.${tm}.${ty}`;
}

/** Метка состояния: в расписании ровно по плану, меньше или больше. */
function planStateLabel(status) {
  if (status.state === "short") return { text: `Не хватает ${status.diff} в расписании`, cls: "tag-star" };
  if (status.state === "over") return { text: `Больше расписания на ${status.diff}`, cls: "" };   // нейтральная
  return { text: "Полный", cls: "tag-ok" };
}

/** Строка под полоской: успеваем ли до конца периода (today — «ГГГГ-ММ-ДД»). late — цветом опасности. */
function planProgressText(plan, today) {
  const s = plan.status;
  const lessons = (n) => `${n} ${plural(n, "урок", "урока", "уроков")}`;
  if (today > plan.date_to) {
    return s.held >= s.planned
      ? { text: `Период закончился — проведено ${s.held} из ${s.planned}`, late: false }
      : { text: `Период закончился — проведено ${s.held} из ${s.planned}, на ${lessons(s.planned - s.held)} меньше плана`, late: true };
  }
  if (today < plan.date_from) {
    const [, m, d] = plan.date_from.split("-");
    return { text: `Начнётся ${d}.${m} · по расписанию выйдет ${lessons(s.scheduled)}`, late: false };
  }
  if (s.held >= s.planned) return { text: "План выполнен", late: false };
  return s.on_track
    ? { text: `До конца периода ещё ${lessons(s.ahead)} — успеваем`, late: false }
    : { text: `До конца периода ещё ${lessons(s.ahead)} — не успеваем на ${s.behind}`, late: true };
}

/** Действующие сегодня планы. */
function currentPlans(plans, today) {
  return (plans || []).filter((p) => p.date_from <= today && today <= p.date_to);
}

/** Сводка для «Главной»: проведено из плана по действующим планам и где не успеваем. */
function planSummary(plans, today) {
  const now = currentPlans(plans, today);
  return {
    held: now.reduce((sum, p) => sum + Math.min(p.status.held, p.status.planned), 0),
    planned: now.reduce((sum, p) => sum + p.status.planned, 0),
    count: now.length,
    behind: now.filter((p) => !p.status.on_track),
  };
}

/** По учителям: план попадает к каждому учителю занятий класса; без учителя — в группу null (в конце). */
function planGroupsByTeacher(plans) {
  const groups = new Map();
  for (const plan of plans) {
    for (const id of plan.teachers?.length ? plan.teachers : [null]) {
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id).push(plan);
    }
  }
  return [...groups.entries()].map(([teacher, list]) => ({ teacher, plans: list }))
    .sort((a, b) => (a.teacher === null) - (b.teacher === null));
}

/* ── Данные ─────────────────────────────────────────────────── */

/** Ключ планов: id выбранной школы или "all" — «Все школы». */
function plansKey() { return activeSchool ?? (allSchools() ? "all" : null); }

async function loadPlans(force = false) {
  const school = plansKey();
  if (!school) return;
  const fresh = plansData && plansData.school === school && Date.now() - plansData.at < PLANS_FRESH_MS;
  if ((fresh && !force) || plansLoading === school) return;
  plansLoading = school;
  try {
    const data = await api(school === "all" ? "/api/plans" : `/api/plans?school_id=${school}`);
    plansData = { school, plans: data.plans, today: data.today, at: Date.now() };
  } catch (error) {
    if (currentPage() === "schedule" && scheduleView === "plan") {
      $("planHost").innerHTML = `<p class="home-empty">${icon("warning")}${escapeHtml(error.message)}</p>`;
    }
    return;
  } finally {
    plansLoading = null;
  }
  if (plansKey() !== school) return;
  if (currentPage() === "schedule" && scheduleView === "plan") renderPlans();
  if (currentPage() === "home") renderHome();
}

/** Планы выбранной школы (во «Всех школах» — всех), если уже загружены. */
function schoolPlans() {
  return plansData && plansData.school === plansKey() ? plansData.plans : null;
}

/* ── Вид «План занятий» ─────────────────────────────────────── */

/** «Расписание» → «План занятий» (с «Главной»). */
function openPlans() {
  scheduleView = "plan";
  switchPage("schedule");
}

function setPlansView(view) {
  plansView = view;
  renderPlans();
}

function onPlansFilter() {
  plansClass = $("planClassFilter").value;
  plansQuery = $("planQuery").value;
  renderPlans();
}

function renderPlans() {
  const host = $("planHost");
  if (!host) return;
  const admin = isAdmin();
  const multi = allSchools();
  const classes = scopeClasses();
  if (plansClass && !classes.some((c) => String(c.id) === plansClass)) plansClass = "";
  const option = (c) => `<option value="${c.id}" ${String(c.id) === plansClass ? "selected" : ""}>${escapeHtml(c.name)}</option>`;
  $("planClassFilter").innerHTML = `<option value="">Все классы</option>` + (multi
    ? scopeSchools().map((s) => `<optgroup label="${escapeHtml(s.name)}">${sortedClasses(s.id).map(option).join("")}</optgroup>`).join("")
    : classes.map(option).join(""));
  $("planViewSeg").querySelectorAll("button").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.view === plansView)));
  if ($("planQuery").value !== plansQuery) $("planQuery").value = plansQuery;
  $("planAdd").hidden = !admin;

  if (!plansKey()) {
    host.innerHTML = `<div class="empty">${icon("school", "ic ic-xl")}<b>Школ пока нет</b></div>`;
    return;
  }
  const plans = schoolPlans();
  if (!plans) {
    host.innerHTML = `<p class="home-empty">Загружаем…</p>`;
    loadPlans();
    return;
  }
  loadPlans();                       // устарели (раз в минуту) — тихо обновятся и перерисуются
  const today = plansData.today || localToday();
  const needle = plansQuery.trim().toLowerCase();
  const teacherNames = (plan) => plan.teachers.map(staffName).filter(Boolean).join(" ");
  const matches = (plan) => !needle || [plan.class_name, plan.note, teacherNames(plan)].join(" ").toLowerCase().includes(needle);
  const shownClasses = classes.filter((c) => !plansClass || String(c.id) === plansClass);
  const shownIds = new Set(shownClasses.map((c) => c.id));
  const list = plans.filter((p) => shownIds.has(p.class_id) && matches(p));

  if (plansView === "teacher") {
    const groups = planGroupsByTeacher(list)
      .sort((a, b) => (a.teacher === null) - (b.teacher === null) || staffName(a.teacher).localeCompare(staffName(b.teacher), "ru"));
    host.innerHTML = groups.length ? groups.map((g) => `
      <section class="plan-group">
        <div class="plan-group-head">${g.teacher === null ? `<h2>Учитель не назначен</h2>`
          : `${staffAvatar(staffById(g.teacher), "plan-av")}<h2>${escapeHtml(staffName(g.teacher) || "Сотрудник")}</h2>`}
          <small>${g.plans.length} ${plural(g.plans.length, "план", "плана", "планов")}</small></div>
        <div class="plan-cards">${g.plans.map((p) => planCardHtml(p, today, true)).join("")}</div>
      </section>`).join("")
      : planEmptyHtml(needle);
    return;
  }

  let lastSchool = null;
  const blocks = shownClasses.map((cls) => {
    const mine = list.filter((p) => p.class_id === cls.id);
    if (needle && !mine.length && !cls.name.toLowerCase().includes(needle)) return "";
    // Во «Всех школах» — только классы с планами (иначе длинный список «План не задан»), по школам
    if (multi && !mine.length && !plansClass) return "";
    const head = multi && cls.school_id !== lastSchool ? schoolGroupHead(schoolById(cls.school_id)) : "";
    lastSchool = cls.school_id;
    const teachers = [...new Set(plans.filter((p) => p.class_id === cls.id).flatMap((p) => p.teachers))]
      .map(staffName).filter(Boolean);
    const cards = mine.length ? mine.map((p) => planCardHtml(p, today, false)).join("")
      : `<div class="plan-none"><span>План не задан</span>${admin
          ? `<button type="button" class="btn btn-ghost btn-sm" onclick="openPlanNew(${cls.id})">${icon("plus", "ic ic-sm")}Задать</button>` : ""}</div>`;
    return `${head}<section class="plan-group">
      <div class="plan-group-head"><h2>${escapeHtml(cls.name)}</h2>${teachers.length ? `<small>${escapeHtml(teachers.join(", "))}</small>` : ""}</div>
      <div class="plan-cards">${cards}</div>
    </section>`;
  }).join("");
  host.innerHTML = blocks || planEmptyHtml(needle);
}

function planEmptyHtml(searching) {
  return `<div class="empty">${icon("calendar", "ic ic-xl")}<b>${searching ? "Ничего не нашлось" : "Планов пока нет"}</b>
    ${searching ? "" : isAdmin() ? "Задайте, сколько уроков должно пройти у класса за четверть или курс." : "Их задаёт руководство центра."}</div>`;
}

function planCardHtml(plan, today, withClass) {
  const s = plan.status;
  const state = planStateLabel(s);
  const progress = planProgressText(plan, today);
  const share = s.planned ? Math.min(100, Math.round((s.held / s.planned) * 100)) : 0;
  const where = withClass && allSchools() ? schoolById(plan.school_id)?.name || "" : "";
  const title = [withClass ? plan.class_name : "", where, plan.note || (withClass ? "" : "План занятий")].filter(Boolean).join(" · ");
  const menu = isAdmin() ? `<div class="menu-wrap" id="planMenu${plan.id}">
      <button class="icon-btn" title="Ещё" aria-label="Действия с планом" onclick="toggleMenu('planMenu${plan.id}', event)">${icon("more", "ic ic-sm")}</button>
      <div class="menu right" role="menu">
        <button role="menuitem" onclick="openPlanEdit(${plan.id})">${icon("pencil", "ic ic-sm")}Изменить</button>
        <div class="menu-sep"></div>
        <button role="menuitem" class="danger" onclick="removePlan(${plan.id})">${icon("trash", "ic ic-sm")}Удалить…</button>
      </div>
    </div>` : "";
  return `<article class="plan-card">
    <div class="plan-head">
      <div class="plan-title"><b>${escapeHtml(title)}</b><small>${escapeHtml(planDates(plan.date_from, plan.date_to))}</small></div>
      ${menu}
    </div>
    <span class="tag ${state.cls} plan-state">${escapeHtml(state.text)}</span>
    <p class="plan-nums">В плане <b>${s.planned}</b> · в расписании <b>${s.scheduled}</b> · проведено <b>${s.held}</b></p>
    <span class="meter" role="img" aria-label="Проведено ${s.held} из ${s.planned}"><i style="width: ${share}%"></i></span>
    <p class="plan-foot ${progress.late ? "late" : ""}">${progress.late ? icon("warning", "ic ic-sm") : ""}${escapeHtml(progress.text)}</p>
  </article>`;
}

/* ── Окно «Задать план» ─────────────────────────────────────── */

function openPlanNew(classId = null) {
  if (!isAdmin()) return;
  planEditId = null;
  planPicked = new Set(classId ? [classId] : []);
  // Классы плана — одной школы: класса из кнопки, выбранной или (во «Всех школах») первой — с выбором в окне
  planSchool = classById(classId)?.school_id ?? activeSchool ?? scopeSchools()[0]?.id ?? null;
  $("planSchoolField").hidden = !allSchools();
  $("planSchool").innerHTML = scopeSchools().map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join("");
  $("planSchool").value = planSchool ? String(planSchool) : "";
  $("planModalTitle").textContent = "Задать план";
  $("planSave").textContent = "Задать план";
  $("planClassesField").hidden = false;
  $("planClassName").hidden = true;
  $("planFrom").value = "";
  $("planTo").value = "";
  $("planLessons").value = "";
  $("planNote").value = "";
  renderPlanPick();
  updatePlanHint();
  openModal("modalPlan");
}

function openPlanEdit(id) {
  const plan = schoolPlans()?.find((p) => p.id === id);
  if (!plan) return;
  closeMenus();
  planEditId = id;
  planPicked = new Set([plan.class_id]);
  $("planModalTitle").textContent = "Изменить план";
  $("planSave").textContent = "Сохранить";
  $("planSchoolField").hidden = true;
  planSchool = classById(plan.class_id)?.school_id ?? activeSchool;
  $("planClassesField").hidden = true;
  $("planClassName").hidden = false;
  $("planClassName").textContent = `Класс ${plan.class_name}`;
  $("planFrom").value = plan.date_from;
  $("planTo").value = plan.date_to;
  $("planLessons").value = plan.lessons;
  $("planNote").value = plan.note || "";
  updatePlanHint();
  openModal("modalPlan");
}

/** Школа в окне «Задать план» («Все школы»): выбранные классы другой школы сбрасываются. */
function pickPlanSchool(value) {
  planSchool = Number(value) || null;
  planPicked = new Set();
  renderPlanPick();
  updatePlanHint();
}

/** Сетка классов по параллелям: «вся параллель» у каждой строки, «вся школа» — сверху. */
function renderPlanPick() {
  const classes = sortedClasses(planSchool);
  const all = classes.length && classes.every((c) => planPicked.has(c.id));
  $("planAllBtn").setAttribute("aria-pressed", String(Boolean(all)));
  $("planPickList").innerHTML = groupByParallel(classes).map(({ parallel, classes: list }) => {
    const whole = list.every((c) => planPicked.has(c.id));
    return `<div class="plan-pick-row">
      <button type="button" class="plan-par" aria-pressed="${whole}" onclick="togglePlanParallel(${parallel === null ? "null" : parallel})"
        title="Вся параллель">${parallel === null ? "Другие" : `${parallel} кл.`}</button>
      <div class="plan-pick-cells">${list.map((c) => `<button type="button" class="grid-cell ${planPicked.has(c.id) ? "picked" : ""}"
        aria-pressed="${planPicked.has(c.id)}" onclick="togglePlanClass(${c.id})">${escapeHtml(c.name)}</button>`).join("")}</div>
    </div>`;
  }).join("") || `<p class="field-hint">В школе пока нет классов</p>`;
  const n = planPicked.size;
  $("planPickHint").textContent = n > 1 ? `Выбрано классов: ${n} — каждому свой план с одинаковым числом уроков`
    : n === 1 ? "Выбран 1 класс" : "Отметьте классы — каждому будет свой план";
}

function togglePlanClass(id) {
  if (planPicked.has(id)) planPicked.delete(id); else planPicked.add(id);
  renderPlanPick();
  updatePlanHint();
}

function togglePlanParallel(parallel) {
  const list = sortedClasses(planSchool).filter((c) => parallelOf(c.name) === parallel);
  const whole = list.every((c) => planPicked.has(c.id));
  for (const c of list) { if (whole) planPicked.delete(c.id); else planPicked.add(c.id); }
  renderPlanPick();
  updatePlanHint();
}

function togglePlanSchool() {
  const classes = sortedClasses(planSchool);
  const all = classes.every((c) => planPicked.has(c.id));
  planPicked = all ? new Set() : new Set(classes.map((c) => c.id));
  renderPlanPick();
  updatePlanHint();
}

/** Подсказка под числом уроков — по первому выбранному классу (расписание, праздники вычтены). */
function updatePlanHint() {
  clearTimeout(planHintTimer);
  const hint = $("planLessonsHint");
  const from = $("planFrom").value, to = $("planTo").value;
  const first = sortedClasses(planSchool).find((c) => planPicked.has(c.id));
  if (!first || !from || !to || to < from) {
    hint.textContent = "Сколько уроков должно пройти за период — от 1 до 400.";
    return;
  }
  hint.textContent = "Считаем по расписанию…";
  planHintTimer = setTimeout(async () => {
    try {
      const data = await api(`/api/plans/preview?class_id=${first.id}&date_from=${from}&date_to=${to}`);
      const n = data.scheduled;
      hint.textContent = `По расписанию ${first.name} за этот период выйдет ${n} ${plural(n, "урок", "урока", "уроков")}` +
        (planPicked.size > 1 ? " (по первому выбранному классу)." : ".");
      if (!$("planLessons").value && n) $("planLessons").placeholder = String(n);
    } catch (error) {
      hint.textContent = error.message;
    }
  }, 300);
}

async function savePlan() {
  const body = { date_from: $("planFrom").value, date_to: $("planTo").value,
                 lessons: Number($("planLessons").value), note: $("planNote").value.trim() };
  if (!planPicked.size) return toast("Отметьте хотя бы один класс", "error");
  if (!body.date_from || !body.date_to) { toast("Укажите начало и конец периода", "error"); return $(body.date_from ? "planTo" : "planFrom").focus(); }
  if (!Number.isInteger(body.lessons) || body.lessons < 1 || body.lessons > 400) {
    toast("Число уроков — от 1 до 400", "error");
    return $("planLessons").focus();
  }
  const button = $("planSave");
  button.disabled = true;
  try {
    if (planEditId === null) {
      const data = await api("/api/plans", { method: "POST", json: { ...body, class_ids: [...planPicked] } });
      closeModal("modalPlan");
      const n = data.created.length;
      toast(n > 1 ? `Задано планов: ${n}` : "План задан", "success", "check");
      if (data.skipped.length) {
        showInfo("Не всем классам задан план",
          `<p>Эти классы пропущены — период пересекается с их планом:</p><ul>${data.skipped
            .map((s) => `<li>${escapeHtml(s.reason)}</li>`).join("")}</ul>`);
      }
    } else {
      await api(`/api/plans/${planEditId}`, { method: "PATCH", json: body });
      closeModal("modalPlan");
      toast("План сохранён", "success", "check");
    }
    await loadPlans(true);
  } catch (error) {
    toast(error.message, "error");
  } finally {
    button.disabled = false;
  }
}

function removePlan(id) {
  const plan = schoolPlans()?.find((p) => p.id === id);
  if (!plan) return;
  closeMenus();
  confirmAction("Удалить план?",
    `План ${escapeHtml(plan.class_name)}${plan.note ? ` ${escapeHtml(quoted(plan.note))}` : ""} на ${escapeHtml(planDates(plan.date_from, plan.date_to))}
     исчезнет. Уроки в журнале останутся.`,
    async () => {
      await api(`/api/plans/${id}`, { method: "DELETE" });
      toast("План удалён", "success", "trash");
      await loadPlans(true);
    }, "Удалить");
}

/* ── «Главная» ──────────────────────────────────────────────── */

/** Мои планы для «Главной»: учителю — классы, где он ведёт занятия; руководству центра — все классы
 *  школы (во «Всех школах» — школ, где я веду уроки). */
function homePlans() {
  const plans = schoolPlans();
  if (!plans) return null;
  const schools = new Set(teachSchools().map((s) => s.id));
  return plans.filter((p) => schools.has(p.school_id) && (isAdmin() || p.teachers.includes(state.me?.id)));
}

/** Плитка «Итогов месяца»: по действующим планам — проведено из плана. */
function homePlanTile(today) {
  const plans = homePlans();
  if (!plans) return "";
  const sum = planSummary(plans, today);
  if (!sum.count) return "";
  const share = sum.planned ? Math.round((sum.held / sum.planned) * 100) : 0;
  return `<button type="button" class="tile tile-btn home-plan-tile" onclick="openPlans()">
    <span>По плану проведено</span><b>${sum.held} <span class="home-of">из ${sum.planned}</span></b>
    <span class="meter" role="img" aria-label="Проведено ${sum.held} из ${sum.planned}"><i style="width: ${share}%"></i></span>
    <small>${sum.count} ${plural(sum.count, "план", "плана", "планов")} · ${isAdmin() ? "все классы" : "мои классы"}</small>
  </button>`;
}

/** Строки «Что осталось сделать»: где по плану не успеваем. */
function homePlanTodo(today) {
  const plans = homePlans();
  if (!plans) return [];
  return planSummary(plans, today).behind.map((plan) => {
    const s = plan.status;
    return `<div class="home-todo">
      <span class="home-todo-ic late">${icon("calendar")}</span>
      <span class="home-what"><b>${escapeHtml(plan.class_name)} — не успеваем по плану на ${s.behind} ${plural(s.behind, "урок", "урока", "уроков")}</b>
        <small>${escapeHtml([plan.note, planDates(plan.date_from, plan.date_to)].filter(Boolean).join(" · "))} · проведено ${s.held} из ${s.planned}, впереди ${s.ahead}</small></span>
      <button type="button" class="btn btn-ghost btn-sm" onclick="openPlans()">План</button>
    </div>`;
  });
}
