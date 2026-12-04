/* Вход в панель учителя /login. Заменяет static/login.html (строки 16–151): та же форма и те же id.
   Кнопка «Панель» в Telegram-боте открывает /login?tg=1 — страница входит сама по подписи Telegram;
   не вышло или открыли не в Telegram — обычная форма с логином и паролем. */
import { useEffect, useRef, useState, type FormEvent } from "react";
import { BASE } from "../../shared/api/base";
import { requestJson } from "../../shared/api/request";
import { loadTelegram, webApp } from "../../shared/telegram/webapp";
import { Icon } from "../../shared/ui/Icon";
import { nextPage } from "./logic";

const viaTelegram = () => new URLSearchParams(location.search).has("tg");

export function LoginPage() {
  const [waiting, setWaiting] = useState(viaTelegram);   // «Входим через Telegram…»
  const [inTelegram, setInTelegram] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const loginRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!viaTelegram()) return;
    let alive = true;
    (async () => {
      const loaded = await loadTelegram();
      const tg = loaded ? webApp() : null;
      if (!alive) return;
      if (!tg || !tg.initData) { setWaiting(false); return; }      // открыли не в Telegram
      try { tg.ready?.(); tg.expand?.(); } catch { /* старый Telegram */ }
      setInTelegram(true);                                          // «Выбор входа» в Telegram не нужен
      try {
        await requestJson("/api/auth/teacher/twa", { method: "POST", json: { init_data: tg.initData } },
                          "Не удалось войти через Telegram");
        // Сессия истечёт — панель вернёт сюда же, и вход снова будет без пароля
        try { sessionStorage.setItem("zv_tg", "1"); } catch { /* приватный режим */ }
        location.replace(nextPage(location.search, BASE));
      } catch (e) {
        if (!alive) return;
        setWaiting(false);
        setError((e as Error).message);
      }
    })();
    return () => { alive = false; };
  }, []);

  // Вход через Telegram не состоялся — форма снова доступна, курсор в «Логин» (как autofocus в login.html)
  const wasWaiting = useRef(waiting);
  useEffect(() => {
    if (wasWaiting.current && !waiting && !inTelegram) loginRef.current?.focus();
    wasWaiting.current = waiting;
  }, [waiting, inTelegram]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const login = loginRef.current!.value.trim();
    const password = passwordRef.current!.value;
    setError("");
    if (!login || !password) { setError("Введите логин и пароль"); return; }
    setBusy(true);
    try {
      await requestJson("/api/auth/teacher", { method: "POST", json: { login, password } }, "Не удалось войти");
      location.href = nextPage(location.search, BASE);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  const eyeLabel = showPassword ? "Скрыть пароль" : "Показать пароль";
  return (
    <form className="auth-card auth-col" data-day="" onSubmit={submit} noValidate>
      <a className="back-link" href={`${BASE}/`} hidden={inTelegram}>
        <Icon name="arrow-left" className="ic ic-sm" decorative={false} />Выбор входа</a>

      <div className="auth-head">
        <span className="stamp"><span><Icon name="star" decorative={false} /></span></span>
        <div>
          <div className="auth-title">Вход для сотрудников</div>
          <div className="auth-sub">Учителя, завучи, директора и администратор</div>
        </div>
      </div>

      <p className="auth-help tg-wait" id="tgWait" role="status" hidden={!waiting}>
        <Icon name="send" decorative={false} /><span>Входим через Telegram…</span></p>

      <div className="field">
        <label htmlFor="login">Логин</label>
        <input type="text" id="login" ref={loginRef} className="input-mono" autoComplete="username" autoCapitalize="none"
               spellCheck={false} autoFocus required disabled={waiting} />
      </div>

      <div className="field">
        <label htmlFor="password">Пароль</label>
        <span className="with-eye">
          <input type={showPassword ? "text" : "password"} id="password" ref={passwordRef} autoComplete="current-password"
                 required disabled={waiting} />
          <button type="button" className="icon-btn" id="eyeBtn" onClick={() => setShowPassword((v) => !v)}
                  aria-label={eyeLabel} title={eyeLabel}><Icon name={showPassword ? "eye-off" : "eye"} decorative={false} /></button>
        </span>
      </div>

      <div className="form-error" id="error" role="alert" hidden={!error}>
        <Icon name="warning" decorative={false} /><span id="errorText">{error}</span>
      </div>

      <button className="btn btn-block" type="submit" id="submitBtn" disabled={busy || waiting}>Войти</button>
    </form>
  );
}
