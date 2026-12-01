/* Вход «/enter» — вход ученика по логину и паролю (оболочка static/enter.html). */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { EnterPage } from "../pages/enter/EnterPage";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <EnterPage />
  </StrictMode>,
);
