/* Окна «Мониторинга» и экран для класса: «Запуск» (#modalLaunch), «Стандартные вопросы» (#modalLibrary) и экран поверх
   панели (#liveScreen — для проектора; отсчёт раз в секунду, участники — раз в 2 с). Заменяют renderLaunchClasses,
   renderLaunchTime, renderLaunchStars, renderLive, livePerson, tickLive (static/js/monitoring.js 312–545),
   renderLibraryPicker (static/js/m-builder.js 431–439) и разметку static/teacher.html (1431–1484). */
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { plural } from "../../../shared/lib/words";
import { Icon } from "../../../shared/ui/Icon";
import { Modal } from "../../../shared/ui/Modal";
import { useStateQuery } from "../data/api";
import { sortedClasses } from "../lib/time";
import {
  answeredWord, busyClassIds, LAUNCH_STARS, launchClassesHint, liveSecondsLeft, liveTimerText, MON_TIMES, MON_TYPES,
  monClasses, monQrUrl, monUrlText, type LiveRun, type Participant,
} from "./logic";
import {
  addLibraryQuestion, closeLaunch, closeLibrary, closeLive, closeRun, extendRun, launchRun, liveToResults, refreshLive,
  removeParticipant, toggleLaunchClass, updateLaunch, useMonitor,
} from "./store";

const starWord = (n: number) => plural(n, "звезда", "звезды", "звёзд");

function LaunchModal({ school }: { school: number | null }) {
  const { data: state } = useStateQuery();
  const launch = useMonitor((s) => s.launch);
  const open = useMonitor((s) => s.runs.open);
  const l = launch;
  const busy = busyClassIds(open);
  const classes = state ? sortedClasses(state.classes, school) : [];
  const hint = l ? launchClassesHint(l.classes.length, classes.some((c) => busy.has(c.id))) : "";
  return (
    <Modal open={Boolean(launch)} onClose={closeLaunch} id="modalLaunch" style={{ maxWidth: 560 }} labelledBy="launchTitle">
      <div>
        <div className="modal-title" id="launchTitle">{l ? `Запуск: ${l.source.title}` : "Запуск опроса"}</div>
        <p className="modal-sub" id="launchSub">{l?.source.about}</p>
      </div>
      <div className="field">
        <span className="field-label">Классы</span>
        <div className="launch-classes" id="launchClasses" role="group" aria-label="Классы">{classes.map((c) => {
          const on = Boolean(l?.classes.includes(c.id));
          const taken = busy.has(c.id);
          return (
            <button key={c.id} type="button" className={on ? "on" : ""} aria-pressed={on} disabled={taken}
                    title={taken ? "У класса уже идёт опрос" : ""} onClick={() => toggleLaunchClass(c.id)}>{c.name}</button>
          );
        })}</div>
        <p className="field-hint" id="launchClassesHint" hidden={!hint}>{hint}</p>
      </div>
      <div className="field" id="launchTopicField" hidden={!l?.source.uses_topic}>
        <label htmlFor="launchTopic">Тема урока</label>
        <input type="text" id="launchTopic" maxLength={120} placeholder="Например: Закон Ома" value={l?.topic || ""}
               onChange={(e) => updateLaunch({ topic: e.target.value })} />
        <p className="field-hint">Подставится в вопрос «Насколько понятна тема…». Можно не заполнять.</p>
      </div>
      <div className="field" id="launchGoalsField" hidden={!l?.source.uses_goals}>
        <label htmlFor="launchGoals">Цели урока</label>
        <textarea id="launchGoals" rows={3} placeholder="По одной на строку, например: рассчитать силу тока" value={l?.goals || ""}
                  onChange={(e) => updateLaunch({ goals: e.target.value })} />
        <p className="field-hint">По каждой цели ученик ответит «Я могу: …» — да, почти или нет. До 5 целей.</p>
      </div>
      <div className="field">
        <span className="field-label">Сколько идёт опрос</span>
        <div className="seg launch-time" id="launchTime" role="radiogroup" aria-label="Время">{MON_TIMES.map((m) => (
          <button key={String(m)} type="button" role="radio" aria-checked={m === l?.minutes} onClick={() => updateLaunch({ minutes: m })}>
            {m ? `${m} мин` : "До закрытия"}</button>
        ))}</div>
      </div>
      <div className="field rewards-only">
        <span className="field-label">Звёзды за опрос</span>
        <div className="seg launch-time" id="launchStars" role="radiogroup" aria-label="Звёзды за опрос">{LAUNCH_STARS.map((n) => (
          <button key={n} type="button" role="radio" aria-checked={n === l?.stars} onClick={() => updateLaunch({ stars: n })}>
            {n ? `${n} ★` : "Без звёзд"}</button>
        ))}</div>
        <p className="field-hint" id="launchStarsHint">{l?.stars
          ? `Каждый, кто ответит на все вопросы, получит ${l.stars} ${starWord(l.stars)}. Только ученики, открывшие опрос из своего кабинета — там точно известно, кто это.`
          : "Опрос пройдёт без начисления звёзд."}</p>
      </div>
      <label className="check launch-code"><input type="checkbox" id="launchCode" checked={Boolean(l?.code)}
                                                  onChange={(e) => updateLaunch({ code: e.target.checked })} />
        <span>Код урока: 4 цифры на экране класса — ответят только те, кто на уроке</span></label>
      <div className="modal-actions">
        <button className="btn btn-ghost" onClick={closeLaunch}>Отмена</button>
        <button className="btn" id="launchBtn" onClick={() => void launchRun()} disabled={Boolean(l?.busy)}>
          <Icon name="play" decorative={false} />Запустить</button>
      </div>
    </Modal>
  );
}

function LibraryModal() {
  const open = useMonitor((s) => s.libraryOpen);
  const library = useMonitor((s) => s.library);
  const mb = useMonitor((s) => s.mb);
  useMonitor((s) => s.mbRev);
  const have = new Set((mb?.form.questions || []).map((q) => q.id));
  return (
    <Modal open={open} onClose={closeLibrary} id="modalLibrary" style={{ maxWidth: 640 }} labelledBy="libraryTitle">
      <div>
        <div className="modal-title" id="libraryTitle">Стандартные вопросы</div>
        <p className="modal-sub">Их текст не меняется — так результаты можно сравнивать между уроками.</p>
      </div>
      <div className="mb-lib" id="libraryList">{(library?.questions || []).map((q) => (
        <div className="mb-lib-row" key={q.id}>
          <span className="mon-std">{q.std}</span>
          <span className="mb-lib-text"><b>{q.text}</b><small className="muted">{`${MON_TYPES[q.type]} · ${q.when} урока`}</small></span>
          <button className={`btn btn-sm ${have.has(q.id) ? "btn-ghost" : ""}`} onClick={() => addLibraryQuestion(q.id)} disabled={have.has(q.id)}>
            {have.has(q.id) ? "Уже в форме" : <><Icon name="plus" className="ic ic-sm" />Добавить</>}</button>
        </div>
      ))}</div>
      <div className="modal-actions">
        <button className="btn" onClick={closeLibrary}>Готово</button>
      </div>
    </Modal>
  );
}

function LivePerson({ p, total }: { p: Participant; total: number }) {
  return (
    <div className={`live-p ${p.finished ? "done" : ""} ${p.duplicate ? "dup" : ""}`}>
      <span className="live-p-name" title={p.name}>{p.name}</span>
      <span className="live-p-meta">{p.class_name}
        {p.verified ? <span className="tag tag-accent" title="Открыл опрос из своего кабинета">из кабинета</span>
          : p.guest ? <span className="tag" title="Нет в списке класса">гость</span> : null}
        {p.duplicate ? <span className="tag tag-star" title="Это имя вошло несколько раз">повтор</span> : null}
        {p.stars ? <span className="tag tag-star" title="Начислено за опрос">{`+${p.stars} ★`}</span> : null}</span>
      <span className="live-p-state" title={p.finished ? "Ответы отправлены" : `Ответил на ${p.answered} из ${total}`}>
        {p.finished ? <Icon name="check" className="ic ic-sm" /> : `${p.answered}/${total}`}</span>
      <button className="icon-btn" title="Убрать из опроса" aria-label={`Убрать ${p.name} из опроса`} onClick={() => removeParticipant(p.id)}>
        <Icon name="close" className="ic ic-sm" /></button>
    </div>
  );
}

function LiveBody({ d, at, school }: { d: LiveRun; at: number; school: number | null }) {
  // Отсчёт — раз в секунду от прихода данных; окно вышло — узнаём у сервера
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const left = liveSecondsLeft(d, at, now);
  useEffect(() => { if (d.open && left === 0) void refreshLive(); }, [d.open, left]);
  const answering = d.joined - d.finished;
  const soon = d.open && left != null && left <= 60;
  return <>
    <div className="live-top">
      <div className="live-head">
        <span className="caps">{d.open ? "Идёт опрос" : "Опрос завершён"}</span>
        <h2 id="liveTitle">{d.title}</h2>
        <span className="muted">{`${monClasses(d)}${d.topic ? ` · «${d.topic}»` : ""}`}</span>
      </div>
      <span className={`live-timer ${d.open ? "" : "ended"}${soon ? " soon" : ""}`} id="liveTimer" role="timer" aria-live="off">{liveTimerText(d, left)}</span>
      <div className="live-acts">
        {!d.stopped && d.seconds_left !== null ? <button className="btn btn-ghost" onClick={() => void extendRun()}><Icon name="plus" className="ic ic-sm" />5 минут</button> : null}
        {d.open ? <button className="btn btn-danger" onClick={() => closeRun(d.id)}><Icon name="stop" className="ic ic-sm" />Завершить</button> : null}
        <button className={`btn ${d.open ? "btn-ghost" : ""}`} onClick={liveToResults}><Icon name="chart" className="ic ic-sm" />Итоги</button>
        <button className="icon-btn boxed" title="Открыть в отдельном окне — для проектора" aria-label="Открыть в отдельном окне"
                onClick={() => window.open(`${window.location.pathname}?live=${d.id}`, "_blank")}><Icon name="maximize" className="ic ic-sm" /></button>
        <button className="icon-btn boxed" title="Свернуть (Esc)" aria-label="Свернуть" onClick={closeLive}><Icon name="close" className="ic ic-sm" /></button>
      </div>
    </div>
    <div className="live-body">
      <section className="live-join" aria-label="Как подключиться">
        <span className="caps">Откройте на телефоне</span>
        <b className="live-url">{monUrlText(d.link?.url)}</b>
        <img className="live-qr" src={monQrUrl(school, 12)} alt={`QR-код ссылки ${monUrlText(d.link?.url)}`} />
        {d.code ? <div className="live-code"><span className="caps">Код урока</span><b className="num">{d.code}</b></div> : null}
      </section>
      <section className="live-people" aria-label="Участники">
        <div className="live-count" id="liveCount"><b className="num">{d.finished}</b>
          <span>{answeredWord(d.finished)}</span>
          {answering ? <span className="muted">{`· ещё отвечают ${answering}`}</span> : null}</div>
        <div className="live-list" id="liveList">{d.participants.length
          ? d.participants.map((p) => <LivePerson key={p.id} p={p} total={d.total_questions} />)
          : <p className="live-empty">Пока никто не вошёл. Ученики появятся здесь, как только откроют ссылку.</p>}</div>
      </section>
    </div>
  </>;
}

function LiveScreen({ school }: { school: number | null }) {
  const live = useMonitor((s) => s.live);
  return createPortal(
    <div className="live" id="liveScreen" role="dialog" aria-modal="true" aria-labelledby="liveTitle" hidden={!live}>
      {live ? live.data ? <LiveBody key={live.data.id} d={live.data} at={live.at} school={school} />
        : <div className="live-loading">Открываем…</div> : null}
    </div>,
    document.body,
  );
}

export function MonitorOverlays({ school }: { school: number | null }) {
  return <>
    <LaunchModal school={school} />
    <LibraryModal />
    <LiveScreen school={school} />
  </>;
}
