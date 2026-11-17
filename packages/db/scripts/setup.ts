/** Creates the MongoDB indexes LeadFlow needs. Run with `npm run db:setup`; safe to re-run. */
import { closeDb, ensureIndexes } from "../src/index";

try {
  await ensureIndexes();
  console.log("db:setup: indexes are in place");
} finally {
  await closeDb();
}
