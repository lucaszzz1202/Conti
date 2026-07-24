#!/usr/bin/env node

import { loadAdapterConfig } from "./config.js";
import { handleRuntimeHook } from "./runtime-bridge.js";
import type {
  RuntimeHookInput,
  SupportedRuntime,
} from "./types.js";

async function readStandardInput(): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > 1_000_000) throw new Error("Hook input is too large");
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function main(): Promise<void> {
  const runtime = process.argv[2] as SupportedRuntime | undefined;
  if (!runtime || !["claude-code", "codex"].includes(runtime)) {
    process.stdout.write("{}");
    return;
  }

  const rawInput = await readStandardInput();
  const input = JSON.parse(rawInput) as RuntimeHookInput;
  const cwd =
    typeof input.cwd === "string" && input.cwd.length > 0
      ? input.cwd
      : process.cwd();
  const config = await loadAdapterConfig(cwd);
  if (!config) {
    process.stdout.write("{}");
    return;
  }
  const output = await handleRuntimeHook(runtime, input, config);
  process.stdout.write(JSON.stringify(output));
}

main().catch(() => {
  process.stdout.write("{}");
  process.exitCode = 0;
});
