import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../src/app.js";
import type { TaskContextService } from "../src/services/task-context-service.js";
import { InMemoryPilRepository } from "./support/in-memory-repository.js";

describe("Task Context usage API", () => {
  let app: FastifyInstance;
  const search = vi.fn().mockResolvedValue({
    usageTraceId: "11111111-1111-4111-8111-111111111111",
    generatedAt: new Date("2026-07-27T00:00:00Z"),
    contexts: [],
  });
  const recordOutcome = vi.fn().mockResolvedValue({
    usageTraceId: "11111111-1111-4111-8111-111111111111",
    created: true,
    affectedCandidates: 0,
  });

  beforeEach(() => {
    search.mockClear();
    recordOutcome.mockClear();
    app = buildApp({
      repository: new InMemoryPilRepository(),
      taskContextService: {
        search,
        recordOutcome,
      } as unknown as TaskContextService,
      agentAdapterToken: "test-adapter-token",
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
      payload: { timezone: "Asia/Shanghai", locale: "zh-CN" },
    });
    return response.json().data.id as string;
  }

  it("authenticates search and outcome recording", async () => {
    const userId = await createUser();
    const unauthorized = await app.inject({
      method: "POST",
      url: `/v1/users/${userId}/context-exposures/search`,
      payload: {
        runtime: "codex",
        query: "Continue PIL",
      },
    });
    expect(unauthorized.statusCode).toBe(401);

    const headers = {
      authorization: "Bearer test-adapter-token",
    };
    const searched = await app.inject({
      method: "POST",
      url: `/v1/users/${userId}/context-exposures/search`,
      headers,
      payload: {
        runtime: "codex",
        query: "Continue PIL",
        projectRef: "Conti",
        maxItems: 3,
      },
    });
    expect(searched.statusCode).toBe(200);
    expect(searched.json().data.usageTraceId).toBe(
      "11111111-1111-4111-8111-111111111111",
    );

    const outcome = await app.inject({
      method: "POST",
      url: `/v1/users/${userId}/context-usage-outcomes`,
      headers,
      payload: {
        runtime: "codex",
        usageTraceId: "11111111-1111-4111-8111-111111111111",
        contextItemIds: [
          "22222222-2222-4222-8222-222222222222",
        ],
        outcome: "used",
        confidence: 0.5,
        idempotencyKey: "mcp-outcome-1",
        reportedAt: "2026-07-27T00:00:00Z",
      },
    });
    expect(outcome.statusCode).toBe(202);
    expect(recordOutcome).toHaveBeenCalledWith(
      expect.objectContaining({ id: userId }),
      expect.objectContaining({
        outcome: "used",
        confidence: 0.5,
      }),
    );
  });

  it("rejects overconfident agent attribution", async () => {
    const userId = await createUser();
    const response = await app.inject({
      method: "POST",
      url: `/v1/users/${userId}/context-usage-outcomes`,
      headers: {
        authorization: "Bearer test-adapter-token",
      },
      payload: {
        runtime: "codex",
        usageTraceId: "11111111-1111-4111-8111-111111111111",
        contextItemIds: [
          "22222222-2222-4222-8222-222222222222",
        ],
        outcome: "helpful",
        confidence: 0.8,
        idempotencyKey: "mcp-outcome-2",
        reportedAt: "2026-07-27T00:00:00Z",
      },
    });
    expect(response.statusCode).toBe(400);
    expect(recordOutcome).not.toHaveBeenCalled();
  });
});
