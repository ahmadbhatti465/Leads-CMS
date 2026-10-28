#!/usr/bin/env node
// Cross-platform helper for the Python agents service.
//   node scripts/agents.mjs setup   → create .venv, install deps + local Lighthouse
//   node scripts/agents.mjs dev     → run the service on 127.0.0.1:8000
//   node scripts/agents.mjs test    → run pytest (mocked LLMs, costs nothing)
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

const dir = path.resolve(import.meta.dirname, "../apps/agents");
const win = process.platform === "win32";
const venvPython = path.join(dir, ".venv", win ? "Scripts/python.exe" : "bin/python");
const systemPython = win ? "python" : "python3";

function run(cmd, args, cwd = dir) {
  const res = spawnSync(cmd, args, { cwd, stdio: "inherit", shell: win && cmd === "npm" });
  if (res.status !== 0) process.exit(res.status ?? 1);
}

const task = process.argv[2] ?? "dev";
if (task === "setup") {
  if (!existsSync(venvPython)) run(systemPython, ["-m", "venv", ".venv"]);
  run(venvPython, ["-m", "pip", "install", "--upgrade", "pip"]);
  run(venvPython, ["-m", "pip", "install", "-e", ".[dev]"]);
  run("npm", ["install", "--no-audit", "--no-fund"], path.join(dir, "lighthouse"));
} else {
  if (!existsSync(venvPython)) {
    console.error("Python environment missing. Run: npm run agents:setup");
    process.exit(1);
  }
  run(venvPython, task === "test" ? ["-m", "pytest", "-q"] : ["-m", "app"]);
}
