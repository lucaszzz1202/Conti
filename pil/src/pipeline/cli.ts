#!/usr/bin/env node

import { z } from "zod";
import { createPool } from "../db/pool.js";
import { HttpPipelineApi } from "./http-client.js";
import { PipelineRunner } from "./runner.js";
import { PostgresPipelineRunStore } from "./run-store.js";
import { PostgresDeliveryStore } from "../delivery/delivery-store.js";
import { PostgresPilRepository } from "../repositories/postgres-pil-repository.js";
import { AgentHookService } from "../services/agent-hook-service.js";
import {
  EmailReplyFeedbackService,
  HttpAgentMailClient,
} from "../services/email-reply-feedback-service.js";

const envSchema = z
  .object({
    DATABASE_URL: z
      .string()
      .default("postgres://pil:pil@127.0.0.1:5433/pil"),
    PIL_PIPELINE_BASE_URL: z
      .url()
      .default("http://127.0.0.1:3000"),
    PIL_PIPELINE_USER_IDS: z.string().min(1),
    PIL_PIPELINE_MAX_ITEMS_PER_RUN: z.coerce
      .number()
      .int()
      .min(1)
      .max(100)
      .default(20),
    PIL_PIPELINE_MAX_EVALUATIONS_24H: z.coerce
      .number()
      .int()
      .min(1)
      .max(1_000)
      .default(50),
    PIL_PIPELINE_BRIEF_LOCAL_TIME: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
      .default("08:00"),
    PIL_PIPELINE_ACTIVITY_LOCAL_TIME: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
      .default("02:00"),
    PIL_PIPELINE_HTTP_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(1_000)
      .max(300_000)
      .default(180_000),
    AGENTMAIL_API_KEY: z.string().min(1).optional(),
    AGENTMAIL_INBOX_ID: z.string().min(3).max(320).optional(),
    AGENTMAIL_API_BASE_URL: z
      .url()
      .default("https://api.agentmail.to"),
    PIL_FEEDBACK_REPLY_LOOKBACK_DAYS: z.coerce
      .number()
      .int()
      .min(1)
      .max(30)
      .default(7),
  })
  .superRefine((value, context) => {
    if (
      (value.AGENTMAIL_API_KEY && !value.AGENTMAIL_INBOX_ID) ||
      (!value.AGENTMAIL_API_KEY && value.AGENTMAIL_INBOX_ID)
    ) {
      context.addIssue({
        code: "custom",
        message:
          "AGENTMAIL_API_KEY and AGENTMAIL_INBOX_ID must be configured together",
      });
    }
  });

const config = envSchema.parse(process.env);
const userIds = [
  ...new Set(
    config.PIL_PIPELINE_USER_IDS.split(",")
      .map((value) => value.trim())
      .filter(Boolean),
  ),
];
const pool = createPool(config.DATABASE_URL);
const feedbackPoller =
  config.AGENTMAIL_API_KEY && config.AGENTMAIL_INBOX_ID
    ? new EmailReplyFeedbackService({
        client: new HttpAgentMailClient({
          apiKey: config.AGENTMAIL_API_KEY,
          inboxId: config.AGENTMAIL_INBOX_ID,
          baseUrl: config.AGENTMAIL_API_BASE_URL,
        }),
        store: new PostgresDeliveryStore(pool),
        agentHookService: new AgentHookService(
          new PostgresPilRepository(pool),
        ),
        lookbackDays: config.PIL_FEEDBACK_REPLY_LOOKBACK_DAYS,
      })
    : undefined;
const runner = new PipelineRunner({
  store: new PostgresPipelineRunStore(pool),
  api: new HttpPipelineApi(
    config.PIL_PIPELINE_BASE_URL.replace(/\/+$/, ""),
    config.PIL_PIPELINE_HTTP_TIMEOUT_MS,
  ),
  maxItemsPerRun: config.PIL_PIPELINE_MAX_ITEMS_PER_RUN,
  maxEvaluationsPer24Hours:
    config.PIL_PIPELINE_MAX_EVALUATIONS_24H,
  briefLocalTime: config.PIL_PIPELINE_BRIEF_LOCAL_TIME,
  activityConsolidationLocalTime:
    config.PIL_PIPELINE_ACTIVITY_LOCAL_TIME,
  ...(feedbackPoller ? { feedbackPoller } : {}),
});

let failed = false;
for (const userId of userIds) {
  const result = await runner.runUser(userId);
  process.stdout.write(
    `${JSON.stringify({ userId, ...result })}\n`,
  );
  if (result.status === "failed") failed = true;
}
await pool.end();
if (failed) process.exitCode = 1;
