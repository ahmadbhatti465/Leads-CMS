#!/usr/bin/env node
// Loads the repo-root .env (if present) into the environment, then runs `node <args...>`.
// Used by apps/web scripts. Unlike `node --env-file`, nothing ends up in execArgv/NODE_OPTIONS,
// which Next.js copies into its build workers (and which rejects --env-file there).
// In Docker there is no .env file — variables come from docker-compose — so this is a no-op.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

const envFile = path.resolve(import.meta.dirname, "../.env");
if (existsSync(envFile)) {
  const before = { ...process.env };
  process.loadEnvFile(envFile);
  // Real environment variables win over .env values.
  Object.assign(process.env, before);
}

const child = spawn(process.execPath, process.argv.slice(2), { stdio: "inherit" });
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
child.on("exit", (code, signal) => (signal ? process.kill(process.pid, signal) : process.exit(code ?? 1)));
