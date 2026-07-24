import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../src/app.js";
import type { AgentContextService } from "../src/services/agent-context-service.js";
import { InMemoryPilRepository } from "./support/in-memory-repository.js";

describe("Agent context API", () => {
  let app: FastifyInstance;

  function createApp(agentAdapterToken?: string): FastifyInstance {
    const repository = new InMemoryPilRepository();
    const agentContextService = {
      resolve: vi.fn().mockImplementation((user, input) => ({
        resolutionId: "resolution-1",
        runtime: input.runtime,
        sessionId: input.sessionId,
        taskId: input.taskId,
        generatedAt: new Date("2026-07-24T03:00:00Z"),
        expiresAt: new Date("2026-07-24T03:30:00Z"),
        items: [],
        userId: user.id,
      })),
    } as unknown as AgentContextService;
    return buildApp({
      repository,
      agentContextService,
      ...(agentAdapterToken ? { agentAdapterToken } : {}),
      logger: false,
    });
  }

  beforeEach(() => {
    app = createApp();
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

  it("resolves task context for supported runtimes", async () => {
    const userId = await createUser();
    const response = await app.inject({
      method: "POST",
      url: `/v1/users/${userId}/agent-context/resolve`,
      payload: {
        runtime: "codex",
        sessionId: "session-1",
        taskId: "turn-1",
        taskText: "Review Copilot metrics",
        tokenBudget: 1_200,
        maxItems: 3,
      },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().data).toMatchObject({
      resolutionId: "resolution-1",
      runtime: "codex",
      sessionId: "session-1",
      taskId: "turn-1",
      items: [],
    });
  });

  it("rejects unsupported runtimes and unsafe budgets", async () => {
    const userId = await createUser();
    const response = await app.inject({
      method: "POST",
      url: `/v1/users/${userId}/agent-context/resolve`,
      payload: {
        runtime: "unknown",
        sessionId: "session-1",
        taskId: "turn-1",
        taskText: "Review Copilot metrics",
        tokenBudget: 100_000,
        maxItems: 10,
      },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error).toBe("VALIDATION_ERROR");
  });

  it("requires the configured bearer token before resolving users", async () => {
    await app.close();
    const token = "a".repeat(32);
    app = createApp(token);
    const userId = await createUser();
    const payload = {
      runtime: "codex",
      sessionId: "session-1",
      taskId: "turn-1",
      taskText: "Review Copilot metrics",
      tokenBudget: 1_200,
      maxItems: 3,
    };
    const missing = await app.inject({
      method: "POST",
      url: `/v1/users/${userId}/agent-context/resolve`,
      payload,
    });
    expect(missing.statusCode).toBe(401);
    expect(missing.headers["www-authenticate"]).toBe("Bearer");

    const wrong = await app.inject({
      method: "POST",
      url: `/v1/users/${userId}/agent-context/resolve`,
      headers: { authorization: `Bearer ${"b".repeat(32)}` },
      payload,
    });
    expect(wrong.statusCode).toBe(401);

    const authorized = await app.inject({
      method: "POST",
      url: `/v1/users/${userId}/agent-context/resolve`,
      headers: { authorization: `Bearer ${token}` },
      payload,
    });
    expect(authorized.statusCode).toBe(200);
  });
});
