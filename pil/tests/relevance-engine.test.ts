import { describe, expect, it } from "vitest";
import type { ContextItem, SourceItem } from "../src/domain/types.js";
import {
  evaluateSourceItem,
  rankRelevantContexts,
  RELEVANCE_SCORING_VERSION,
} from "../src/services/relevance-engine.js";

const now = new Date("2026-07-23T12:00:00Z");

function context(
  overrides: Partial<ContextItem> & Pick<ContextItem, "id" | "summary">,
): ContextItem {
  const { id, summary, ...remainingOverrides } = overrides;
  return {
    id,
    userId: "11111111-1111-4111-8111-111111111111",
    contextType: "goal",
    key: "primary_goal",
    value: { topic: "AI agent platform" },
    summary,
    sourceType: "user",
    sourceRef: "test",
    confidence: 1,
    approvalStatus: "approved",
    status: "active",
    effectiveFrom: new Date("2026-07-01T00:00:00Z"),
    effectiveTo: null,
    supersedesId: null,
    createdAt: now,
    updatedAt: now,
    ...remainingOverrides,
  };
}

function sourceItem(overrides: Partial<SourceItem> = {}): SourceItem {
  return {
    id: "22222222-2222-4222-8222-222222222222",
    userId: "11111111-1111-4111-8111-111111111111",
    connectionId: "33333333-3333-4333-8333-333333333333",
    externalId: "release-1",
    sourceType: "feed_item",
    sourceUrl: "https://example.com/release-1",
    title: "Agent platform API release",
    contentText: "The agent platform adds a context API ready to test.",
    author: "Example Team",
    publishedAt: new Date("2026-07-23T08:00:00Z"),
    fetchedAt: now,
    contentHash: "a".repeat(64),
    metadata: {},
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe("Relevance engine", () => {
  it("links a source item to effective approved context with reasons", () => {
    const goal = context({
      id: "44444444-4444-4444-8444-444444444444",
      summary: "Build an AI agent platform",
    });
    const project = context({
      id: "55555555-5555-4555-8555-555555555555",
      contextType: "project",
      key: "pil",
      value: { name: "PIL context API" },
      summary: "PIL context API implementation",
    });

    const evaluation = evaluateSourceItem(
      sourceItem(),
      [goal, project],
      now,
    );

    expect(evaluation.scoringVersion).toBe(RELEVANCE_SCORING_VERSION);
    expect(evaluation.score).toBeGreaterThan(0);
    expect(evaluation.userRelevanceScore).toBeGreaterThan(0);
    expect(evaluation.relatedContextIds).toEqual(
      expect.arrayContaining([goal.id, project.id]),
    );
    expect(evaluation.reasons.join(" ")).toContain("匹配");
    expect(evaluation.matchedTerms[goal.id]).toEqual(
      expect.arrayContaining(["agent", "platform"]),
    );
  });

  it("gates unrelated information to zero", () => {
    const evaluation = evaluateSourceItem(
      sourceItem({
        title: "Restaurant menu update",
        contentText: "Seasonal dishes are now available.",
      }),
      [
        context({
          id: "44444444-4444-4444-8444-444444444444",
          summary: "Build an AI agent platform",
        }),
      ],
      now,
    );
    expect(evaluation.userRelevanceScore).toBe(0);
    expect(evaluation.score).toBe(0);
    expect(evaluation.relatedContextIds).toEqual([]);
  });

  it("gates a weak generic platform match to zero", () => {
    const evaluation = evaluateSourceItem(
      sourceItem({
        title: "Upcoming enterprise support bundle change",
        contentText: "GitHub Enterprise changes support bundle uploads.",
      }),
      [
        context({
          id: "44444444-4444-4444-8444-444444444444",
          summary: "Improve GitHub Copilot usage metrics",
        }),
      ],
      now,
    );
    expect(evaluation.userRelevanceScore).toBeGreaterThan(0);
    expect(evaluation.userRelevanceScore).toBeLessThan(0.15);
    expect(evaluation.score).toBe(0);
  });

  it("excludes pending, revoked, and expired context", () => {
    const candidates = [
      context({
        id: "44444444-4444-4444-8444-444444444444",
        summary: "Agent platform pending",
        approvalStatus: "pending",
        status: "pending",
      }),
      context({
        id: "55555555-5555-4555-8555-555555555555",
        summary: "Agent platform revoked",
        status: "revoked",
      }),
      context({
        id: "66666666-6666-4666-8666-666666666666",
        summary: "Agent platform expired",
        effectiveTo: new Date("2026-07-22T00:00:00Z"),
      }),
    ];
    expect(
      rankRelevantContexts("agent platform", candidates, { now }),
    ).toEqual([]);
  });

  it("retrieves Chinese context using deterministic terms", () => {
    const project = context({
      id: "77777777-7777-4777-8777-777777777777",
      contextType: "project",
      value: { name: "个人智能层" },
      summary: "构建个人智能层的情报系统",
    });
    const matches = rankRelevantContexts(
      "个人智能情报应该如何排序",
      [project],
      { now },
    );
    expect(matches[0]?.contextItemId).toBe(project.id);
    expect(matches[0]?.matchedTerms.length).toBeGreaterThan(0);
  });
});
