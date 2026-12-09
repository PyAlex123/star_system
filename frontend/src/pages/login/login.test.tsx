/* Вход учителя: перенаправление после входа, форма, вход через Telegram. Заменяет проверки старого login.html
   в tests/test_entry_and_speed.py (куда ведёт вход) и tests/test_webhook_and_prefix.py. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { LoginPage } from "./LoginPage";
import { nextPage } from "./logic";

describe("nextPage — только пути своего сайта", () => {
  it.each([
    ["?next=/stars/teacher%23home", "/stars", "/stars/teacher#home"],
    ["?next=//evil.example/x", "/stars", "/stars/teacher"],
    ["?next=https://evil.example/", "", "/teacher"],
    ["", "", "/teacher"],
    ["?next=teacher", "", "/teacher"],
    // Браузер читает «\» как «/» и выбрасывает табы и переводы строк — всё это увело бы на чужой сайт
    ["?next=/%5Cevil.example", "/stars", "/stars/teacher"],
    ["?next=/%5C/evil.example", "/stars", "/stars/teacher"],
    ["?next=/%09/evil.example", "/stars", "/stars/teacher"],
    ["?next=/%0A/evil.example", "/stars", "/stars/teacher"],
    ["?next=/%0D/evil.example", "", "/teacher"],
    ["?next=/stars/teacher%23journal/1", "/stars", "/stars/teacher#journal/1"],
  ])("%s при подпути «%s» → %s", (search, base, target) => expect(nextPage(search, base)).toBe(target));
});

function reply(status: number, body: unknown) {
  return vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }));
}

describe("форма входа", () => {
  let assigned = "";
  beforeEach(() => {
    assigned = "";
    vi.stubGlobal("location", { ...window.location, search: "", set href(v: string) { assigned = v; }, replace: vi.fn() });
  });
  afterEach(() => { vi.unstubAllGlobals(); delete window.Telegram; });

  it("пустые поля — подсказка, без запроса", () => {
    const fetchMock = reply(200, {});
    vi.stubGlobal("fetch", fetchMock);
    render(<LoginPage />);
    fireEvent.click(screen.getByRole("button", { name: "Войти" }));
    expect(screen.getByRole("alert").textContent).toBe("Введите логин и пароль");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("ответ сервера — текстом; удачный вход — в панель", async () => {
    vi.stubGlobal("fetch", reply(401, { detail: "Неверный логин или пароль" }));
    render(<LoginPage />);
    fireEvent.change(screen.getByLabelText("Логин"), { target: { value: " teacher " } });
    fireEvent.change(screen.getByLabelText("Пароль"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Войти" }));
    await waitFor(() => expect(screen.getByRole("alert").hidden).toBe(false));
    expect(screen.getByRole("alert").textContent).toBe("Неверный логин или пароль");
    const ok = reply(200, { ok: true });
    vi.stubGlobal("fetch", ok);
    fireEvent.click(screen.getByRole("button", { name: "Войти" }));
    await waitFor(() => expect(assigned).toBe("/teacher"));
    expect(JSON.parse(ok.mock.calls[0][1].body)).toEqual({ login: "teacher", password: "x" });
  });

  it("глаз показывает пароль", () => {
    render(<LoginPage />);
    const eye = screen.getByRole("button", { name: "Показать пароль" });
    fireEvent.click(eye);
    expect(screen.getByLabelText("Пароль").getAttribute("type")).toBe("text");
    expect(eye.getAttribute("aria-label")).toBe("Скрыть пароль");
  });

  it("?tg=1 в Telegram — вход по подписи, без пароля", async () => {
    window.Telegram = { WebApp: { initData: "query_id=1&hash=abc", ready: vi.fn(), expand: vi.fn() } };
    const replaced = vi.fn();
    vi.stubGlobal("location", { ...window.location, search: "?tg=1", replace: replaced });
    const fetchMock = reply(200, { ok: true });
    vi.stubGlobal("fetch", fetchMock);
    render(<LoginPage />);
    expect(screen.getByRole("status").hidden).toBe(false);                  // «Входим через Telegram…»
    await waitFor(() => expect(replaced).toHaveBeenCalledWith("/teacher"));
    expect(fetchMock.mock.calls[0][0]).toBe("/api/auth/teacher/twa");
    expect(sessionStorage.getItem("zv_tg")).toBe("1");
    expect(document.querySelector(".back-link")!.hasAttribute("hidden")).toBe(true);
  });

  it("?tg=1 вне Telegram — обычная форма, курсор в «Логин»", async () => {
    window.Telegram = { WebApp: { initData: "" } };
    vi.stubGlobal("location", { ...window.location, search: "?tg=1", replace: vi.fn() });
    render(<LoginPage />);
    await act(async () => undefined);
    expect(screen.getByRole("status", { hidden: true }).hidden).toBe(true);
    expect((screen.getByLabelText("Логин") as HTMLInputElement).disabled).toBe(false);
    expect(document.activeElement).toBe(screen.getByLabelText("Логин"));
  });
});
