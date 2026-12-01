/* Страница ученика /m/<код школы>: ожидание → вход → вопросы по одному → «Спасибо».
   Перенос логики static/js/m.js (строки 1–458) почти дословно: опрос сервера, очередь ответов без связи,
   переходы между экранами. Контроллер хранит состояние и сообщает React о каждом изменении (subscribe/snapshot);
   разметку рисует MPage.tsx.

   Без входа и пароля. Устройство помнит ученика и его участие в текущем опросе (memory.ts). Каждый ответ
   уходит сразу; без связи копится в очереди и досылается, когда сеть вернётся. Время окна проверяет сервер. */
import { ApiError, requestJson } from "../../shared/api/request";
import { answerComplete, INSTANT_TYPES, OTHER_OPTION, pickValue, type Answer, type Pick, type Question }
  from "../../shared/monitoring/logic";
import { toast } from "../../shared/ui/Toast";
import { DeviceMemory } from "./memory";

export const POLL_WAIT = 4000;           // ждём запуска: опрос откроется не позже чем через 5 секунд
export const POLL_BUSY = 15000;          // отвечает — реже: узнать, не закрыт ли опрос
export const FORGET_AFTER = 10 * 60;     // старый опрос (закрыт больше 10 минут назад) — забываем

export interface OpenClass { id: number; name: string; code?: boolean }

export interface Me {
  status: "active" | "done" | "closed" | string;
  ended_ago?: number | null;
  questions: Question[];
  answers?: Record<string, Answer>;
  stars_given?: number;
  verified?: boolean;
  result?: { score: number; max: number; correct?: Record<string, string[]> } | null;
}

export interface PollState { school: string; classes: OpenClass[]; me: Me | null }

export type Screen = "loading" | "waiting" | "nolink" | "notfound" | "join" | "confirm" | "question" | "done" | "closed";

export interface View {
  screen: Screen;
  school: string;
  classes: OpenClass[];
  me: Me | null;
  online: boolean;
  qIndex: number;
  answers: Record<string, Answer>;
  /** Вход: ошибка формы, выбранный класс. */
  joinError: string;
  joinClass: string;
  /** «Опрос закрыт в …»: сколько секунд назад. */
  endedAgo: number;
  /** Сколько раз открывали форму входа заново — сбрасывает поля (как перерисовка в m.js). */
  joinKey: number;
}

const isNetwork = (error: unknown) => !(error instanceof ApiError);

export class MController {
  readonly link: string;
  readonly memory: DeviceMemory;
  private view: View;
  private listeners = new Set<() => void>();
  private pollTimer: ReturnType<typeof setTimeout> | undefined;
  private flushRun: Promise<void> | null = null;
  private finishing = false;
  private nextTimer: ReturnType<typeof setTimeout> | undefined;
  /** Поле «Другое» — получить фокус после выбора. */
  focusOther: () => void = () => undefined;

  constructor(link: string) {
    this.link = link;
    this.memory = new DeviceMemory(link);
    this.view = {
      screen: "loading", school: "", classes: [], me: null, online: true, qIndex: 0, answers: {},
      joinError: "", joinClass: "", endedAgo: 0, joinKey: 0,
    };
  }

  /* ── React ── */
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  snapshot = () => this.view;
  private set(patch: Partial<View>) {
    this.view = { ...this.view, ...patch };
    this.listeners.forEach((l) => l());
  }

  private get screen() { return this.view.screen; }
  private questions(): Question[] { return this.view.me?.questions || []; }
  private openClass(id: number | undefined) { return this.view.classes.find((c) => c.id === id); }
  private setOnline(online: boolean) { if (this.view.online !== online) this.set({ online }); }

  /* ── Старт ── */
  start(search: string, replaceUrl: (path: string) => void, pathname: string) {
    // Пришли из кабинета: /m/<код>?p=<участие> — запоминаем участие и убираем его из адреса
    const fromCabinet = new URLSearchParams(search).get("p");
    if (fromCabinet) {
      this.memory.remember({ token: fromCabinet, queue: [] });
      replaceUrl(pathname);
    }
    void this.poll();
  }

  stop() { clearTimeout(this.pollTimer); clearTimeout(this.nextTimer); }

  /* ── Связь с сервером ── */
  poll = async (): Promise<void> => {
    clearTimeout(this.pollTimer);
    if (!this.link) return this.show("nolink");
    try {
      const token = this.memory.read().token;
      const fresh = await requestJson<PollState>(
        `/api/m/${encodeURIComponent(this.link)}/state${token ? `?p=${encodeURIComponent(token)}` : ""}`);
      this.setOnline(true);
      this.apply(fresh);
      await this.flush();
      if (this.finishing && this.screen === "question" && !this.memory.pending().length) await this.finish();
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return this.show("notfound");
      if (error instanceof ApiError) toast(error.message, "error");
      else this.setOnline(false);
    }
    this.pollTimer = setTimeout(this.poll, this.screen === "question" ? POLL_BUSY : POLL_WAIT);
  };

  /** Отправить очередь. Если отправка уже идёт — вернуть её же, чтобы можно было дождаться. */
  flush(): Promise<void> {
    if (!this.flushRun) this.flushRun = this.sendQueue().finally(() => { this.flushRun = null; });
    return this.flushRun;
  }

  private async sendQueue() {
    let item;
    while ((item = this.memory.pending()[0])) {
      try {
        await requestJson("/api/m/answer", { method: "POST", json: item });
        this.setOnline(true);
      } catch (error) {
        if (isNetwork(error)) { this.setOnline(false); return; }        // нет сети — попробуем позже
        const status = (error as ApiError).status;
        if (status === 409 || status === 404) { this.memory.remember({ queue: [] }); void this.poll(); return; }
        toast((error as Error).message, "error");                         // ответ не подошёл — показать и отбросить
      }
      this.memory.sent(item);
    }
  }

  private send(q: Question, value: Answer | undefined) {
    this.memory.enqueue(q.id, value);
    void this.flush();
  }

  /* ── Что показать ── */
  private apply(fresh: PollState) {
    const before = JSON.stringify(this.view.classes);
    this.set({ school: fresh.school || "", classes: fresh.classes, me: fresh.me });
    let me = fresh.me;
    if (me && me.status !== "active" && me.ended_ago != null && me.ended_ago > FORGET_AFTER) {
      this.memory.forget("token", "queue");                // прошлый урок — начинаем с чистого листа
      me = null;
      this.set({ me: null });
    }
    if (this.memory.read().token && !me) {
      this.memory.forget("token", "queue");
      if (this.screen === "question") toast("Учитель убрал тебя из списка — войди заново", "error");
    }
    if (me) {
      if (me.status === "active") {
        if (this.screen !== "question") this.startQuestions(me);
        return;
      }
      if (me.status === "done") { if (this.screen !== "done") this.showDone(me); return; }
      if (this.screen !== "closed") this.showClosed(me.ended_ago || 0);
      return;
    }
    if (this.screen === "done" || this.screen === "closed") return;   // ждём кнопки
    if (!fresh.classes.length) return this.show("waiting");
    if (this.screen === "join") { if (JSON.stringify(fresh.classes) !== before) this.fillClasses(); return; }
    const mem = this.memory.read();
    if (this.screen === "confirm" && this.openClass(mem.class_id)) return;
    if (mem.last && this.openClass(mem.class_id)) this.showConfirm(); else this.showJoin();
  }

  private show(screen: Screen) { this.set({ screen }); }

  /* ── Вход ── */
  showJoin(message = "") {
    // Новая форма: класс — из памяти устройства (как пустой <select> в m.js), поля — заново
    this.set({ screen: "join", joinError: message, joinKey: this.view.joinKey + 1, joinClass: "" });
    this.fillClasses();
  }

  private fillClasses() {
    const current = parseInt(this.view.joinClass, 10) || this.memory.read().class_id;
    const single = this.view.classes.length === 1;
    const chosen = this.openClass(current) ? current : single ? this.view.classes[0].id : "";
    this.set({ joinClass: String(chosen ?? "") });
  }

  chooseClass(value: string) { this.set({ joinClass: value }); }

  /** Класс требует код урока? */
  needsCode(classId: number | undefined): boolean { return Boolean(this.openClass(classId)?.code); }

  joinError(message: string) {
    if (this.screen !== "join" && this.screen !== "confirm") { toast(message, "error"); return; }
    this.set({ joinError: message });
  }

  async join(last: string, first: string, classId: number, code: string | undefined) {
    try {
      const res = await requestJson<{ token: string; me: Me }>(`/api/m/${encodeURIComponent(this.link)}/join`, {
        method: "POST", json: { last_name: last, first_name: first, class_id: classId, code: code || null },
      });
      this.memory.remember({ token: res.token, last, first, class_id: classId, queue: [] });
      this.startQuestions(res.me);
    } catch (error) {
      if (isNetwork(error)) { this.setOnline(false); return this.joinError("Нет связи — попробуй ещё раз"); }
      this.joinError((error as Error).message);
      if ((error as ApiError).status === 409) void this.poll();
    }
  }

  /** «Начать»: проверка полей по порядку; какое поле сфокусировать — возвращает id. */
  submitJoin(last: string, first: string, classValue: string, code: string | undefined): string | null {
    const classId = parseInt(classValue, 10);
    if (!last) { this.joinError("Напиши фамилию"); return "jLast"; }
    if (!first) { this.joinError("Напиши имя"); return "jFirst"; }
    if (!classId) { this.joinError("Выбери класс"); return "jClass"; }
    // Нужен ли код, решает сервер: список классов на устройстве может отставать на 5 секунд
    void this.join(last, first, classId, code);
    return null;
  }

  showConfirm() { this.set({ screen: "confirm", joinError: "" }); }

  confirmMe(code: string | undefined) {
    const mem = this.memory.read();
    void this.join(mem.last || "", mem.first || "", mem.class_id || 0, code);
  }

  notMe() {
    this.memory.forget("last", "first", "class_id");
    this.set({ joinClass: "" });
    this.showJoin();
  }

  /* ── Вопросы ── */
  private startQuestions(me: Me) {
    const answers: Record<string, Answer> = { ...me.answers };
    for (const item of this.memory.pending()) answers[item.question_id] = item.value;
    const qs = me.questions || [];
    const first = qs.findIndex((q) => !answerComplete(q, answers[q.id]));
    this.set({ me, answers, qIndex: first === -1 ? qs.length - 1 : first, screen: "question" });
  }

  /** Нажали вариант: новый ответ, отправка, фокус в «Другое», переход дальше у лиц, шкалы, светофора. */
  pick(p: Pick) {
    if (this.screen !== "question") return;
    const q = this.questions()[this.view.qIndex];
    const value = pickValue(q, this.view.answers[q.id], p);
    this.set({ answers: { ...this.view.answers, [q.id]: value } });
    if (answerComplete(q, value)) this.send(q, value);
    const otherPicked = value.o === OTHER_OPTION || (Array.isArray(value.o) && value.o.includes(OTHER_OPTION));
    if (otherPicked) setTimeout(() => this.focusOther(), 0);
    if (INSTANT_TYPES.includes(q.type) && this.view.qIndex < this.questions().length - 1) {
      clearTimeout(this.nextTimer);
      this.nextTimer = setTimeout(() => {
        if (this.screen === "question" && this.questions()[this.view.qIndex] === q) this.go(1);
      }, 260);
    }
  }

  /** Текст из поля — в ответ текущего вопроса (отправится при переходе). */
  text(field: "answer" | "other", text: string) {
    const q = this.questions()[this.view.qIndex];
    const value = field === "other" ? { ...this.view.answers[q.id], t: text } : { t: text };
    this.set({ answers: { ...this.view.answers, [q.id]: value } });
  }

  /** Перед переходом: отправить текстовый ответ, если он есть (или стереть пустой необязательный). */
  private commitText() {
    const q = this.questions()[this.view.qIndex];
    if (!q || INSTANT_TYPES.includes(q.type)) return;
    const value = this.view.answers[q.id];
    if (answerComplete(q, value)) this.send(q, value);
    else if (!q.required && (q.type === "short" || q.type === "long")) this.send(q, { t: "" });
  }

  go(step: number) {
    this.commitText();
    const qIndex = Math.max(0, Math.min(this.questions().length - 1, this.view.qIndex + step));
    this.set({ qIndex });
    window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
  }

  async finish() {
    this.commitText();
    const qs = this.questions();
    const missing = qs.findIndex((q) => q.required && !answerComplete(q, this.view.answers[q.id]));
    if (missing !== -1) {
      this.set({ qIndex: missing });
      toast("Ответь на этот вопрос", "error");
      return;
    }
    this.finishing = true;
    for (let tries = 0; tries < 3 && this.memory.pending().length; tries++) await this.flush();
    if (this.memory.pending().length) {
      toast("Нет связи — ответы отправятся, как только появится интернет", "error", "wifi-off");
      return;
    }
    try {
      const res = await requestJson<{ me: Me }>("/api/m/finish", { method: "POST", json: { token: this.memory.read().token } });
      this.finishing = false;
      this.showDone(res.me);
    } catch (error) {
      if (isNetwork(error)) { this.setOnline(false); return; }
      this.finishing = false;
      const status = (error as ApiError).status;
      if (status === 409 || status === 404) { void this.poll(); return; }
      toast((error as Error).message, "error");
    }
  }

  /* ── Итог ── */
  private showDone(me: Me) { this.set({ screen: "done", me }); }

  private showClosed(endedAgo: number) { this.set({ screen: "closed", endedAgo }); }

  /** Общий компьютер: следующий ученик вводит себя заново. */
  nextStudent() {
    this.memory.forget("token", "queue", "last", "first", "class_id");
    this.set({ screen: "loading", me: null, joinClass: "" });
    this.apply({ school: this.view.school, classes: this.view.classes, me: null });
  }

  leaveRun() {
    this.memory.forget("token", "queue");
    this.set({ screen: "loading", me: null });
    this.apply({ school: this.view.school, classes: this.view.classes, me: null });
  }
}
