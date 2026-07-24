import { describe, expect, it } from "vitest";
import type {
  Actor,
  AgentHookEventInput,
  RelevanceJudgement,
} from "../src/domain/types.js";
import { AgentHookService } from "../src/services/agent-hook-service.js";
import {
  BRIEF_GENERATION_VERSION,
  BRIEF_PROMPT_VERSION,
} from "../src/services/brief-service.js";
import { RELEVANCE_SCORING_VERSION } from "../src/services/relevance-engine.js";
import { InMemoryPilRepository } from "./support/in-memory-repository.js";

const actor: Actor = { type: "agent", id: "hook-test" };
const traceId = "77777777-7777-4777-8777-777777777777";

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
      key: "copilot_metrics",
      value: { objective: "developer productivity" },
      summary: "Improve Copilot metrics and developer productivity",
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
      displayName: "GitHub",
      feedUrl: "https://example.com/feed.xml",
    },
    actor,
  );
  const sourceItem = (
    await repository.upsertSourceItem(
      user.id,
      connection.id,
      {
        externalId: "metrics",
        sourceUrl: "https://example.com/metrics",
        title: "New Copilot metrics dashboard",
        contentText: "The dashboard shows adoption and productivity.",
        author: "GitHub",
        publishedAt: new Date("2026-07-23T08:00:00Z"),
        fetchedAt: new Date("2026-07-23T09:00:00Z"),
        contentHash: "c".repeat(64),
        metadata: {},
      },
    )
  ).item;
  const judgement: RelevanceJudgement = {
    keep: true,
    importanceScore: 0.8,
    userRelevanceScore: 0.95,
    timeSensitivityScore: 0.8,
    actionValueScore: 0.9,
    relatedContextIds: [context.id],
    reasons: ["direct relation"],
    evidence: [
      {
        contextItemId: context.id,
        sourceQuote: "dashboard",
        contextQuote: "Copilot metrics",
        explanation: "direct",
      },
    ],
    uncertainty: 0.1,
  };
  const evaluation = await repository.upsertRelevanceEvaluation(
    user.id,
    {
      sourceItemId: sourceItem.id,
      score: 0.9,
      importanceScore: 0.8,
      userRelevanceScore: 0.95,
      timeSensitivityScore: 0.8,
      actionValueScore: 0.9,
      noveltyScore: 0.8,
      relatedContextIds: [context.id],
      reasons: judgement.reasons,
      scoringVersion: RELEVANCE_SCORING_VERSION,
      judgeModel: "test",
      promptVersion: "test",
      sourceContentHash: sourceItem.contentHash,
      judgement,
      retrieval: {},
    },
    actor,
  );
  const started = await repository.beginBriefGeneration(
    user.id,
    {
      briefDate: "2026-07-24",
      generationVersion: BRIEF_GENERATION_VERSION,
      generationModel: "test",
      promptVersion: BRIEF_PROMPT_VERSION,
    },
    actor,
  );
  const brief = await repository.completeBrief(
    user.id,
    started.brief.id,
    {
      summary: "Test",
      inputEvaluationIds: [evaluation.id],
      generation: {},
      items: [
        {
          traceId,
          sourceItemId: sourceItem.id,
          relevanceEvaluationId: evaluation.id,
          rank: 1,
          whatHappened: "New dashboard",
          whyItMatters: "Supports the goal",
          impactType: "opportunity",
          suggestedAction: "Check the baseline",
          relatedContextIds: [context.id],
          citations: [
            {
              sourceUrl: sourceItem.sourceUrl,
              sourceTitle: sourceItem.title,
              publishedAt: sourceItem.publishedAt?.toISOString() ?? null,
              sourceItemId: sourceItem.id,
            },
          ],
          uncertainty: 0.1,
        },
      ],
    },
    actor,
  );
  return {
    repository,
    service: new AgentHookService(repository),
    user,
    context,
    connection,
    evaluation,
    briefItem: brief.items[0]!,
  };
}

function event(
  overrides: Partial<AgentHookEventInput> = {},
): AgentHookEventInput {
  return {
    hookType: "on_context_injected",
    traceIds: [traceId],
    sessionId: "session-1",
    taskId: "task-1",
    idempotencyKey: "event-1",
    observedAt: new Date("2026-07-24T02:00:00Z"),
    relation: "context_available",
    outcome: null,
    explicitSignal: null,
    evidenceQuote: null,
    confidence: 0.8,
    metadata: {},
    hookVersion: "test-hook-v1",
    ...overrides,
  };
}

describe("Agent hook service", () => {
  it("records weak observations without turning them into feedback", async () => {
    const { service, user } = await fixture();
    const [result] = await service.recordBatch(
      user.id,
      [event()],
      actor,
    );
    expect(result?.created).toBe(true);
    expect(result?.signals).toEqual([]);
    expect(result?.adjustments).toEqual([]);
  });

  it("derives an explicit scoped adjustment and remains idempotent", async () => {
    const { repository, service, user, context, connection } =
      await fixture();
    const input = event({
      hookType: "after_turn",
      relation: "explicit_feedback",
      explicitSignal: "irrelevant",
      evidenceQuote: "这条和我的目标无关",
      confidence: 1,
      idempotencyKey: "explicit-irrelevant-1",
    });
    const [first] = await service.recordBatch(user.id, [input], actor);
    expect(first?.signals[0]).toMatchObject({
      signalType: "irrelevant",
      dimension: "relevance",
      explicitness: "explicit",
      applicationStatus: "applied",
    });
    expect(first?.adjustments[0]).toMatchObject({
      contextItemId: context.id,
      sourceConnectionId: connection.id,
      delta: -0.12,
    });

    const [duplicate] = await service.recordBatch(
      user.id,
      [input],
      actor,
    );
    expect(duplicate?.created).toBe(false);
    expect(duplicate?.adjustments).toHaveLength(1);

    const [candidate] = await repository.listBriefCandidates(
      user.id,
      "2026-07-24",
      "Asia/Shanghai",
      72,
      RELEVANCE_SCORING_VERSION,
      0.45,
      10,
    );
    expect(candidate).toMatchObject({
      baseScore: 0.9,
      effectiveScore: 0.78,
      rankingAdjustment: -0.12,
    });
  });

  it("records corrections as candidates without silently changing ranking", async () => {
    const { service, user } = await fixture();
    const [result] = await service.recordBatch(
      user.id,
      [
        event({
          hookType: "after_turn",
          relation: "explicit_feedback",
          explicitSignal: "correction",
          evidenceQuote: "这个项目已经结束了",
          confidence: 1,
          idempotencyKey: "correction-1",
        }),
      ],
      actor,
    );
    expect(result?.signals[0]).toMatchObject({
      signalType: "correction",
      dimension: "context",
      applicationStatus: "candidate",
    });
    expect(result?.adjustments).toEqual([]);
  });

  it("turns a traced successful action into an observed bounded boost", async () => {
    const { service, user } = await fixture();
    const [result] = await service.recordBatch(
      user.id,
      [
        event({
          hookType: "after_tool_call",
          relation: "suggested_action",
          outcome: "success",
          confidence: 0.75,
          idempotencyKey: "action-success-1",
        }),
      ],
      actor,
    );
    expect(result?.signals[0]).toMatchObject({
      signalType: "action_completed",
      explicitness: "observed",
      applicationStatus: "applied",
    });
    expect(result?.adjustments[0]?.delta).toBe(0.09);
  });

  it("rejects trace IDs that do not belong to the user", async () => {
    const { service, user } = await fixture();
    await expect(
      service.recordBatch(
        user.id,
        [
          event({
            traceIds: ["99999999-9999-4999-8999-999999999999"],
          }),
        ],
        actor,
      ),
    ).rejects.toThrow("traceIds are unknown");
  });
});
