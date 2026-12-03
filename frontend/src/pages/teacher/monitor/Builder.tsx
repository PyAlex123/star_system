/* Конструктор «Моих форм»: карточки вопросов слева, превью «как увидит ученик» справа (тот же QuestionView, что на
   странице ученика). Поля — как в старой панели: ввод меняет форму без перерисовки (курсор не сбивается), а правки
   структуры (тип, порядок, варианты) рисуют поля заново из формы. Заменяет renderBuilder, mbQuestion, mbTypeEditor,
   renderPreview, renderStatus и обработчики ввода, фокуса и перетаскивания (static/js/m-builder.js 76–228, 334–422). */
import { useEffect, useLayoutEffect, useState, type DragEvent, type ReactNode } from "react";
import { QuestionView } from "../../../shared/monitoring/QuestionView";
import type { Answer } from "../../../shared/monitoring/logic";
import { Icon } from "../../../shared/ui/Icon";
import { useNav } from "../shell/nav";
import { MB_GRADED, MB_MAX_QUESTIONS, MB_TYPES, menuExpanded, previewQuestion, type Form, type FormQuestion } from "./logic";
import {
  addOption, addQuestion, builderInput, closeBuilder, dropQuestion, duplicateQuestion, launchFromBuilder, markCorrect,
  moveQuestion, openLibrary, removeOption, removeQuestion, selectQuestion, setFormKind, setFormSetting, setScale, toggleMonMenu,
  useMonitor,
} from "./store";

function Status() {
  const mb = useMonitor((s) => s.mb);
  useMonitor((s) => s.mbRev);
  if (!mb) return null;
  const at = new Date(mb.savedAt).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  return (
    <span className={`mb-status ${mb.error ? "bad" : ""}`} id="mbStatus" role="status">
      {mb.error ? <><Icon name="warning" className="ic ic-sm" />{`Не сохранено: ${mb.error}`}</>
        : mb.saving || mb.dirty ? "Сохраняем…" : <><Icon name="check" className="ic ic-sm" />{`Сохранено в ${at}`}</>}
    </span>
  );
}

function Preview() {
  const mb = useMonitor((s) => s.mb);
  useMonitor((s) => s.mbRev);
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  if (!mb) return null;
  const qs = mb.form.questions;
  if (!qs.length) return <div className="mb-phone" id="mbPreview"><p className="muted mb-preview-empty">Здесь появится вопрос.</p></div>;
  mb.selected = Math.min(mb.selected, qs.length - 1);
  const q = qs[mb.selected];
  return (
    <div className="mb-phone" id="mbPreview">
      <div className="m-progress"><span>{`${mb.selected + 1} из ${qs.length}`}</span>
        <span className="m-bar"><i style={{ width: `${((mb.selected + 1) / qs.length) * 100}%` }} /></span></div>
      <div className="m-card m-q">
        <QuestionView q={previewQuestion(q)} value={answers[q.id]} onPick={() => {}} onText={(_, t) => setAnswers({ ...answers, [q.id]: { t } })} />
      </div>
    </div>
  );
}

function TypeEditor({ q, i, form }: { q: FormQuestion; i: number; form: Form }) {
  const test = Boolean(q.correct) && form.kind === "test";
  if (q.type === "single" || q.type === "multi") {
    const options = q.options || [];
    return (
      <div className="mb-opts">{options.map((o, k) => {
        const right = test && q.correct!.includes(o.id);
        return (
          <div className="mb-opt" key={o.id}>
            {test ? (
              <button className={`mb-right ${right ? "on" : ""} ${q.type}`} title={right ? "Правильный" : "Отметить правильным"}
                      aria-label={`Правильный ответ: ${o.text || `вариант ${k + 1}`}`} aria-pressed={right} onClick={() => markCorrect(i, o.id)}>
                {right ? <Icon name="check" className="ic ic-xs" /> : null}</button>
            ) : <span className={`mb-dot ${q.type}`} aria-hidden="true" />}
            <input type="text" data-f="option" data-i={i} data-k={k} maxLength={120} defaultValue={o.text}
                   placeholder={`Вариант ${k + 1}`} aria-label={`Вариант ${k + 1}`} onChange={(e) => builderInput("option", i, e.target.value, k)} />
            <button className="icon-btn" title="Удалить вариант" aria-label={`Удалить вариант ${k + 1}`} onClick={() => removeOption(i, k)}
                    disabled={options.length <= 2}><Icon name="close" className="ic ic-sm" /></button>
          </div>
        );
      })}
        <div className="mb-opt-acts">
          <button className="btn btn-link btn-sm" onClick={() => addOption(i)} disabled={options.length >= 10}><Icon name="plus" className="ic ic-sm" />Вариант</button>
          <label className="check"><input type="checkbox" data-f="other" data-i={i} defaultChecked={Boolean(q.other)}
                                          onChange={(e) => builderInput("other", i, e.target.checked)} /><span>Вариант «Другое: ___»</span></label>
        </div></div>
    );
  }
  if (q.type === "scale") {
    const s = q.scale || { min: 1, max: 5 };
    return (
      <div className="mb-row">
        <div className="seg" role="radiogroup" aria-label="Шкала">
          <button role="radio" aria-checked={s.max !== 10} onClick={() => setScale(i, 5)}>1–5</button>
          <button role="radio" aria-checked={s.max === 10} onClick={() => setScale(i, 10)}>1–10</button>
        </div>
        <input type="text" data-f="left" data-i={i} maxLength={40} defaultValue={s.left || ""} placeholder="Подпись у 1" aria-label="Подпись у начала шкалы"
               onChange={(e) => builderInput("left", i, e.target.value)} />
        <input type="text" data-f="right" data-i={i} maxLength={40} defaultValue={s.right || ""} placeholder={`Подпись у ${s.max}`}
               aria-label="Подпись у конца шкалы" onChange={(e) => builderInput("right", i, e.target.value)} />
      </div>
    );
  }
  if (q.type === "light") {
    const names = ["зелёный", "жёлтый", "красный"];
    return (
      <div className="mb-opts">{["green", "yellow", "red"].map((c, k) => (
        <div className="mb-opt" key={c}>
          <span className={`mon-lamp ${c}`} aria-hidden="true" />
          <input type="text" data-f="light" data-i={i} data-k={k} maxLength={80} defaultValue={(q.lights || [])[k] || ""}
                 aria-label={`Подпись: ${names[k]}`} onChange={(e) => builderInput("light", i, e.target.value, k)} />
        </div>
      ))}</div>
    );
  }
  if (q.type === "short" && test) {
    return (
      <div className="field"><label htmlFor={`mbSpell${i}`}>Правильные написания — по одному на строку</label>
        <textarea id={`mbSpell${i}`} data-f="spellings" data-i={i} rows={2} placeholder="I = U / R" defaultValue={(q.correct || []).join("\n")}
                  onChange={(e) => builderInput("spellings", i, e.target.value)} />
        <p className="field-hint">Регистр, лишние пробелы и «ё/е» не важны.</p></div>
    );
  }
  return null;
}

/** Перетаскивание карточек за ручку: откуда тащим и над какой карточкой. */
interface Drag { armed: number | null; from: number | null; over: number | null }

function QuestionCard({ q, i, count, form, selected, drag, setDrag }: {
  q: FormQuestion; i: number; count: number; form: Form; selected: boolean; drag: Drag; setDrag: (d: Drag) => void;
}) {
  const cls = `card mb-q ${q.std ? "std " : ""}${selected ? "on" : ""}${drag.from === i ? " dragging" : ""}${drag.over === i ? " drop" : ""}`;
  const head = (
    <header className="mb-q-head">
      <span className="mb-handle" title="Перетащите, чтобы поменять порядок" data-handle={i}><Icon name="grip" className="ic ic-sm" /></span>
      <b className="mb-num">{i + 1}</b>
      {q.std ? <><span className="mon-std">{q.std}</span><span className="muted mb-std-note">стандартный вопрос</span></> : (
        <select data-f="type" data-i={i} aria-label="Тип вопроса" defaultValue={q.type} onChange={(e) => builderInput("type", i, e.target.value)}>
          {MB_TYPES.map(([type, name]) => <option key={type} value={type}>{name}</option>)}
        </select>
      )}
      <span className="grow" />
      <button className="icon-btn" title="Выше" aria-label="Переместить выше" onClick={() => moveQuestion(i, -1)} disabled={!i}><Icon name="arrow-up" className="ic ic-sm" /></button>
      <button className="icon-btn" title="Ниже" aria-label="Переместить ниже" onClick={() => moveQuestion(i, 1)} disabled={i >= count - 1}><Icon name="arrow-down" className="ic ic-sm" /></button>
      {q.std ? null : <button className="icon-btn" title="Копировать вопрос" aria-label="Копировать вопрос" onClick={() => duplicateQuestion(i)}><Icon name="copy" className="ic ic-sm" /></button>}
      <button className="icon-btn danger" title="Удалить вопрос" aria-label="Удалить вопрос" onClick={() => removeQuestion(i)}><Icon name="trash" className="ic ic-sm" /></button>
    </header>
  );
  const dragProps = {
    draggable: drag.armed === i ? true : undefined,
    onDragStart: (e: DragEvent) => {
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", String(i));
      setDrag({ ...drag, from: i });
    },
    onDragOver: (e: DragEvent) => {
      if (drag.from === null) return;
      e.preventDefault();
      if (drag.over !== i) setDrag({ ...drag, over: i });
    },
    onDrop: (e: DragEvent) => {
      if (drag.from === null) return;
      e.preventDefault();
      const from = drag.from;
      setDrag({ armed: null, from: null, over: null });
      dropQuestion(from, i);
    },
    onDragEnd: () => setDrag({ armed: null, from: null, over: null }),
    onFocus: () => selectQuestion(i),
  };
  if (q.std) {
    return <article className={cls} data-q={i} {...dragProps}>{head}<p className="mb-std-text">{q.text}</p></article>;
  }
  const graded = MB_GRADED.includes(q.type) && form.kind === "test";
  return (
    <article className={cls} data-q={i} {...dragProps}>{head}
      <textarea data-f="text" data-i={i} rows={2} maxLength={300} placeholder="Текст вопроса" aria-label="Текст вопроса" defaultValue={q.text}
                onChange={(e) => builderInput("text", i, e.target.value)} />
      <TypeEditor q={q} i={i} form={form} />
      <footer className="mb-q-foot">
        <label className="check"><input type="checkbox" data-f="required" data-i={i} defaultChecked={Boolean(q.required)}
                                        onChange={(e) => builderInput("required", i, e.target.checked)} /><span>Обязательный</span></label>
        {graded ? <>
          <label className="check"><input type="checkbox" data-f="graded" data-i={i} defaultChecked={Boolean(q.correct)}
                                          onChange={(e) => builderInput("graded", i, e.target.checked)} /><span>Правильный ответ</span></label>
          {q.correct ? <label className="mb-points">Баллы <input type="number" min="1" max="100" data-f="points" data-i={i} defaultValue={q.points || 1}
                                                              onChange={(e) => builderInput("points", i, e.target.value)} /></label> : null}
        </> : null}
      </footer>
    </article>
  );
}

export function Builder() {
  const mb = useMonitor((s) => s.mb);
  const gen = useMonitor((s) => s.mbGen);
  const focus = useMonitor((s) => s.mbFocus);
  useMonitor((s) => s.mbRev);
  const addOpen = useNav((s) => s.openWrap === "mbAddMenu");
  const addTouched = useMonitor((s) => s.menus.includes("mbAddMenu"));
  const [drag, setDrag] = useState<Drag>({ armed: null, from: null, over: null });

  // Фокус после перерисовки: новый вопрос, кнопка «Выше»/«Ниже», новый вариант
  useLayoutEffect(() => {
    if (!focus) return;
    document.querySelector<HTMLElement>(`#monHost ${focus}`)?.focus();
    useMonitor.setState({ mbFocus: null });
  }, [gen, focus]);

  // Тащить можно только за ручку: нажатие на ручку делает карточку перетаскиваемой
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const handle = (e.target as Element | null)?.closest?.("#monHost .mb-handle") as HTMLElement | null;
      setDrag((d) => ({ ...d, armed: handle ? Number(handle.dataset.handle) : null }));
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, []);

  if (!mb) return null;
  const f = mb.form;
  const qs = f.questions;
  const graded = qs.some((q) => q.correct?.length);
  const list: ReactNode = qs.length
    ? qs.map((q, i) => <QuestionCard key={`${gen}-${i}`} q={q} i={i} count={qs.length} form={f} selected={i === mb.selected} drag={drag} setDrag={setDrag} />)
    : <div className="card empty"><Icon name="list" className="ic ic-xl" /><b>Вопросов пока нет</b>Добавьте свой вопрос или стандартный из библиотеки.</div>;
  return <>
    <div className="mb-head" key={`head-${gen}`}>
      <button className="btn btn-ghost btn-sm" onClick={() => void closeBuilder()}><Icon name="arrow-left" className="ic ic-sm" />Мои формы</button>
      <input type="text" className="mb-title" data-f="title" maxLength={120} defaultValue={f.title} aria-label="Название формы"
             onChange={(e) => builderInput("title", 0, e.target.value)} />
      <Status />
      <button className="btn" onClick={() => void launchFromBuilder()} disabled={!qs.length}><Icon name="play" className="ic ic-sm" />Запустить</button>
    </div>
    <div className="mb-grid">
      <div className="mb-main">
        <section className="card mb-settings" aria-label="Настройки формы" key={`set-${gen}`}>
          <div className="field"><span className="field-label">Тип</span>
            <div className="seg" role="radiogroup" aria-label="Тип формы">
              <button role="radio" aria-checked={f.kind === "survey"} onClick={() => setFormKind("survey")}>Опрос</button>
              <button role="radio" aria-checked={f.kind === "test"} onClick={() => setFormKind("test")}>Тест</button>
            </div>
            <p className="field-hint">{f.kind === "test" ? "У вопросов можно отметить правильный ответ и баллы."
              : "Без правильных ответов — мнение и самочувствие."}</p></div>
          <div className="field"><span className="field-label">После отправки ученик видит</span>
            <div className="seg" role="radiogroup" aria-label="Что видит ученик">
              {([["none", "Ничего"], ["score", "Балл"], ["full", "Балл и ответы"]] as const).map(([k, n]) => (
                <button key={k} role="radio" aria-checked={f.settings.after === k} disabled={k !== "none" && !graded}
                        title={k !== "none" && !graded ? "Нет вопросов с правильным ответом" : undefined} onClick={() => setFormSetting("after", k)}>{n}</button>
              ))}
            </div></div>
          <label className="check"><input type="checkbox" defaultChecked={Boolean(f.settings.shuffle)} onChange={(e) => setFormSetting("shuffle", e.target.checked)} />
            <span>Перемешивать вопросы и варианты — у каждого ученика свой порядок</span></label>
          <label className="check"><input type="checkbox" defaultChecked={Boolean(f.settings.show_names)} onChange={(e) => setFormSetting("show_names", e.target.checked)} />
            <span>Показывать имена в ответах о настроении (обычно — только общая сводка)</span></label>
        </section>
        <div className="mb-list" id="mbList">{list}</div>
        <div className="mb-add">
          <div className={`menu-wrap${addOpen ? " open" : ""}`} id="mbAddMenu">
            <button className="btn btn-ghost" onClick={() => toggleMonMenu("mbAddMenu")} disabled={qs.length >= MB_MAX_QUESTIONS}
                    aria-expanded={menuExpanded(addOpen, addTouched)}><Icon name="plus" className="ic ic-sm" />Вопрос</button>
            <div className="menu" role="menu">{MB_TYPES.map(([type, name]) => (
              <button key={type} role="menuitem" onClick={() => addQuestion(type)}>{name}</button>
            ))}</div>
          </div>
          <button className="btn btn-ghost" onClick={openLibrary} disabled={qs.length >= MB_MAX_QUESTIONS}><Icon name="plus" className="ic ic-sm" />Из библиотеки</button>
          <span className="muted">{`${qs.length} из 30 вопросов · в тексте можно писать {тема} и {цель} — заполнятся при запуске`}</span>
        </div>
      </div>
      <aside className="mb-preview" aria-label="Как увидит ученик">
        <span className="caps">Так увидит ученик</span>
        <Preview />
      </aside>
    </div>
  </>;
}
