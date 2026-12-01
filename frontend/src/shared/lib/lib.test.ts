/* Общие помощники — те же случаи, что для static/js/common.js в tests/test_frontend.py, плюс новые. */
import { describe, expect, it } from "vitest";
import cases from "./parallel.cases.json";
import { groupByParallel, parallelOf } from "./classes";
import { formatDay } from "./dates";
import { telHref } from "./phone";
import { fmt, initials, plural, quoted } from "./words";

describe("plural", () => {
  it.each([[1, "звезда"], [2, "звезды"], [5, "звёзд"], [11, "звёзд"], [21, "звезда"], [22, "звезды"], [111, "звёзд"]])(
    "%i → %s", (n, word) => expect(plural(n, "звезда", "звезды", "звёзд")).toBe(word));
});

describe("числа и кавычки", () => {
  it("fmt — неразрывный пробел в тысячах", () => {
    expect(fmt(1250)).toBe("1 250");
    expect(fmt(0)).toBe("0");
    expect(fmt(null)).toBe("0");
  });
  it("quoted — внутренние кавычки — лапки", () => {
    expect(quoted("Курс «Электроника»")).toBe("«Курс „Электроника“»");
  });
});

describe("initials", () => {
  it("первые буквы двух слов", () => {
    expect(initials("Иванова Мария Сергеевна")).toBe("ИМ");
    expect(initials("Алишер")).toBe("А");
    expect(initials("  ali  valiyev ")).toBe("AV");
  });
  it("без букв — вопрос", () => {
    expect(initials("")).toBe("?");
    expect(initials("— —")).toBe("?");
  });
});

describe("telHref", () => {
  it("цифры и ведущий плюс", () => {
    expect([telHref("+998 (90) 123-45-67"), telHref("90 123 45 67"), telHref(""), telHref("доб.")])
      .toEqual(["tel:+998901234567", "tel:901234567", "", ""]);
  });
});

describe("parallelOf", () => {
  it.each(cases as Array<[string, number | null]>)("«%s» → %s (как parallel_of на сервере)", (name, parallel) => {
    expect(parallelOf(name)).toBe(parallel);
  });
  it("groupByParallel — по возрастанию, без параллели в конце, порядок внутри сохранён", () => {
    const groups = groupByParallel([{ name: "10-А" }, { name: "Кружок" }, { name: "2-Б" }, { name: "2-А" }, { name: "9-В" }])
      .map((g) => [g.parallel, g.classes.map((c) => c.name)]);
    expect(groups).toEqual([[2, ["2-Б", "2-А"]], [9, ["9-В"]], [10, ["10-А"]], [null, ["Кружок"]]]);
  });
});

describe("formatDay", () => {
  it("день месяца по-русски", () => {
    expect(formatDay("2026-11-21")).toBe("21 ноября 2026");
    expect(formatDay("2026-11-21", { year: false })).toBe("21 ноября");
    expect(formatDay("2026-11-25", { weekday: true, year: false })).toBe("25 ноября, среда");
  });
  it("не дата — как есть", () => {
    expect(formatDay("скоро")).toBe("скоро");
    expect(formatDay(null)).toBe("");
  });
});
