import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, errorText, requestJson } from "./request";

afterEach(() => vi.unstubAllGlobals());

function reply(status: number, body: unknown) {
  return vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }));
}

describe("errorText", () => {
  it("строка и список проверок", () => {
    expect(errorText([{ msg: "a" }, { msg: "b" }])).toBe("a; b");
    expect(errorText("Готово")).toBe("Готово");
    expect(errorText({ x: 1 })).toBe("");
  });
});

describe("requestJson", () => {
  it("тело JSON и заголовок", async () => {
    const fetchMock = reply(200, { ok: true });
    vi.stubGlobal("fetch", fetchMock);
    expect(await requestJson("/api/x", { method: "POST", json: { a: 1 } })).toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/x");
    expect(init.body).toBe('{"a":1}');
    expect(init.headers["Content-Type"]).toBe("application/json");
  });
  it("ошибка — ApiError с текстом сервера и кодом", async () => {
    vi.stubGlobal("fetch", reply(403, { detail: "Это может сделать только администратор" }));
    const error = (await requestJson("/api/x").catch((e: unknown) => e)) as ApiError;
    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(403);
    expect(error.message).toBe("Это может сделать только администратор");
  });
  it("ответ без текста — запасная фраза", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("oops", { status: 500 })));
    await expect(requestJson("/api/x", {}, "Не удалось")).rejects.toThrow("Не удалось");
  });
});
