/* Кабинет ученика /app — разметка страницы (из static/app.html). Экраны: загрузка, нет связи, ошибка входа,
   школа без наград, «вышел», сам кабинет; поверх — шторки, праздник, уведомления. Состояние и действия — store.ts. */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "../../shared/ui/Icon";
import { ToastHost } from "../../shared/ui/Toast";
import { useTheme } from "../../shared/theme/useTheme";
import { HistoryView } from "./parts/History";
import { Mini } from "./parts/Hero";
import { AvatarSheet, Celebrate, IssuedSheet, PollBar, StarsToast } from "./parts/Overlays";
import { PrizesView } from "./parts/Prizes";
import { ProfileView } from "./parts/Profile";
import { RatingView } from "./parts/Rating";
import { closeCabinet, closeSheets, enterHref, start, switchView, syncTelegramColors, useCabinet, type ViewName } from "./store";

const reload = () => window.location.reload();

/** Загрузка: скелетон повторяет форму шапки и карточек, чтобы экран не прыгал (он же — в оболочке static/app.html). */
function Loading({ hidden }: { hidden: boolean }) {
  const card = (
    <div className="sk-card"><span className="sk-photo" /><span className="sk-line" style={{ width: "90%" }} /><span className="sk-line" style={{ width: "60%" }} /></div>
  );
  return (
    <div className="shell" id="screenLoading" aria-busy="true" hidden={hidden}>
      <span className="sr-only">Открываем твой кабинет…</span>
      <div className="skel-hero">
        <div className="row-gap"><span className="sk sk-av" /><span className="col-gap"><span className="sk" style={{ width: 170, height: 22 }} /><span className="sk round" style={{ width: 120, height: 20 }} /></span></div>
        <span className="col-gap"><span className="sk" style={{ width: 84, height: 12 }} /><span className="sk" style={{ width: 150, height: 52 }} /></span>
        <span className="col-gap skel-goal"><span className="sk" style={{ width: 240, height: 16 }} /><span className="sk round" style={{ height: 8 }} /></span>
      </div>
      <div className="pad col-gap">
        <span className="sk-line" style={{ width: 140, height: 14 }} />
        <span className="sk-line" style={{ height: 44, borderRadius: "var(--r12)" }} />
        <div className="cards">{card}{card}{card}{card}</div>
      </div>
    </div>
  );
}

function StateScreens() {
  const phase = useCabinet((s) => s.phase);
  const errorTitle = useCabinet((s) => s.errorTitle);
  const errorText = useCabinet((s) => s.errorText);
  return <>
    <Loading hidden={phase !== "loading"} />

    {/* Нет связи: звёзды не пропали, одна главная кнопка */}
    <div className="state-screen ruled-bg" id="screenNet" hidden={phase !== "net"}>
      <span className="state-ring"><Icon name="wifi-off" className="ic ic-xl" decorative={false} /></span>
      <h2 className="state-title">Нет связи</h2>
      <p className="state-text">Звёзды никуда не делись — они хранятся у учителя. Проверь интернет и попробуй ещё раз.</p>
      <button className="btn btn-lg" onClick={reload}><Icon name="refresh" decorative={false} />Повторить</button>
    </div>

    {/* Не удалось войти */}
    <div className="state-screen" id="screenError" hidden={phase !== "error"}>
      <span className="state-ring"><Icon name="key" className="ic ic-xl" decorative={false} /></span>
      <h2 className="state-title" id="errorTitle">{errorTitle}</h2>
      <p className="state-text" id="errorText">{errorText}</p>
      <button className="btn btn-lg" onClick={reload}>Попробовать снова</button>
      <a className="btn btn-outline btn-lg" id="errorEnterLink" href={phase === "error" ? enterHref() : "#"}>
        <Icon name="key" decorative={false} />Войти по логину и паролю</a>
    </div>

    {/* Школа не участвует в системе наград */}
    <div className="state-screen" id="screenClosed" hidden={phase !== "closed"}>
      <span className="state-ring"><Icon name="school" className="ic ic-xl" decorative={false} /></span>
      <h2 className="state-title">В твоей школе звёзд пока нет</h2>
      <p className="state-text" id="closedText">Система звёзд и призов в твоей школе пока не работает. Если учитель говорит, что звёзды уже есть, — пусть обратится к администратору.</p>
      <button className="btn btn-lg" onClick={closeCabinet}>Закрыть</button>
    </div>

    {/* Вышел из аккаунта */}
    <div className="state-screen" id="screenBye" hidden={phase !== "bye"}>
      <span className="state-ring"><Icon name="logout" className="ic ic-xl" decorative={false} /></span>
      <h2 className="state-title">Ты вышел из кабинета</h2>
      <p className="state-text">Чтобы вернуться — отсканируй QR-код со своей карточки или пришли боту код с неё.</p>
      <button className="btn btn-lg" onClick={closeCabinet}>Закрыть</button>
    </div>
  </>;
}

const TABS: Array<[ViewName, string, string]> = [
  ["prizes", "gift", "Призы"], ["rating", "trophy", "Рейтинг"], ["history", "history", "История"], ["profile", "user", "Профиль"],
];

/** Вкладка с анимацией появления: .tab-in перезапускается при каждом переходе на неё (как reflow у старой страницы). */
function useTabIn(view: ViewName) {
  const before = useRef(view);
  useLayoutEffect(() => {
    if (before.current === view) return;
    before.current = view;
    const el = document.getElementById(`view-${view}`);
    if (!el) return;
    el.classList.remove("tab-in");
    void el.offsetWidth;
    el.classList.add("tab-in");
  }, [view]);
}

function Cabinet() {
  const phase = useCabinet((s) => s.phase);
  const data = useCabinet((s) => s.data);
  const view = useCabinet((s) => s.view);
  const animated = useCabinet((s) => s.animated);
  const isPreview = useCabinet((s) => s.isPreview);
  const [scrolled, setScrolled] = useState(false);
  // Мини-шапка живёт с первого показа кабинета: после выхода остаётся как была (так у старой страницы)
  const shown = useRef(false);
  if (phase === "app") shown.current = true;
  useTabIn(view);

  useEffect(() => {
    if (phase !== "app") return;
    const onScroll = () => setScrolled(window.scrollY > 200);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [phase]);

  const classOf = (name: ViewName) =>
    ["view", name === "history" ? "ruled-bg" : "", view === name ? "active" : "", animated.includes(name) ? "tab-in" : ""]
      .filter(Boolean).join(" ");
  const ribbon = phase === "app" && isPreview;
  return (
    <div id="app" hidden={phase !== "app"}>
      <div className="preview-ribbon" id="previewRibbon" hidden={!ribbon}>
        <Icon name="eye" className="ic ic-sm" decorative={false} />
        <span id="previewText">{ribbon && data ? `Предпросмотр: кабинет ученика «${data.student.name}»` : null}</span>
      </div>

      {/* Мини-шапка: на «Призах» — после прокрутки, на остальных вкладках — всегда */}
      <Mini shown={shown.current && (view !== "prizes" || scrolled)} />

      {/* Идёт опрос у класса: карточка над нижним меню на любой вкладке */}
      <PollBar />

      <main className="shell" id="content">
        <PrizesView className={classOf("prizes")} />
        <RatingView className={classOf("rating")} />
        <HistoryView className={classOf("history")} />
        <ProfileView className={classOf("profile")} />
      </main>

      <nav className="tabbar" aria-label="Разделы">
        <div className="tabbar-in">
          {TABS.map(([name, icon, label]) => (
            <button key={name} className="tab" data-view={name} aria-current={view === name ? "page" : undefined}
                    onClick={() => switchView(name)}>
              <span className="tab-pill"><Icon name={icon} className="ic ic-lg" decorative={false} /></span><span>{label}</span>
            </button>
          ))}
        </div>
      </nav>
    </div>
  );
}

/** Классы и атрибуты на <body>: вкладка (data-view), опрос (has-poll), предпросмотр (has-ribbon). */
function useBodyState() {
  const phase = useCabinet((s) => s.phase);
  const view = useCabinet((s) => s.view);
  const poll = useCabinet((s) => s.poll);
  const isPreview = useCabinet((s) => s.isPreview);
  const started = useRef(false);
  useEffect(() => {
    if (phase === "app") started.current = true;
    if (started.current) document.body.dataset.view = view;
  }, [phase, view]);
  useEffect(() => { document.body.classList.toggle("has-poll", Boolean(poll && !poll.done)); }, [poll]);
  useEffect(() => { if (phase === "app" && isPreview) document.body.classList.add("has-ribbon"); }, [phase, isPreview]);
}

export function AppPage() {
  const theme = useTheme();
  useBodyState();

  useEffect(() => {
    void start(window.location);
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") closeSheets(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  // Тема сменилась — цвета шапки Telegram следом (разметку перерисует useTheme)
  useEffect(() => { syncTelegramColors(); }, [theme]);

  return <>
    <StateScreens />
    <Cabinet />
    {/* Шторка «Выбери аватар» */}
    <AvatarSheet />
    {/* Праздник «Хватает на приз» — свой в каждой теме */}
    <Celebrate />
    {/* Шторка «Приз выдан» */}
    <IssuedSheet />
    <StarsToast />
    <ToastHost duration={2600} />
  </>;
}

