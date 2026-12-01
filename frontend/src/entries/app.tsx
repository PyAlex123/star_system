/* Кабинет ученика «/app» (оболочка static/app.html). */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { AppPage } from "../pages/app/AppPage";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppPage />
  </StrictMode>,
);
