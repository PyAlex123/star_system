/* Память устройства страницы опроса: localStorage zv_m_<код школы> (тот же ключ и формат, что у static/js/m.js):
   фамилия, имя, класс, участие в текущем опросе (token) и очередь неотправленных ответов. */
import type { Answer } from "../../shared/monitoring/logic";

export interface QueueItem { token: string; question_id: string; value: Answer }

export interface Memory {
  last?: string;
  first?: string;
  class_id?: number;
  token?: string;
  queue?: QueueItem[];
}

export class DeviceMemory {
  readonly key: string;
  constructor(link: string) { this.key = `zv_m_${link}`; }

  read(): Memory {
    try { return JSON.parse(localStorage.getItem(this.key) || "null") || {}; } catch { return {}; }
  }
  remember(patch: Memory): void {
    try { localStorage.setItem(this.key, JSON.stringify({ ...this.read(), ...patch })); } catch { /* приватный режим */ }
  }
  forget(...keys: Array<keyof Memory>): void {
    const mem = this.read();
    keys.forEach((k) => delete mem[k]);
    try { localStorage.setItem(this.key, JSON.stringify(mem)); } catch { /* приватный режим */ }
  }

  queue(): QueueItem[] { return this.read().queue || []; }

  /** Неотправленные ответы текущего участия. */
  pending(): QueueItem[] {
    const token = this.read().token;
    return this.queue().filter((i) => i.token === token);
  }

  /** Поставить ответ в очередь: прежний ответ на тот же вопрос заменяется. */
  enqueue(questionId: string, value: Answer | undefined): void {
    const token = this.read().token as string;   // как в m.js: без участия поле просто не уйдёт
    const items = this.queue().filter((i) => i.token === token && i.question_id !== questionId);
    this.remember({ queue: [...items, { token, question_id: questionId, value: value || {} }] });
  }

  /** Убрать ровно отправленное: пока шёл запрос, ученик мог ответить ещё раз. */
  sent(item: QueueItem): void {
    const done = JSON.stringify(item);
    this.remember({ queue: this.queue().filter((i) => JSON.stringify(i) !== done) });
  }
}

/** Код школы из адреса /m/<код> (с учётом подпути). */
export function linkFromPath(pathname: string, base: string): string {
  const parts = pathname.slice(base.length).split("/").filter(Boolean);
  return parts[0] === "m" && parts[1] ? decodeURIComponent(parts[1]) : "";
}
