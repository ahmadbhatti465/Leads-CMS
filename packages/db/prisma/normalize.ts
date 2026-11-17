// Stores null in optional fields that documents don't have yet (see src/nulls.ts for why).
// Runs after `prisma db push` (npm run db:push); safe to run any time.
import path from "node:path";
import { config as loadEnv } from "dotenv";

loadEnv({ path: path.resolve(import.meta.dirname, "../../../.env"), quiet: true });

const { NULLABLE_FIELDS, PrismaClient } = await import("../src/index");
const prisma = new PrismaClient();

let fixed = 0;
for (const [model, fields] of Object.entries(NULLABLE_FIELDS)) {
  if (!fields.length) continue;
  const res = (await prisma.$runCommandRaw({
    update: model,
    updates: fields.map((f) => ({ q: { [f]: { $exists: false } }, u: { $set: { [f]: null } }, multi: true })),
  })) as { nModified?: number };
  fixed += res.nModified ?? 0;
}
await prisma.$disconnect();
console.log(`normalize: ${fixed} document field update${fixed === 1 ? "" : "s"}`);
