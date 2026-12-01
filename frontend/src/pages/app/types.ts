/* Ответы сервера для кабинета ученика (backend/routers/me.py, auth.py) — только поля, которые читает страница. */

export interface Avatar { type?: string; value?: string }

export interface Student {
  name: string;
  login?: string | null;
  class_name: string;
  school_name?: string | null;
  total_stars: number;
  avatar?: Avatar | null;
  avatar_url: string;
  theme?: string | null;
  rating_hidden?: boolean;
}

export interface BoardEntry {
  name: string;
  class_name?: string | null;
  score?: number;
  total_stars?: number;
  avatar_url: string;
  is_me?: boolean;
}

export interface Board {
  top: BoardEntry[];
  me?: BoardEntry | null;
  my_place?: number | null;
  class_size?: number | null;
  gap_to_next?: number | null;
}

export type Scope = "class" | "parallel" | "school";

export interface Lesson {
  weekday: number;
  start: string;
  end: string;
  tag_name?: string | null;
  room?: string | null;
  teacher?: string | null;
}

export interface Activity {
  earned: number;
  week: number;
  month: number;
  streak: number;
  weeks?: Array<{ week: string; stars: number }>;
}

export interface Prize {
  id: number;
  name: string;
  desc?: string | null;
  cost: number;
  image?: string | null;
  affordable: boolean;
  left: number;
  from_school?: boolean;
}

export interface HistoryItem {
  date: string;
  delta: number;
  reason?: string | null;
  prize?: { id: number; name: string; image?: string | null } | null;
  order?: { status: string } | null;
}

export type OrderStatus = "waiting" | "issued" | "cancelled";

export interface Order {
  id: number;
  prize_name: string;
  prize_image?: string | null;
  cost: number;
  status: OrderStatus;
  closed_at?: string | null;
  cancel_reason?: string | null;
}

export interface MeData {
  closed?: boolean;
  student: Student;
  leaderboard?: Board;
  leaderboards?: Partial<Record<Scope, Board>>;
  schedule?: Lesson[];
  activity?: Activity | null;
  prizes: Prize[];
  history?: HistoryItem[];
  avatar_presets: string[];
  self_buy?: boolean;
  orders?: Order[];
}

export interface Poll {
  title: string;
  stars?: number;
  code?: boolean;
  started?: boolean;
  done?: boolean;
}

export interface BoughtOrder { prize_name: string; prize_image?: string | null; cost: number }
