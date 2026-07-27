import type {
  AdapterConfig,
  QueuedAgentEvent,
  QueuedActivityObservation,
  QueuedContextCandidateDirective,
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

  private headers(actorId: string): Record<string, string> {
    return {
      "content-type": "application/json",
      "x-actor-type": "agent",
      "x-actor-id": actorId,
      ...(this.config.token
        ? { authorization: `Bearer ${this.config.token}` }
        : {}),
    };
  }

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
          headers: this.headers(`pil-${input.runtime}-adapter`),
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
          headers: this.headers("pil-runtime-adapter"),
          body: JSON.stringify({ events }),
        },
        this.config.eventTimeoutMs,
      );
      return response.ok;
    } catch {
      return false;
    }
  }

  async sendActivityObservations(
    observations: QueuedActivityObservation[],
  ): Promise<boolean> {
    if (observations.length === 0) return true;
    try {
      const response = await fetchWithTimeout(
        `${this.config.baseUrl}/v1/users/${encodeURIComponent(
          this.config.userId,
        )}/activity-observations`,
        {
          method: "POST",
          headers: this.headers("pil-runtime-adapter"),
          body: JSON.stringify({ observations }),
        },
        this.config.eventTimeoutMs,
      );
      return response.ok;
    } catch {
      return false;
    }
  }

  async sendContextCandidateDirectives(
    directives: QueuedContextCandidateDirective[],
  ): Promise<boolean> {
    if (directives.length === 0) return true;
    try {
      const response = await fetchWithTimeout(
        `${this.config.baseUrl}/v1/users/${encodeURIComponent(
          this.config.userId,
        )}/context-candidate-directives`,
        {
          method: "POST",
          headers: this.headers("pil-runtime-adapter"),
          body: JSON.stringify({ directives }),
        },
        this.config.eventTimeoutMs,
      );
      return response.ok;
    } catch {
      return false;
    }
  }
}
