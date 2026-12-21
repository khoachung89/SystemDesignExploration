import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Produces .next/standalone: a minimal server.js plus only the node_modules
  // it needs, which keeps the Docker image small.
  output: "standalone",
};

export default nextConfig;
