import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// `npm run dev` against nodes started locally on ports 7001..7005:
// /api goes to node-1, /n/node-K goes to node K.
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/api": { target: "http://localhost:7001", rewrite: (p) => p.replace(/^\/api/, "") },
      "^/n/node-\\d+": {
        target: "http://localhost:7001",
        router: (req) => `http://localhost:700${req.url!.match(/^\/n\/node-(\d+)/)![1]}`,
        rewrite: (p) => p.replace(/^\/n\/node-\d+/, ""),
      },
    },
  },
});
