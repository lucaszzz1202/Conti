import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import type { Actor, Brief, User } from "../src/domain/types.js";
import type {
  BriefService,
  GenerateBriefOptions,
} from "../src/services/brief-service.js";
import { InMemoryPilRepository } from "./support/in-memory-repository.js";

class StubBriefService implements BriefService {
  private brief: Brief | null = null;

  async generate(
    user: User,
    options: GenerateBriefOptions,
    _actor: Actor,
  ): Promise<{ brief: Brief; created: boolean; candidateCount: number }> {
    const created = this.brief === null;
    this.brief ??= {
      id: "11111111-1111-4111-8111-111111111111",
      userId: user.id,
      briefDate: options.briefDate ?? "2026-07-23",
      status: "ready",
      summary: "今日 Brief",
      generationVersion: "daily-brief-v1",
      generationModel: "stub-model",
      promptVersion: "daily-brief-editor-v1",
      inputEvaluationIds: [],
      generation: {},
      failureMessage: null,
      deliveredAt: null,
      createdAt: new Date("2026-07-23T00:00:00Z"),
      updatedAt: new Date("2026-07-23T00:00:00Z"),
      items: [],
    };
    return { brief: structuredClone(this.brief), created, candidateCount: 0 };
  }

  async getByDate(_userId: string, _briefDate: string): Promise<Brief> {
    if (!this.brief) throw new Error("Brief missing in stub");
    return structuredClone(this.brief);
  }

  async getToday(_user: User): Promise<Brief> {
    if (!this.brief) throw new Error("Brief missing in stub");
    return structuredClone(this.brief);
  }
}

describe("Brief API", () => {
  let app: FastifyInstance;

  beforeEach(() => {
    app = buildApp({
      repository: new InMemoryPilRepository(),
      briefService: new StubBriefService(),
      logger: false,
    });
  });

  afterEach(async () => {
    await app.close();
  });

  it("generates once and reads today or a specific date", async () => {
    const userResponse = await app.inject({
      method: "POST",
      url: "/v1/users",
      payload: {},
    });
    const userId = userResponse.json().data.id as string;
    const first = await app.inject({
      method: "POST",
      url: `/v1/users/${userId}/briefs/generate`,
      payload: { briefDate: "2026-07-23", itemLimit: 3 },
    });
    expect(first.statusCode).toBe(201);
    expect(first.json().data.brief).toMatchObject({
      briefDate: "2026-07-23",
      status: "ready",
    });

    const second = await app.inject({
      method: "POST",
      url: `/v1/users/${userId}/briefs/generate`,
      payload: { briefDate: "2026-07-23" },
    });
    expect(second.statusCode).toBe(200);
    expect(second.json().data.created).toBe(false);

    const today = await app.inject({
      method: "GET",
      url: `/v1/users/${userId}/briefs/today`,
    });
    expect(today.statusCode).toBe(200);
    expect(today.json().data.summary).toBe("今日 Brief");

    const dated = await app.inject({
      method: "GET",
      url: `/v1/users/${userId}/briefs/2026-07-23`,
    });
    expect(dated.statusCode).toBe(200);
    expect(dated.json().data.id).toBe(
      "11111111-1111-4111-8111-111111111111",
    );
  });

  it("rejects an invalid brief date before generation", async () => {
    const userResponse = await app.inject({
      method: "POST",
      url: "/v1/users",
      payload: {},
    });
    const response = await app.inject({
      method: "POST",
      url: `/v1/users/${userResponse.json().data.id}/briefs/generate`,
      payload: { briefDate: "2026-99-99" },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error).toBe("VALIDATION_ERROR");
  });
});
