import "dotenv/config";
import { z } from "zod";

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
  HOST: z.string().default("127.0.0.1"),
  DATABASE_URL: z
    .string()
    .default("postgres://pil:pil@localhost:5433/pil"),
  LOG_LEVEL: z.string().default("info"),
  FEED_FETCH_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1_000)
    .max(60_000)
    .default(10_000),
  FEED_ALLOW_PROXY_FAKE_IPS: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  AI_GATEWAY_BASE_URL: z.url().optional(),
  AI_GATEWAY_API_KEY: z.string().min(1).optional(),
  EMBEDDING_MODEL: z.string().min(1).default("text-embedding-v4"),
  EMBEDDING_DIMENSIONS: z.coerce.number().int().positive().default(1024),
  JUDGE_MODEL: z.string().min(1).default("gpt-5.4-mini"),
  AI_GATEWAY_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1_000)
    .max(180_000)
    .default(90_000),
  RETRIEVAL_CANDIDATE_LIMIT: z.coerce
    .number()
    .int()
    .min(1)
    .max(50)
    .default(12),
  ACTIVITY_MAX_EMBEDDINGS_PER_RUN: z.coerce
    .number()
    .int()
    .min(1)
    .max(100)
    .default(20),
  ACTIVITY_MAX_OBSERVATIONS_CONSIDERED: z.coerce
    .number()
    .int()
    .min(20)
    .max(2_000)
    .default(200),
  BRIEF_LOOKBACK_HOURS: z.coerce
    .number()
    .int()
    .min(1)
    .max(168)
    .default(72),
  AGENT_ADAPTER_TOKEN: z.string().min(32).optional(),
  PIL_CONTROL_USER_ID: z.string().uuid().optional(),
  SMTP_HOST: z.string().min(1).optional(),
  SMTP_PORT: z.coerce.number().int().min(1).max(65_535).default(587),
  SMTP_SECURE: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  SMTP_USER: z.string().min(1).optional(),
  SMTP_PASSWORD: z.string().min(1).optional(),
  SMTP_FROM: z.string().min(3).max(320).optional(),
}).superRefine((value, context) => {
  if (
    (value.AI_GATEWAY_BASE_URL && !value.AI_GATEWAY_API_KEY) ||
    (!value.AI_GATEWAY_BASE_URL && value.AI_GATEWAY_API_KEY)
  ) {
    context.addIssue({
      code: "custom",
      message:
        "AI_GATEWAY_BASE_URL and AI_GATEWAY_API_KEY must be configured together",
    });
  }
  if (value.EMBEDDING_DIMENSIONS !== 1024) {
    context.addIssue({
      code: "custom",
      path: ["EMBEDDING_DIMENSIONS"],
      message: "Current pgvector schema requires 1024 dimensions",
    });
  }
  if (
    (value.SMTP_HOST && !value.SMTP_FROM) ||
    (!value.SMTP_HOST && value.SMTP_FROM)
  ) {
    context.addIssue({
      code: "custom",
      message: "SMTP_HOST and SMTP_FROM must be configured together",
    });
  }
  if (
    (value.SMTP_USER && !value.SMTP_PASSWORD) ||
    (!value.SMTP_USER && value.SMTP_PASSWORD)
  ) {
    context.addIssue({
      code: "custom",
      message: "SMTP_USER and SMTP_PASSWORD must be configured together",
    });
  }
});

export type AppConfig = z.infer<typeof envSchema>;

export function loadConfig(
  env: NodeJS.ProcessEnv = process.env,
): AppConfig {
  return envSchema.parse(env);
}
