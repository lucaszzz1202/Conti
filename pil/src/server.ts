import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createPool } from "./db/pool.js";
import { PostgresPilRepository } from "./repositories/postgres-pil-repository.js";
import { HttpFeedSource } from "./services/feed-source.js";

const config = loadConfig();
const pool = createPool(config.DATABASE_URL);
const repository = new PostgresPilRepository(pool);
const feedSource = new HttpFeedSource({
  timeoutMs: config.FEED_FETCH_TIMEOUT_MS,
  allowProxyFakeIps: config.FEED_ALLOW_PROXY_FAKE_IPS,
});
const app = buildApp({ repository, feedSource, logger: true });

const shutdown = async (signal: string): Promise<void> => {
  app.log.info({ signal }, "Shutting down");
  await app.close();
  await pool.end();
  process.exit(0);
};

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

await app.listen({ port: config.PORT, host: config.HOST });
