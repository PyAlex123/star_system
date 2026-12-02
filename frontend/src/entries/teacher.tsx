/* Панель учителя на React — временный адрес «/teacher-next» (оболочка static/teacher-next.html). */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "../pages/teacher/data/api";
import { TeacherApp } from "../pages/teacher/TeacherApp";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <TeacherApp />
    </QueryClientProvider>
  </StrictMode>,
);
