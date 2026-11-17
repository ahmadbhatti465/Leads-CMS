#!/usr/bin/env node
// Decrypts a LeadFlow backup made with BACKUP_ENCRYPTION_KEY back into a plain .archive.gz.
//   node scripts/decrypt-backup.mjs backups/leadflow-2026-11-12-03-00.archive.gz.enc [out.archive.gz]
// The key is read from BACKUP_ENCRYPTION_KEY (environment, or the repo-root .env).
// Layout (see apps/web/src/lib/backup-crypto.ts): "LFBK1" | 12-byte IV | ciphertext | 16-byte GCM tag.
import { createDecipheriv } from "node:crypto";
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { open, rm, stat } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";

const MAGIC = Buffer.from("LFBK1");
const IV_BYTES = 12;
const TAG_BYTES = 16;

const [input, outArg] = process.argv.slice(2);
if (!input) {
  console.error("Usage: node scripts/decrypt-backup.mjs <backup.archive.gz.enc> [out.archive.gz]");
  process.exit(1);
}

const envFile = path.resolve(import.meta.dirname, "../.env");
if (!process.env.BACKUP_ENCRYPTION_KEY && existsSync(envFile)) process.loadEnvFile(envFile);
const key = Buffer.from(process.env.BACKUP_ENCRYPTION_KEY ?? "", "base64");
if (key.length !== 32) {
  console.error("Set BACKUP_ENCRYPTION_KEY (the 32-byte base64 key the backup was made with).");
  process.exit(1);
}

if (!existsSync(input)) {
  console.error(`No such file: ${input}`);
  process.exit(1);
}
const output = outArg ?? input.replace(/\.enc$/, "") + (input.endsWith(".enc") ? "" : ".dec");
const { size } = await stat(input);
const headerBytes = MAGIC.length + IV_BYTES;
if (size < headerBytes + TAG_BYTES) {
  console.error("That file is too small to be an encrypted LeadFlow backup.");
  process.exit(1);
}

// Read the header and the tag (at the end) first, then stream everything in between.
const fh = await open(input, "r");
const header = Buffer.alloc(headerBytes);
const tag = Buffer.alloc(TAG_BYTES);
await fh.read(header, 0, headerBytes, 0);
await fh.read(tag, 0, TAG_BYTES, size - TAG_BYTES);
await fh.close();
if (!header.subarray(0, MAGIC.length).equals(MAGIC)) {
  console.error("Not an encrypted LeadFlow backup (missing LFBK1 header).");
  process.exit(1);
}

const decipher = createDecipheriv("aes-256-gcm", key, header.subarray(MAGIC.length));
decipher.setAuthTag(tag);
try {
  await pipeline(createReadStream(input, { start: headerBytes, end: size - TAG_BYTES - 1 }), decipher, createWriteStream(output, { mode: 0o600 }));
} catch {
  await rm(output, { force: true });
  console.error("Decryption failed: wrong key, or the file is damaged or was modified.");
  process.exit(1);
}
console.log(`Decrypted → ${output}`);
console.log("Restore it as described in README → Backups (mongorestore --archive --gzip --drop).");
