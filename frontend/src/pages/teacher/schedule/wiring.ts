/* Связи «Расписания» с каркасом панели: адрес #schedule/plan и #schedule/teachers (во «Всех школах» #schedule — это
   первый доступный вид), какие виды уже нарисованы (renderAll старой панели рисует открытый вид при каждом снимке и
   смене школы), окошко ячейки — в общем закрытии меню, при прокрутке и смене размера. Заменяет части routeHash и
   applyRoute (static/js/teacher.js 3081–3114), closeMenus/anyPopOpen (2577–2593) и обработчики scroll/resize (3199). */
import { closeMenus, onCloseMenus, onResolved, onRoute, provideArg, useNav } from "../shell/nav";
import { cellPopOpen, closeCellPop, effectiveView, markRendered, useSchedule, viewFromArg } from "./store";

let wired = false;

export function wireSchedule() {
  if (wired) return;
  wired = true;

  onRoute((route) => { if (route.page === "schedule") viewFromArg(route.arg); });

  provideArg("schedule", () => {
    const view = effectiveView();
    return view === "plan" || view === "teachers" ? view : "";
  });

  // Каждый снимок и смена школы рисуют открытый вид (renderAll → renderSchedule)
  onResolved(() => markRendered());
  useNav.subscribe((s, prev) => {
    if (s.school === prev.school) return;
    const cell = useSchedule.getState().cell;
    if (cell && cell.school !== s.school) useSchedule.setState({ cell: null });
    markRendered();
  });

  onCloseMenus(closeCellPop, cellPopOpen);

  // Окошко ячейки стоит поверх страницы — при прокрутке и смене размера закрываем его
  const closePop = () => { if (cellPopOpen()) closeMenus(); };
  window.addEventListener("scroll", closePop, { passive: true });
  window.addEventListener("resize", closePop);
}

/** Сбросить (тесты). */
export function unwireSchedule() { wired = false; }
