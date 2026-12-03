/* Переходы между разделами, которые переносились в разное время. «Задачи» (этап 11) пока просто открывают раздел;
   «План занятий» — вид «План» страницы «Расписание» (этап 7), итоги опроса — «Мониторинг» (этап 10). */
import { openResults } from "../monitor/store";
import { openPlans as openPlanView } from "../schedule/store";
import { closeMenus, setArg, setRoute, showPage, switchPage } from "./nav";

export const links = {
  /** Открыть задачу (на «Главной» — строки задач и просьб). */
  openDeskTask(id: number) { void id; switchPage("tasks"); },
  /** «Все задачи» / «Просьбы». */
  openDeskList(kind: "task" | "request" | null = null) { void kind; switchPage("tasks"); },
  /** «Расписание» → «План занятий». */
  openPlans() { openPlanView(); },
  /** Страница сотрудника (#users/5) — из «Расписания» → «Учителя». */
  openStaffPage(id: number) { closeMenus(); setArg("users", String(id)); showPage("users"); setRoute(); },
  /** «Мониторинг» → итоги опроса (из «Уроков»). */
  openMonResults(id: number) { switchPage("monitor"); void openResults(id); },
};
