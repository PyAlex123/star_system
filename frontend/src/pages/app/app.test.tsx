/* Кабинет ученика: вход, витрина, покупка в два касания, «+N звёзд», предпросмотр, выход, Telegram. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AppPage } from "./AppPage";
import { NO_TELEGRAM_TEXT, refresh, resetCabinet } from "./store";
import type { MeData } from "./types";

type Route = [number, unknown] | ((body: unknown) => [number, unknown]);
const calls: Array<{ path: string; method: string; body: unknown; auth: string | null }> = [];

function routes(map: Record<string, Route>) {
  return vi.fn((url: string, init: RequestInit = {}) => {
    const body = typeof init.body === "string" ? JSON.parse(init.body) : init.body ?? null;
    const auth = (init.headers as Record<string, string> | undefined)?.Authorization ?? null;
    calls.push({ path: url, method: init.method || "GET", body, auth });
    const route = map[url];
    if (!route) return Promise.reject(new TypeError("Failed to fetch"));
    const [status, payload] = typeof route === "function" ? route(body) : route;
    return Promise.resolve(new Response(JSON.stringify(payload), { status }));
  });
}

function at(search: string) {
  vi.stubGlobal("location", { ...window.location, search, href: "", reload: vi.fn() });
}

function me(over: Partial<MeData> = {}): MeData {
  return {
    student: { name: "Иванов Артём", login: "ivanov.a", class_name: "5-А", school_name: "Школа №1", total_stars: 34,
               avatar: { type: "preset", value: "fox" }, avatar_url: "/static/img/avatars/fox.svg" },
    prizes: [
      { id: 1, name: "Большой набор", cost: 70, affordable: false, left: 36, image: "/uploads/p1.webp" },
      { id: 8, name: "Брелок", cost: 12, affordable: true, left: 0, image: "/uploads/p8.webp" },
    ],
    avatar_presets: ["fox", "cat"],
    leaderboard: { top: [], my_place: 3, class_size: 28 },
    self_buy: true,
    history: [],
    ...over,
  };
}

beforeEach(() => {
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;     // в jsdom прокрутки нет
  calls.length = 0;
  sessionStorage.clear();
  localStorage.clear();
  document.documentElement.dataset.theme = "notebook";
  document.body.className = "app";
  delete document.body.dataset.view;
});

afterEach(() => {
  resetCabinet();
  vi.unstubAllGlobals();
  delete window.Telegram;
});

describe("вход", () => {
  it("без сессии — экран ошибки с подсказкой и ссылкой на вход по паролю", async () => {
    at("");
    vi.stubGlobal("fetch", routes({}));
    render(<AppPage />);
    await waitFor(() => expect(document.getElementById("screenError")!.hidden).toBe(false));
    expect(document.getElementById("errorText")!.textContent).toBe(NO_TELEGRAM_TEXT);
    expect(document.getElementById("errorEnterLink")!.getAttribute("href")).toBe("/enter");
    expect(document.getElementById("app")!.hidden).toBe(true);
  });

  it("нет сети — экран «Нет связи»", async () => {
    at("");
    sessionStorage.setItem("stars_token", "OLD");
    vi.stubGlobal("fetch", routes({}));
    render(<AppPage />);
    await waitFor(() => expect(document.getElementById("screenNet")!.hidden).toBe(false));
    expect(sessionStorage.getItem("stars_token")).toBeNull();
  });

  it("сохранённая сессия: кабинет, токен в заголовке, вкладка из адреса", async () => {
    at("?view=rating");
    sessionStorage.setItem("stars_token", "T1");
    vi.stubGlobal("fetch", routes({ "/api/me": [200, me()], "/api/me/poll": [200, { poll: null }] }));
    render(<AppPage />);
    await waitFor(() => expect(document.getElementById("app")!.hidden).toBe(false));
    expect(calls.find((c) => c.path === "/api/me")!.auth).toBe("Bearer T1");
    expect(document.getElementById("screenLoading")!.hidden).toBe(true);
    expect(document.getElementById("view-rating")!.className).toBe("view active tab-in");
    expect(document.body.dataset.view).toBe("rating");
    expect(screen.getByRole("button", { name: /Рейтинг/ }).getAttribute("aria-current")).toBe("page");
  });

  it("предпросмотр учителя: токен не сохраняется, лента сверху, кнопки аккаунта неактивны", async () => {
    at("?preview=101");
    vi.stubGlobal("fetch", routes({
      "/api/auth/preview?student_id=101": [200, { token: "P" }], "/api/me": [200, me()], "/api/me/poll": [200, { poll: null }],
    }));
    render(<AppPage />);
    await waitFor(() => expect(document.getElementById("previewRibbon")!.hidden).toBe(false));
    expect(document.getElementById("previewText")!.textContent).toBe("Предпросмотр: кабинет ученика «Иванов Артём»");
    expect(sessionStorage.getItem("stars_token")).toBeNull();
    expect(document.body.classList.contains("has-ribbon")).toBe(true);
    expect((screen.getByRole("button", { name: "Выйти из аккаунта" }) as HTMLButtonElement).disabled).toBe(true);
    expect(document.getElementById("previewNote")!.hidden).toBe(false);
  });
});

describe("витрина и покупка", () => {
  async function openCabinet(data = me()) {
    at("?dev=101");
    let total = data.student.total_stars;
    vi.stubGlobal("fetch", routes({
      "/api/auth/dev?student_id=101": [200, { token: "D" }],
      "/api/me": () => [200, { ...data, student: { ...data.student, total_stars: total } }],
      "/api/me/poll": [200, { poll: null }],
      "/api/me/orders": () => {
        total -= 12;
        return [200, { order: { prize_name: "Брелок", prize_image: "/uploads/p8.webp", cost: 12 }, total_stars: total }];
      },
    }));
    render(<AppPage />);
    await waitFor(() => expect(document.getElementById("app")!.hidden).toBe(false));
  }

  it("карточки: доступные первыми, картинки лениво, счётчик фильтра", async () => {
    await openCabinet();
    const cards = document.querySelectorAll(".pcard");
    expect(Array.from(cards).map((c) => c.getAttribute("aria-label")))
      .toEqual(["Брелок, 12 звёзд, хватает", "Большой набор, 70 звёзд, ещё 36 звёзд"]);
    expect(cards[0].querySelector("img")!.getAttribute("loading")).toBe("lazy");
    expect(document.getElementById("filterReady")!.textContent).toBe("Уже доступны (1)");
    expect(sessionStorage.getItem("stars_token")).toBe("D");
    expect(document.querySelector(".goal-nb .hm")!.textContent).toBe("До приза «Большой набор»");
  });

  it("покупка в два касания: «Купить» → «Да, списать» → «Куплено»", async () => {
    await openCabinet();
    fireEvent.click(document.querySelector(".pcard.ok")!);
    expect(document.getElementById("celebrate")!.hidden).toBe(false);
    expect(document.getElementById("celebrate")!.className).toBe("celebrate theme-notebook");
    const buy = () => document.querySelector<HTMLButtonElement>(".cel-btn")!;
    expect(buy().textContent).toBe("Купить за 12 ★");
    fireEvent.click(buy());
    expect(buy().textContent).toBe("Да, списать 12 ★");
    expect(calls.some((c) => c.path === "/api/me/orders")).toBe(false);
    fireEvent.click(buy());
    await waitFor(() => expect(document.getElementById("issuedSheet")!.classList.contains("open")).toBe(true));
    expect(calls.find((c) => c.path === "/api/me/orders")!.body).toEqual({ prize_id: 8 });
    expect(document.querySelector("#issuedBody .sheet-title")!.textContent).toBe("«Брелок» — твой!");
    expect(document.getElementById("celebrate")!.hidden).toBe(true);
    expect(document.getElementById("celebrate")!.className).toBe("celebrate theme-notebook");
    await waitFor(() => expect(document.querySelector(".bal-num")!.textContent).toBe("22"));
    expect(document.getElementById("topToast")!.hidden, "списание — не «новые звёзды»").toBe(true);
  });

  it("новые звёзды — уведомление сверху «+N за урок»", async () => {
    const data = me();
    await openCabinet(data);
    vi.stubGlobal("fetch", routes({
      "/api/me": [200, me({ student: { ...data.student, total_stars: 39 }, history: [{ date: "2026-11-25", delta: 5, reason: "Урок (25.11)" }] })],
    }));
    await act(() => refresh());
    expect(document.getElementById("topToast")!.hidden).toBe(false);
    expect(document.querySelector("#topToast b")!.textContent).toBe("+5 звёзд за урок 25 ноября");
    fireEvent.click(screen.getByRole("button", { name: "Закрыть уведомление" }));
    expect(document.getElementById("topToast")!.hidden).toBe(true);
  });

  it("выход: подтверждение, отвязка, экран «Ты вышел»", async () => {
    await openCabinet();
    vi.stubGlobal("confirm", vi.fn(() => false));
    fireEvent.click(screen.getByRole("button", { name: "Выйти из аккаунта" }));
    await Promise.resolve();
    expect(calls.some((c) => c.path === "/api/me/unbind")).toBe(false);

    vi.stubGlobal("confirm", vi.fn(() => true));
    vi.stubGlobal("fetch", routes({ "/api/me/unbind": [200, { ok: true }] }));
    fireEvent.click(screen.getByRole("button", { name: "Выйти из аккаунта" }));
    await waitFor(() => expect(document.getElementById("screenBye")!.hidden).toBe(false));
    expect(sessionStorage.getItem("stars_token")).toBeNull();
    expect(document.getElementById("app")!.hidden).toBe(true);
  });
});

describe("Telegram", () => {
  it("вход по подписи, вибро, кнопка «Назад» у шторки, родное подтверждение выхода", async () => {
    at("");
    const tg = {
      initData: "signed", colorScheme: "dark" as const, ready: vi.fn(), expand: vi.fn(), onEvent: vi.fn(), close: vi.fn(),
      setHeaderColor: vi.fn(), setBackgroundColor: vi.fn(), setBottomBarColor: vi.fn(),
      disableVerticalSwipes: vi.fn(), enableClosingConfirmation: vi.fn(), disableClosingConfirmation: vi.fn(),
      showConfirm: vi.fn((_: string, cb: (ok: boolean) => void) => cb(false)),
      BackButton: { show: vi.fn(), hide: vi.fn(), onClick: vi.fn() },
      HapticFeedback: { impactOccurred: vi.fn(), notificationOccurred: vi.fn() },
    };
    window.Telegram = { WebApp: tg };
    vi.stubGlobal("fetch", routes({
      "/api/auth/twa": [200, { token: "TG", telegram_photo_url: "https://t.me/photo.jpg" }],
      "/api/me": [200, me()], "/api/me/poll": [200, { poll: null }],
    }));
    render(<AppPage />);
    await waitFor(() => expect(document.getElementById("app")!.hidden).toBe(false));
    expect(calls.find((c) => c.path === "/api/auth/twa")!.body).toEqual({ init_data: "signed" });
    expect(tg.ready).toHaveBeenCalled();
    expect(tg.disableVerticalSwipes).toHaveBeenCalled();
    expect(document.getElementById("tgPhotoBtn")!.hidden).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: /История/ }));
    expect(tg.HapticFeedback.impactOccurred).toHaveBeenCalledWith("light");

    fireEvent.click(document.querySelector(".hero-av")!);
    expect(document.getElementById("avatarSheet")!.classList.contains("open")).toBe(true);
    expect(tg.BackButton.show).toHaveBeenCalled();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(document.getElementById("avatarSheet")!.classList.contains("open")).toBe(false);
    expect(tg.BackButton.hide).toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Выйти из аккаунта" }));
    expect(tg.showConfirm).toHaveBeenCalled();
    expect(calls.some((c) => c.path === "/api/me/unbind")).toBe(false);
  });
});
