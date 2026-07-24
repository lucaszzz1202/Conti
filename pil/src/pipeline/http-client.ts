import type {
  Brief,
  ActivityConsolidationResult,
  RelevanceEvaluation,
  SourceConnection,
  User,
} from "../domain/types.js";

async function responseData<T>(response: Response): Promise<T> {
  const payload = (await response.json()) as {
    data?: T;
    message?: string;
  };
  if (!response.ok || payload.data === undefined) {
    throw new Error(
      payload.message ?? `PIL API returned HTTP ${response.status}`,
    );
  }
  return payload.data;
}

export interface SyncResult {
  received: number;
  created: number;
  updated: number;
  unchanged: number;
  changedItemIds: string[];
  notModified: boolean;
}

export interface EvaluationRunResult {
  evaluated: number;
  evaluations: RelevanceEvaluation[];
}

export interface BriefGenerationResult {
  brief: Brief;
  created: boolean;
  candidateCount: number;
}

export interface DeliveryRunResult {
  sent: unknown[];
  failed: unknown[];
  providerConfigured: boolean;
}

export interface PipelineApi {
  getUser(userId: string): Promise<User>;
  listConnections(userId: string): Promise<SourceConnection[]>;
  sync(userId: string, connectionId: string): Promise<SyncResult>;
  evaluate(
    userId: string,
    sourceItemIds: string[],
  ): Promise<EvaluationRunResult>;
  generateBrief(userId: string): Promise<BriefGenerationResult>;
  deliverBrief(
    userId: string,
    briefDate: string,
  ): Promise<DeliveryRunResult>;
  consolidateActivity?(
    userId: string,
    localDate: string,
  ): Promise<ActivityConsolidationResult>;
}

export class HttpPipelineApi implements PipelineApi {
  constructor(
    private readonly baseUrl: string,
    private readonly timeoutMs: number,
  ) {}

  private async request<T>(
    path: string,
    init?: RequestInit,
  ): Promise<T> {
    const response = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers: {
        "content-type": "application/json",
        "x-actor-type": "system",
        "x-actor-id": "pil-pipeline",
        ...init?.headers,
      },
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    return responseData<T>(response);
  }

  getUser(userId: string): Promise<User> {
    return this.request(`/v1/users/${encodeURIComponent(userId)}`);
  }

  listConnections(userId: string): Promise<SourceConnection[]> {
    return this.request(
      `/v1/users/${encodeURIComponent(userId)}/source-connections`,
    );
  }

  sync(userId: string, connectionId: string): Promise<SyncResult> {
    return this.request(
      `/v1/users/${encodeURIComponent(
        userId,
      )}/source-connections/${encodeURIComponent(connectionId)}/sync`,
      { method: "POST", body: "{}" },
    );
  }

  evaluate(
    userId: string,
    sourceItemIds: string[],
  ): Promise<EvaluationRunResult> {
    return this.request(
      `/v1/users/${encodeURIComponent(
        userId,
      )}/relevance-evaluations/run`,
      {
        method: "POST",
        body: JSON.stringify({ sourceItemIds }),
      },
    );
  }

  generateBrief(userId: string): Promise<BriefGenerationResult> {
    return this.request(
      `/v1/users/${encodeURIComponent(userId)}/briefs/generate`,
      {
        method: "POST",
        body: JSON.stringify({ itemLimit: 5 }),
      },
    );
  }

  deliverBrief(
    userId: string,
    briefDate: string,
  ): Promise<DeliveryRunResult> {
    return this.request(
      `/v1/users/${encodeURIComponent(
        userId,
      )}/briefs/${encodeURIComponent(briefDate)}/deliver`,
      { method: "POST", body: "{}" },
    );
  }

  consolidateActivity(
    userId: string,
    localDate: string,
  ): Promise<ActivityConsolidationResult> {
    return this.request(
      `/v1/users/${encodeURIComponent(
        userId,
      )}/activity-context/consolidate`,
      {
        method: "POST",
        body: JSON.stringify({ localDate }),
      },
    );
  }
}
