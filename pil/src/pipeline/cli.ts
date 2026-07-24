#!/usr/bin/env node

import { z } from "zod";
import { createPool } from "../db/pool.js";
import { HttpPipelineApi } from "./http-client.js";
import { PipelineRunner } from "./runner.js";
import { PostgresPipelineRunStore } from "./run-store.js";

const envSchema = z.object({
  DATABASE_URL: z
    .string()
    .default("postgres://pil:pil@127.0.0.1:5433/pil"),
  PIL_PIPELINE_BASE_URL: z.url().default("http://127.0.0.1:3000"),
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
  PIL_PIPELINE_HTTP_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1_000)
    .max(300_000)
    .default(180_000),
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
