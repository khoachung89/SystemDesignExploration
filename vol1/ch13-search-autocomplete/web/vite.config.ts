import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // `npm run dev`: suggestions go to the Go gateway, everything else to the collector.
  server: {
    proxy: {
      "/api/suggest": "http://localhost:8080",
      "/api": "http://localhost:8000",
    },
  },
});
