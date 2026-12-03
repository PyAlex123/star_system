/* «Расписание»: открытый вид (таблица, «Моя неделя», «Учителя», план занятий), неделя, учитель в «Учителях».
   Заменяет scheduleView, scheduleWeek, scheduleTeacher и openMyWeek из static/js/schedule.js. */
import { create } from "zustand";
import { switchPage } from "../shell/nav";

/** "table" — таблица уроков школы; "plan" — план занятий (#schedule/plan); "mine" — моя неделя по всем школам;
 *  "teachers" — неделя учителей (#schedule/teachers). */
export type ScheduleView = "table" | "plan" | "mine" | "teachers";

export interface ScheduleState {
  view: ScheduleView;
  /** 0 — эта неделя, −1 — прошлая, 1 — следующая. */
  week: number;
  /** «Учителя»: открытая неделя учителя (id) или null — все учителя. */
  teacher: number | null;
}

export const useSchedule = create<ScheduleState>(() => ({ view: "table", week: 0, teacher: null }));

/** «Моя неделя» из кабинета. */
export function openMyWeek() {
  useSchedule.setState({ view: "mine", week: 0 });
  switchPage("schedule");
}
