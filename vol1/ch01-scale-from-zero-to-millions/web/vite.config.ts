import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  build: {
    // Hashed file names (index-3f9a1c.js) let the CDN cache assets "forever":
    // a new build produces new names, so there is never a stale file.
    assetsDir: "assets",
  },
});
