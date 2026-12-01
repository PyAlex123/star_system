/* Сборка интерфейса «Звёзд» (React). Результат — static/dist, страницы отдаёт сервер (backend/main.py::render_page):
   он вставляет теги входа из manifest.json (backend/assets.py::bundle_tags), тему, подпуть {{BASE}} и иконки.

   base "./" — подпуть сайта (URL_PREFIX: "", "/stars", "/star_system") при сборке неизвестен, а относительные
   адреса кусков разрешаются от адреса самого модуля. Каталог static/ Vite не трогает (publicDir: false):
   стили остаются обычными файлами static/css и подключаются в оболочке страницы. */
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const ENTRIES = ["ui", "login", "enter", "m", "app"];   // дальше по этапам: teacher

export default defineConfig(({ mode }) => ({
  root: import.meta.dirname,
  base: "./",
  publicDir: false,
  plugins: [react()],
  build: {
    outDir: "../static/dist",
    emptyOutDir: true,
    manifest: true,
    target: "es2020",
    modulePreload: { polyfill: false },
    assetsInlineLimit: 0,
    sourcemap: mode === "development",
    minify: mode !== "development",
    rolldownOptions: {
      input: Object.fromEntries(ENTRIES.map((name) => [name, `src/entries/${name}.tsx`])),
    },
  },
}));
