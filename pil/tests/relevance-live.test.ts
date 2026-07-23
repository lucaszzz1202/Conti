import { describe, expect, it } from "vitest";
import type { Actor } from "../src/domain/types.js";
import { OpenAiCompatibleGateway } from "../src/services/ai-gateway.js";
import { HybridRelevanceService } from "../src/services/relevance-engine.js";
import { InMemoryPilRepository } from "./support/in-memory-repository.js";

const hasGateway = Boolean(
  process.env.AI_GATEWAY_BASE_URL && process.env.AI_GATEWAY_API_KEY,
);
const actor: Actor = { type: "system", id: "live-relevance-benchmark" };

describe.runIf(hasGateway)("Live relevance quality gate", () => {
  it(
    "separates actionable matches from shared-brand and unrelated noise",
    async () => {
      const repository = new InMemoryPilRepository();
      const user = await repository.createUser(
        { timezone: "Asia/Shanghai", locale: "zh-CN" },
        actor,
      );
      const contexts = await Promise.all([
        repository.createContextItem(
          user.id,
          {
            contextType: "goal",
            key: "copilot_productivity",
            value: { metric: "adoption and developer productivity" },
            summary:
              "Improve GitHub Copilot usage metrics and developer productivity",
            sourceType: "user",
            sourceRef: "benchmark",
            confidence: 1,
            approvalStatus: "approved",
            effectiveFrom: new Date("2026-07-01T00:00:00Z"),
            effectiveTo: null,
          },
          actor,
        ),
        repository.createContextItem(
          user.id,
          {
            contextType: "project",
            key: "pil_retrieval",
            value: { stack: ["PostgreSQL", "pgvector", "RSS"] },
            summary:
              "Build Personal Intelligence Layer hybrid retrieval with pgvector",
            sourceType: "user",
            sourceRef: "benchmark",
            confidence: 1,
            approvalStatus: "approved",
            effectiveFrom: new Date("2026-07-01T00:00:00Z"),
            effectiveTo: null,
          },
          actor,
        ),
      ]);
      const connection = await repository.createSourceConnection(
        user.id,
        {
          connectorType: "rss",
          displayName: "Benchmark",
          feedUrl: "https://example.com/benchmark.xml",
        },
        actor,
      );
      const cases = [
        {
          id: "copilot-dashboard",
          title: "New Copilot usage metrics impact dashboard",
          content:
            "The dashboard shows adoption depth, pull request merge velocity, and actionable next steps for licensed-but-not-engaged users.",
          expectedContext: contexts[0]?.id,
        },
        {
          id: "pgvector-index",
          title: "pgvector improves HNSW index build performance",
          content:
            "The release reduces vector index build time and memory for PostgreSQL semantic retrieval workloads.",
          expectedContext: contexts[1]?.id,
        },
        {
          id: "ghes-support",
          title: "GHES changes support bundle upload requirements",
          content:
            "Administrators must patch GitHub Enterprise Server before uploading support bundles.",
          expectedContext: null,
        },
        {
          id: "weather",
          title: "Shanghai weather forecast",
          content: "Rain is expected tomorrow afternoon.",
          expectedContext: null,
        },
      ] as const;
      const gateway = new OpenAiCompatibleGateway({
        baseUrl: process.env.AI_GATEWAY_BASE_URL as string,
        apiKey: process.env.AI_GATEWAY_API_KEY as string,
        embeddingModel:
          process.env.EMBEDDING_MODEL ?? "text-embedding-v4",
        embeddingDimensions: Number(
          process.env.EMBEDDING_DIMENSIONS ?? "1024",
        ),
        judgeModel: process.env.JUDGE_MODEL ?? "gpt-5.4-mini",
        timeoutMs: 90_000,
      });
      const service = new HybridRelevanceService({
        repository,
        embeddingProvider: gateway,
        judge: gateway,
        judgeModel: gateway.judgementModel,
      });

      let truePositives = 0;
      let falsePositives = 0;
      let falseNegatives = 0;
      let supportedContextMatches = 0;
      for (const [index, benchmarkCase] of cases.entries()) {
        const item = (
          await repository.upsertSourceItem(
            user.id,
            connection.id,
            {
              externalId: benchmarkCase.id,
              sourceUrl: `https://example.com/${benchmarkCase.id}`,
              title: benchmarkCase.title,
              contentText: benchmarkCase.content,
              author: "Benchmark",
              publishedAt: new Date(
                Date.UTC(2026, 6, 20 + index, 8, 0, 0),
              ),
              fetchedAt: new Date("2026-07-23T12:00:00Z"),
              contentHash: String(index).padStart(64, "a"),
              metadata: {},
            },
          )
        ).item;
        const evaluation = await service.evaluateSourceItem(
          user.id,
          item,
          contexts,
          new Date("2026-07-23T12:00:00Z"),
        );
        const expectedPositive = benchmarkCase.expectedContext !== null;
        const predictedPositive = evaluation.score > 0;
        if (expectedPositive && predictedPositive) truePositives++;
        if (!expectedPositive && predictedPositive) falsePositives++;
        if (expectedPositive && !predictedPositive) falseNegatives++;
        if (
          benchmarkCase.expectedContext &&
          evaluation.relatedContextIds.includes(
            benchmarkCase.expectedContext,
          )
        ) {
          supportedContextMatches++;
        }
      }

      const precision =
        truePositives / Math.max(1, truePositives + falsePositives);
      const recall =
        truePositives / Math.max(1, truePositives + falseNegatives);
      const contextRecall = supportedContextMatches / 2;
      expect(precision).toBeGreaterThanOrEqual(0.9);
      expect(recall).toBeGreaterThanOrEqual(0.75);
      expect(contextRecall).toBeGreaterThanOrEqual(0.75);
    },
    180_000,
  );
});
