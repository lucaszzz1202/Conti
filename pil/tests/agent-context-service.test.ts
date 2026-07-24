import { describe, expect, it, vi } from "vitest";
import { NotFoundError } from "../src/domain/errors.js";
import type {
  Brief,
  ContextItem,
  User,
} from "../src/domain/types.js";
import type { PilRepository } from "../src/repositories/pil-repository.js";
import type { BriefService } from "../src/services/brief-service.js";
import { AgentContextService } from "../src/services/agent-context-service.js";
import type { RelevanceService } from "../src/services/relevance-engine.js";

const user: User = {
  id: "11111111-1111-4111-8111-111111111111",
  status: "active",
  timezone: "Asia/Shanghai",
  locale: "zh-CN",
  createdAt: new Date("2026-07-01T00:00:00Z"),
  updatedAt: new Date("2026-07-01T00:00:00Z"),
};

const context: ContextItem = {
  id: "22222222-2222-4222-8222-222222222222",
  userId: user.id,
  contextType: "goal",
  key: "copilot_metrics",
  value: { target: "developer productivity" },
  summary: "Improve Copilot metrics",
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

const brief: Brief = {
  id: "33333333-3333-4333-8333-333333333333",
  userId: user.id,
  briefDate: "2026-07-24",
  status: "ready",
  summary: "Daily brief",
  generationVersion: "test",
  generationModel: "test",
  promptVersion: "test",
  inputEvaluationIds: [],
  generation: {},
  failureMessage: null,
  deliveredAt: null,
  createdAt: new Date("2026-07-24T00:00:00Z"),
  updatedAt: new Date("2026-07-24T00:00:00Z"),
  items: [
    {
      id: "44444444-4444-4444-8444-444444444444",
      traceId: "55555555-5555-4555-8555-555555555555",
      userId: user.id,
      briefId: "33333333-3333-4333-8333-333333333333",
      sourceItemId: "66666666-6666-4666-8666-666666666666",
      relevanceEvaluationId: "77777777-7777-4777-8777-777777777777",
      rank: 1,
      whatHappened: "Copilot metrics changed",
      whyItMatters: "You track developer productivity",
      impactType: "opportunity",
      suggestedAction: "Review the adoption baseline",
      relatedContextIds: [context.id],
      citations: [
        {
          sourceUrl: "https://example.com/copilot",
          sourceTitle: "Copilot metrics",
          publishedAt: "2026-07-24T00:00:00Z",
          sourceItemId: "66666666-6666-4666-8666-666666666666",
        },
      ],
      uncertainty: 0.1,
      createdAt: new Date("2026-07-24T00:00:00Z"),
    },
  ],
};

function fixture(options?: {
  vectorSimilarity?: number;
  lexicalSimilarity?: number;
  briefError?: Error;
}) {
  const repository = {
    listContextItems: vi.fn().mockResolvedValue([context]),
  } as unknown as PilRepository;
  const relevanceService = {
    scoringVersion: "test",
    retrieveContexts: vi.fn().mockResolvedValue([
      {
        contextItemId: context.id,
        contextType: context.contextType,
        summary: context.summary,
        score: 0.03,
        vectorSimilarity: options?.vectorSimilarity ?? 0.88,
        lexicalSimilarity: options?.lexicalSimilarity ?? 0.1,
      },
    ]),
  } as unknown as RelevanceService;
  const briefService = {
    getToday: options?.briefError
      ? vi.fn().mockRejectedValue(options.briefError)
      : vi.fn().mockResolvedValue(brief),
  } as unknown as BriefService;
  return new AgentContextService({
    repository,
    relevanceService,
    briefService,
  });
}

describe("Agent context service", () => {
  it("returns task-relevant brief items with a stable resolution id", async () => {
    const service = fixture();
    const input = {
      runtime: "codex" as const,
      sessionId: "session-1",
      taskId: "turn-1",
      taskText: "Review our Copilot adoption metrics",
      tokenBudget: 1_200,
      maxItems: 3,
    };
    const now = new Date("2026-07-24T03:00:00Z");
    const first = await service.resolve(user, input, now);
    const second = await service.resolve(user, input, now);

    expect(first.resolutionId).toBe(second.resolutionId);
    expect(first.items).toEqual([
      expect.objectContaining({
        traceId: "55555555-5555-4555-8555-555555555555",
        relevance: 0.88,
        sourceUrl: "https://example.com/copilot",
      }),
    ]);
  });

  it("does not inject weakly matched or missing briefs", async () => {
    const weak = await fixture({
      vectorSimilarity: 0.2,
      lexicalSimilarity: 0.01,
    }).resolve(
      user,
      {
        runtime: "claude-code",
        sessionId: "session-2",
        taskId: "task-2",
        taskText: "Plan dinner",
        tokenBudget: 1_200,
        maxItems: 3,
      },
    );
    expect(weak.items).toEqual([]);

    const missing = await fixture({
      briefError: new NotFoundError("Brief not found"),
    }).resolve(user, {
      runtime: "codex",
      sessionId: "session-3",
      taskId: "turn-3",
      taskText: "Review Copilot",
      tokenBudget: 1_200,
      maxItems: 3,
    });
    expect(missing.items).toEqual([]);
  });
});
