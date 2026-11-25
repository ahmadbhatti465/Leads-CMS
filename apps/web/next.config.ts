import path from "node:path";
import type { NextConfig } from "next";

// One .env at the repo root is shared by the web app and the db scripts.
// The npm scripts load it with scripts/with-env.mjs.
const repoRoot = path.resolve(import.meta.dirname, "../..");

const dev = process.env.NODE_ENV !== "production";
// Everything is served from this origin. Inline scripts stay allowed because Next.js and next-themes
// inject them (nonces would force every page to render per request); dev also needs eval + HMR sockets.
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  `connect-src 'self'${dev ? " ws: wss:" : ""}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const nextConfig: NextConfig = {
  // Every page is per-user and dynamic, so the Cache Components model isn't a fit here.
  cacheComponents: false,
  outputFileTracingRoot: repoRoot,
  transpilePackages: ["@leadflow/db"],
  poweredByHeader: false,
  experimental: {
    // Lead imports are sent in chunks, but a chunk of wide rows can exceed the 1MB default.
    serverActions: { bodySizeLimit: "4mb" },
    // The dev MCP server writes .next/dev/logs on every request; with the monorepo-wide
    // Turbopack root that write triggers a rebuild → browser reload → request → write loop.
    mcpServer: false,
    // On dynamic routes (/leads/[id]) the dev server forks a static-paths worker. Under Node 26
    // on Windows that forked child dies at startup ("AssignProcessToJobObject: (50)") and the page
    // shows "Jest worker encountered 2 child process exceptions". A worker thread doesn't fork.
    workerThreads: dev,
    // Dev streams React debug info over the HMR websocket and hydration waits for it; on this
    // setup it never arrives, so the page never hydrates and no button or input responds.
    reactDebugChannel: false,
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
          { key: "Content-Security-Policy", value: csp },
        ],
      },
    ];
  },
};

export default nextConfig;
