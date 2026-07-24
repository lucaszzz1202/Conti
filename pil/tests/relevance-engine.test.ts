import { describe, expect, it } from "vitest";
import type {
  Actor,
  ContextItem,
  HybridContextCandidate,
  RelevanceJudgement,
  SourceItem,
} from "../src/domain/types.js";
import type {
  EmbeddingProvider,
  RelevanceJudge,
} from "../src/services/ai-gateway.js";
import {
  finalScore,
  HybridRelevanceService,
  RELEVANCE_SCORING_VERSION,
  sanitizeJudgement,
} from "../src/services/relevance-engine.js";
import { InMemoryPilRepository } from "./support/in-memory-repository.js";

const actor: Actor = { type: "user", id: "test-user" };
const now = new Date("2026-07-23T12:00:00Z");

class DeterministicEmbeddingProvider implements EmbeddingProvider {
  readonly model = "test-embedding";
  readonly dimensions = 3;
  calls: string[][] = [];

  async embed(texts: string[]): Promise<number[][]> {
    this.calls.push(texts);
    return texts.map((text) => {
      const normalized = text.toLowerCase();
      if (
        normalized.includes("agent") ||
        normalized.includes("personal intelligence")
      ) {
        return [1, 0, 0];
      }
      if (normalized.includes("restaurant")) return [0, 1, 0];
      return [0, 0, 1];
    });
  }
}

class DeterministicJudge implements RelevanceJudge {
  readonly model = "test-judge";
  calls = 0;

  async judge(input: {
    sourceItem: SourceItem;
    candidates: HybridContextCandidate[];
  }): Promise<RelevanceJudgement> {
    this.calls += 1;
    const candidate = input.candidates[0];
    if (!candidate || input.sourceItem.title.includes("Restaurant")) {
      return {
        keep: false,
        importanceScore: 0.2,
        userRelevanceScore: 0.1,
        timeSensitivityScore: 0.2,
        actionValueScore: 0.1,
        relatedContextIds: [],
        reasons: ["与当前目标没有具体关系"],
        evidence: [],
        uncertainty: 0.1,
      };
    }
    return {
      keep: true,
      importanceScore: 0.8,
      userRelevanceScore: 0.9,
      timeSensitivityScore: 0.7,
      actionValueScore: 0.8,
      relatedContextIds: [candidate.contextItemId],
      reasons: ["该更新会直接影响当前 Agent 平台项目"],
      evidence: [
        {
          contextItemId: candidate.contextItemId,
          sourceQuote: input.sourceItem.title,
          contextQuote: candidate.summary,
          explanation: "来源更新与项目目标直接对应",
        },
      ],
      uncertainty: 0.1,
    };
  }
}

async function fixture() {
  const repository = new InMemoryPilRepository();
  const user = await repository.createUser(
    { timezone: "Asia/Shanghai", locale: "zh-CN" },
    actor,
  );
  const context = await repository.createContextItem(
    user.id,
    {
      contextType: "goal",
      key: "primary_goal",
      value: { topic: "AI agent platform" },
      summary: "Build a Personal Intelligence Layer agent platform",
      sourceType: "user",
      sourceRef: "test",
      confidence: 1,
      approvalStatus: "approved",
      effectiveFrom: new Date("2026-07-01T00:00:00Z"),
      effectiveTo: null,
    },
    actor,
  );
  const connection = await repository.createSourceConnection(
    user.id,
    {
      connectorType: "rss",
      displayName: "Example",
      feedUrl: "https://example.com/feed.xml",
    },
    actor,
  );
  const result = await repository.upsertSourceItem(
    user.id,
    connection.id,
    {
      externalId: "release-1",
      sourceUrl: "https://example.com/release-1",
      title: "Agent platform API release",
      contentText: "The agent platform adds a context API ready to test.",
      author: "Example Team",
      publishedAt: new Date("2026-07-23T08:00:00Z"),
      fetchedAt: now,
      contentHash: "a".repeat(64),
      metadata: {},
    },
  );
  const embeddingProvider = new DeterministicEmbeddingProvider();
  const judge = new DeterministicJudge();
  const service = new HybridRelevanceService({
    repository,
    embeddingProvider,
    judge,
    judgeModel: "test-judge",
  });
  return {
    repository,
    user,
    context,
    sourceItem: result.item,
    embeddingProvider,
    judge,
    service,
  };
}

describe("Hybrid relevance engine", () => {
  it("embeds, retrieves, judges, and records evidence metadata", async () => {
    const { user, context, sourceItem, service } = await fixture();
    const evaluation = await service.evaluateSourceItem(
      user.id,
      sourceItem,
      [context],
      now,
    );

    expect(evaluation.scoringVersion).toBe(RELEVANCE_SCORING_VERSION);
    expect(evaluation.score).toBeGreaterThan(0);
    expect(evaluation.relatedContextIds).toEqual([context.id]);
    expect(evaluation.judgement.evidence[0]).toMatchObject({
      contextItemId: context.id,
    });
    expect(evaluation.retrieval).toMatchObject({
      embeddingModel: "test-embedding",
      embeddingDimensions: 3,
      fusion: "rrf-k60",
    });
  });

  it("reuses a current context embedding on later retrieval", async () => {
    const { user, context, embeddingProvider, service } = await fixture();
    await service.retrieveContexts(
      user.id,
      "agent platform roadmap",
      [context],
      5,
      now,
    );
    await service.retrieveContexts(
      user.id,
      "agent platform architecture",
      [context],
      5,
      now,
    );

    const contextEmbeddingCalls = embeddingProvider.calls.filter((call) =>
      call.some((text) => text.includes("primary_goal")),
    );
    expect(contextEmbeddingCalls).toHaveLength(1);
  });

  it("does not invoke the judge for candidates below the pre-judge threshold", async () => {
    const { repository, user, context, judge, service } = await fixture();
    const connection = (await repository.listSourceConnections(user.id))[0];
    expect(connection).toBeDefined();
    const unrelated = await repository.upsertSourceItem(
      user.id,
      connection!.id,
      {
        externalId: "restaurant-1",
        sourceUrl: "https://example.com/restaurant-1",
        title: "Restaurant seasonal menu",
        contentText: "A new dessert is available this weekend.",
        author: null,
        publishedAt: now,
        fetchedAt: now,
        contentHash: "b".repeat(64),
        metadata: {},
      },
    );

    const evaluation = await service.evaluateSourceItem(
      user.id,
      unrelated.item,
      [context],
      now,
    );

    expect(evaluation.score).toBe(0);
    expect(judge.calls).toBe(0);
    expect(evaluation.retrieval).toMatchObject({
      novelty: { status: "prejudge-low-context-similarity" },
    });
  });

  it("rejects model references and evidence outside retrieved candidates", () => {
    const validId = "44444444-4444-4444-8444-444444444444";
    const hallucinatedId = "55555555-5555-4555-8555-555555555555";
    const context = {
      id: validId,
      contextType: "goal",
      summary: "Build PIL",
    } as ContextItem;
    const candidates: HybridContextCandidate[] = [
      {
        context,
        contextItemId: validId,
        contextType: "goal",
        approvalStatus: "approved",
        summary: "Build PIL",
        score: 0.03,
        vectorSimilarity: 0.8,
        lexicalSimilarity: 0.4,
      },
    ];
    const judgement = sanitizeJudgement(
      {
        keep: true,
        importanceScore: 1,
        userRelevanceScore: 1,
        timeSensitivityScore: 1,
        actionValueScore: 1,
        relatedContextIds: [hallucinatedId],
        reasons: ["unsupported"],
        evidence: [
          {
            contextItemId: hallucinatedId,
            sourceQuote: "x",
            contextQuote: "y",
            explanation: "z",
          },
        ],
        uncertainty: 0,
      },
      candidates,
      {
        title: "Source title",
        contentText: "Source content",
      } as SourceItem,
    );
    expect(judgement.keep).toBe(false);
    expect(judgement.relatedContextIds).toEqual([]);
    expect(judgement.evidence).toEqual([]);
  });

  it("gates weak relevance and discounts uncertain judgements", () => {
    const base: RelevanceJudgement = {
      keep: true,
      importanceScore: 0.8,
      userRelevanceScore: 0.9,
      timeSensitivityScore: 0.7,
      actionValueScore: 0.8,
      relatedContextIds: ["44444444-4444-4444-8444-444444444444"],
      reasons: ["supported"],
      evidence: [
        {
          contextItemId: "44444444-4444-4444-8444-444444444444",
          sourceQuote: "source",
          contextQuote: "context",
          explanation: "relation",
        },
      ],
      uncertainty: 0,
    };
    expect(
      finalScore({ ...base, userRelevanceScore: 0.44 }, 0.8),
    ).toBe(0);
    expect(finalScore({ ...base, uncertainty: 0.8 }, 0.8)).toBeLessThan(
      finalScore(base, 0.8),
    );
  });
});
