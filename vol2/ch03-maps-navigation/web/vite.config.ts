import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// In development the services run on their own ports; in Docker nginx does this routing.
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/api": "http://localhost:8000",
      "/v1/locations": "http://localhost:8000",
      "/v1": "http://localhost:8080",
      "/tiles": "http://localhost:8081",
      "/traffic": "http://localhost:8081",
    },
  },
});
