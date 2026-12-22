import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// In dev, /api goes to the FastAPI service and /tsdb to the time-series store.
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/api": "http://localhost:8000",
      "/tsdb": { target: "http://localhost:9300", rewrite: (p) => p.replace(/^\/tsdb/, "") },
    },
  },
});
