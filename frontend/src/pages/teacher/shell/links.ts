/* Переходы в разделы, которые переносятся позже: «Задачи» (этап 11) и «План занятий» (этап 7). До их переноса —
   просто открыть раздел; перенесённый раздел заменит эти функции своими (окно задачи, вид «План»). */
import { openDeskList, openDeskTask } from "../desk/store";
import { setArg, switchPage } from "./nav";

export const links = {
  /** Открыть задачу (на «Главной» — строки задач и просьб): окно поверх раздела. */
  openDeskTask(id: number) { void openDeskTask(id); },
  /** «Все задачи» / «Просьбы». */
  openDeskList(kind: "task" | "request" | null = null) { openDeskList(kind); },
  /** «Расписание» → «План занятий». */
  openPlans() { setArg("schedule", "plan"); switchPage("schedule"); },
  /** «Мониторинг» → итоги опроса. */
  openMonResults(id: number) { void id; switchPage("monitor"); },
};
