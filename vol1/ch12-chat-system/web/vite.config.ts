import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // `npm run dev`: send API and WebSocket calls to a chat server running locally.
  server: { proxy: { "/api": "http://localhost:8080", "/ws": { target: "ws://localhost:8080", ws: true, rewrite: (p) => p.replace(/^\/ws\/[^?]*/, "/ws") } } },
});
