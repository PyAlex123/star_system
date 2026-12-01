/* Вход ученика: логин с карточки, ошибки, сессия для кабинета. Заменяет проверку enter.html в tests/test_cards.py. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { EnterPage } from "./EnterPage";

function routes(map: Record<string, [number, unknown]>) {
  return vi.fn((url: string) => {
    const [status, body] = map[url] ?? [404, {}];
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  });
}

let assigned = "";
function at(search: string) {
  assigned = "";
  vi.stubGlobal("location", { ...window.location, search, set href(v: string) { assigned = v; } });
}

afterEach(() => vi.unstubAllGlobals());

describe("вход ученика", () => {
  it("QR с карточки: логин подставлен, курсор в пароле", async () => {
    at("?login=ivanov.a");
    vi.stubGlobal("fetch", routes({ "/healthz": [200, { bot_username: null }] }));
    render(<EnterPage />);
    expect((screen.getByLabelText("Логин") as HTMLInputElement).value).toBe("ivanov.a");
    expect(document.activeElement).toBe(screen.getByLabelText("Пароль"));
    expect(document.getElementById("tgButton")!.hidden).toBe(true);
  });

  it("бот подключён — кнопка «Открыть в Telegram»", async () => {
    at("");
    vi.stubGlobal("fetch", routes({ "/healthz": [200, { bot_username: "zvezdy_bot" }] }));
    render(<EnterPage />);
    await waitFor(() => expect(document.getElementById("tgButton")!.hidden).toBe(false));
    expect(document.getElementById("tgButton")!.getAttribute("href")).toBe("https://t.me/zvezdy_bot");
  });

  it("пустой пароль и неверный пароль — понятный текст, поле подсвечено", async () => {
    at("");
    vi.stubGlobal("fetch", routes({ "/healthz": [200, {}], "/api/auth/student": [401, { detail: "x" }] }));
    render(<EnterPage />);
    fireEvent.click(screen.getByRole("button", { name: "Войти" }));
    expect(screen.getByRole("alert").textContent).toBe("Введи пароль с карточки.");
    fireEvent.input(screen.getByLabelText("Пароль"), { target: { value: "kvant" } });   // ввод снимает ошибку
    expect(screen.getByRole("alert", { hidden: true }).hidden).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Войти" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/^Неверный логин или пароль/));
    expect(screen.getByLabelText("Пароль").className).toBe("invalid");
  });

  it("удачный вход — токен для кабинета и переход в тему школы", async () => {
    at("");
    vi.stubGlobal("fetch", routes({ "/healthz": [200, {}], "/api/auth/student": [200, { token: "T1", theme: "sky" }] }));
    render(<EnterPage />);
    fireEvent.change(screen.getByLabelText("Логин"), { target: { value: "ivanov.a" } });
    fireEvent.change(screen.getByLabelText("Пароль"), { target: { value: "kvant" } });
    fireEvent.click(screen.getByRole("button", { name: "Войти" }));
    await waitFor(() => expect(assigned).toBe("/app?theme=sky"));
    expect(sessionStorage.getItem("stars_token")).toBe("T1");
  });
});
