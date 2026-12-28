// Сборщик фронтенда. Фронтенд — точная копия medbook/client (тот же сайт).
// npm run build → папка dist/client, её отдаёт gateway на http://localhost:4000
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  root: "client",
  plugins: [react()],
  build: { outDir: "../dist/client", emptyOutDir: true },
});
