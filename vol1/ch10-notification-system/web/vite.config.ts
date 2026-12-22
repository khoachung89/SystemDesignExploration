import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // `npm run dev`: send API calls to the notification API running locally.
  server: { proxy: { "/api": "http://localhost:8080" } },
});
