/* Вопрос «Мониторинга» глазами ученика: правила ответа и разметка (как static/js/m-render.js). */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import { answerComplete, moodLabel, OTHER_OPTION, pickValue, type Question } from "./logic";
import { QuestionView } from "./QuestionView";

const single: Question = { id: "q1", type: "single", text: "7 × 8?", required: true, other: true,
  options: [{ id: "a", text: "54" }, { id: "b", text: "56" }] };
const multi: Question = { id: "q2", type: "multi", text: "Чётные?", required: true, other: true,
  options: [{ id: "a", text: "2" }, { id: "c", text: "4" }, { id: "d", text: "Нет таких", exclusive: true }] };

describe("pickValue", () => {
  it("лица, шкала — числом, светофор — строкой", () => {
    expect(pickValue({ id: "m", type: "mood", text: "" }, undefined, { v: "4" })).toEqual({ v: 4 });
    expect(pickValue({ id: "s", type: "scale", text: "" }, undefined, { v: "10" })).toEqual({ v: 10 });
    expect(pickValue({ id: "l", type: "light", text: "" }, undefined, { v: "green" })).toEqual({ v: "green" });
  });
  it("один вариант; «Другое» сохраняет свой текст", () => {
    expect(pickValue(single, undefined, { o: "b" })).toEqual({ o: "b" });
    expect(pickValue(single, { o: OTHER_OPTION, t: "60" }, { o: OTHER_OPTION })).toEqual({ o: OTHER_OPTION, t: "60" });
    expect(pickValue(single, { o: "a" }, { o: OTHER_OPTION })).toEqual({ o: OTHER_OPTION, t: "" });
  });
  it("несколько: снять повторным, исключающий вариант снимает остальные и наоборот", () => {
    let v = pickValue(multi, undefined, { o: "a" });
    v = pickValue(multi, v, { o: "c" });
    expect(v).toEqual({ o: ["a", "c"] });
    expect(pickValue(multi, v, { o: "a" })).toEqual({ o: ["c"] });
    const none = pickValue(multi, v, { o: "d" });
    expect(none).toEqual({ o: ["d"] });
    expect(pickValue(multi, none, { o: "a" })).toEqual({ o: ["a"] });
    expect(pickValue(multi, { o: ["a"], t: "6" }, { o: OTHER_OPTION })).toEqual({ o: ["a", OTHER_OPTION], t: "6" });
  });
});

describe("answerComplete", () => {
  it("по типам", () => {
    expect(answerComplete(single, undefined)).toBe(false);
    expect(answerComplete(single, { o: "a" })).toBe(true);
    expect(answerComplete(single, { o: OTHER_OPTION, t: " " })).toBe(false);
    expect(answerComplete(single, { o: OTHER_OPTION, t: "60" })).toBe(true);
    expect(answerComplete(multi, { o: [] })).toBe(false);
    expect(answerComplete(multi, { o: ["a", OTHER_OPTION] })).toBe(false);
    expect(answerComplete(multi, { o: ["a", OTHER_OPTION], t: "6" })).toBe(true);
    expect(answerComplete({ id: "t", type: "short", text: "" }, { t: "  " })).toBe(false);
    expect(answerComplete({ id: "t", type: "long", text: "" }, { t: "да" })).toBe(true);
    expect(answerComplete({ id: "m", type: "mood", text: "" }, { v: 3 })).toBe(true);
  });
  it("подписи настроения", () => {
    expect(moodLabel(5)).toBe("Отлично");
    expect(moodLabel(1)).toBe("Плохо");
    expect(moodLabel(9)).toBe("");
  });
});

describe("QuestionView", () => {
  it("разметка и атрибуты как у m-render.js; текст вопроса — текстом", () => {
    const evil: Question = { ...single, text: "<img src=x onerror=alert(1)>" };
    const { container } = render(<QuestionView q={evil} value={{ o: "b" }} onPick={vi.fn()} onText={vi.fn()} />);
    const section = container.querySelector("section.mq")!;
    expect(section.getAttribute("data-type")).toBe("single");
    expect(container.querySelector(".mq-title")!.textContent).toBe("<img src=x onerror=alert(1)>");
    expect(container.querySelector("img")).toBeNull();
    const opts = container.querySelectorAll(".mq-opt");
    expect(opts.length).toBe(3);                                          // «Другое…» — последним
    expect(opts[1].getAttribute("aria-checked")).toBe("true");
    expect(opts[1].getAttribute("data-o")).toBe("b");
    expect(opts[1].querySelector(".mq-mark use")!.getAttribute("href")).toBe("#i-check");
    expect((container.querySelector(".mq-other") as HTMLInputElement).hidden).toBe(true);
    expect(container.querySelector(".mq-hint")).toBeNull();                // обязательный — без подсказки
  });
  it("нажатия и текст доходят до страницы", () => {
    const onPick = vi.fn(), onText = vi.fn(), onEnter = vi.fn();
    const { container } = render(<QuestionView q={{ id: "s", type: "short", text: "Столица?", required: false }}
                                               value={undefined} onPick={onPick} onText={onText} onEnter={onEnter} />);
    expect(container.querySelector(".mq-hint")!.textContent).toBe("Можно пропустить");
    const input = container.querySelector("input.mq-text")!;
    fireEvent.change(input, { target: { value: "Ташкент" } });
    expect(onText).toHaveBeenCalledWith("answer", "Ташкент");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onEnter).toHaveBeenCalled();
  });
  it("шкала: подписи концов в aria-label; лица — с подписью", () => {
    const { container } = render(<QuestionView q={{ id: "sc", type: "scale", text: "Понятно?", required: true,
      scale: { min: 1, max: 10, left: "нет", right: "да" } }} value={{ v: 10 }} onPick={vi.fn()} onText={vi.fn()} />);
    expect(container.querySelector(".mq-scale")!.className).toBe("mq-scale wide");
    const nums = container.querySelectorAll(".mq-num");
    expect(nums[0].getAttribute("aria-label")).toBe("1 — нет");
    expect(nums[9].getAttribute("aria-label")).toBe("10 — да");
    expect(nums[9].getAttribute("aria-checked")).toBe("true");
    const faces = render(<QuestionView q={{ id: "f", type: "mood", text: "?" }} value={undefined}
                                       onPick={vi.fn()} onText={vi.fn()} />).container;
    expect(Array.from(faces.querySelectorAll(".mq-face span")).map((s) => s.textContent))
      .toEqual(["Отлично", "Хорошо", "Нормально", "Не очень", "Плохо"]);
  });
});
