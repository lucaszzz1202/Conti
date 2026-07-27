import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createPool } from "./db/pool.js";
import { PostgresPilRepository } from "./repositories/postgres-pil-repository.js";
import { PostgresActivityContextStore } from "./repositories/activity-context-store.js";
import { PostgresContextUsageStore } from "./repositories/context-usage-store.js";
import { PostgresControlPlaneStore } from "./repositories/control-plane-store.js";
import { OpenAiCompatibleGateway } from "./services/ai-gateway.js";
import { AgentHookService } from "./services/agent-hook-service.js";
import { AgentContextService } from "./services/agent-context-service.js";
import { DailyBriefService } from "./services/brief-service.js";
import { HttpFeedSource } from "./services/feed-source.js";
import { HybridRelevanceService } from "./services/relevance-engine.js";
import { ActivityContextService } from "./services/activity-context-service.js";
import { TaskContextService } from "./services/task-context-service.js";
import { ControlPlaneService } from "./services/control-plane-service.js";
import { PostgresDeliveryStore } from "./delivery/delivery-store.js";
import {
  BriefDeliveryService,
  SmtpEmailSender,
} from "./services/brief-delivery-service.js";

const config = loadConfig();
const pool = createPool(config.DATABASE_URL);
const repository = new PostgresPilRepository(pool);
const deliveryStore = new PostgresDeliveryStore(pool);
const feedSource = new HttpFeedSource({
  timeoutMs: config.FEED_FETCH_TIMEOUT_MS,
  allowProxyFakeIps: config.FEED_ALLOW_PROXY_FAKE_IPS,
});
const gateway =
  config.AI_GATEWAY_BASE_URL && config.AI_GATEWAY_API_KEY
    ? new OpenAiCompatibleGateway({
        baseUrl: config.AI_GATEWAY_BASE_URL,
        apiKey: config.AI_GATEWAY_API_KEY,
        embeddingModel: config.EMBEDDING_MODEL,
        embeddingDimensions: config.EMBEDDING_DIMENSIONS,
        judgeModel: config.JUDGE_MODEL,
        timeoutMs: config.AI_GATEWAY_TIMEOUT_MS,
      })
    : undefined;
const relevanceService = gateway
  ? new HybridRelevanceService({
      repository,
      embeddingProvider: gateway,
      judge: gateway,
      judgeModel: gateway.judgementModel,
      candidateLimit: config.RETRIEVAL_CANDIDATE_LIMIT,
    })
  : undefined;
const activityContextService = gateway
  ? new ActivityContextService({
      store: new PostgresActivityContextStore(pool),
      repository,
      embeddingProvider: gateway,
      maxEmbeddingsPerRun: config.ACTIVITY_MAX_EMBEDDINGS_PER_RUN,
      maxObservationsConsidered:
        config.ACTIVITY_MAX_OBSERVATIONS_CONSIDERED,
    })
  : undefined;
const briefService = gateway
  ? new DailyBriefService({
      repository,
      writer: gateway,
      generationModel: gateway.judgementModel,
      lookbackHours: config.BRIEF_LOOKBACK_HOURS,
    })
  : undefined;
const agentHookService = new AgentHookService(repository);
const emailSender =
  config.SMTP_HOST && config.SMTP_FROM
    ? new SmtpEmailSender({
        host: config.SMTP_HOST,
        port: config.SMTP_PORT,
        secure: config.SMTP_SECURE,
        ...(config.SMTP_USER && config.SMTP_PASSWORD
          ? { user: config.SMTP_USER, password: config.SMTP_PASSWORD }
          : {}),
        from: config.SMTP_FROM,
      })
    : undefined;
const briefDeliveryService = new BriefDeliveryService(
  deliveryStore,
  emailSender,
);
const agentContextService =
  relevanceService && briefService
    ? new AgentContextService({
        repository,
        relevanceService,
        briefService,
      })
    : undefined;
const taskContextService = relevanceService
  ? new TaskContextService({
      repository,
      relevanceService,
      usageStore: new PostgresContextUsageStore(pool),
    })
  : undefined;
const controlPlaneService =
  config.PIL_CONTROL_USER_ID && activityContextService
    ? new ControlPlaneService({
        repository,
        store: new PostgresControlPlaneStore(pool),
        activityContextService,
      })
    : undefined;
const app = buildApp({
  repository,
  feedSource,
  ...(relevanceService ? { relevanceService } : {}),
  ...(briefService ? { briefService } : {}),
  ...(agentContextService ? { agentContextService } : {}),
  ...(activityContextService ? { activityContextService } : {}),
  ...(taskContextService ? { taskContextService } : {}),
  ...(controlPlaneService && config.PIL_CONTROL_USER_ID
    ? {
        controlPlaneService,
        controlUserId: config.PIL_CONTROL_USER_ID,
      }
    : {}),
  ...(config.AGENT_ADAPTER_TOKEN
    ? { agentAdapterToken: config.AGENT_ADAPTER_TOKEN }
    : {}),
  agentHookService,
  briefDeliveryService,
  logger: true,
});

const shutdown = async (signal: string): Promise<void> => {
  app.log.info({ signal }, "Shutting down");
  await app.close();
  await pool.end();
  process.exit(0);
};

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

await app.listen({ port: config.PORT, host: config.HOST });
