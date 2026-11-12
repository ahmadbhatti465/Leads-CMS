import { createDecipheriv, randomBytes } from "node:crypto";
import { Readable } from "node:stream";
import { buffer } from "node:stream/consumers";
import { describe, expect, it } from "vitest";
import { BACKUP_IV_BYTES, BACKUP_MAGIC, BACKUP_TAG_BYTES, backupKey, encryptStream } from "./backup-crypto";

// Mirrors scripts/decrypt-backup.mjs.
function decrypt(file: Buffer, key: Buffer) {
  expect(file.subarray(0, BACKUP_MAGIC.length).equals(BACKUP_MAGIC)).toBe(true);
  const iv = file.subarray(BACKUP_MAGIC.length, BACKUP_MAGIC.length + BACKUP_IV_BYTES);
  const tag = file.subarray(file.length - BACKUP_TAG_BYTES);
  const d = createDecipheriv("aes-256-gcm", key, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(file.subarray(BACKUP_MAGIC.length + BACKUP_IV_BYTES, file.length - BACKUP_TAG_BYTES)), d.final()]);
}

describe("backup encryption", () => {
  const key = randomBytes(32);

  it("round-trips data streamed in many chunks", async () => {
    const plain = randomBytes(200_000);
    const chunks = Array.from({ length: 20 }, (_, i) => plain.subarray(i * 10_000, (i + 1) * 10_000));
    const enc = await buffer(Readable.from(chunks).pipe(encryptStream(key)));
    expect(enc.includes(plain.subarray(0, 64))).toBe(false);
    expect(decrypt(enc, key).equals(plain)).toBe(true);
  });

  it("handles an empty dump and detects tampering", async () => {
    const empty = await buffer(Readable.from([]).pipe(encryptStream(key)));
    expect(decrypt(empty, key).length).toBe(0);

    const enc = await buffer(Readable.from([Buffer.from("SELECT 1;")]).pipe(encryptStream(key)));
    enc[BACKUP_MAGIC.length + BACKUP_IV_BYTES] ^= 1;
    expect(() => decrypt(enc, key)).toThrow();
    expect(() => decrypt(enc, randomBytes(32))).toThrow();
  });

  it("validates the key", () => {
    expect(backupKey("")).toBeNull();
    expect(backupKey(key.toString("base64"))?.equals(key)).toBe(true);
    expect(() => backupKey("c2hvcnQ=")).toThrow(/32 bytes/);
  });
});
