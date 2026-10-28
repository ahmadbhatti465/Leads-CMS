import path from "node:path";
import type { NextConfig } from "next";

// One .env at the repo root is shared by web, worker, Prisma and agents.
// The npm scripts load it with dotenv-cli; in Docker the variables come from docker-compose.
const repoRoot = path.resolve(import.meta.dirname, "../..");

const nextConfig: NextConfig = {
  // Every page is per-user and dynamic, so the Cache Components model isn't a fit here.
  cacheComponents: false,
  outputFileTracingRoot: repoRoot,
  transpilePackages: ["@leadflow/db"],
  serverExternalPackages: ["bullmq", "ioredis", "web-push", "@react-pdf/renderer"],
  poweredByHeader: false,
  experimental: {
    // Lead imports are sent in chunks, but a chunk of wide rows can exceed the 1MB default.
    serverActions: { bodySizeLimit: "4mb" },
    // The dev MCP server writes .next/dev/logs on every request; with the monorepo-wide
    // Turbopack root that write triggers a rebuild → browser reload → request → write loop.
    mcpServer: false,
  },
  turbopack: {
    root: repoRoot,
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
};

export default nextConfig;
