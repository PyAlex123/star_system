/* Переходы в разделы, которые переносятся позже: «Задачи» (этап 11), страница сотрудника (этап 8). До их переноса —
   просто открыть раздел; перенесённый раздел заменит эти функции своими (окно задачи, страница сотрудника).
   «План занятий» перенесён (этап 7): вид «План» страницы «Расписание». */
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
  /** «Мониторинг» → итоги опроса. */
  openMonResults(id: number) { void id; switchPage("monitor"); },
};
