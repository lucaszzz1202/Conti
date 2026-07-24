import { readFile } from "node:fs/promises";
import { dirname, join, parse, resolve } from "node:path";
import type { AdapterConfig } from "./types.js";

interface FileConfig {
  baseUrl?: unknown;
  userId?: unknown;
  token?: unknown;
  autoInject?: unknown;
  observeActivity?: unknown;
  stateDirectory?: unknown;
  resolveTimeoutMs?: unknown;
  eventTimeoutMs?: unknown;
  tokenBudget?: unknown;
  maxItems?: unknown;
}

async function readJson(path: string): Promise<FileConfig | null> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as FileConfig;
  } catch {
    return null;
  }
}

async function findConfig(startDirectory: string): Promise<{
  path: string;
  value: FileConfig;
} | null> {
  const explicitPath = process.env.PIL_ADAPTER_CONFIG;
  if (explicitPath) {
    const path = resolve(explicitPath);
    const value = await readJson(path);
    return value ? { path, value } : null;
  }

  let directory = resolve(startDirectory);
  while (true) {
    const path = join(directory, ".pil-adapter.json");
    const value = await readJson(path);
    if (value) return { path, value };
    const parent = dirname(directory);
    if (parent === directory || directory === parse(directory).root) {
      return null;
    }
    directory = parent;
  }
}

function integer(
  value: unknown,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  const parsed = Number(value);
  return Number.isInteger(parsed)
    ? Math.max(minimum, Math.min(maximum, parsed))
    : fallback;
}

function boolean(value: unknown, fallback: boolean): boolean {
  if (value === true || value === "true") return true;
  if (value === false || value === "false") return false;
  return fallback;
}

export async function loadAdapterConfig(
  cwd: string,
): Promise<AdapterConfig | null> {
  const found = await findConfig(cwd);
  const file = found?.value ?? {};
  const baseUrl =
    process.env.PIL_BASE_URL ??
    (typeof file.baseUrl === "string" ? file.baseUrl : null);
  const userId =
    process.env.PIL_USER_ID ??
    (typeof file.userId === "string" ? file.userId : null);
  const token =
    process.env.PIL_ADAPTER_TOKEN ??
    (typeof file.token === "string" ? file.token : null);
  if (!baseUrl || !userId) return null;

  let normalizedBaseUrl: string;
  try {
    const parsed = new URL(baseUrl);
    if (!["http:", "https:"].includes(parsed.protocol)) return null;
    normalizedBaseUrl = parsed.toString().replace(/\/$/, "");
  } catch {
    return null;
  }
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(
      userId,
    )
  ) {
    return null;
  }

  const configDirectory = found ? dirname(found.path) : resolve(cwd);
  const configuredStateDirectory =
    process.env.PIL_ADAPTER_STATE_DIR ??
    (typeof file.stateDirectory === "string"
      ? file.stateDirectory
      : ".pil-adapter");
  return {
    baseUrl: normalizedBaseUrl,
    userId,
    token,
    autoInject: boolean(
      process.env.PIL_AUTO_INJECT ?? file.autoInject,
      false,
    ),
    observeActivity: boolean(
      process.env.PIL_OBSERVE_ACTIVITY ?? file.observeActivity,
      false,
    ),
    stateDirectory: resolve(configDirectory, configuredStateDirectory),
    resolveTimeoutMs: integer(
      process.env.PIL_RESOLVE_TIMEOUT_MS ?? file.resolveTimeoutMs,
      750,
      100,
      5_000,
    ),
    eventTimeoutMs: integer(
      process.env.PIL_EVENT_TIMEOUT_MS ?? file.eventTimeoutMs,
      250,
      50,
      2_000,
    ),
    tokenBudget: integer(
      process.env.PIL_CONTEXT_TOKEN_BUDGET ?? file.tokenBudget,
      1_200,
      128,
      4_000,
    ),
    maxItems: integer(
      process.env.PIL_CONTEXT_MAX_ITEMS ?? file.maxItems,
      3,
      1,
      3,
    ),
  };
}
