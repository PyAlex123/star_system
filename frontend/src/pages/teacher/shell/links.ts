/* Переходы между разделами без прямых импортов страниц друг в друга: задача — окно «Задач», «План занятий» — вид
   «План» страницы «Расписание», страница сотрудника — «Сотрудники», итоги опроса — «Мониторинг». */
import { openDeskList, openDeskTask } from "../desk/store";
import { openResults } from "../monitor/store";
import { openPlans as openPlanView } from "../schedule/store";
import { closeMenus, setArg, setRoute, showPage, switchPage } from "./nav";

export const links = {
  /** Открыть задачу (на «Главной» — строки задач и просьб): окно поверх раздела. */
  openDeskTask(id: number) { void openDeskTask(id); },
  /** «Все задачи» / «Просьбы». */
  openDeskList(kind: "task" | "request" | null = null) { openDeskList(kind); },
  /** «Расписание» → «План занятий». */
  openPlans() { openPlanView(); },
  /** Страница сотрудника (#users/5) — из «Расписания» → «Учителя». */
  openStaffPage(id: number) { closeMenus(); setArg("users", String(id)); showPage("users"); setRoute(); },
  /** «Мониторинг» → итоги опроса (из «Уроков»). */
  openMonResults(id: number) { switchPage("monitor"); void openResults(id); },
};
