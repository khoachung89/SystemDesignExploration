import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Dev server: /api → app on :8000, /storage → object store (uploads),
// /cdn → object store's public bucket (in Docker, nginx caches this path).
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/api": "http://localhost:8000",
      "/storage": { target: "http://localhost:9000", rewrite: (p) => p.replace(/^\/storage/, "") },
      "/cdn": { target: "http://localhost:9000", rewrite: (p) => p.replace(/^\/cdn/, "/b/processed") },
    },
  },
});
