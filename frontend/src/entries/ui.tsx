/* Вход «/_ui-next» (этап 0) — витрина компонентов. */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { UiPage } from "../pages/ui/UiPage";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <UiPage />
  </StrictMode>,
);
