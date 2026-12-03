/* Переходы в разделы, которые переносятся позже: «Задачи» (этап 11) и «План занятий» (этап 7). До их переноса —
   просто открыть раздел; перенесённый раздел заменит эти функции своими (окно задачи, вид «План»). */
import { setArg, switchPage } from "./nav";

export const links = {
  /** Открыть задачу (на «Главной» — строки задач и просьб). */
  openDeskTask(id: number) { void id; switchPage("tasks"); },
  /** «Все задачи» / «Просьбы». */
  openDeskList(kind: "task" | "request" | null = null) { void kind; switchPage("tasks"); },
  /** «Расписание» → «План занятий». */
  openPlans() { setArg("schedule", "plan"); switchPage("schedule"); },
  /** «Мониторинг» → итоги опроса. */
  openMonResults(id: number) { void id; switchPage("monitor"); },
  /** Страница сотрудника (этап 8) — пока раздел «Сотрудники». */
  openStaffPage(id: number) { void id; switchPage("users"); },
};
