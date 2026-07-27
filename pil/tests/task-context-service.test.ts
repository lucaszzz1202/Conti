import { describe, expect, it, vi } from "vitest";
import { ValidationError } from "../src/domain/errors.js";
import type {
  ContextExposure,
  ContextItem,
  User,
} from "../src/domain/types.js";
import type { PilRepository } from "../src/repositories/pil-repository.js";
import type {
  ContextUsageStore,
  RecordContextExposureInput,
  RecordContextUsageOutcomeInput,
} from "../src/repositories/context-usage-store.js";
import type { RelevanceService } from "../src/services/relevance-engine.js";
import { TaskContextService } from "../src/services/task-context-service.js";

const user: User = {
  id: "11111111-1111-4111-8111-111111111111",
  status: "active",
  timezone: "Asia/Shanghai",
  locale: "zh-CN",
  createdAt: new Date("2026-07-01T00:00:00Z"),
  updatedAt: new Date("2026-07-01T00:00:00Z"),
};

const approved: ContextItem = {
  id: "22222222-2222-4222-8222-222222222222",
  userId: user.id,
  contextType: "goal",
  key: "pil_goal",
  value: { private: "not returned" },
  summary: "Build a useful Personal Intelligence Layer",
  sourceType: "user",
  sourceRef: null,
  confidence: 1,
  approvalStatus: "approved",
  status: "active",
  effectiveFrom: new Date("2026-07-01T00:00:00Z"),
  effectiveTo: null,
  supersedesId: null,
  createdAt: new Date("2026-07-01T00:00:00Z"),
  updatedAt: new Date("2026-07-01T00:00:00Z"),
};

const provisional: ContextItem = {
  ...approved,
  id: "33333333-3333-4333-8333-333333333333",
  key: "current_project",
  summary: "Recently working on Conti",
  sourceType: "agent",
  sourceRef:
    "activity-candidate:44444444-4444-4444-8444-444444444444",
  confidence: 0.6,
  approvalStatus: "provisional",
  effectiveTo: new Date("2026-08-01T00:00:00Z"),
};

class MemoryUsageStore implements ContextUsageStore {
  exposures: ContextExposure[] = [];
  outcomes: RecordContextUsageOutcomeInput[] = [];

  async recordExposure(
    userId: string,
    input: RecordContextExposureInput,
  ): Promise<ContextExposure> {
    const exposure: ContextExposure = {
      id: "55555555-5555-4555-8555-555555555555",
      userId,
      runtime: input.runtime,
      queryHash: input.queryHash,
      projectRef: input.projectRef,
      contextItemIds: input.contextItemIds,
      resultCount: input.contextItemIds.length,
      exposureVersion: input.exposureVersion,
      createdAt: new Date("2026-07-27T00:00:00Z"),
    };
    this.exposures.push(exposure);
    return exposure;
  }

  async getExposure(
    userId: string,
    exposureId: string,
  ): Promise<ContextExposure | null> {
    return (
      this.exposures.find(
        (item) => item.userId === userId && item.id === exposureId,
      ) ?? null
    );
  }

  async recordOutcome(
    _userId: string,
    input: RecordContextUsageOutcomeInput,
  ): Promise<{ created: boolean; affectedCandidates: number }> {
    this.outcomes.push(input);
    return { created: true, affectedCandidates: 1 };
  }
}

function fixture() {
  const usageStore = new MemoryUsageStore();
  const repository = {
    listContextItems: vi
      .fn()
      .mockResolvedValue([approved, provisional]),
  } as unknown as PilRepository;
  const relevanceService = {
    scoringVersion: "test",
    retrieveContexts: vi.fn().mockResolvedValue([
      {
        contextItemId: approved.id,
        contextType: approved.contextType,
        approvalStatus: approved.approvalStatus,
        summary: approved.summary,
        score: 0.9,
        vectorSimilarity: 0.9,
        lexicalSimilarity: 0.2,
      },
      {
        contextItemId: provisional.id,
        contextType: provisional.contextType,
        approvalStatus: provisional.approvalStatus,
        summary: provisional.summary,
        score: 0.8,
        vectorSimilarity: 0.8,
        lexicalSimilarity: 0.1,
      },
    ]),
  } as unknown as RelevanceService;
  return {
    service: new TaskContextService({
      repository,
      relevanceService,
      usageStore,
    }),
    usageStore,
  };
}

describe("Task Context service", () => {
  it("returns safe cards and persists only a query hash", async () => {
    const { service, usageStore } = fixture();
    const query = "How should I improve the current PIL project?";
    const result = await service.search(
      user,
      {
        runtime: "codex",
        query,
        projectRef: "Conti",
        maxItems: 3,
      },
      new Date("2026-07-27T00:00:00Z"),
    );

    expect(result.contexts).toEqual([
      expect.objectContaining({
        contextItemId: approved.id,
        relevance: 0.9,
      }),
      expect.objectContaining({
        contextItemId: provisional.id,
        approvalStatus: "provisional",
        relevance: 0.28,
      }),
    ]);
    expect(JSON.stringify(result.contexts)).not.toContain("not returned");
    expect(usageStore.exposures[0]?.queryHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(usageStore.exposures[0])).not.toContain(query);
  });

  it("accepts only low-confidence outcomes for exposed Context IDs", async () => {
    const { service, usageStore } = fixture();
    const search = await service.search(user, {
      runtime: "claude-code",
      query: "Continue the PIL project",
      projectRef: "Conti",
      maxItems: 2,
    });
    const recorded = await service.recordOutcome(user, {
      runtime: "claude-code",
      usageTraceId: search.usageTraceId,
      contextItemIds: [provisional.id],
      outcome: "helpful",
      confidence: 0.6,
      idempotencyKey: "usage-1",
      reportedAt: new Date("2026-07-27T01:00:00Z"),
    });
    expect(recorded).toEqual({
      usageTraceId: search.usageTraceId,
      created: true,
      affectedCandidates: 1,
    });
    expect(usageStore.outcomes).toHaveLength(1);

    await expect(
      service.recordOutcome(user, {
        runtime: "claude-code",
        usageTraceId: search.usageTraceId,
        contextItemIds: [
          "99999999-9999-4999-8999-999999999999",
        ],
        outcome: "incorrect",
        confidence: 0.5,
        idempotencyKey: "usage-2",
        reportedAt: new Date("2026-07-27T01:00:00Z"),
      }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      service.recordOutcome(user, {
        runtime: "claude-code",
        usageTraceId: search.usageTraceId,
        contextItemIds: [approved.id],
        outcome: "used",
        confidence: 0.8,
        idempotencyKey: "usage-3",
        reportedAt: new Date("2026-07-27T01:00:00Z"),
      }),
    ).rejects.toBeInstanceOf(ValidationError);
  });
});
