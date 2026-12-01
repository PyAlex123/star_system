/* Страница опроса /m/<код школы> — разметка экранов.
   Фразы с данными собираются в одну строку: в старом HTML это один текстовый узел, а Chromium сглаживает стык
   соседних узлов чуть иначе — стенд паритета видит разницу в пиксель. Заменяет static/m.html (строки 17–29) и HTML-строки
   static/js/m.js (show, showJoin, showConfirm, renderQuestion, showDone, rightAnswers, showClosed).
   Логика и состояние — controller.ts. */
import { useEffect, useMemo, useRef, useSyncExternalStore, type FormEvent } from "react";
import { BASE } from "../../shared/api/base";
import { answerComplete, INSTANT_TYPES, type Question } from "../../shared/monitoring/logic";
import { QuestionView } from "../../shared/monitoring/QuestionView";
import { fmt } from "../../shared/lib/words";
import { Icon } from "../../shared/ui/Icon";
import { ToastHost } from "../../shared/ui/Toast";
import { linkFromPath } from "./memory";
import { MController, type Me, type View } from "./controller";

const focusById = (id: string) => setTimeout(() => document.getElementById(id)?.focus(), 0);

function Screen({ ring, icon, title, lead }: { ring?: string; icon: string; title: string; lead: string }) {
  return (
    <div className="m-card m-center">
      <span className={`m-ring ${ring || ""}`.trim()} aria-hidden="true"><Icon name={icon} className="ic ic-xl" /></span>
      <h1 className="m-title">{title}</h1>
      <p className="m-lead">{lead}</p>
    </div>
  );
}

function CodeField({ show }: { show: boolean }) {
  return (
    <div className="field" id="jCodeField" hidden={!show}>
      <label htmlFor="jCode">Код урока</label>
      <input type="text" id="jCode" className="input-mono m-code" inputMode="numeric" maxLength={4} autoComplete="off"
             placeholder="••••" aria-describedby="jCodeHint" />
      <p className="field-hint" id="jCodeHint">4 цифры — учитель покажет их на экране</p>
    </div>
  );
}

function JoinError({ message }: { message: string }) {
  return (
    <p className="field-error" id="jError" hidden={!message}>
      <Icon name="warning" className="ic ic-sm" /><span>{message}</span>
    </p>
  );
}

const codeValue = () => (document.getElementById("jCode") as HTMLInputElement | null)?.value.trim();

function Join({ ctl, view }: { ctl: MController; view: View }) {
  const mem = ctl.memory.read();
  const single = view.classes.length === 1;
  function submit(event: FormEvent) {
    event.preventDefault();
    const value = (id: string) => (document.getElementById(id) as HTMLInputElement).value.trim();
    const focus = ctl.submitJoin(value("jLast"), value("jFirst"), view.joinClass, codeValue());
    if (focus) focusById(focus);
  }
  return (
    <form className="m-card m-form" onSubmit={submit} noValidate key={view.joinKey}>
      <div><h1 className="m-title">Представься</h1>
        <p className="m-lead">Учитель увидит, кто ответил. Других учеников и их ответы здесь не видно.</p></div>
      <div className="field"><label htmlFor="jLast">Фамилия</label>
        <input type="text" id="jLast" maxLength={40} autoComplete="family-name" defaultValue={mem.last || ""} /></div>
      <div className="field"><label htmlFor="jFirst">Имя</label>
        <input type="text" id="jFirst" maxLength={40} autoComplete="given-name" defaultValue={mem.first || ""} /></div>
      <div className="field"><label htmlFor="jClass">Класс</label>
        <select id="jClass" value={view.joinClass} onChange={(e) => ctl.chooseClass(e.target.value)}>
          {!single && <option value="">Выбери класс</option>}
          {view.classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select></div>
      <CodeField show={ctl.needsCode(parseInt(view.joinClass, 10))} />
      <JoinError message={view.joinError} />
      <button className="btn btn-lg btn-block" type="submit">Начать<Icon name="arrow-right" /></button>
    </form>
  );
}

function Confirm({ ctl, view }: { ctl: MController; view: View }) {
  const mem = ctl.memory.read();
  const cls = view.classes.find((c) => c.id === mem.class_id);
  return (
    <form className="m-card m-form m-confirm" noValidate onSubmit={(e) => { e.preventDefault(); ctl.confirmMe(codeValue()); }}>
      <span className="m-ring" aria-hidden="true"><Icon name="user" className="ic ic-xl" /></span>
      <h1 className="m-title">{`Ты — ${mem.last} ${mem.first}, ${cls?.name || ""}?`}</h1>
      <CodeField show={ctl.needsCode(mem.class_id)} />
      <JoinError message={view.joinError} />
      <button className="btn btn-lg btn-block" type="submit">Да, это я</button>
      <button className="btn btn-ghost btn-lg btn-block" type="button"
              onClick={() => { ctl.notMe(); focusById("jLast"); }}>Это не я</button>
    </form>
  );
}

function Questions({ ctl, view }: { ctl: MController; view: View }) {
  const qs: Question[] = view.me?.questions || [];
  const q = qs[view.qIndex];
  const otherRef = useRef<HTMLInputElement | null>(null);
  ctl.focusOther = () => otherRef.current?.focus();
  if (!q) return null;
  const value = view.answers[q.id];
  const last = view.qIndex === qs.length - 1;
  const done = answerComplete(q, value);
  const instantWait = INSTANT_TYPES.includes(q.type) && !done && !last;
  const label = last ? "Отправить ответы" : !done && !q.required ? "Пропустить" : "Далее";
  const next = () => { if (last) void ctl.finish(); else ctl.go(1); };
  const disabled = Boolean(q.required && !done);
  return (
    <>
      <div className="m-progress">
        <span>{`${view.qIndex + 1} из ${qs.length}`}</span>
        <span className="m-bar" role="progressbar" aria-label={`Вопрос ${view.qIndex + 1} из ${qs.length}`}
              aria-valuemin={1} aria-valuemax={qs.length} aria-valuenow={view.qIndex + 1}>
          <i style={{ width: `${((view.qIndex + 1) / qs.length) * 100}%` }} /></span>
      </div>
      <div className="m-card m-q">
        <QuestionView key={q.id} q={q} value={value} onPick={(p) => ctl.pick(p)} onText={(f, t) => ctl.text(f, t)}
                      onEnter={() => { if (!disabled) next(); }} otherRef={(el) => { otherRef.current = el; }} />
      </div>
      <div className="m-nav">
        {view.qIndex > 0
          ? <button className="btn btn-ghost btn-lg" type="button" onClick={() => ctl.go(-1)}><Icon name="arrow-left" />Назад</button>
          : <span />}
        {!instantWait && (
          <button className="btn btn-lg m-next" type="button" id="mNext" onClick={next} disabled={disabled}>
            {label}{!last && <Icon name="arrow-right" />}
          </button>
        )}
      </div>
    </>
  );
}

const norm = (s: string | undefined) => String(s || "").trim().toLowerCase().replace(/ё/g, "е").replace(/\s+/g, " ");

/** «Балл и правильные ответы»: что верно, что нет, и как правильно. */
function RightAnswers({ me }: { me: Me }) {
  const correct = me.result?.correct;
  if (!correct) return null;
  const rows = me.questions.filter((q) => correct[q.id]).map((q) => {
    const right = correct[q.id];
    const mine = me.answers?.[q.id];
    const mineList = Array.isArray(mine?.o) ? mine!.o as string[] : null;
    const ok = q.type === "single" ? mine?.o === right[0]
      : q.type === "multi" ? Boolean(mineList) && mineList!.length === right.length && right.every((id) => mineList!.includes(id))
      : right.some((r) => norm(r) === norm(mine?.t));
    const text = q.type === "short" ? right[0]                      // первое написание — основное
      : right.map((id) => q.options?.find((o) => o.id === id)?.text || "").join(", ");
    return (
      <li key={q.id} className={ok ? "ok" : "bad"}>
        <Icon name={ok ? "check" : "close"} className="ic ic-sm" />
        <span><b>{q.text}</b><small>{ok ? "Верно" : `Правильно: ${text}`}</small></span>
      </li>
    );
  });
  return rows.length ? <ul className="m-answers">{rows}</ul> : null;
}

function Done({ ctl, me }: { ctl: MController; me: Me }) {
  return (
    <div className="m-card m-center">
      <span className="m-ring ok" aria-hidden="true"><Icon name="check" className="ic ic-xl" /></span>
      <h1 className="m-title">Спасибо! Ответы отправлены</h1>
      {me.stars_given ? (
        <p className="m-stars"><b className="num">{`+${fmt(me.stars_given)}`}</b><Icon name="star" className="ic ic-lg" />
          <span>начислено в кабинет</span></p>) : null}
      {me.result && <>
        <p className="m-score"><span>Твой результат</span><b className="num">{`${fmt(me.result.score)} из ${fmt(me.result.max)}`}</b></p>
        <RightAnswers me={me} />
      </>}
      {me.verified
        ? <a className="btn btn-lg btn-block" href={`${BASE}/app`}><Icon name="arrow-left" />Вернуться в кабинет</a>
        : <button className="btn btn-ghost btn-lg btn-block" type="button" onClick={() => ctl.nextStudent()}>
            <Icon name="users" />Следующий ученик</button>}
    </div>
  );
}

function Closed({ ctl, endedAgo }: { ctl: MController; endedAgo: number }) {
  const at = new Date(Date.now() - endedAgo * 1000).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  return (
    <div className="m-card m-center">
      <span className="m-ring" aria-hidden="true"><Icon name="lock" className="ic ic-xl" /></span>
      <h1 className="m-title">{`Опрос закрыт в ${at}`}</h1>
      <p className="m-lead">Ответы больше не принимаются. То, что ты успел ответить, учитель увидит.</p>
      <button className="btn btn-ghost btn-lg btn-block" type="button" onClick={() => ctl.leaveRun()}>Понятно</button>
    </div>
  );
}

function Body({ ctl, view }: { ctl: MController; view: View }) {
  switch (view.screen) {
    case "waiting":
      return (
        <div className="m-card m-center m-wait">
          <span className="m-ring pulse" aria-hidden="true"><Icon name="clock" className="ic ic-xl" /></span>
          <h1 className="m-title">Подожди, учитель скоро начнёт</h1>
          <p className="m-lead">Опрос откроется сам — обновлять страницу не нужно.</p>
        </div>);
    case "nolink":
      return <Screen icon="qr" title="Открой ссылку своей школы" lead="Её даёт учитель: QR-код в кабинете или адрес на доске." />;
    case "notfound":
      return <Screen ring="warn" icon="warning" title="Ссылка не найдена" lead="Проверь адрес у учителя — возможно, в нём опечатка." />;
    case "join": return <Join ctl={ctl} view={view} />;
    case "confirm": return <Confirm ctl={ctl} view={view} />;
    case "question": return <Questions ctl={ctl} view={view} />;
    case "done": return view.me ? <Done ctl={ctl} me={view.me} /> : null;
    case "closed": return <Closed ctl={ctl} endedAgo={view.endedAgo} />;
    default:
      return (
        <div className="m-card m-center"><span className="sr-only">Загружаем опрос…</span>
          <span className="m-spinner" aria-hidden="true" /></div>);
  }
}

export function MPage() {
  const ctl = useMemo(() => new MController(linkFromPath(location.pathname, BASE)), []);
  const view = useSyncExternalStore(ctl.subscribe, ctl.snapshot);

  useEffect(() => {
    ctl.start(location.search, (path) => history.replaceState(null, "", path), location.pathname);
    const online = () => { void ctl.poll(); };
    const visible = () => { if (!document.hidden) void ctl.poll(); };
    window.addEventListener("online", online);
    document.addEventListener("visibilitychange", visible);
    return () => {
      ctl.stop();
      window.removeEventListener("online", online);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [ctl]);

  return (
    <>
      <header className="m-top">
        <span className="brand-mark"><Icon name="star" decorative={false} /></span>
        <span className="m-top-text"><b>Опрос на уроке</b><span id="mSchool">{view.school}</span></span>
      </header>

      <main className="m-col" id="mHost" aria-live="polite">
        <Body ctl={ctl} view={view} />
      </main>

      <p className="m-offline" id="mOffline" role="status" hidden={view.online}>
        <Icon name="wifi-off" className="ic ic-sm" decorative={false} />Нет связи. Ответы сохранены на устройстве и отправятся сами
      </p>

      <ToastHost duration={3600} />
    </>
  );
}
