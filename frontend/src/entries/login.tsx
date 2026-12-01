/* Вход «/login» — вход учителя (оболочка static/login.html). */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { LoginPage } from "../pages/login/LoginPage";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <LoginPage />
  </StrictMode>,
);
