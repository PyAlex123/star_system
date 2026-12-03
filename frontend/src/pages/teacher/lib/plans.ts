/* «План занятий»: сколько уроков должно пройти у класса за период и успеваем ли. Заменяет planDates, currentPlans,
   planSummary из static/js/plans.js (строки 19–67). Остальное — на этапе «Расписание». */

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
