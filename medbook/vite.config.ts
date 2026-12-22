// Vite — сборщик фронтенда.
// npm run dev  → запускает сервер разработки на http://localhost:5173 (страницы обновляются при правке кода),
//                а запросы /api, /uploads, /oauth, /mail и /ext пересылает на бэкенд (порт 3000).
// npm run build → собирает фронтенд в обычные файлы (HTML + JS + CSS) в папку dist/client.
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  root: "client",
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/api": { target: "http://localhost:3000", ws: true }, // ws: true — пропускать и WebSocket (/api/ws)
      "/uploads": "http://localhost:3000", "/oauth": "http://localhost:3000",
      "/mail": "http://localhost:3000", "/ext": "http://localhost:3000",
    },
  },
  build: { outDir: "../dist/client", emptyOutDir: true },
});
