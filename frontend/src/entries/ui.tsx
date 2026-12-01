/* Вход «/_ui» — витрина компонентов (оболочка static/ui.html). */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { UiPage } from "../pages/ui/UiPage";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <UiPage />
  </StrictMode>,
);
