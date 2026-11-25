/**
 * Sets a new password for an account when you are locked out:
 *   npm run db:reset-password -- you@example.com "new password"
 * Signs out every existing session of that account (bumps sessionVersion).
 */
import bcrypt from "bcryptjs";
import { closeDb, col } from "../src/index";

const [email, password] = process.argv.slice(2);
if (!email || !password) {
  console.error('Usage: npm run db:reset-password -- <email> "<new password>"');
  process.exit(1);
}
if (password.length < 10) {
  console.error("Use at least 10 characters.");
  process.exit(1);
}

try {
  const passwordHash = await bcrypt.hash(password, 12);
  const res = await col
    .users()
    .updateOne({ email: email.toLowerCase() }, { $set: { passwordHash, updatedAt: new Date() }, $inc: { sessionVersion: 1 } });
  if (!res.matchedCount) {
    console.error(`No account with email ${email}`);
    process.exitCode = 1;
  } else {
    console.log(`Password updated for ${email}. Sign in again.`);
  }
} finally {
  await closeDb();
}
