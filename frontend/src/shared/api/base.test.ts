import { describe, expect, it } from "vitest";
import { assetUrl } from "./base";

describe("assetUrl", () => {
  it("добавляет подпуть к своим файлам", () => {
    expect(assetUrl("/static/img/avatars/fox.svg", "/stars")).toBe("/stars/static/img/avatars/fox.svg");
  });
  it("внешние адреса не трогает", () => {
    expect(assetUrl("https://t.me/i/userpic/1.jpg", "/stars")).toBe("https://t.me/i/userpic/1.jpg");
  });
  it("пустое — пусто", () => {
    expect(assetUrl("", "/stars")).toBe("");
    expect(assetUrl(null, "/stars")).toBe("");
  });
});
