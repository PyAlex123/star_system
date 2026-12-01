/* Страница опроса: память устройства, очередь ответов, адрес. Поведение — как static/js/m.js. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DeviceMemory, linkFromPath } from "./memory";
import { MController } from "./controller";

beforeEach(() => localStorage.clear());
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("адрес", () => {
  it.each([
    ["/m/ab3cd", "", "ab3cd"], ["/stars/m/ab3cd", "/stars", "ab3cd"], ["/m/", "", ""], ["/m", "", ""], ["/stars/m/x%20y", "/stars", "x y"],
  ])("%s (подпуть «%s») → «%s»", (path, base, link) => expect(linkFromPath(path, base)).toBe(link));
});

describe("память устройства", () => {
  it("тот же ключ и формат, что у m.js", () => {
    const mem = new DeviceMemory("ab3cd");
    mem.remember({ last: "Алиев", first: "Тимур", class_id: 1, token: "T" });
    expect(JSON.parse(localStorage.getItem("zv_m_ab3cd")!)).toEqual({ last: "Алиев", first: "Тимур", class_id: 1, token: "T" });
    mem.forget("token");
    expect(mem.read().token).toBeUndefined();
    localStorage.setItem("zv_m_ab3cd", "{битый");
    expect(mem.read()).toEqual({});
  });
  it("очередь: новый ответ на тот же вопрос заменяет прежний; отправленное убирается точно", () => {
    const mem = new DeviceMemory("x");
    mem.remember({ token: "T" });
    mem.enqueue("q1", { o: "a" });
    mem.enqueue("q2", { v: 4 });
    mem.enqueue("q1", { o: "b" });
    expect(mem.pending().map((i) => [i.question_id, i.value])).toEqual([["q2", { v: 4 }], ["q1", { o: "b" }]]);
    mem.sent({ token: "T", question_id: "q2", value: { v: 4 } });
    expect(mem.pending().map((i) => i.question_id)).toEqual(["q1"]);
    mem.remember({ token: "U" });
    expect(mem.pending()).toEqual([]);                                   // чужое участие — не наше
  });
});

function server(handlers: Record<string, (body: unknown) => [number, unknown]>) {
  return vi.fn(async (url: string, init?: RequestInit) => {
    const key = Object.keys(handlers).find((k) => url.startsWith(k));
    if (!key) return new Response("{}", { status: 404 });
    const [status, body] = handlers[key](init?.body ? JSON.parse(init.body as string) : null);
    return new Response(JSON.stringify(body), { status });
  });
}

const QUESTION = { id: "q1", type: "single", text: "?", required: true, options: [{ id: "a", text: "1" }] };
const ACTIVE = { status: "active", questions: [QUESTION], answers: {} };

describe("контроллер", () => {
  it("без ссылки — экран «Открой ссылку своей школы»", async () => {
    const ctl = new MController("");
    await ctl.poll();
    expect(ctl.snapshot().screen).toBe("nolink");
  });

  it("ждём запуска; вошёл — вопросы; ответ уходит сразу", async () => {
    const answers: unknown[] = [];
    vi.stubGlobal("fetch", server({
      "/api/m/ab/state": () => [200, { school: "Школа № 1", classes: [{ id: 1, name: "5-А" }], me: null }],
      "/api/m/ab/join": () => [200, { token: "T", me: ACTIVE }],
      "/api/m/answer": (b) => { answers.push(b); return [200, { ok: true }]; },
    }));
    const ctl = new MController("ab");
    await ctl.poll();
    ctl.stop();
    expect(ctl.snapshot().screen).toBe("join");
    expect(ctl.snapshot().joinClass).toBe("1");                          // единственный класс — выбран
    expect(ctl.submitJoin("", "Тимур", "1", undefined)).toBe("jLast");
    expect(ctl.snapshot().joinError).toBe("Напиши фамилию");
    expect(ctl.submitJoin("Алиев", "Тимур", "1", undefined)).toBeNull();
    await vi.waitFor(() => expect(ctl.snapshot().screen).toBe("question"));
    expect(ctl.memory.read()).toMatchObject({ token: "T", last: "Алиев", first: "Тимур", class_id: 1 });
    ctl.pick({ o: "a" });
    await vi.waitFor(() => expect(answers).toEqual([{ token: "T", question_id: "q1", value: { o: "a" } }]));
    await vi.waitFor(() => expect(ctl.memory.pending()).toEqual([]));
  });

  it("без связи ответ ждёт в очереди и уходит со следующим опросом", async () => {
    let offline = true;
    const answers: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (offline) throw new TypeError("Failed to fetch");
      if (url.startsWith("/api/m/answer")) { answers.push(JSON.parse(init!.body as string)); return new Response("{}", { status: 200 }); }
      return new Response(JSON.stringify({ school: "", classes: [{ id: 1, name: "5-А" }], me: ACTIVE }), { status: 200 });
    }));
    const ctl = new MController("ab");
    ctl.memory.remember({ token: "T" });
    offline = false;
    await ctl.poll();
    ctl.stop();
    expect(ctl.snapshot().screen).toBe("question");
    offline = true;
    ctl.pick({ o: "a" });
    await vi.waitFor(() => expect(ctl.snapshot().online).toBe(false));
    expect(ctl.memory.pending().length).toBe(1);
    offline = false;
    await ctl.poll();
    ctl.stop();
    expect(ctl.snapshot().online).toBe(true);
    expect(answers).toEqual([{ token: "T", question_id: "q1", value: { o: "a" } }]);
    expect(ctl.memory.pending()).toEqual([]);
  });

  it("опрос закрыли (409) — очередь сброшена, сервер переспрошен", async () => {
    let state: unknown = { school: "", classes: [{ id: 1, name: "5-А" }], me: ACTIVE };
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.startsWith("/api/m/answer")) {
        state = { school: "", classes: [], me: { ...ACTIVE, status: "closed", ended_ago: 5 } };
        return new Response(JSON.stringify({ detail: "Опрос закрыт" }), { status: 409 });
      }
      return new Response(JSON.stringify(state), { status: 200 });
    }));
    const ctl = new MController("ab");
    ctl.memory.remember({ token: "T" });
    await ctl.poll();
    ctl.stop();
    ctl.pick({ o: "a" });
    await vi.waitFor(() => expect(ctl.snapshot().screen).toBe("closed"));
    ctl.stop();
    expect(ctl.memory.queue()).toEqual([]);
    expect(ctl.snapshot().endedAgo).toBe(5);
  });

  it("прошлый опрос (закрыт больше 10 минут назад) забывается", async () => {
    vi.stubGlobal("fetch", server({
      "/api/m/ab/state": () => [200, { school: "", classes: [], me: { ...ACTIVE, status: "closed", ended_ago: 601 } }],
    }));
    const ctl = new MController("ab");
    ctl.memory.remember({ token: "OLD", queue: [{ token: "OLD", question_id: "q1", value: {} }] });
    await ctl.poll();
    ctl.stop();
    expect(ctl.memory.read().token).toBeUndefined();
    expect(ctl.snapshot().screen).toBe("waiting");
  });

  it("пришли из кабинета ?p= — участие запомнено, адрес очищен", () => {
    vi.stubGlobal("fetch", server({}));
    const ctl = new MController("ab");
    const replace = vi.fn();
    ctl.start("?p=TOKEN", replace, "/m/ab");
    ctl.stop();
    expect(ctl.memory.read().token).toBe("TOKEN");
    expect(replace).toHaveBeenCalledWith("/m/ab");
  });
});
