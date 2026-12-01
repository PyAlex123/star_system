/* Витрина компонентов /_ui (только администратор) — все элементы во всех темах, для проверки дизайна.
   Заменяет static/ui.html (строки 23–170). Разметка и классы — один в один со старой страницей:
   стенд паритета сравнивает их пиксель в пиксель. Тема меняется ссылками (?theme=…), светлая/тёмная — у clear. */
import type { CSSProperties } from "react";
import { applyMode } from "../../shared/theme/theme";
import { Icon } from "../../shared/ui/Icon";

const THEME_LINKS: Array<[string, string]> = [
  ["notebook", "Тетрадь отличника"], ["quest", "Звёздный квест"], ["sky", "Созвездие"],
  ["clear", "Ясно и быстро"], ["sticker", "Стикербук"],
];

const SWATCHES = ["--bg", "--surface", "--surface-2", "--line", "--text", "--muted", "--primary", "--accent",
  "--accent-soft", "--star", "--star-bg", "--success", "--danger", "--hero-bg"];

const STAR_POINTS = "12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2";

/** Иконка как в HTML старой витрины — без aria-hidden. */
function Ic({ name, className }: { name: string; className?: string }) {
  return <Icon name={name} className={className} decorative={false} />;
}

function StarButton({ state }: { state: "on" | "preview" | "" }) {
  return (
    <button className={`star-btn ${state}`.trim()}>
      <svg viewBox="0 0 24 24"><polygon points={STAR_POINTS} /></svg>
    </button>
  );
}

const field = (width: number): CSSProperties => ({ width });

export function UiPage() {
  return (
    <main className="ui">
      <div>
        <h1 className="page-title">Витрина компонентов</h1>
        <p className="page-sub">Все элементы — из tokens.css. Тема меняется ссылками ниже.</p>
      </div>
      <div className="ui-bar">
        <div className="seg" role="radiogroup" aria-label="Тема" id="themeSeg">
          {THEME_LINKS.map(([theme, name]) => (
            <a key={theme} className="btn btn-quiet btn-sm" href={`?theme=${theme}`}>{name}</a>
          ))}
        </div>
        <div className="seg only-clear-flex" role="radiogroup" aria-label="Светлая или тёмная">
          <button onClick={() => applyMode("light")}>Светлая</button>
          <button onClick={() => applyMode("dark")}>Тёмная</button>
          <button onClick={() => applyMode("auto")}>Авто</button>
        </div>
      </div>

      <section>
        <h2 className="eyebrow">01 · Цвет</h2>
        <div className="sw">
          {SWATCHES.map((token) => (
            <div key={token}><span style={{ background: `var(${token})` }} /><b>{token}</b></div>
          ))}
        </div>
      </section>

      <section className="type">
        <h2 className="eyebrow">02 · Типографика</h2>
        <div className="num" style={{ fontSize: 56, lineHeight: "56px" }}>1 250</div>
        <div style={{ font: "var(--dw) 26px/32px var(--font-display)" }}>Иванов Артём — заголовок</div>
        <div style={{ font: "var(--dw) 18px/24px var(--font-display)" }}>Стандартный набор «Знаток»</div>
        <div>Основной текст 15/22: звёзды ставят на уроке, до 5 за раз.</div>
        <div className="mono">PZ8J TFRQ · ivanov.artem</div>
        <div style={{ font: "700 22px/24px var(--font-hand)" }}>ещё 11 — почти!</div>
      </section>

      <section>
        <h2 className="eyebrow">03 · Кнопки и поля</h2>
        <div className="ui-row">
          <button className="btn">Главная</button>
          <button className="btn btn-ghost">Вторичная</button>
          <button className="btn btn-outline">Контурная</button>
          <button className="btn btn-danger">Удалить</button>
          <button className="btn btn-danger-quiet">Удалить ученика…</button>
          <button className="btn" disabled>Недоступна</button>
          <button className="icon-btn boxed" aria-label="Ещё" title="Ещё"><Ic name="more" /></button>
        </div>
        <div className="ui-row" style={{ marginTop: 16 }}>
          <div className="field" style={field(260)}><label htmlFor="f1">Логин</label>
            <input id="f1" className="input-mono" defaultValue="ivanov.artem" /></div>
          <div className="field" style={field(260)}><label htmlFor="f2">Пароль</label>
            <input id="f2" className="invalid" type="password" defaultValue="kvant343" />
            <span className="field-error"><Ic name="warning" />Неверный пароль — он напечатан на карточке</span></div>
          <div className="field" style={field(200)}><label htmlFor="f3">Класс</label>
            <input id="f3" defaultValue="5-А" disabled /></div>
        </div>
      </section>

      <section>
        <h2 className="eyebrow">04 · Метки, баланс, ввод звёзд</h2>
        <div className="ui-row">
          <div className="seg">
            <button aria-checked="true" role="radio">Все</button>
            <button role="radio" aria-checked="false">Уже доступны (3)</button>
          </div>
          <span className="pill-star"><Ic name="star" /><b>39</b></span>
          <span className="code-chip">PZ8JTFRQ</span>
          <span className="tag tag-accent">только что</span>
          <span className="tag">вне рейтинга</span>
          <span className="stamp"><span><Ic name="star" /></span></span>
          <kbd>Ctrl+Enter</kbd>
        </div>
        <div className="ui-row" style={{ marginTop: 16 }}>
          <span className="star-row" style={{ display: "flex" }}>
            <StarButton state="on" /><StarButton state="on" /><StarButton state="on" />
            <StarButton state="preview" /><StarButton state="" />
          </span>
          <span className="seg-stars" style={{ display: "inline-flex" }}>
            <button>0</button><button>1</button><button>2</button><button aria-checked="true">3</button>
            <button>4</button><button>5</button>
          </span>
        </div>
      </section>

      <section>
        <h2 className="eyebrow">05 · Окно и уведомление</h2>
        <div className="modal" style={{ position: "static", maxWidth: 440 }}>
          <div className="modal-title">Начислить 7 звёзд 4 ученикам?</div>
          <p className="modal-sub">Урок сохранится во вкладке «Уроки» — там можно отменить ошибку.</p>
          <div className="modal-actions"><button className="btn btn-ghost">Отмена</button><button className="btn">Начислить 7 ★</button></div>
        </div>
        <div className="toast" style={{ marginTop: 16, width: "max-content" }}>
          <span className="toast-mark"><Ic name="star" /></span>Начислено 7 звёзд · урок сохранён в «Уроках»
        </div>
      </section>

      <section>
        <h2 className="eyebrow">07 · Каркас панели: меню разделов и плитки журнала</h2>
        <div className="ui-row" style={{ alignItems: "flex-start" }}>
          {/* Образец меню: в панели оно липкое сбоку, здесь — просто блок */}
          <div className="side" style={{ position: "static", height: "auto", width: 224,
            border: "var(--bw) solid var(--line)", borderRadius: "var(--r14)" }}>
            <nav className="nav" style={{ position: "static", flexDirection: "column", border: 0, padding: 0, margin: 0 }}>
              <button aria-current="page"><Ic name="book" /><span>Журнал</span></button>
              <button><Ic name="clock" /><span>Расписание</span></button>
              <button><Ic name="gift" /><span>Призы</span></button>
              <button className="nav-act"><Ic name="logout" /><span>Выйти</span></button>
            </nav>
          </div>
          <div className="tile-grid lessons" style={{ flex: 1, minWidth: 280 }}>
            <button className="lesson-tile done"><span className="lt-time">11:40<span>–12:25</span></span>
              <b className="lt-class"><span>4-А</span></b>
              <span className="lt-meta">13 учеников</span>
              <span className="lt-state"><Ic name="check" className="ic ic-xs" />проведён</span></button>
            <button className="lesson-tile now"><span className="lt-time">13:35<span>–14:20</span></span>
              <b className="lt-class"><span>3-В</span></b>
              <span className="lt-meta">каб. 12 · 12 учеников</span><span className="lt-state">идёт сейчас</span></button>
            <button className="lesson-tile next"><span className="lt-time">15:05<span>–15:50</span></span>
              <b className="lt-class"><Ic name="users" /><span><span className="nw">9-В</span> + <span className="nw">10-А</span></span></b>
              <span className="lt-meta">общий урок · 28 учеников</span><span className="lt-state">следующий</span></button>
            <button className="lesson-tile past"><span className="lt-time">08:00<span>–08:45</span></span>
              <b className="lt-class"><span>2-Б</span></b>
              <span className="lt-meta">16 учеников</span><span className="lt-state">не отмечен</span></button>
          </div>
        </div>
        <div className="par-row" style={{ marginTop: 16 }}>
          <span className="par-name">5-е классы</span>
          <div className="tile-grid classes">
            <button className="class-tile c0"><b>5-А</b><span className="ct-count">16 учеников</span></button>
            <button className="class-tile c1"><b>5-Б</b><span className="ct-count">16 учеников</span>
              <span className="ct-got"><Ic name="star" className="ic ic-xs" />+7</span></button>
            <button className="class-tile c2"><b>5-В</b><span className="ct-count">15 учеников</span></button>
            <button className="class-tile add"><Ic name="plus" /><span>Добавить классы</span></button>
          </div>
        </div>
      </section>

      <section className="only-sky">
        <h2 className="eyebrow">06 · Ночная палитра (кабинет ученика)</h2>
        <div className="night" data-night="">
          <span className="num" style={{ fontSize: 56, color: "var(--balance-fg)", textShadow: "var(--glow)" }}>39</span>
          {" " /* в старом HTML между числом и кнопкой — перенос строки, в строчной вёрстке это пробел */}
          <button className="btn" style={{ marginLeft: 16 }}>Покажу учителю</button>
        </div>
      </section>
    </main>
  );
}
