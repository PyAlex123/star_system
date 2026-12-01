/* Карточка вопроса глазами ученика. Заменяет faceSvg, optionsHtml, answerHtml и questionHtml из
   static/js/m-render.js (строки 16–103): та же разметка и те же data-атрибуты (data-pick, data-v, data-o, data-text).
   Лица и светофор — векторные рисунки на токенах темы, всегда с подписью; звёзд в шкалах нет (звезда — валюта). */
import type { ReactNode } from "react";
import { Icon } from "../ui/Icon";
import { LIGHT_VALUES, MOOD_LEVELS, OTHER_OPTION, picked, type Answer, type Pick, type Question } from "./logic";

const MOUTHS: Record<number, ReactNode> = {
  5: <path d="M14 27.5 Q24 40 34 27.5 Z" className="fill" />,
  4: <path d="M15.5 29 Q24 36.5 32.5 29" />,
  3: <path d="M16.5 31.5 H31.5" />,
  2: <path d="M16 34 Q24 28.5 32 34" />,
  1: <path d="M14.5 35.5 Q24 25 33.5 35.5" />,
};

/** Лицо настроения: круг цвета состояния, глаза и рот; у «плохо» — грустные (не сердитые) брови. */
export function FaceArt({ level }: { level: number }) {
  return (
    <svg className="face-art" viewBox="0 0 48 48" aria-hidden="true">
      <circle cx="24" cy="24" r="21" className="face-bg" />
      {level === 1 && <><path d="M12.5 17.5 L19.5 14.5" /><path d="M35.5 17.5 L28.5 14.5" /></>}
      <circle cx="17.5" cy="21" r="2.6" className="eye" /><circle cx="30.5" cy="21" r="2.6" className="eye" />
      {MOUTHS[level]}
    </svg>
  );
}

export interface QuestionViewProps {
  q: Question;
  value: Answer | undefined;
  onPick: (pick: Pick) => void;
  /** Текст в поле ответа или «Другое»: field — answer | other. */
  onText: (field: "answer" | "other", text: string) => void;
  /** Enter в однострочном поле. */
  onEnter?: () => void;
  otherRef?: (el: HTMLInputElement | null) => void;
}

function OtherField({ q, value, onText, onEnter, otherRef }: QuestionViewProps) {
  if (!q.other) return null;
  const on = picked(value, OTHER_OPTION);
  return (
    <input type="text" className="mq-other" data-text="other" maxLength={200} placeholder="Свой вариант"
           value={on ? value?.t || "" : ""} hidden={!on} aria-label="Свой вариант" ref={otherRef}
           onChange={(e) => onText("other", e.target.value)}
           onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); onEnter?.(); } }} />
  );
}

function Options(props: QuestionViewProps) {
  const { q, value, onPick } = props;
  const multi = q.type === "multi";
  const options = [...(q.options || []), ...(q.other ? [{ id: OTHER_OPTION, text: "Другое…" }] : [])];
  return (
    <>
      <div className={`mq-opts ${multi ? "multi" : ""}`} role={multi ? "group" : "radiogroup"}>
        {options.map((o) => {
          const on = picked(value, o.id);
          return (
            <button key={o.id} type="button" className={`mq-opt ${on ? "on" : ""}`} data-pick="" data-o={o.id}
                    role={multi ? "checkbox" : "radio"} aria-checked={on} onClick={() => onPick({ o: o.id })}>
              <span className="mq-mark" aria-hidden="true">{on && <Icon name="check" className="ic ic-sm" />}</span>
              <span>{o.text}</span>
            </button>
          );
        })}
      </div>
      <OtherField {...props} />
    </>
  );
}

function AnswerArea(props: QuestionViewProps) {
  const { q, value, onPick, onText, onEnter } = props;
  if (q.type === "mood") {
    return (
      <div className="mq-faces" role="radiogroup">
        {MOOD_LEVELS.map(([v, label]) => (
          <button key={v} type="button" className={`mq-face mood-${v} ${picked(value, v) ? "on" : ""}`} data-pick=""
                  data-v={v} role="radio" aria-checked={picked(value, v)} onClick={() => onPick({ v: String(v) })}>
            <FaceArt level={v} /><span>{label}</span>
          </button>
        ))}
      </div>
    );
  }
  if (q.type === "scale") {
    const s = q.scale || { min: 1, max: 5 };
    const values = Array.from({ length: s.max - s.min + 1 }, (_, i) => s.min + i);
    return (
      <>
        <div className={`mq-scale ${values.length > 6 ? "wide" : ""}`} role="radiogroup">
          {values.map((v) => (
            <button key={v} type="button" className={`mq-num ${picked(value, v) ? "on" : ""}`} data-pick="" data-v={v}
                    role="radio" aria-checked={picked(value, v)} onClick={() => onPick({ v: String(v) })}
                    aria-label={`${v}${v === s.min && s.left ? ` — ${s.left}` : ""}${v === s.max && s.right ? ` — ${s.right}` : ""}`}>
              {v}
            </button>
          ))}
        </div>
        {(s.left || s.right) && <div className="mq-ends"><span>{s.left || ""}</span><span>{s.right || ""}</span></div>}
      </>
    );
  }
  if (q.type === "light") {
    return (
      <div className="mq-lights" role="radiogroup">
        {LIGHT_VALUES.map((v, i) => (
          <button key={v} type="button" className={`mq-light ${v} ${picked(value, v) ? "on" : ""}`} data-pick="" data-v={v}
                  role="radio" aria-checked={picked(value, v)} onClick={() => onPick({ v })}>
            <span className="mq-lamp" aria-hidden="true" />
            <span>{(q.lights || [])[i] || ""}</span>
          </button>
        ))}
      </div>
    );
  }
  if (q.type === "single" || q.type === "multi") return <Options {...props} />;
  if (q.type === "short") {
    return (
      <input type="text" className="mq-text" data-text="answer" maxLength={200} autoComplete="off" placeholder="Твой ответ"
             value={value?.t || ""} aria-label="Твой ответ" onChange={(e) => onText("answer", e.target.value)}
             onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); onEnter?.(); } }} />
    );
  }
  return (
    <textarea className="mq-text" data-text="answer" maxLength={2000} rows={5} placeholder="Твой ответ"
              aria-label="Твой ответ" value={value?.t || ""} onChange={(e) => onText("answer", e.target.value)} />
  );
}

/** Карточка вопроса; подсказка под текстом — «можно несколько» или «можно пропустить». */
export function QuestionView(props: QuestionViewProps) {
  const { q } = props;
  const hint = q.type === "multi" ? "Можно выбрать несколько" : !q.required ? "Можно пропустить" : "";
  return (
    <section className="mq" data-type={q.type}>
      <h1 className="mq-title">{q.text}</h1>
      {hint && <p className="mq-hint">{hint}</p>}
      <AnswerArea {...props} />
    </section>
  );
}
