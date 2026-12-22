import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: { proxy: { "/api": "http://localhost:8080", "/psp": { target: "http://localhost:9000", rewrite: (p) => p.replace(/^\/psp/, "") } } },
});
