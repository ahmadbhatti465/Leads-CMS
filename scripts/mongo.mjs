#!/usr/bin/env node
// Starts a user-owned MongoDB replica set (rs0) on 127.0.0.1:27018 with its data in .mongo-data/,
// for machines where the MongoDB Windows service can't be switched to a replica set without admin
// rights (Prisma needs a replica set for transactions). Does nothing if it is already running.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const port = Number(process.env.MONGO_PORT ?? 27018);
const dataDir = path.join(root, ".mongo-data");

function findMongod() {
  if (process.env.MONGOD_PATH) return process.env.MONGOD_PATH;
  if (process.platform !== "win32") return "mongod";
  const base = "C:\\Program Files\\MongoDB\\Server";
  const versions = existsSync(base) ? readdirSync(base).sort((a, b) => parseFloat(b) - parseFloat(a)) : [];
  for (const v of versions) {
    const exe = path.join(base, v, "bin", "mongod.exe");
    if (existsSync(exe)) return exe;
  }
  throw new Error("mongod.exe not found; set MONGOD_PATH");
}

const listening = () =>
  new Promise((resolve) => {
    const s = net.connect(port, "127.0.0.1");
    s.once("connect", () => (s.destroy(), resolve(true)));
    s.once("error", () => resolve(false));
  });

if (!(await listening())) {
  mkdirSync(dataDir, { recursive: true });
  const child = spawn(
    findMongod(),
    ["--replSet", "rs0", "--port", String(port), "--bind_ip", "127.0.0.1", "--dbpath", dataDir,
      "--logpath", path.join(dataDir, "mongod.log"), "--logappend"],
    { detached: true, stdio: "ignore", windowsHide: true },
  );
  child.unref();
  for (let i = 0; i < 60 && !(await listening()); i++) await new Promise((r) => setTimeout(r, 500));
  if (!(await listening())) throw new Error(`mongod did not start; see ${path.join(dataDir, "mongod.log")}`);
  console.log(`mongo: started on 127.0.0.1:${port} (data in .mongo-data)`);
} else {
  console.log(`mongo: already running on 127.0.0.1:${port}`);
}

// Initiate the replica set once. Prisma's raw commands work on a direct connection before the set exists.
// @prisma/client is a dependency of packages/db, so resolve it from there.
const { PrismaClient } = createRequire(path.join(root, "packages/db/package.json"))("@prisma/client");
const admin = new PrismaClient({ datasourceUrl: `mongodb://127.0.0.1:${port}/admin?directConnection=true` });
try {
  await admin.$runCommandRaw({ replSetGetStatus: 1 });
} catch (err) {
  if (!/NotYetInitialized|no replset config/i.test(String(err))) throw err;
  await admin.$runCommandRaw({ replSetInitiate: { _id: "rs0", members: [{ _id: 0, host: `127.0.0.1:${port}` }] } });
  console.log("mongo: replica set rs0 initiated");
} finally {
  await admin.$disconnect();
}
