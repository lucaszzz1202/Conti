import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../src/app.js";
import type { ControlPlaneService } from "../src/services/control-plane-service.js";
import { InMemoryPilRepository } from "./support/in-memory-repository.js";

describe("Control plane API", () => {
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
  });

  async function setup() {
    const repository = new InMemoryPilRepository();
    const user = await repository.createUser(
      { timezone: "Asia/Shanghai", locale: "zh-CN" },
      { type: "user", id: "test" },
    );
    const snapshot = vi.fn().mockResolvedValue({
      user,
      stats: {
        activeContexts: 2,
        provisionalContexts: 1,
        reviewCandidates: 1,
        exposures7d: 3,
        outcomes7d: 1,
      },
      contexts: [],
      candidates: [],
      exposures: [],
    });
    const createContext = vi.fn().mockImplementation((_user, input) =>
      repository.createContextItem(user.id, input, {
        type: "user",
        id: "test",
      }),
    );
    const revokeContext = vi.fn();
    const decideCandidate = vi.fn().mockResolvedValue({
      action: "approve",
      created: true,
      candidateId: "a26766dc-34d4-48af-b53d-0dbf1db7ce87",
      candidateStatus: "approved",
      contextItemId: null,
    });
    const service = {
      snapshot,
      createContext,
      revokeContext,
      decideCandidate,
    } as unknown as ControlPlaneService;
    app = buildApp({
      repository,
      controlPlaneService: service,
      controlUserId: user.id,
      logger: false,
    });
    const page = await app.inject({ method: "GET", url: "/control" });
    const setCookie = page.headers["set-cookie"]!;
    const cookie = (Array.isArray(setCookie) ? setCookie[0]! : setCookie)
      .split(";", 1)[0]!;
    const csrf = page.body.match(
      /<meta name="pil-csrf" content="([0-9a-f]+)">/,
    )?.[1];
    expect(csrf).toBeTruthy();
    return { page, cookie, csrf: csrf!, snapshot, createContext, decideCandidate };
  }

  it("serves a private control page and rejects API calls without its session", async () => {
    const { page } = await setup();
    expect(page.statusCode).toBe(200);
    expect(page.headers["content-security-policy"]).toContain(
      "frame-ancestors 'none'",
    );
    expect(page.headers["x-frame-options"]).toBe("DENY");
    expect(page.body).toContain("PIL Control Plane");

    const response = await app!.inject({
      method: "GET",
      url: "/v1/control/snapshot",
    });
    expect(response.statusCode).toBe(401);
  });

  it("uses the server-bound user for reads and writes", async () => {
    const { cookie, csrf, snapshot, createContext } = await setup();
    const headers = {
      cookie,
      "x-pil-control-csrf": csrf,
    };
    const read = await app!.inject({
      method: "GET",
      url: "/v1/control/snapshot",
      headers,
    });
    expect(read.statusCode).toBe(200);
    expect(read.json().data.stats.activeContexts).toBe(2);
    expect(snapshot).toHaveBeenCalledOnce();

    const create = await app!.inject({
      method: "POST",
      url: "/v1/control/contexts",
      headers,
      payload: {
        contextType: "preference",
        key: "quiet-feedback",
        summary: "Do not interrupt active agent tasks",
        value: { channel: "email" },
        confidence: 1,
      },
    });
    expect(create.statusCode).toBe(201);
    expect(create.json().data.approvalStatus).toBe("approved");
    expect(createContext).toHaveBeenCalledWith(
      expect.objectContaining({ id: expect.any(String) }),
      expect.objectContaining({
        sourceType: "user",
        sourceRef: "control-plane",
      }),
    );
  });

  it("passes explicit candidate decisions through the control service", async () => {
    const { cookie, csrf, decideCandidate } = await setup();
    const candidateId = "a26766dc-34d4-48af-b53d-0dbf1db7ce87";
    const response = await app!.inject({
      method: "POST",
      url: `/v1/control/candidates/${candidateId}/decision`,
      headers: {
        cookie,
        "x-pil-control-csrf": csrf,
      },
      payload: { action: "approve" },
    });
    expect(response.statusCode).toBe(200);
    expect(decideCandidate).toHaveBeenCalledWith(
      expect.objectContaining({ id: expect.any(String) }),
      candidateId,
      "approve",
    );
  });
});
