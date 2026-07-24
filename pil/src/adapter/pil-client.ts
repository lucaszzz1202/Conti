import type {
  AdapterConfig,
  QueuedAgentEvent,
  ResolveResponse,
  SupportedRuntime,
} from "./types.js";

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

export class PilAdapterClient {
  constructor(private readonly config: AdapterConfig) {}

  async resolve(input: {
    runtime: SupportedRuntime;
    sessionId: string;
    taskId: string;
    taskText: string;
  }): Promise<ResolveResponse["data"] | null> {
    try {
      const response = await fetchWithTimeout(
        `${this.config.baseUrl}/v1/users/${encodeURIComponent(
          this.config.userId,
        )}/agent-context/resolve`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-actor-type": "agent",
            "x-actor-id": `pil-${input.runtime}-adapter`,
          },
          body: JSON.stringify({
            ...input,
            tokenBudget: this.config.tokenBudget,
            maxItems: this.config.maxItems,
          }),
        },
        this.config.resolveTimeoutMs,
      );
      if (!response.ok) return null;
      return (await response.json() as ResolveResponse).data;
    } catch {
      return null;
    }
  }

  async sendEvents(events: QueuedAgentEvent[]): Promise<boolean> {
    if (events.length === 0) return true;
    try {
      const response = await fetchWithTimeout(
        `${this.config.baseUrl}/v1/users/${encodeURIComponent(
          this.config.userId,
        )}/agent-events`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-actor-type": "agent",
            "x-actor-id": "pil-runtime-adapter",
          },
          body: JSON.stringify({ events }),
        },
        this.config.eventTimeoutMs,
      );
      return response.ok;
    } catch {
      return false;
    }
  }
}
