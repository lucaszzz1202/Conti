import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { AgentHookService } from "../src/services/agent-hook-service.js";
import { InMemoryPilRepository } from "./support/in-memory-repository.js";

describe("Agent hook API", () => {
  let app: FastifyInstance;

  beforeEach(() => {
    const repository = new InMemoryPilRepository();
    app = buildApp({
      repository,
      agentHookService: new AgentHookService(repository),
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
    expect(response.statusCode).toBe(201);
    return response.json().data.id as string;
  }

  function contextInjectedEvent() {
    return {
      hookType: "on_context_injected",
      traceIds: [],
      sessionId: "session-api-1",
      taskId: "task-api-1",
      idempotencyKey: "context-injected-api-1",
      observedAt: "2026-07-24T02:00:00Z",
      relation: "context_available",
      confidence: 0.8,
      metadata: { runtime: "test" },
      hookVersion: "test-hook-v1",
    };
  }

  it("requires the configured bearer token", async () => {
    await app.close();
    const repository = new InMemoryPilRepository();
    app = buildApp({
      repository,
      agentHookService: new AgentHookService(repository),
      agentAdapterToken: "test-agent-adapter-token-at-least-32-chars",
      logger: false,
    });
    const userId = await createUser();

    const unauthorized = await app.inject({
      method: "POST",
      url: `/v1/users/${userId}/agent-events`,
      payload: { events: [contextInjectedEvent()] },
    });
    expect(unauthorized.statusCode).toBe(401);

    const authorized = await app.inject({
      method: "POST",
      url: `/v1/users/${userId}/agent-events`,
      headers: {
        authorization:
          "Bearer test-agent-adapter-token-at-least-32-chars",
      },
      payload: { events: [contextInjectedEvent()] },
    });
    expect(authorized.statusCode).toBe(202);
  });

  it("accepts a batch and makes retries idempotent", async () => {
    const userId = await createUser();
    const first = await app.inject({
      method: "POST",
      url: `/v1/users/${userId}/agent-events`,
      headers: {
        "x-actor-type": "agent",
        "x-actor-id": "test-runtime",
      },
      payload: { events: [contextInjectedEvent()] },
    });
    expect(first.statusCode).toBe(202);
    expect(first.json().data).toMatchObject({
      accepted: 1,
      created: 1,
      duplicate: 0,
    });
    expect(first.json().data.results[0]).toMatchObject({
      created: true,
      signals: [],
      adjustments: [],
    });

    const retry = await app.inject({
      method: "POST",
      url: `/v1/users/${userId}/agent-events`,
      payload: { events: [contextInjectedEvent()] },
    });
    expect(retry.statusCode).toBe(202);
    expect(retry.json().data).toMatchObject({
      accepted: 1,
      created: 0,
      duplicate: 1,
    });
  });

  it("rejects tool events without outcomes", async () => {
    const userId = await createUser();
    const response = await app.inject({
      method: "POST",
      url: `/v1/users/${userId}/agent-events`,
      payload: {
        events: [
          {
            ...contextInjectedEvent(),
            hookType: "after_tool_call",
            idempotencyKey: "invalid-tool-1",
          },
        ],
      },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error).toBe("VALIDATION_ERROR");
  });

  it("rejects ungrounded explicit feedback", async () => {
    const userId = await createUser();
    const response = await app.inject({
      method: "POST",
      url: `/v1/users/${userId}/agent-events`,
      payload: {
        events: [
          {
            ...contextInjectedEvent(),
            hookType: "after_turn",
            relation: "explicit_feedback",
            explicitSignal: "irrelevant",
            idempotencyKey: "invalid-explicit-1",
          },
        ],
      },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error).toBe("VALIDATION_ERROR");
  });
});
