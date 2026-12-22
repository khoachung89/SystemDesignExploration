import type { NextConfig } from "next";

// In Docker and Kubernetes, nginx sends /api to the reservation service, so the
// web app never proxies anything. For `npm run dev` on a laptop, set
// API_DEV_URL=http://localhost:8080 and Next.js forwards /api itself.
const devApi = process.env.API_DEV_URL;

const nextConfig: NextConfig = {
  output: "standalone",
  async rewrites() {
    return devApi ? [{ source: "/api/:path*", destination: `${devApi}/api/:path*` }] : [];
  },
};

export default nextConfig;
