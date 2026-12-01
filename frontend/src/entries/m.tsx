/* Вход «/m/<код>» — опрос на уроке для учеников (оболочка static/m.html). */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { MPage } from "../pages/m/MPage";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <MPage />
  </StrictMode>,
);
