import { createCipheriv, randomBytes } from "node:crypto";
import { Transform } from "node:stream";

/**
 * Optional backup encryption (AES-256-GCM, key = BACKUP_ENCRYPTION_KEY, 32 bytes base64).
 * File layout: "LFBK1" | 12-byte IV | ciphertext (the .archive.gz) | 16-byte auth tag.
 * Decrypt with: node scripts/decrypt-backup.mjs <file.archive.gz.enc>
 */
export const BACKUP_MAGIC = Buffer.from("LFBK1");
export const BACKUP_IV_BYTES = 12;
export const BACKUP_TAG_BYTES = 16;

export function backupKey(raw = process.env.BACKUP_ENCRYPTION_KEY): Buffer | null {
  if (!raw) return null;
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) throw new Error("BACKUP_ENCRYPTION_KEY must be 32 bytes encoded as base64.");
  return key;
}

/** A stream that encrypts everything piped through it into the layout above. */
export function encryptStream(key: Buffer): Transform {
  const iv = randomBytes(BACKUP_IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  let headerSent = false;
  const header = (t: Transform) => {
    if (!headerSent) t.push(Buffer.concat([BACKUP_MAGIC, iv]));
    headerSent = true;
  };
  return new Transform({
    transform(chunk: Buffer, _enc, done) {
      header(this);
      done(null, cipher.update(chunk));
    },
    flush(done) {
      header(this);
      this.push(cipher.final());
      this.push(cipher.getAuthTag());
      done();
    },
  });
}
