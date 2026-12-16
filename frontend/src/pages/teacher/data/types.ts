/* Снимок панели GET /api/state (backend/db.py::public_state) — поля, которые читает панель на React. */

export interface Bell { start: string; end: string }

export interface School {
  id: number;
  name: string;
  kind?: string;
  theme?: string | null;
  rewards?: boolean;
  days?: number;
  bells?: Bell[];
  bells2?: { name?: string; bells?: Bell[] } | null;
}

export interface SchoolClass {
  id: number;
  name: string;
  school_id: number;
  room?: string | null;
  head_name?: string | null;
  head_phone?: string | null;
  kindergarten?: boolean;
}

export interface HistoryEntry { date: string; delta: number; reason?: string | null }

export interface Student {
  id: number;
  name: string;
  class_id: number;
  total_stars?: number;
  history?: HistoryEntry[];
  token?: string | null;
  login?: string | null;
  password_shown?: string | null;
  tg_id?: number | string | null;
  last_login?: string | null;
  rating_hidden?: boolean;
  avatar?: Avatar | null;
}

export interface Lesson {
  id: number;
  class_id: number;
  user_id?: number | null;
  date: string;
  group?: number | null;
  total_stars?: number;
  awards?: Record<string, number>;
  undone?: Record<string, number>;
  attendance?: Record<string, string>;
  /** Оценки 1–5 (решение владельца 15.12.2026): только поставленные, видят только сотрудники. */
  grades?: Record<string, number>;
  class_name?: string;
  joint_names?: string;
  students_rewarded?: number;
}

export interface ScheduleEntry {
  id: number;
  class_id: number;
  user_id?: number | null;
  weekday: number;
  lesson?: number | null;
  start: string;
  end: string;
  room?: string | null;
  tag?: string | null;
  valid_from?: string | null;
  valid_to?: string | null;
  created_at?: string | null;
}

export interface Order {
  id: number;
  student_id: number;
  status: string;
  prize_name?: string;
  prize_image?: string | null;
  cost?: number;
  created_at?: string;
  closed_at?: string | null;
  closed_by_name?: string | null;
  cancel_reason?: string | null;
}

export interface Prize {
  id: number;
  name: string;
  desc?: string | null;
  cost: number;
  image?: string | null;
  category?: string;
  school_id?: number | null;
  active?: boolean;
}

export interface Avatar { type?: string; value?: string }

export interface Staff {
  id: number;
  name: string;
  login?: string;
  role: string;
  posts?: Record<string, string[]>;
  phone?: string | null;
  avatar?: Avatar | null;
}

export interface LessonTag { id: string; name: string; short: string }

export interface PanelState {
  schools: School[];
  classes: SchoolClass[];
  students: Student[];
  lessons: Lesson[];
  schedule: ScheduleEntry[];
  orders?: Order[];
  prizes?: Prize[];
  lesson_tags?: LessonTag[];
  telegram_login?: boolean;
  bot_username?: string | null;
  me: Staff;
  users?: Staff[];
  staff?: Staff[];
}

/* ── «Расписание» (этап 7): кто и когда менял занятие, журнал правок расписания (state.schedule_log) ── */

export interface ScheduleEntry {
  updated_by_name?: string | null;
  updated_by_role?: string | null;
  updated_at?: string | null;
}

export interface ScheduleLogRow { at: string; school_id: number; user_name: string; role?: string | null; text: string }

export interface PanelState { schedule_log?: ScheduleLogRow[] }

/* ── «Отметки» (этап 9): точка школы и поля сотрудника для отметок (их видит администратор) ── */

export interface School {
  address?: string | null;
  lat?: number | null;
  lon?: number | null;
  radius_m?: number | null;
}

export interface Staff {
  checkin_tracked?: boolean;
  hourly_rate?: number | null;
  tg_id?: number | null;
  tg_username?: string | null;
  tg_blocked_at?: string | null;
  bot_code?: string | null;
}

/* ── «Школы», «Сотрудники», «Обзор» (этап 8): пароль и заметка сотрудника, покупка призов учениками ── */

export interface Staff {
  /** Пароль виден, пока сотрудник не сменит его сам. */
  password_shown?: string | null;
  /** Заметка администратора. */
  note?: string | null;
  /** Суперадмин — главная учётка с полными правами; у администраторов false. Только он заводит и меняет администраторов. */
  owner?: boolean;
}

export interface School {
  self_buy?: boolean;
}
