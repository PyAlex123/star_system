/* «План занятий»: сколько уроков должно пройти у класса за период и успеваем ли. Заменяет чистые помощники
   static/js/plans.js (строки 19–81): planDates, planStateLabel, planProgressText, currentPlans, planSummary,
   planGroupsByTeacher. Вид «План занятий» — schedule/Plans.tsx. */
import { plural } from "../../../shared/lib/words";

export interface PlanStatus {
  held: number; planned: number; ahead: number; behind: number; on_track: boolean; scheduled: number; state: string; diff: number;
}

export interface Plan {
  id: number;
  class_id?: number;
  class_name: string;
  school_id?: number;
  teachers: number[];
  note?: string | null;
  lessons?: number;
  date_from: string;
  date_to: string;
  status: PlanStatus;
}

/** «01.09 – 31.10.2026»; через Новый год — с обоими годами. */
export function planDates(from: string, to: string): string {
  const [fy, fm, fd] = String(from).split("-");
  const [ty, tm, td] = String(to).split("-");
  return fy === ty ? `${fd}.${fm} – ${td}.${tm}.${ty}` : `${fd}.${fm}.${fy} – ${td}.${tm}.${ty}`;
}

/** Метка состояния: в расписании ровно по плану, меньше или больше. */
export function planStateLabel(status: Pick<PlanStatus, "state" | "diff">): { text: string; cls: string } {
  if (status.state === "short") return { text: `Не хватает ${status.diff} в расписании`, cls: "tag-star" };
  if (status.state === "over") return { text: `Больше расписания на ${status.diff}`, cls: "" };   // нейтральная
  return { text: "Полный", cls: "tag-ok" };
}

/** Строка под полоской: успеваем ли до конца периода (today — «ГГГГ-ММ-ДД»). late — цветом опасности. */
export function planProgressText(plan: Pick<Plan, "date_from" | "date_to" | "status">, today: string): { text: string; late: boolean } {
  const s = plan.status;
  const lessons = (n: number) => `${n} ${plural(n, "урок", "урока", "уроков")}`;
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

/** По учителям: план попадает к каждому учителю занятий класса; без учителя — в группу null (в конце). */
export function planGroupsByTeacher<T extends Pick<Plan, "teachers">>(plans: T[]): Array<{ teacher: number | null; plans: T[] }> {
  const groups = new Map<number | null, T[]>();
  for (const plan of plans) {
    for (const id of plan.teachers?.length ? plan.teachers : [null]) {
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id)!.push(plan);
    }
  }
  return [...groups.entries()].map(([teacher, list]) => ({ teacher, plans: list }))
    .sort((a, b) => Number(a.teacher === null) - Number(b.teacher === null));
}

/** Действующие сегодня планы. */
export function currentPlans(plans: Plan[], today: string): Plan[] {
  return (plans || []).filter((p) => p.date_from <= today && today <= p.date_to);
}

/** Сводка для «Главной»: проведено из плана по действующим планам и где не успеваем. */
export function planSummary(plans: Plan[], today: string) {
  const now = currentPlans(plans, today);
  return {
    held: now.reduce((sum, p) => sum + Math.min(p.status.held, p.status.planned), 0),
    planned: now.reduce((sum, p) => sum + p.status.planned, 0),
    count: now.length,
    behind: now.filter((p) => !p.status.on_track),
  };
}
