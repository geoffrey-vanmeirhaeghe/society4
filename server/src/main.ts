// Entry point: connects to PostgreSQL, sets up the tables, serves a health check,
// and closes a batch of contribution entries every hour.
import Fastify from "fastify";
import pg from "pg";
import { buildBatch } from "./batches.js";
import { loadKey } from "./crypto.js";
import { fromPool, migrate } from "./db.js";

const BATCH_EVERY_MS = Number(process.env.S4_BATCH_EVERY_MS ?? 60 * 60 * 1000);

async function main() {
  loadKey(process.env.S4_DATA_KEY); // fail fast if the key is missing
  const db = fromPool(new pg.Pool({ connectionString: process.env.DATABASE_URL }));
  await migrate(db);

  const app = Fastify({ logger: true });
  app.get("/health", async () => ({ ok: true }));

  setInterval(async () => {
    try {
      const batch = await buildBatch(db, new Date());
      if (batch) app.log.info({ batch: batch.id, entries: batch.entryCount, root: batch.root }, "batch closed");
    } catch (err) {
      app.log.error(err, "batching failed");
    }
  }, BATCH_EVERY_MS);

  await app.listen({ host: "0.0.0.0", port: Number(process.env.PORT ?? 3000) });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
