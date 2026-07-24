import type { PoolClient } from "pg";
import { describe, expect, it, vi } from "vitest";
import type {
  Brief,
  RelevanceEvaluation,
  SourceConnection,
  User,
} from "../src/domain/types.js";
import type { PipelineApi } from "../src/pipeline/http-client.js";
import { PipelineRunner } from "../src/pipeline/runner.js";
import type {
  PipelineRunStore,
  PipelineStats,
} from "../src/pipeline/run-store.js";

const user: User = {
  id: "11111111-1111-4111-8111-111111111111",
  status: "active",
  timezone: "UTC",
  locale: "zh-CN",
  createdAt: new Date(),
  updatedAt: new Date(),
};

const connection: SourceConnection = {
  id: "22222222-2222-4222-8222-222222222222",
  userId: user.id,
  connectorType: "rss",
  displayName: "Feed",
  feedUrl: "https://example.com/feed.xml",
  status: "active",
  etag: null,
  lastModified: null,
  lastSyncedAt: null,
  lastError: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

function evaluation(): RelevanceEvaluation {
  return {
    id: "44444444-4444-4444-8444-444444444444",
    userId: user.id,
    sourceItemId: "33333333-3333-4333-8333-333333333333",
    score: 0.8,
    importanceScore: 0.8,
    userRelevanceScore: 0.9,
    timeSensitivityScore: 0.7,
    actionValueScore: 0.8,
    noveltyScore: 1,
    relatedContextIds: [],
    reasons: [],
    scoringVersion: "hybrid-rrf-judge-v1",
    judgeModel: "test",
    promptVersion: "test",
    sourceContentHash: "a".repeat(64),
    judgement: {},
    retrieval: { novelty: { nearestPriorSourceItemId: null } },
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

class FakeStore implements PipelineRunStore {
  pendingBatches = [
    ["33333333-3333-4333-8333-333333333333"],
    [],
  ];
  finished: Array<{ status: string; stats: PipelineStats }> = [];

  async tryLock(): Promise<PoolClient | null> {
    return {} as PoolClient;
  }
  async unlock(): Promise<void> {}
  async start(): Promise<string> {
    return "55555555-5555-4555-8555-555555555555";
  }
  async finish(
    _runId: string,
    status: Exclude<
      import("../src/pipeline/run-store.js").PipelineRunStatus,
      "running"
    >,
    stats: PipelineStats,
  ): Promise<void> {
    this.finished.push({ status, stats });
  }
  async recordLockSkipped(): Promise<void> {}
  async countEvaluationAttemptsSince(): Promise<number> {
    return 0;
  }
  async listPendingSourceItemIds(): Promise<string[]> {
    return this.pendingBatches.shift() ?? [];
  }
}

function api() {
  const evaluate = vi.fn(async () => ({
    evaluated: 1,
    evaluations: [evaluation()],
  }));
  const value: PipelineApi = {
    getUser: vi.fn(async () => user),
    listConnections: vi.fn(async () => [connection]),
    sync: vi.fn(async () => ({
      received: 0,
      created: 0,
      updated: 0,
      unchanged: 0,
      changedItemIds: [],
      notModified: true,
    })),
    evaluate,
    generateBrief: vi.fn(async () => ({
      brief: { briefDate: "2026-07-24" } as Brief,
      created: false,
      candidateCount: 0,
    })),
    deliverBrief: vi.fn(async () => ({
      sent: [],
      failed: [],
      providerConfigured: false,
    })),
  };
  return { value, evaluate };
}

describe("PipelineRunner", () => {
  it("evaluates a new item once and uses zero judge calls on an unchanged second run", async () => {
    const store = new FakeStore();
    const client = api();
    const runner = new PipelineRunner({
      store,
      api: client.value,
      maxItemsPerRun: 20,
      maxEvaluationsPer24Hours: 50,
      briefLocalTime: "23:59",
      now: () => new Date("2026-07-24T07:00:00Z"),
    });

    const first = await runner.runUser(user.id);
    const second = await runner.runUser(user.id);

    expect(first.stats.evaluated).toBe(1);
    expect(first.stats.judgeCalls).toBe(1);
    expect(second.stats.evaluated).toBe(0);
    expect(second.stats.judgeCalls).toBe(0);
    expect(client.evaluate).toHaveBeenCalledTimes(1);
  });

  it("stops evaluation when the rolling daily budget is exhausted", async () => {
    const store = new FakeStore();
    store.countEvaluationAttemptsSince = async () => 50;
    const client = api();
    const runner = new PipelineRunner({
      store,
      api: client.value,
      maxItemsPerRun: 20,
      maxEvaluationsPer24Hours: 50,
      briefLocalTime: "23:59",
      now: () => new Date("2026-07-24T07:00:00Z"),
    });

    const result = await runner.runUser(user.id);

    expect(result.status).toBe("budget_exhausted");
    expect(client.evaluate).not.toHaveBeenCalled();
  });

  it("polls email feedback without consuming model budget", async () => {
    const store = new FakeStore();
    store.pendingBatches = [[]];
    const client = api();
    const pollUser = vi.fn(async () => ({
      messagesScanned: 1,
      repliesMatched: 1,
      feedbackRecorded: 1,
      duplicates: 0,
      skippedUnauthorized: 0,
      skippedUnmatched: 0,
      skippedUnrecognized: 0,
      skippedAmbiguous: 0,
    }));
    const runner = new PipelineRunner({
      store,
      api: client.value,
      feedbackPoller: { pollUser },
      maxItemsPerRun: 20,
      maxEvaluationsPer24Hours: 50,
      briefLocalTime: "23:59",
      now: () => new Date("2026-07-24T07:00:00Z"),
    });

    const result = await runner.runUser(user.id);

    expect(pollUser).toHaveBeenCalledWith(user.id);
    expect(result.stats.feedbackRecorded).toBe(1);
    expect(result.stats.judgeCalls).toBe(0);
    expect(client.evaluate).not.toHaveBeenCalled();
  });
});
