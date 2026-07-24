import { describe, expect, it } from "vitest";
import type {
  Actor,
  BriefCandidate,
  RelevanceJudgement,
} from "../src/domain/types.js";
import type {
  BriefWriter,
  GeneratedBriefDraft,
} from "../src/services/ai-gateway.js";
import {
  BRIEF_GENERATION_VERSION,
  DailyBriefService,
} from "../src/services/brief-service.js";
import { RELEVANCE_SCORING_VERSION } from "../src/services/relevance-engine.js";
import { InMemoryPilRepository } from "./support/in-memory-repository.js";

const actor: Actor = { type: "user", id: "brief-test" };

class StubBriefWriter implements BriefWriter {
  calls = 0;
  invalidSelection = false;

  async generateBrief(input: {
    candidates: BriefCandidate[];
  }): Promise<GeneratedBriefDraft> {
    this.calls++;
    const candidate = input.candidates[0];
    return {
      summary: "今天有一项值得关注的更新。",
      items: [
        {
          relevanceEvaluationId: this.invalidSelection
            ? "99999999-9999-4999-8999-999999999999"
            : (candidate?.evaluation.id ?? ""),
          whatHappened: "Copilot 发布了新的使用指标看板。",
          whyItMatters: "这能帮助你衡量采用深度和开发者生产力。",
          impactType: "opportunity",
          suggestedAction: "花 20 分钟核对当前团队的采用率基线。",
          uncertainty: 0.1,
        },
      ],
    };
  }
}

async function fixture(withCandidate = true) {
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
      summary: "Improve GitHub Copilot metrics and developer productivity",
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
        externalId: "copilot-dashboard",
        sourceUrl: "https://example.com/copilot-dashboard",
        title: "New Copilot usage metrics impact dashboard",
        contentText:
          "The dashboard shows adoption depth and actionable next steps.",
        author: "GitHub",
        publishedAt: new Date("2026-07-22T12:00:00Z"),
        fetchedAt: new Date("2026-07-22T13:00:00Z"),
        contentHash: "a".repeat(64),
        metadata: {},
      },
    )
  ).item;
  if (withCandidate) {
    const judgement: RelevanceJudgement = {
      keep: true,
      importanceScore: 0.8,
      userRelevanceScore: 0.95,
      timeSensitivityScore: 0.8,
      actionValueScore: 0.9,
      relatedContextIds: [context.id],
      reasons: ["直接支持 Copilot 指标目标"],
      evidence: [
        {
          contextItemId: context.id,
          sourceQuote: "dashboard shows adoption depth",
          contextQuote: "Copilot metrics",
          explanation: "可用于衡量采用深度",
        },
      ],
      uncertainty: 0.2,
    };
    await repository.upsertRelevanceEvaluation(
      user.id,
      {
        sourceItemId: sourceItem.id,
        score: 0.9,
        importanceScore: 0.8,
        userRelevanceScore: 0.95,
        timeSensitivityScore: 0.8,
        actionValueScore: 0.9,
        noveltyScore: 0.7,
        relatedContextIds: [context.id],
        reasons: judgement.reasons,
        scoringVersion: RELEVANCE_SCORING_VERSION,
        judgeModel: "test-judge",
        promptVersion: "test-prompt",
        sourceContentHash: sourceItem.contentHash,
        judgement,
        retrieval: {},
      },
      actor,
    );
  }
  const writer = new StubBriefWriter();
  const service = new DailyBriefService({
    repository,
    writer,
    generationModel: "test-brief-model",
    lookbackHours: 72,
  });
  return { repository, user, context, sourceItem, writer, service };
}

describe("Daily brief service", () => {
  it("generates a traceable brief and is idempotent for the same day", async () => {
    const { user, context, sourceItem, writer, service } = await fixture();
    const first = await service.generate(
      user,
      { briefDate: "2026-07-23" },
      actor,
    );
    expect(first.created).toBe(true);
    expect(first.brief).toMatchObject({
      status: "ready",
      generationVersion: BRIEF_GENERATION_VERSION,
      generationModel: "test-brief-model",
    });
    expect(first.brief.items).toHaveLength(1);
    expect(first.brief.items[0]).toMatchObject({
      sourceItemId: sourceItem.id,
      relatedContextIds: [context.id],
      uncertainty: 0.2,
      citations: [
        {
          sourceUrl: sourceItem.sourceUrl,
          sourceItemId: sourceItem.id,
        },
      ],
    });

    const second = await service.generate(
      user,
      { briefDate: "2026-07-23" },
      actor,
    );
    expect(second.created).toBe(false);
    expect(second.brief.id).toBe(first.brief.id);
    expect(second.brief.items).toHaveLength(1);
    expect(writer.calls).toBe(1);
  });

  it("creates an empty ready brief when no evidence-backed candidates exist", async () => {
    const { user, writer, service } = await fixture(false);
    const result = await service.generate(
      user,
      { briefDate: "2026-07-23" },
      actor,
    );
    expect(result.brief.status).toBe("ready");
    expect(result.brief.items).toEqual([]);
    expect(result.brief.summary).toContain("没有足够相关");
    expect(writer.calls).toBe(0);
  });

  it("marks generation failed when the model selects an unknown evaluation", async () => {
    const { repository, user, writer, service } = await fixture();
    writer.invalidSelection = true;
    await expect(
      service.generate(user, { briefDate: "2026-07-23" }, actor),
    ).rejects.toThrow("did not select a valid candidate");
    const brief = await repository.getBriefByDate(
      user.id,
      "2026-07-23",
    );
    expect(brief?.status).toBe("failed");
  });
});
