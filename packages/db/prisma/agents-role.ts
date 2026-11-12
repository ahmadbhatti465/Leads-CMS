/**
 * Creates (or updates) a restricted Postgres login for the AI service.
 *
 * The AI service opens untrusted websites in headless Chrome, so it should not hold the database owner's
 * password. It only needs to read interactions and write their embeddings (RAG), plus its own LangGraph
 * checkpoint tables. This role gets exactly that:
 *   - SELECT on the Interaction columns it reads, UPDATE on Interaction.embedding;
 *   - ownership of the "langgraph" schema (checkpoint tables).
 * Nothing else: no leads' contact details, settings, API keys, users.
 *
 * Runs at web container start (after `prisma migrate deploy`). Needs AGENTS_DB_PASSWORD; without it
 * (e.g. local dev, where the AI service uses DATABASE_URL), it does nothing.
 *   npm run db:agents-role
 */
import path from "node:path";
import { config as loadEnv } from "dotenv";
import pg from "pg";

loadEnv({ path: path.resolve(import.meta.dirname, "../../../.env"), quiet: true });

const role = process.env.AGENTS_DB_USER || "leadflow_agents";
const password = process.env.AGENTS_DB_PASSWORD;
const url = process.env.DATABASE_URL;
const CHECKPOINT_SCHEMA = "langgraph";
// Columns apps/agents/app/embeddings.py reads.
const READ_COLUMNS = ["id", "leadId", "type", "direction", "platform", "subject", "body", "outcome", "occurredAt", "embedding"];

async function main() {
  if (!password) {
    console.log("[agents-role] AGENTS_DB_PASSWORD not set — skipping (the AI service uses DATABASE_URL).");
    return;
  }
  if (password.length < 16) throw new Error("AGENTS_DB_PASSWORD must be at least 16 characters.");
  // docker-compose puts it into the AI service's DATABASE_URL unescaped.
  if (!/^[A-Za-z0-9._~-]+$/.test(password)) throw new Error("AGENTS_DB_PASSWORD may only use letters, digits and . _ ~ - (it goes into a URL). Use hex.");
  if (!url) throw new Error("DATABASE_URL is not set");

  const client = new pg.Client({ connectionString: url.split("?")[0] });
  await client.connect();
  try {
    const r = client.escapeIdentifier(role);
    const exists = (await client.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [role])).rowCount;
    await client.query(`${exists ? "ALTER" : "CREATE"} ROLE ${r} WITH LOGIN PASSWORD ${client.escapeLiteral(password)} NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT`);

    const db = (await client.query<{ db: string }>("SELECT current_database() AS db")).rows[0].db;
    await client.query(`GRANT CONNECT ON DATABASE ${client.escapeIdentifier(db)} TO ${r}`);
    await client.query(`GRANT USAGE ON SCHEMA public TO ${r}`);
    // Start from nothing on app tables, then grant only what embeddings need.
    await client.query(`REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ${r}`);
    const cols = READ_COLUMNS.map((c) => client.escapeIdentifier(c)).join(", ");
    await client.query(`GRANT SELECT (${cols}), UPDATE ("embedding") ON "Interaction" TO ${r}`);

    // LangGraph checkpoints: the role owns its schema and the tables already in it.
    const s = client.escapeIdentifier(CHECKPOINT_SCHEMA);
    await client.query(`CREATE SCHEMA IF NOT EXISTS ${s}`);
    await client.query(`ALTER SCHEMA ${s} OWNER TO ${r}`);
    const tables = await client.query<{ name: string }>("SELECT tablename AS name FROM pg_tables WHERE schemaname = $1", [CHECKPOINT_SCHEMA]);
    for (const t of tables.rows) await client.query(`ALTER TABLE ${s}.${client.escapeIdentifier(t.name)} OWNER TO ${r}`);

    console.log(`[agents-role] ${exists ? "Updated" : "Created"} role ${role} (Interaction read + embedding write, owns schema ${CHECKPOINT_SCHEMA}).`);
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error("[agents-role]", err instanceof Error ? err.message : err);
  process.exit(1);
});
