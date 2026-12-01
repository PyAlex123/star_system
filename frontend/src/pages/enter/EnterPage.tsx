/* Вход ученика по логину и паролю с карточки /enter — для детей без Telegram.
   Заменяет static/enter.html (строки 16–114): та же разметка и те же id. После входа токен — в sessionStorage
   stars_token (его читает кабинет /app), переход в кабинет в теме школы. */
import { useEffect, useRef, useState, type FormEvent } from "react";
import { BASE } from "../../shared/api/base";
import { ApiError, requestJson } from "../../shared/api/request";
import { Icon } from "../../shared/ui/Icon";

const WRONG = "Неверный логин или пароль. Они напечатаны на карточке — проверь буквы и цифры.";

export function EnterPage() {
  const [bot, setBot] = useState("");          // имя бота: есть — показываем «Открыть в Telegram»
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const loginRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // Кнопка «Открыть в Telegram» — только если бот подключён
    requestJson<{ bot_username?: string | null }>("/healthz")
      .then((info) => setBot(info.bot_username || ""))
      .catch(() => undefined);
    // QR с карточки (пока бот выключен) открывает /enter?login=… — остаётся ввести пароль
    const fromCard = new URLSearchParams(location.search).get("login");
    if (fromCard) {
      loginRef.current!.value = fromCard;
      passwordRef.current!.focus();
    }
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const login = loginRef.current!.value.trim();
    const password = passwordRef.current!.value;
    setError("");
    if (!password) { setError("Введи пароль с карточки."); return; }
    setBusy(true);
    try {
      const payload = await requestJson<{ token: string; theme?: string }>("/api/auth/student",
        { method: "POST", json: { login, password } }, "Не удалось войти");
      // Кабинет читает сессию отсюда же — отдельного входа ему не нужно
      sessionStorage.setItem("stars_token", payload.token);
      location.href = BASE + "/app" + (payload.theme ? "?theme=" + encodeURIComponent(payload.theme) : "");
    } catch (e) {
      setError(e instanceof ApiError && e.status === 401 ? WRONG : (e as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="auth-col">
      <form className="auth-card student" onSubmit={submit} noValidate>
        <a className="back-link" href={`${BASE}/`}><Icon name="arrow-left" className="ic ic-sm" decorative={false} />Выбор входа</a>
        <span className="stamp"><span><Icon name="star" decorative={false} /></span></span>
        <div>
          <h1 className="auth-title">Привет! Это твои «Звёзды»</h1>
          <p className="auth-lead">Здесь видно, сколько звёзд накоплено и какие призы уже можно забрать.</p>
        </div>

        <a className="btn btn-lg btn-block" id="tgButton" href={bot ? `https://t.me/${encodeURIComponent(bot)}` : "#"} hidden={!bot}>
          <Icon name="send" decorative={false} />Открыть в Telegram
        </a>
        <p className="or-camera" id="tgHint" hidden={!bot}>Или наведи камеру на QR-код с карточки</p>
        <div className="divider" id="tgDivider" hidden={!bot}>или войди по логину</div>

        <div className="field">
          <label htmlFor="login">Логин</label>
          <input type="text" id="login" ref={loginRef} autoComplete="username" autoCapitalize="off"
                 spellCheck={false} placeholder="ivanov.artem" autoFocus required />
        </div>

        <div className="field">
          <label htmlFor="password">Пароль</label>
          <input type="password" id="password" ref={passwordRef} autoComplete="current-password"
                 placeholder="с карточки, например kvant3432" required className={error ? "invalid" : undefined}
                 onInput={() => setError("")} />
          <span className="form-error" id="error" role="alert" hidden={!error}>
            <Icon name="warning" decorative={false} /><span id="errorText">{error}</span>
          </span>
        </div>

        <button className="btn btn-outline btn-lg btn-block" type="submit" id="submitBtn" disabled={busy}>Войти</button>
      </form>

      <p className="auth-help">
        <Icon name="help" decorative={false} />
        <span>Нет карточки со входом? Спроси её у учителя — на ней QR-код, логин и пароль.</span>
      </p>
    </div>
  );
}
