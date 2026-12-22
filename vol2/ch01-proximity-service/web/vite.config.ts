import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Dev server: /api → place service on :8000, /v1 → location service on :8080.
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/api": "http://localhost:8000",
      "/v1": "http://localhost:8080",
    },
  },
});
