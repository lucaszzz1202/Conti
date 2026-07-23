import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { InMemoryPilRepository } from "./support/in-memory-repository.js";

describe("Context API", () => {
  let app: FastifyInstance;

  beforeEach(() => {
    app = buildApp({
      repository: new InMemoryPilRepository(),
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
      headers: {
        "x-actor-type": "user",
        "x-actor-id": "test-user",
      },
      payload: { timezone: "Asia/Shanghai", locale: "zh-CN" },
    });
    expect(response.statusCode).toBe(201);
    return response.json().data.id as string;
  }

  it("runs the complete context lifecycle with history and audit", async () => {
    const userId = await createUser();
    const createResponse = await app.inject({
      method: "POST",
      url: `/v1/users/${userId}/context`,
      headers: {
        "x-actor-type": "user",
        "x-actor-id": userId,
      },
      payload: {
        contextType: "goal",
        key: "primary_goal",
        value: { name: "Build PIL", status: "active" },
        summary: "Build the Personal Intelligence Layer",
        sourceType: "user",
        sourceRef: "onboarding",
        confidence: 1,
        approvalStatus: "approved",
      },
    });

    expect(createResponse.statusCode).toBe(201);
    const original = createResponse.json().data;
    expect(original.status).toBe("active");

    const updateResponse = await app.inject({
      method: "PATCH",
      url: `/v1/users/${userId}/context/${original.id}`,
      headers: {
        "x-actor-type": "user",
        "x-actor-id": userId,
      },
      payload: {
        value: { name: "Build PIL", status: "implementation" },
        summary: "PIL has entered implementation",
      },
    });

    expect(updateResponse.statusCode).toBe(200);
    const replacement = updateResponse.json().data;
    expect(replacement.id).not.toBe(original.id);
    expect(replacement.supersedesId).toBe(original.id);
    expect(replacement.status).toBe("active");

    const historyResponse = await app.inject({
      method: "GET",
      url: `/v1/users/${userId}/context?contextType=goal`,
    });
    const history = historyResponse.json().data as Array<{
      id: string;
      status: string;
    }>;
    expect(history).toHaveLength(2);
    expect(history.find((item) => item.id === original.id)?.status).toBe(
      "superseded",
    );

    const revokeResponse = await app.inject({
      method: "DELETE",
      url: `/v1/users/${userId}/context/${replacement.id}`,
      headers: {
        "x-actor-type": "user",
        "x-actor-id": userId,
      },
    });
    expect(revokeResponse.statusCode).toBe(200);
    expect(revokeResponse.json().data.status).toBe("revoked");

    const auditResponse = await app.inject({
      method: "GET",
      url: `/v1/users/${userId}/audit-events`,
    });
    const actions = (auditResponse.json().data as Array<{ action: string }>).map(
      (event) => event.action,
    );
    expect(actions).toEqual(
      expect.arrayContaining(["create", "update", "revoke"]),
    );
  });

  it("keeps context isolated between users", async () => {
    const firstUserId = await createUser();
    const secondUserId = await createUser();
    const created = await app.inject({
      method: "POST",
      url: `/v1/users/${firstUserId}/context`,
      payload: {
        contextType: "interest",
        key: "ai_agents",
        value: { topic: "AI Agents" },
        summary: "Interested in AI Agents",
        approvalStatus: "approved",
      },
    });
    const contextItemId = created.json().data.id as string;

    const crossUserUpdate = await app.inject({
      method: "PATCH",
      url: `/v1/users/${secondUserId}/context/${contextItemId}`,
      payload: { summary: "Should not be allowed" },
    });
    expect(crossUserUpdate.statusCode).toBe(404);

    const secondUserContext = await app.inject({
      method: "GET",
      url: `/v1/users/${secondUserId}/context`,
    });
    expect(secondUserContext.json().data).toEqual([]);
  });

  it("rejects invalid temporal ranges", async () => {
    const userId = await createUser();
    const response = await app.inject({
      method: "POST",
      url: `/v1/users/${userId}/context`,
      payload: {
        contextType: "state",
        key: "availability",
        value: { status: "busy" },
        summary: "Temporarily busy",
        effectiveFrom: "2026-07-24T00:00:00Z",
        effectiveTo: "2026-07-23T00:00:00Z",
      },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error).toBe("VALIDATION_ERROR");
  });

  it("reports health", async () => {
    const response = await app.inject({ method: "GET", url: "/health" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: "ok" });
  });
});
