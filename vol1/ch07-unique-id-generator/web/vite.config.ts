import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// `npm run dev` against one idgen replica running locally on port 8080.
export default defineConfig({
  plugins: [react()],
  server: { proxy: { "/api": "http://localhost:8080" } },
});
