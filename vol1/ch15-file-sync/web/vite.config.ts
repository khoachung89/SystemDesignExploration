import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Dev server: /api → API on :8080, /blocks → block store on :9100.
// In Docker the same two paths are routed by nginx.
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/api": "http://localhost:8080",
      "/blocks": "http://localhost:9100",
    },
  },
});
