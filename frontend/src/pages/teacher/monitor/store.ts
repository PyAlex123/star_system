/* «Мониторинг»: состояние раздела и действия — загрузка (ссылка школы, наборы, опросы, свои формы), запуск, экран для
   класса, итоги и конструктор «Моих форм» с автосохранением. Заменяет состояние и действия static/js/monitoring.js
   (строки 12–40, 44–82, 97–114, 224–262, 312–411, 415–570, 574–640) и static/js/m-builder.js (строки 13–74, 253–360,
   426–460). Связи с каркасом (заход в раздел, смена школы, новый снимок, Esc, «стражи», ?live=) — wireMonitor(). */
import { create } from "zustand";
import { plural } from "../../../shared/lib/words";
import { toast } from "../../../shared/ui/Toast";
import type { ApiError } from "../../../shared/api/request";
import { api, queryClient, STATE_KEY, stateNow } from "../data/api";
import { useJournal } from "../journal/store";
import { schoolSchedule } from "../lib/schedule";
import { entryShownOn, isoDate, isoWeekday, sortedClasses } from "../lib/time";
import { confirmAction } from "../shell/dialogs";
import { addLeaveGuard, closeMenus, currentPerms, onEscape, switchPage, toggleMenu, useNav } from "../shell/nav";
import { allSchools } from "../shell/roles";
import {
  applyKind, blankQuestion, briefLaunchSource, busyClassIds, clampPoints, copyQuestion, defaultLaunchClasses, formLaunchSource, goalLines,
  LIVE_POLL, MB_MAX_QUESTIONS, MB_SAVE_DELAY, nextOptionId, retype, spellings, toggleCorrect,
  type Form, type FormBrief, type FormQuestion, type Library, type LaunchSource, type LiveRun, type MonLink, type MonSort,
  type Results, type Run,
} from "./logic";

export interface Launch {
  source: LaunchSource;
  classes: number[];
  minutes: number | null;
  stars: number;
  topic: string;
  goals: string;
  code: boolean;
  busy: boolean;
}

/** Открытая форма конструктора. form меняется на месте (как в старой панели), перерисовку зовут gen/rev. */
export interface Builder {
  form: Form;
  selected: number;
  dirty: boolean;
  saving: boolean;
  error: string;
  savedAt: number;
}

interface MonState {
  library: Library | null;
  link: MonLink | null;
  runs: { open: Run[]; recent: Run[] };
  forms: FormBrief[];
  /** Главный экран загружен (до первой загрузки раздел пуст). */
  loaded: boolean;
  error: string | null;
  view: "home" | "results" | "builder";
  /** Школа, для которой открыты итоги и конструктор. */
  school: number | null;
  results: Results | null;
  resultsLoading: boolean;
  tab: "summary" | "table";
  sort: MonSort;
  tableClass: string;
  historyClass: string;
  historyLimit: number;
  section: "sets" | "forms";
  launch: Launch | null;
  live: { id: number; data: LiveRun | null; at: number } | null;
  mb: Builder | null;
  /** Конструктор рисуется заново (новые поля из данных формы) — как renderBuilder. */
  mbGen: number;
  /** Форма изменилась без перерисовки полей: превью и «Сохранено». */
  mbRev: number;
  /** Куда поставить фокус после перерисовки конструктора (селектор). */
  mbFocus: string | null;
  libraryOpen: boolean;
  /** Меню карточек и конструктора, которые открывали после последней перерисовки (menuExpanded). */
  menus: string[];
}

const INITIAL: MonState = {
  library: null, link: null, runs: { open: [], recent: [] }, forms: [], loaded: false, error: null, view: "home",
  school: null, results: null, resultsLoading: false, tab: "summary", sort: { key: "name", dir: 1 }, tableClass: "",
  historyClass: "", historyLimit: 30, section: "sets", launch: null, live: null, mb: null, mbGen: 0, mbRev: 0, mbFocus: null,
  libraryOpen: false, menus: [],
};

export const useMonitor = create<MonState>(() => ({ ...INITIAL }));
const get = useMonitor.getState;
const set = useMonitor.setState;

const message = (error: unknown) => (error as Error).message;

/* ── Загрузка и главный экран ── */

let ticket = 0;

/** Данные раздела выбранной школы. Во «Всех школах» и без школ раздел просит выбрать школу — грузить нечего. */
export async function loadMonitor() {
  const state = stateNow();
  const school = useNav.getState().school;
  if (!state || school === null || allSchools(state, school)) return;
  const t = ++ticket;
  if (get().school !== school) {
    if (get().mb) void saveForm();          // недописанная форма — сохранить
    set({ view: "home", results: null, school, historyClass: "", historyLimit: 30, mb: null, libraryOpen: false });
  }
  const { library, historyClass, historyLimit } = get();
  try {
    // «Идут сейчас» — всегда все опросы школы; фильтр по классу — только для истории
    const [lib, link, runs, filtered, forms] = await Promise.all([
      library || api<Library>("/api/monitoring/library"),
      api<MonLink>(`/api/monitoring/link?school_id=${school}`),
      api<{ open: Run[]; recent: Run[] }>(`/api/monitoring/runs?school_id=${school}&limit=${historyLimit}`),
      historyClass ? api<{ open: Run[]; recent: Run[] }>(`/api/monitoring/runs?school_id=${school}&limit=${historyLimit}&class_id=${historyClass}`) : null,
      api<{ forms: FormBrief[] }>(`/api/monitoring/forms?school_id=${school}`),
    ]);
    if (t !== ticket) return;                // пока грузили, выбрали другую школу
    set({ library: lib, link, runs: { open: runs.open, recent: filtered ? filtered.recent : runs.recent }, forms: forms.forms,
      loaded: true, error: null, menus: [] });
  } catch (error) {
    if (t === ticket) set({ error: message(error) });
  }
}

export function setMonSection(section: MonState["section"]) { set({ section, menus: [] }); }

/** Меню карточки формы или «Вопрос» конструктора (toggleMenu) — с отметкой для aria-expanded. */
export function toggleMonMenu(id: string) {
  if (!get().menus.includes(id)) set((s) => ({ menus: [...s.menus, id] }));
  toggleMenu(id);
}

export function setHistoryClass(value: string) {
  set({ historyClass: value, historyLimit: 30 });
  void loadMonitor();
}

export function moreHistory() {
  set({ historyLimit: Math.min(200, get().historyLimit + 50) });
  void loadMonitor();
}

/* ── Свои формы ── */

async function createForm(body: Record<string, unknown> = {}) {
  try {
    const res = await api<{ form: Form }>("/api/monitoring/forms", { method: "POST", json: { school_id: useNav.getState().school, ...body } });
    set({ section: "forms" });
    await openBuilder(res.form.id, res.form);
  } catch (error) {
    toast(message(error), "error");
  }
}

export function newForm() { void createForm(); }
export function copySetToForms(key: string) { void createForm({ from_set: key }); }
export function copyForm(id: number) { closeMenus(); void createForm({ from_form: id }); }

export function formResults(id: number) {
  closeMenus();
  const { open, recent } = get().runs;
  const run = [...open, ...recent].find((r) => r.form_id === id);
  if (!run) { toast("По этой форме ещё не проводили опросов", "error"); return; }
  void openResults(run.id);
}

export function removeForm(id: number) {
  closeMenus();
  const form = get().forms.find((f) => f.id === id);
  confirmAction("Удалить форму?", `${form?.title || ""}: вопросы формы удалятся. Проведённые по ней опросы и ответы останутся.`,
    async () => {
      await api(`/api/monitoring/forms/${id}`, { method: "DELETE" });
      toast("Форма удалена", "success");
      void loadMonitor();
    }, "Удалить форму");
}

/* ── Запуск ── */

/** Окно запуска: набор (key) или своя форма (source). Классы — у кого сейчас урок, иначе класс журнала. */
export function openLaunch(key: string | null, source: LaunchSource | null = null) {
  const found = source || get().library?.sets.find((s) => s.key === key);
  const state = stateNow();
  if (!found || !state) return;
  const school = useNav.getState().school;
  if (!sortedClasses(state.classes, school).length) { toast("Сначала добавьте классы", "error"); return; }
  const now = new Date();
  const today = isoDate(now);
  const entries = schoolSchedule(state, school).filter((e) => e.weekday === isoWeekday(today) && entryShownOn(e, today));
  const classes = defaultLaunchClasses(entries, now.getHours() * 60 + now.getMinutes(), useJournal.getState().classId,
    busyClassIds(get().runs.open));
  const launch: LaunchSource = { key: found.key, formId: "formId" in found ? found.formId : undefined, title: found.title,
    about: found.about, minutes: found.minutes, uses_topic: found.uses_topic, uses_goals: found.uses_goals };
  closeMenus();
  set({ launch: { source: launch, classes, minutes: launch.minutes, stars: 0, topic: "", goals: "", code: false, busy: false } });
}

export function openLaunchForm(id: number) {
  const form = get().forms.find((f) => f.id === id);
  if (!form) return;
  openLaunch(null, briefLaunchSource(form));
}

export function updateLaunch(patch: Partial<Launch>) {
  const launch = get().launch;
  if (launch) set({ launch: { ...launch, ...patch } });
}

export function closeLaunch() { set({ launch: null }); }

export function toggleLaunchClass(id: number) {
  const launch = get().launch;
  if (!launch) return;
  updateLaunch({ classes: launch.classes.includes(id) ? launch.classes.filter((c) => c !== id) : [...launch.classes, id] });
}

export async function launchRun() {
  const launch = get().launch;
  if (!launch) return;
  const src = launch.source;
  const goals = goalLines(launch.goals);
  if (src.uses_goals && !goals.length) {
    document.getElementById("launchGoals")?.focus();
    toast("Впишите хотя бы одну цель урока", "error");
    return;
  }
  updateLaunch({ busy: true });
  try {
    const res = await api<{ run: Run }>("/api/monitoring/runs", {
      method: "POST",
      json: {
        school_id: useNav.getState().school, ...(src.formId ? { form_id: src.formId } : { set_key: src.key }),
        class_ids: [...launch.classes],
        topic: src.uses_topic ? launch.topic.trim() : "", goals: goals.slice(0, 5),
        minutes: launch.minutes, use_code: launch.code, stars: currentPerms().rewards ? launch.stars : 0,
      },
    });
    closeLaunch();
    void loadMonitor();
    openLive(res.run.id);
  } catch (error) {
    toast(message(error), "error");
  } finally {
    updateLaunch({ busy: false });
  }
}

export function closeRun(id: number) {
  confirmAction("Завершить опрос?", "Новые ответы больше не примутся. Всё, что ученики уже ответили, останется в итогах.",
    async () => {
      await api(`/api/monitoring/runs/${id}/close`, { method: "POST" });
      if (get().live?.id === id) void refreshLive(); else void loadMonitor();
      toast("Опрос завершён", "success");
    }, "Завершить");
}

/* ── Экран для класса ── */

let liveTimer: ReturnType<typeof setTimeout> | undefined;

export function openLive(id: number) {
  set({ live: { id, data: null, at: 0 } });
  document.body.classList.add("live-open");
  void refreshLive();
}

export function closeLive() {
  set({ live: null });
  clearTimeout(liveTimer);
  document.body.classList.remove("live-open");
  const params = new URLSearchParams(window.location.search);
  if (params.has("live")) history.replaceState(null, "", window.location.pathname);
  if (useNav.getState().page === "monitor") void loadMonitor();
}

/** /teacher?live=12 — экран класса в отдельном окне (для проектора). */
export function openLiveFromAddress() {
  const id = parseInt(new URLSearchParams(window.location.search).get("live") || "", 10);
  if (!id || !currentPerms().teaches) return;
  switchPage("monitor");
  openLive(id);
}

export async function refreshLive() {
  clearTimeout(liveTimer);
  const id = get().live?.id;
  if (!id) return;
  try {
    const data = await api<LiveRun>(`/api/monitoring/runs/${id}`);
    if (id !== get().live?.id) return;
    set({ live: { id, data, at: Date.now() } });
  } catch (error) {
    if ((error as ApiError).status === 404) { closeLive(); toast("Опрос не найден", "error"); return; }
  }
  if (get().live?.id === id) liveTimer = setTimeout(() => void refreshLive(), get().live?.data?.open ? LIVE_POLL : 10000);
}

export async function extendRun() {
  try {
    await api(`/api/monitoring/runs/${get().live?.id}/extend`, { method: "POST", json: { minutes: 5 } });
    void refreshLive();
  } catch (error) {
    toast(message(error), "error");
  }
}

export function removeParticipant(pid: number) {
  const live = get().live;
  const person = live?.data?.participants.find((p) => p.id === pid);
  if (!live || !person) return;
  confirmAction("Убрать из опроса?", `${person.name}: ответы удалятся. Ученик сможет войти заново.`, async () => {
    await api(`/api/monitoring/runs/${live.id}/participants/${pid}`, { method: "DELETE" });
    void refreshLive();
  }, "Убрать");
}

export function liveToResults() {
  const id = get().live?.id;
  if (!id) return;
  closeLive();
  switchPage("monitor");
  void openResults(id);
}

/* ── Итоги ── */

export async function openResults(id: number, keepTab = false) {
  set({ view: "results", resultsLoading: true, ...(keepTab ? {} : { tab: "summary", tableClass: "", sort: { key: "name", dir: 1 } }) });
  window.scrollTo(0, 0);
  try {
    const results = await api<Results>(`/api/monitoring/runs/${id}/results`);
    set({ results, resultsLoading: false });
  } catch (error) {
    toast(message(error), "error");
    backToMon();
  }
}

export function backToMon() {
  set({ view: "home", results: null, resultsLoading: false });
  void loadMonitor();
}

export function deleteRun(id: number) {
  const n = get().results?.joined || 0;
  confirmAction("Удалить опрос?", n ? `Вместе с ним удалятся ответы ${n} ${plural(n, "участника", "участников", "участников")}. Вернуть их будет нельзя.` : "В нём пока нет ответов.",
    async () => {
      await api(`/api/monitoring/runs/${id}`, { method: "DELETE" });
      toast("Опрос удалён", "success");
      backToMon();
    }, n ? "Удалить опрос и ответы" : "Удалить");
}

/* ── Конструктор ── */

let mbTimer: ReturnType<typeof setTimeout> | undefined;

const bump = (rerender = false, focus: string | null = null) =>
  set((s) => ({ mbRev: s.mbRev + 1, ...(rerender ? { mbGen: s.mbGen + 1, mbFocus: focus, menus: [] } : {}) }));

export async function openBuilder(id: number, form: Form | null = null) {
  let loaded = form;
  try {
    loaded = loaded || await api<Form>(`/api/monitoring/forms/${id}`);
  } catch (error) {
    toast(message(error), "error");
    return;
  }
  set({ mb: { form: loaded, selected: 0, dirty: false, saving: false, error: "", savedAt: Date.now() }, view: "builder" });
  if (useNav.getState().page !== "monitor") switchPage("monitor");
  bump(true);
  window.scrollTo(0, 0);
}

export async function closeBuilder() {
  const mb = get().mb;
  if (mb && (mb.dirty || mb.saving)) {
    await saveForm();
    const now = get().mb;
    if (now?.dirty) {
      confirmAction("Уйти без сохранения?", `Последние правки не сохранились: ${now.error || "нет связи"}.`,
        () => { set({ mb: null }); backToMon(); }, "Уйти");
      return;
    }
  }
  set({ mb: null });
  backToMon();
}

/** Правка формы: сохранится сама через 1,2 с. rerender — поля конструктора рисуются заново (структура изменилась). */
function changed(rerender = false, focus: string | null = null) {
  const mb = get().mb;
  if (!mb) return;
  mb.dirty = true;
  clearTimeout(mbTimer);
  mbTimer = setTimeout(() => void saveForm(), MB_SAVE_DELAY);
  bump(rerender, focus);
}

export async function saveForm() {
  clearTimeout(mbTimer);
  const mb = get().mb;
  if (!mb || !mb.dirty) return;
  const form = mb.form;
  mb.saving = true;
  mb.dirty = false;
  bump();
  try {
    await api(`/api/monitoring/forms/${form.id}`, {
      method: "PUT", json: { title: form.title, kind: form.kind, settings: form.settings, questions: form.questions },
    });
    if (get().mb?.form === form) { mb.error = ""; mb.savedAt = Date.now(); }
  } catch (error) {
    if (get().mb?.form === form) { mb.dirty = true; mb.error = message(error); }
  } finally {
    if (get().mb?.form === form) { mb.saving = false; bump(); }
  }
}

function questions(): FormQuestion[] { return get().mb!.form.questions; }

export function addQuestion(type: FormQuestion["type"]) {
  closeMenus();
  const mb = get().mb;
  if (!mb) return;
  mb.form.questions.push(blankQuestion(type, mb.form.questions));
  mb.selected = mb.form.questions.length - 1;
  changed(true, `.mb-q[data-q="${mb.selected}"] textarea`);
}

export function duplicateQuestion(i: number) {
  const mb = get().mb!;
  mb.form.questions.splice(i + 1, 0, copyQuestion(mb.form.questions, i));
  mb.selected = i + 1;
  changed(true);
}

export function removeQuestion(i: number) {
  const mb = get().mb!;
  mb.form.questions.splice(i, 1);
  mb.selected = Math.max(0, Math.min(mb.selected, mb.form.questions.length - 1));
  changed(true);
}

export function moveQuestion(i: number, step: number) {
  const mb = get().mb!;
  const qs = mb.form.questions;
  const j = i + step;
  if (j < 0 || j >= qs.length) return;
  [qs[i], qs[j]] = [qs[j], qs[i]];
  mb.selected = j;
  changed(true, `.mb-q[data-q="${j}"] [aria-label="${step < 0 ? "Переместить выше" : "Переместить ниже"}"]`);
}

/** Перетащили карточку from на место to. */
export function dropQuestion(from: number, to: number) {
  const mb = get().mb!;
  const qs = mb.form.questions;
  const [moved] = qs.splice(from, 1);
  qs.splice(to, 0, moved);
  mb.selected = to;
  changed(true);
}

export function addOption(i: number) {
  const q = questions()[i];
  q.options!.push({ id: nextOptionId(q), text: "" });
  changed(true, `[data-f="option"][data-i="${i}"][data-k="${q.options!.length - 1}"]`);
}

export function removeOption(i: number, k: number) {
  const q = questions()[i];
  const [gone] = q.options!.splice(k, 1);
  if (q.correct) {
    q.correct = q.correct.filter((c) => c !== gone.id);
    if (!q.correct.length) q.correct = [];
  }
  changed(true);
}

export function markCorrect(i: number, optionId: string) {
  const q = questions()[i];
  q.correct = toggleCorrect(q, optionId);
  changed(true);
}

export function setScale(i: number, max: number) {
  const q = questions()[i];
  q.scale = { ...q.scale, min: 1, max } as FormQuestion["scale"];
  changed(true);
}

export function setFormKind(kind: Form["kind"]) {
  applyKind(get().mb!.form, kind);
  changed(true);
}

export function setFormSetting<K extends keyof Form["settings"]>(key: K, value: Form["settings"][K]) {
  get().mb!.form.settings[key] = value;
  changed(key === "after");
}

/** Карточка в фокусе — превью показывает её вопрос. */
export function selectQuestion(i: number) {
  const mb = get().mb;
  if (!mb || mb.selected === i) return;
  mb.selected = i;
  bump();
}

/** Ввод в полях карточек — без перерисовки полей, чтобы не сбить курсор (builderInput). */
export function builderInput(field: string, i: number, value: string | boolean, k = 0) {
  const mb = get().mb;
  if (!mb) return;
  if (field === "title") { mb.form.title = String(value); changed(); return; }
  const q = mb.form.questions[i];
  if (!q) return;
  const text = String(value);
  if (field === "text") q.text = text;
  else if (field === "option") q.options![k].text = text;
  else if (field === "light") q.lights![k] = text;
  else if (field === "left" || field === "right") q.scale![field] = text;
  else if (field === "spellings") q.correct = spellings(text);
  else if (field === "points") q.points = clampPoints(text);
  else if (field === "required") q.required = Boolean(value);
  else if (field === "other") q.other = Boolean(value);
  else if (field === "graded") {
    if (value) { q.correct = []; q.points = 1; } else { delete q.correct; delete q.points; }
    changed(true);
    return;
  } else if (field === "type") {
    mb.form.questions[i] = retype(q, text as FormQuestion["type"], mb.form.questions);
    changed(true);
    return;
  }
  mb.selected = i;
  changed();
}

export function openLibrary() { set({ libraryOpen: true }); }
export function closeLibrary() { set({ libraryOpen: false }); }

export function addLibraryQuestion(id: string) {
  const mb = get().mb;
  const library = get().library;
  if (!mb || !library || mb.form.questions.some((q) => q.id === id) || mb.form.questions.length >= MB_MAX_QUESTIONS) return;
  const source = library.questions.find((q) => q.id === id);
  if (!source) return;
  const { when: _when, ...question } = JSON.parse(JSON.stringify(source)) as typeof source;
  mb.form.questions.push(question as FormQuestion);
  mb.selected = mb.form.questions.length - 1;
  changed(true);
}

export async function launchFromBuilder() {
  await saveForm();
  const mb = get().mb;
  if (!mb) return;
  if (mb.dirty) { toast(`Форма не сохранилась: ${mb.error}`, "error"); return; }
  openLaunch(null, formLaunchSource(mb.form));
}

/* ── Итоги: вкладки и таблица ── */

export function setResultsTab(tab: MonState["tab"]) { set({ tab }); }
export function setTableClass(value: string) { set({ tableClass: value }); }
export function setSort(sort: MonSort) { set({ sort }); }

/* ── Связи с каркасом ── */

let wired = false;

export function wireMonitor() {
  if (wired) return;
  wired = true;
  // Заход в раздел и смена школы на нём — данные заново (showPage, renderAll)
  useNav.subscribe((s, prev) => {
    if (s.page !== "monitor") return;
    if (s.visits.monitor !== prev.visits.monitor || s.school !== prev.school) void loadMonitor();
  });
  // Новый снимок, пока раздел открыт (renderAll)
  queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== "updated" || event.action.type !== "success" || event.query.queryKey[0] !== STATE_KEY[0]) return;
    if (useNav.getState().page === "monitor") void loadMonitor();
  });
  // Esc сворачивает экран для класса
  onEscape(() => {
    if (!get().live) return false;
    closeLive();
    return true;
  });
  // Несохранённая форма: закрытие вкладки переспросит, смена школы и «Назад» — сначала сохранят
  addLeaveGuard({
    dirty: () => { const mb = get().mb; return Boolean(mb && (mb.dirty || mb.saving)); },
    ask: async () => { await saveForm(); return true; },
  });
}

/** Сбросить (тесты). */
export function resetMonitor() {
  wired = false;
  ticket = 0;
  clearTimeout(liveTimer);
  clearTimeout(mbTimer);
  set({ ...INITIAL }, true);
}
