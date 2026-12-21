import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    // `npm run dev`: send API calls to a router running locally.
    proxy: { "/api": "http://localhost:8080" },
  },
});
