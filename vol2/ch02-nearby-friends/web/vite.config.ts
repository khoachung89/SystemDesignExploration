import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Dev server: /api → API on :8000, /ws → a gateway on :8080.
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/api": "http://localhost:8000",
      "/ws": { target: "ws://localhost:8080", ws: true },
    },
  },
});
