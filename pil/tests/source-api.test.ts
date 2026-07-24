import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { UpstreamError } from "../src/domain/errors.js";
import type {
  ContextItem,
  ContextMatch,
  SourceItem,
  UpsertRelevanceEvaluationInput,
} from "../src/domain/types.js";
import type {
  FeedSource,
  FetchFeedInput,
  FetchFeedResult,
} from "../src/services/feed-source.js";
import type { RelevanceService } from "../src/services/relevance-engine.js";
import { InMemoryPilRepository } from "./support/in-memory-repository.js";

class StubFeedSource implements FeedSource {
  contentVersion = 1;
  shouldFail = false;

  async assertSafeUrl(): Promise<void> {}

  async fetchFeed(_input: FetchFeedInput): Promise<FetchFeedResult> {
    if (this.shouldFail) throw new UpstreamError("Feed unavailable");
    const fetchedAt = new Date("2026-07-23T00:00:00Z");
    return {
      etag: `"version-${this.contentVersion}"`,
      lastModified: "Thu, 23 Jul 2026 00:00:00 GMT",
      notModified: false,
      items: [
        {
          externalId: "item-1",
          sourceUrl: "https://example.com/items/1",
          title: "Agent platform update",
          contentText: `Version ${this.contentVersion}`,
          author: "Example Team",
          publishedAt: new Date("2026-07-22T12:00:00Z"),
          fetchedAt,
          contentHash: `${this.contentVersion}`.padStart(64, "a"),
          metadata: { categories: ["agents"] },
        },
        {
          externalId: "item-2",
          sourceUrl: "https://example.com/items/2",
          title: "Developer tools",
          contentText: "New developer tools",
          author: null,
          publishedAt: new Date("2026-07-22T11:00:00Z"),
          fetchedAt,
          contentHash: "b".repeat(64),
          metadata: {},
        },
      ],
    };
  }
}

class StubRelevanceService implements RelevanceService {
  readonly scoringVersion = "hybrid-rrf-judge-v1";
  readonly evaluatedTitles: string[] = [];

  async retrieveContexts(
    _userId: string,
    _query: string,
    contexts: ContextItem[],
    limit: number,
  ): Promise<ContextMatch[]> {
    return contexts.slice(0, limit).map((context) => ({
      contextItemId: context.id,
      contextType: context.contextType,
      approvalStatus: context.approvalStatus,
      summary: context.summary,
      score: 0.03,
      vectorSimilarity: 0.9,
      lexicalSimilarity: 0.5,
    }));
  }

  async evaluateSourceItem(
    _userId: string,
    item: SourceItem,
    contexts: ContextItem[],
  ): Promise<UpsertRelevanceEvaluationInput> {
    this.evaluatedTitles.push(item.title);
    const context = contexts[0];
    const relevant = item.title.includes("Agent") && context !== undefined;
    const relatedContextIds = relevant && context ? [context.id] : [];
    const judgement = {
      keep: relevant,
      importanceScore: relevant ? 0.8 : 0.2,
      userRelevanceScore: relevant ? 0.9 : 0.1,
      timeSensitivityScore: 0.7,
      actionValueScore: relevant ? 0.8 : 0.1,
      relatedContextIds,
      reasons: [
        relevant
          ? "该更新有证据支持其直接影响当前目标"
          : "没有证据表明该信息影响当前目标",
      ],
      evidence:
        relevant && context
          ? [
              {
                contextItemId: context.id,
                sourceQuote: item.title,
                contextQuote: context.summary,
                explanation: "来源与目标直接相关",
              },
            ]
          : [],
      uncertainty: 0.1,
    };
    return {
      sourceItemId: item.id,
      score: relevant ? 0.82 : 0,
      importanceScore: judgement.importanceScore,
      userRelevanceScore: judgement.userRelevanceScore,
      timeSensitivityScore: judgement.timeSensitivityScore,
      actionValueScore: judgement.actionValueScore,
      noveltyScore: 1,
      relatedContextIds,
      reasons: judgement.reasons,
      scoringVersion: this.scoringVersion,
      judgeModel: "stub-judge",
      promptVersion: "relevance-judge-v1",
      sourceContentHash: item.contentHash,
      judgement,
      retrieval: {
        embeddingModel: "stub-embedding",
        fusion: "rrf-k60",
      },
    };
  }
}

describe("Source API", () => {
  let app: FastifyInstance;
  let feedSource: StubFeedSource;
  let relevanceService: StubRelevanceService;

  beforeEach(() => {
    feedSource = new StubFeedSource();
    relevanceService = new StubRelevanceService();
    app = buildApp({
      repository: new InMemoryPilRepository(),
      feedSource,
      relevanceService,
      logger: false,
    });
  });

  afterEach(async () => {
    await app.close();
  });

  async function createUser(): Promise<string> {
    const response = await app.inject({
      method: "POST",
      url: "/v1/users",
      payload: {},
    });
    return response.json().data.id as string;
  }

  async function createConnection(userId: string): Promise<string> {
    const response = await app.inject({
      method: "POST",
      url: `/v1/users/${userId}/source-connections`,
      payload: {
        connectorType: "rss",
        displayName: "Example feed",
        feedUrl: "https://example.com/feed.xml",
      },
    });
    expect(response.statusCode).toBe(201);
    return response.json().data.id as string;
  }

  it("syncs, deduplicates, and updates feed items", async () => {
    const userId = await createUser();
    const connectionId = await createConnection(userId);

    const firstSync = await app.inject({
      method: "POST",
      url: `/v1/users/${userId}/source-connections/${connectionId}/sync`,
    });
    expect(firstSync.statusCode).toBe(200);
    expect(firstSync.json().data).toMatchObject({
      received: 2,
      created: 2,
      updated: 0,
      unchanged: 0,
    });
    expect(firstSync.json().data.changedItemIds).toHaveLength(2);

    const secondSync = await app.inject({
      method: "POST",
      url: `/v1/users/${userId}/source-connections/${connectionId}/sync`,
    });
    expect(secondSync.json().data).toMatchObject({
      received: 2,
      created: 0,
      updated: 0,
      unchanged: 2,
      changedItemIds: [],
    });

    feedSource.contentVersion = 2;
    const thirdSync = await app.inject({
      method: "POST",
      url: `/v1/users/${userId}/source-connections/${connectionId}/sync`,
    });
    expect(thirdSync.json().data).toMatchObject({
      received: 2,
      created: 0,
      updated: 1,
      unchanged: 1,
    });
    expect(thirdSync.json().data.changedItemIds).toHaveLength(1);

    const itemsResponse = await app.inject({
      method: "GET",
      url: `/v1/users/${userId}/source-items?connectionId=${connectionId}`,
    });
    expect(itemsResponse.json().data).toHaveLength(2);
    expect(itemsResponse.json().data[0].contentText).toBe("Version 2");

    const auditResponse = await app.inject({
      method: "GET",
      url: `/v1/users/${userId}/audit-events`,
    });
    const syncEvents = (
      auditResponse.json().data as Array<{
        resourceType: string;
        detail: { operation?: string };
      }>
    ).filter(
      (event) =>
        event.resourceType === "source_connection" &&
        event.detail.operation === "sync",
    );
    expect(syncEvents).toHaveLength(3);
  });

  it("prevents duplicate connections and cross-user access", async () => {
    const firstUserId = await createUser();
    const secondUserId = await createUser();
    const connectionId = await createConnection(firstUserId);

    const duplicate = await app.inject({
      method: "POST",
      url: `/v1/users/${firstUserId}/source-connections`,
      payload: {
        connectorType: "rss",
        displayName: "Duplicate",
        feedUrl: "https://example.com/feed.xml",
      },
    });
    expect(duplicate.statusCode).toBe(409);

    const crossUserSync = await app.inject({
      method: "POST",
      url: `/v1/users/${secondUserId}/source-connections/${connectionId}/sync`,
    });
    expect(crossUserSync.statusCode).toBe(404);
  });

  it("keeps framework request errors as client errors", async () => {
    const userId = await createUser();
    const connectionId = await createConnection(userId);
    const response = await app.inject({
      method: "POST",
      url: `/v1/users/${userId}/source-connections/${connectionId}/sync`,
      headers: { "content-type": "application/json" },
      payload: "",
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error).toBe("REQUEST_ERROR");
  });

  it("records an upstream synchronization failure", async () => {
    const userId = await createUser();
    const connectionId = await createConnection(userId);
    feedSource.shouldFail = true;

    const syncResponse = await app.inject({
      method: "POST",
      url: `/v1/users/${userId}/source-connections/${connectionId}/sync`,
    });
    expect(syncResponse.statusCode).toBe(502);
    expect(syncResponse.json().error).toBe("UPSTREAM_ERROR");

    const connectionsResponse = await app.inject({
      method: "GET",
      url: `/v1/users/${userId}/source-connections`,
    });
    expect(connectionsResponse.json().data[0]).toMatchObject({
      status: "error",
      lastError: "Feed unavailable",
    });
  });

  it("retrieves context and runs idempotent explainable evaluations", async () => {
    const userId = await createUser();
    const contextResponse = await app.inject({
      method: "POST",
      url: `/v1/users/${userId}/context`,
      payload: {
        contextType: "goal",
        key: "primary_goal",
        value: { topic: "AI agent platform" },
        summary: "Build an AI agent platform",
        approvalStatus: "approved",
      },
    });
    const contextItemId = contextResponse.json().data.id as string;
    const connectionId = await createConnection(userId);
    await app.inject({
      method: "POST",
      url: `/v1/users/${userId}/source-connections/${connectionId}/sync`,
    });

    const retrievalResponse = await app.inject({
      method: "GET",
      url: `/v1/users/${userId}/context/relevant?q=agent%20platform%20roadmap`,
    });
    expect(retrievalResponse.statusCode).toBe(200);
    expect(retrievalResponse.json().data[0]).toMatchObject({
      contextItemId,
      contextType: "goal",
    });

    const runEvaluation = () =>
      app.inject({
        method: "POST",
        url: `/v1/users/${userId}/relevance-evaluations/run`,
        payload: { connectionId },
      });
    const firstRun = await runEvaluation();
    expect(firstRun.statusCode).toBe(200);
    expect(firstRun.json().data).toMatchObject({
      evaluated: 2,
      scoringVersion: "hybrid-rrf-judge-v1",
    });
    expect(firstRun.json().data.evaluations[0]).toMatchObject({
      sourceItemId: expect.any(String),
      scoringVersion: "hybrid-rrf-judge-v1",
      judgeModel: "stub-judge",
    });
    expect(firstRun.json().data.evaluations[0].score).toBeGreaterThan(0);
    expect(firstRun.json().data.evaluations[0].relatedContextIds).toContain(
      contextItemId,
    );
    expect(relevanceService.evaluatedTitles).toEqual([
      "Developer tools",
      "Agent platform update",
    ]);

    await runEvaluation();
    const evaluationsResponse = await app.inject({
      method: "GET",
      url: `/v1/users/${userId}/relevance-evaluations?minimumScore=0.01`,
    });
    expect(evaluationsResponse.statusCode).toBe(200);
    expect(evaluationsResponse.json().data).toHaveLength(1);
    expect(evaluationsResponse.json().data[0].reasons[0]).toContain("目标");
    expect(
      evaluationsResponse.json().data[0].judgement.evidence[0],
    ).toMatchObject({ contextItemId });

    const allEvaluationsResponse = await app.inject({
      method: "GET",
      url: `/v1/users/${userId}/relevance-evaluations`,
    });
    expect(allEvaluationsResponse.json().data).toHaveLength(2);
  });
});
