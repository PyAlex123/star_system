/* «Мониторинг»: подписи и отсчёт опроса, классы запуска, таблица итогов, правки конструктора «Моих форм». */
import { describe, expect, it } from "vitest";
import {
  applyKind, blankQuestion, briefLaunchSource, busyClassIds, clampPoints, copyQuestion, defaultLaunchClasses, formLaunchSource,
  goalLines, launchClassesHint, liveSecondsLeft, menuExpanded, liveTimerText, monClasses, monLeft, monShortText, monUrlText, newId,
  nextOptionId, nextSort, previewQuestion, retype, share, spellings, tableClasses, tableRows, toggleCorrect,
  type Form, type FormQuestion, type ResultRow, type Run,
} from "./logic";

const run = (over: Partial<Run>): Run => ({
  id: 1, title: "Пульс", set_key: "pulse", form_id: null, kind: "survey", classes: [{ id: 1, name: "5-А" }], all_classes: false,
  topic: "", goals: [], code: null, lesson_date: "2026-11-25", owner_name: "", questions: 3, open: true, stopped: false,
  seconds_left: 300, joined: 0, finished: 0, stars: 0, ...over,
});

describe("подписи опроса", () => {
  it("адрес, классы, остаток времени", () => {
    expect(monUrlText("https://zv.uz/m/ab12")).toBe("zv.uz/m/ab12");
    expect(monUrlText(null)).toBe("");
    expect(monClasses(run({ classes: [{ id: 1, name: "5-А" }, { id: 2, name: "5-Б" }] }))).toBe("5-А, 5-Б");
    expect(monClasses(run({ all_classes: 1 }))).toBe("все классы");
    expect(monLeft(run({ seconds_left: 65 }))).toBe("осталось 1:05");
    expect(monLeft(run({ seconds_left: -3 }))).toBe("осталось 0:00");
    expect(monLeft(run({ seconds_left: null }))).toBe("до закрытия вручную");
    expect(monLeft(run({ open: false }))).toBe("завершён");
    expect(monShortText("Насколько понятна тема «{тема}»? Я могу: {цель}")).toBe("Насколько понятна тема урока? Я могу: цель урока");
  });

  it("aria-expanded кнопки меню — как после toggleMenu старой панели", () => {
    expect(menuExpanded(true, true)).toBe(true);
    expect(menuExpanded(false, true)).toBe(false);
    expect(menuExpanded(false, false)).toBeUndefined();
  });

  it("отсчёт на экране класса — от прихода данных", () => {
    expect(liveSecondsLeft(run({ seconds_left: 120 }), 1000, 31_000)).toBe(90);
    expect(liveSecondsLeft(run({ seconds_left: 10 }), 0, 60_000)).toBe(0);
    expect(liveSecondsLeft(run({ seconds_left: null }), 0, 0)).toBeNull();
    expect(liveSecondsLeft(null, 0, 0)).toBeNull();
    expect(liveTimerText(run({}), 125)).toBe("2:05");
    expect(liveTimerText(run({}), null)).toBe("Без ограничения");
    expect(liveTimerText(run({ open: false }), 10)).toBe("Опрос завершён");
  });
});

describe("запуск", () => {
  const entries = [{ class_id: 1, start: "10:00", end: "10:45" }, { class_id: 2, start: "11:30", end: "12:15" }];

  it("классы по умолчанию: занятие рядом, иначе класс журнала; без занятых", () => {
    expect(defaultLaunchClasses(entries, 10 * 60 + 20, 3, new Set())).toEqual([1]);
    expect(defaultLaunchClasses(entries, 11 * 60 + 15, 3, new Set())).toEqual([2]);       // за 15 минут до начала
    expect(defaultLaunchClasses(entries, 13 * 60, 3, new Set())).toEqual([3]);
    expect(defaultLaunchClasses(entries, 13 * 60, null, new Set())).toEqual([]);
    expect(defaultLaunchClasses(entries, 10 * 60 + 20, 3, new Set([1]))).toEqual([]);
    expect([...busyClassIds([run({}), run({ classes: [{ id: 4, name: "6-А" }] })])]).toEqual([1, 4]);
  });

  it("подсказка под классами и цели урока", () => {
    expect(launchClassesHint(0, false)).toBe("Не выбрано ни одного класса — опрос пойдёт для всех классов школы.");
    expect(launchClassesHint(2, true)).toBe("Серые — у них уже идёт опрос.");
    expect(launchClassesHint(1, false)).toBe("");
    expect(goalLines(" рассчитать силу тока \n\n  начертить схему")).toEqual(["рассчитать силу тока", "начертить схему"]);
  });

  it("своя форма: тема и цели — по заготовкам в тексте", () => {
    const form: Form = { id: 7, title: "Срез", kind: "test", settings: { after: "score" }, questions: [
      { id: "q1", std: null, type: "scale", text: "Понятна ли тема {тема}?", required: true },
      { id: "q2", std: null, type: "long", text: "Что узнал?", required: false },
    ] };
    expect(formLaunchSource(form)).toEqual({ key: null, formId: 7, title: "Срез", minutes: 10, uses_topic: true,
      uses_goals: false, about: "Тест: 2 вопроса" });
    expect(briefLaunchSource({ id: 8, title: "Опрос", kind: "survey", questions: 5, updated_at: 0, uses_topic: false,
      uses_goals: true, school_id: 1 }).about).toBe("Опрос: 5 вопросов");
  });
});

describe("таблица итогов", () => {
  const row = (id: number, name: string, class_name: string, score: number | null, finished: boolean): ResultRow =>
    ({ id, name, class_name, guest: false, finished, score, answers: {} });
  const rows = [row(1, "Бахромов", "5-Б", 2, true), row(2, "Ахмедова", "5-А", 5, true), row(3, "Ганиева", "5-А", null, false)];

  it("сортировка и фильтр по классу", () => {
    expect(tableRows(rows, "", { key: "name", dir: 1 }).map((r) => r.id)).toEqual([2, 1, 3]);
    expect(tableRows(rows, "", { key: "score", dir: -1 }).map((r) => r.id)).toEqual([2, 1, 3]);
    expect(tableRows(rows, "5-А", { key: "state", dir: 1 }).map((r) => r.id)).toEqual([3, 2]);
    expect(tableClasses(rows)).toEqual(["5-А", "5-Б"]);
    expect(nextSort({ key: "name", dir: 1 }, "name")).toEqual({ key: "name", dir: -1 });
    expect(nextSort({ key: "name", dir: 1 }, "score")).toEqual({ key: "score", dir: -1 });
    expect(nextSort({ key: "score", dir: -1 }, "class")).toEqual({ key: "class", dir: 1 });
    expect(share(1, 3)).toBe(33);
    expect(share(0, 0)).toBe(0);
  });
});

describe("конструктор", () => {
  const qs = (): FormQuestion[] => [
    { id: "q1", std: null, type: "single", text: "7 × 8?", required: true, options: [{ id: "a", text: "54" }, { id: "b", text: "56" }],
      other: false, correct: ["b"], points: 2 },
    { id: "c2", std: "С2", type: "mood", text: "Настроение", required: true },
  ];

  it("новый вопрос: свободный id и заготовка по типу", () => {
    expect(newId("q", new Set(["q1", "q3"]))).toBe("q2");
    expect(blankQuestion("multi", qs())).toEqual({ id: "q2", std: null, type: "multi", text: "", required: true,
      options: [{ id: "a", text: "" }, { id: "b", text: "" }], other: false });
    expect(Object.keys(blankQuestion("scale", qs()))).toEqual(["id", "std", "type", "text", "required", "scale"]);
    expect(blankQuestion("light", []).lights).toEqual(["всё понятно", "есть вопросы", "не понял"]);
  });

  it("смена типа, копия, варианты и правильные ответы", () => {
    const [single] = qs();
    const multi = retype(single, "multi", qs());
    expect(multi).toMatchObject({ id: "q1", type: "multi", text: "7 × 8?", options: single.options });
    expect(multi.correct).toBeUndefined();
    expect(retype(single, "scale", qs()).options).toBeUndefined();
    const copy = copyQuestion(qs(), 0);
    expect(copy.id).toBe("q2");
    expect(copy.options).toEqual(single.options);
    expect(nextOptionId(single)).toBe("c");
    expect(toggleCorrect(single, "a")).toEqual(["a"]);
    expect(toggleCorrect({ ...multi, correct: ["a"] }, "b")).toEqual(["a", "b"]);
    expect(toggleCorrect({ ...multi, correct: ["a", "b"] }, "a")).toEqual(["b"]);
  });

  it("тип формы и что видит ученик", () => {
    const form: Form = { id: 1, title: "Т", kind: "survey", settings: { after: "none" }, questions: qs() };
    applyKind(form, "test");
    expect(form.settings.after).toBe("score");
    applyKind(form, "survey");
    expect(form.settings.after).toBe("none");
    expect(form.questions[0].correct).toBeUndefined();
    expect(form.questions[0].points).toBeUndefined();
  });

  it("баллы, написания, превью", () => {
    expect(clampPoints("")).toBe(1);
    expect(clampPoints("250")).toBe(100);
    expect(clampPoints("7")).toBe(7);
    expect(spellings("Ташкент\n  Toshkent \n")).toEqual(["Ташкент", "Toshkent"]);
    expect(previewQuestion({ ...qs()[0], text: "" }).text).toBe("Текст вопроса");
    expect(previewQuestion({ ...qs()[0], text: "Тема {тема}: {цель}" }).text).toBe("Тема …: цель урока");
  });
});
