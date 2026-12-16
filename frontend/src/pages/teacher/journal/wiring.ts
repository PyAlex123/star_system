/* Связи журнала с каркасом панели: адрес #journal/…, смена школы, новый снимок, «стражи» черновика, Esc,
   повторное нажатие «Журнал» в меню, Ctrl+Enter, закрытие окошек строк при прокрутке. Заменяет части
   loadState, useSchool, applyRoute, onHistoryMove, keydown/scroll/resize/themechange/beforeunload
   из static/js/teacher.js (строки 183–205, 348–360, 2895–2918, 2948–3005). Подключается один раз при запуске. */
import { modalOpen } from "../../../shared/ui/Modal";
import { queryClient, STATE_KEY, stateNow } from "../data/api";
import type { PanelState } from "../data/types";
import { addLeaveGuard, closeMenus, onCloseMenus, onEscape, onReselect, onRoute, useNav } from "../shell/nav";
import { usedBank } from "./logic";
import {
  afterState, closePanel, closeRowPops, draftSize, fromArg, goJournalHome, hasPanel, journalStudents, leaveDraft, openModal,
  resetForSchool, useJournal,
} from "./store";

let wired = false;

export function wireJournal() {
  if (wired) return;
  wired = true;

  onRoute((route) => { if (route.page === "journal") fromArg(route.arg); });

  // «Журнал» в меню из журнала класса — назад к плиткам
  onReselect("journal", () => {
    if (useJournal.getState().view !== "class") return false;
    goJournalHome();
    return true;
  });

  // Звёзды или отметки поставлены, но урок не завершён: смена школы, «Назад» и закрытие вкладки спрашивают
  addLeaveGuard({
    dirty: () => { const d = draftSize(); return Boolean(d.sum || d.marked || d.graded); },
    ask: leaveDraft,
  });

  onCloseMenus(closeRowPops, () => Boolean(useJournal.getState().rowPop || useJournal.getState().classMenu));

  // Esc: панель ученика → из журнала класса к плиткам (не из поля ввода — там Esc отменяет ввод)
  onEscape((event) => {
    const j = useJournal.getState();
    if (j.panelId) { closePanel(); return true; }
    const target = event.target as Element | null;
    if (useNav.getState().page === "journal" && j.view === "class" && !target?.closest?.("input, select, textarea")) {
      goJournalHome();
      return true;
    }
    return false;
  });

  // Сменилась школа — журнал к плиткам, класс — первый в школе
  useNav.subscribe((s, prev) => { if (s.school !== prev.school) resetForSchool(s.school); });

  // Новый снимок: класс или общий урок пропали — к плиткам
  queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== "updated" || event.query.queryKey[0] !== STATE_KEY[0]) return;
    const data = event.query.state.data as PanelState | undefined;
    if (data) afterState(data);
  });

  // Ctrl+Enter — итог урока из любого места журнала класса
  document.addEventListener("keydown", (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.key !== "Enter") return;
    const state = stateNow();
    const j = useJournal.getState();
    if (!state || useNav.getState().page !== "journal" || j.view !== "class" || modalOpen()) return;
    if (!usedBank(j.draft, journalStudents(state))) return;
    e.preventDefault();
    openModal({ kind: "finish" });
  });

  // Окошки строки стоят поверх страницы — при прокрутке и смене размера закрываем их
  const closePops = () => { if (useJournal.getState().rowPop) closeMenus(); };
  window.addEventListener("scroll", closePops, { passive: true });
  window.addEventListener("resize", closePops);

  // Другая тема — у тем разная разметка журнала; панели ученика может не быть
  document.addEventListener("themechange", () => { if (!hasPanel() && useJournal.getState().panelId) useJournal.setState({ panelId: null }); });
}

/** Сбросить (тесты). */
export function unwireJournal() { wired = false; }
