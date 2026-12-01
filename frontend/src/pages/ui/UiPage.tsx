/* Этап 0: проверка сборки — страница /_ui-next. На этапе 1 её заменит витрина компонентов на React
   (сейчас — static/ui.html). Показывает, что модуль загрузился с подпутём, картинка и запрос к серверу — тоже. */
import { useEffect, useState } from "react";
import { BASE, assetUrl } from "../../shared/api/base";

export function UiPage() {
  const [health, setHealth] = useState("проверяем…");
  useEffect(() => {
    fetch(`${BASE}/healthz`)
      .then((r) => (r.ok ? "сервер отвечает" : `ошибка ${r.status}`))
      .catch(() => "нет связи")
      .then(setHealth);
  }, []);
  const theme = document.documentElement.dataset.theme || "—";
  return (
    <main className="page active">
      <h1 className="page-title">Интерфейс на React</h1>
      <p className="page-sub" id="reactStatus">Сборка работает · тема {theme} · {health}</p>
      <img src={assetUrl("/static/img/avatars/fox.svg")} alt="" width={64} height={64} />
    </main>
  );
}
