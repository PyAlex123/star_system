import { afterEach, describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { applyMode, applyTheme, currentTheme } from "./theme";
import { useMode, useTheme } from "./useTheme";

afterEach(() => {
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.mode;
});

describe("тема", () => {
  it("applyTheme — атрибут, cookie и событие", () => {
    let fired = "";
    document.addEventListener("themechange", (e) => { fired = (e as CustomEvent).detail; }, { once: true });
    applyTheme("sky");
    expect(document.documentElement.dataset.theme).toBe("sky");
    expect(document.cookie).toContain("zv_theme=sky");
    expect(fired).toBe("sky");
  });
  it("чужое название не принимается", () => {
    applyTheme("quest");
    applyTheme("<script>");
    expect(currentTheme()).toBe("quest");
  });
  it("хуки перерисовываются по смене", () => {
    applyTheme("clear");
    const theme = renderHook(() => useTheme());
    const mode = renderHook(() => useMode());
    expect(theme.result.current).toBe("clear");
    act(() => applyMode("dark"));
    expect(mode.result.current).toBe("dark");
    expect(document.cookie).toContain("zv_mode=dark");
    act(() => applyTheme("sticker"));
    expect(theme.result.current).toBe("sticker");
  });
});
