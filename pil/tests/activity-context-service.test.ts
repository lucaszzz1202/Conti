import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type {
  ActivityConsolidationResult,
  ActivityObservation,
  ActivityObservationInput,
  ContextCandidate,
} from "../src/domain/types.js";
import type {
  ActivityContextStore,
  ContextCandidateUpsertInput,
} from "../src/repositories/activity-context-store.js";
import { ActivityContextService } from "../src/services/activity-context-service.js";
import { InMemoryPilRepository } from "./support/in-memory-repository.js";

class MemoryActivityStore implements ActivityContextStore {
  observations: ActivityObservation[] = [];
  candidates: ContextCandidate[] = [];
  runs = new Set<string>();

  async recordObservations(
    userId: string,
    inputs: ActivityObservationInput[],
  ) {
    let created = 0;
    for (const input of inputs) {
      if (
        this.observations.some(
          (record) =>
            record.userId === userId &&
            record.idempotencyKey === input.idempotencyKey,
        )
      ) {
        continue;
      }
      this.observations.push({
        ...input,
        id: randomUUID(),
        userId,
        embedding: null,
        embeddingModel: null,
        embeddedAt: null,
        createdAt: new Date(),
      });
      created += 1;
    }
    return {
      accepted: inputs.length,
      created,
      duplicate: inputs.length - created,
    };
  }

  async beginConsolidation(userId: string, localDate: string) {
    const key = `${userId}:${localDate}`;
    if (this.runs.has(key)) return false;
    this.runs.add(key);
    return true;
  }

  async completeConsolidation(
    _userId: string,
    _localDate: string,
    _result: ActivityConsolidationResult,
  ) {}

  async failConsolidation() {}

  async listPendingObservations(userId: string, limit: number) {
    return this.observations
      .filter(
        (record) => record.userId === userId && !record.embedding,
      )
      .slice(0, limit);
  }

  async saveObservationEmbeddings(
    userId: string,
    records: Array<{
      observationId: string;
      embedding: number[];
      model: string;
    }>,
  ) {
    for (const record of records) {
      const observation = this.observations.find(
        (candidate) =>
          candidate.userId === userId &&
          candidate.id === record.observationId,
      );
      if (!observation) continue;
      observation.embedding = [...record.embedding];
      observation.embeddingModel = record.model;
      observation.embeddedAt = new Date();
    }
  }

  async listRecentObservations(
    userId: string,
    since: Date,
    limit: number,
  ) {
    return this.observations
      .filter(
        (record) =>
          record.userId === userId &&
          record.observedAt >= since &&
          record.embedding !== null,
      )
      .slice(0, limit);
  }

  async upsertCandidate(
    userId: string,
    input: ContextCandidateUpsertInput,
  ) {
    const existing = this.candidates.find(
      (candidate) =>
        candidate.userId === userId &&
        candidate.candidateKey === input.candidateKey,
    );
    const now = new Date();
    if (existing) {
      Object.assign(existing, input, { updatedAt: now });
      return structuredClone(existing);
    }
    const candidate: ContextCandidate = {
      ...input,
      id: randomUUID(),
      userId,
      contextItemId: null,
      createdAt: now,
      updatedAt: now,
    };
    this.candidates.push(candidate);
    return structuredClone(candidate);
  }

  async linkCandidateContext(
    userId: string,
    candidateId: string,
    contextItemId: string,
  ) {
    const candidate = this.candidates.find(
      (record) => record.userId === userId && record.id === candidateId,
    );
    if (candidate) candidate.contextItemId = contextItemId;
  }
}

function observation(input: {
  key: string;
  at: string;
  summary?: string;
  projectRef?: string | null;
}): ActivityObservationInput {
  return {
    runtime: "codex",
    sessionId: `session-${input.key}`,
    taskId: `task-${input.key}`,
    idempotencyKey: `observation-${input.key}`,
    observedAt: new Date(input.at),
    outcome: "unknown",
    taskSummary: input.summary ?? "Implement activity observation",
    taskFingerprint: input.key.padEnd(64, "0").slice(0, 64),
    projectRef: input.projectRef ?? null,
    metadata: {},
    observationVersion: "test-v1",
  };
}

async function setup() {
  const repository = new InMemoryPilRepository();
  const user = await repository.createUser(
    { timezone: "Asia/Shanghai", locale: "zh-CN" },
    { type: "user", id: "test" },
  );
  const store = new MemoryActivityStore();
  const service = new ActivityContextService({
    store,
    repository,
    embeddingProvider: {
      model: "test-embedding",
      dimensions: 2,
      embed: async (texts: string[]) =>
        texts.map((text) =>
          text.includes("unrelated") ? [0, 1] : [1, 0]
        ),
    },
  });
  return { repository, user, store, service };
}

describe("ActivityContextService", () => {
  it("keeps a single task as an unapproved candidate", async () => {
    const { repository, user, store, service } = await setup();
    await service.record(user.id, [
      observation({
        key: "one",
        at: "2026-07-23T03:00:00Z",
        projectRef: "Conti",
      }),
    ]);

    const result = await service.consolidate(
      user,
      "2026-07-23",
      new Date("2026-07-23T10:00:00Z"),
    );

    expect(result).toMatchObject({
      embedded: 1,
      candidatesObserved: 1,
      candidatesActivated: 0,
      provisionalContextsCreated: 0,
    });
    expect(store.candidates[0]?.status).toBe("observed");
    expect(
      await repository.listContextItems(user.id, { status: "active" }),
    ).toEqual([]);
  });

  it("promotes repeated project work only as expiring provisional context", async () => {
    const { repository, user, service } = await setup();
    await service.record(user.id, [
      observation({
        key: "one",
        at: "2026-07-23T03:00:00Z",
        projectRef: "Conti",
      }),
    ]);
    await service.consolidate(
      user,
      "2026-07-23",
      new Date("2026-07-23T10:00:00Z"),
    );
    await service.record(user.id, [
      observation({
        key: "two",
        at: "2026-07-24T03:00:00Z",
        projectRef: "Conti",
      }),
    ]);

    const result = await service.consolidate(
      user,
      "2026-07-24",
      new Date("2026-07-24T10:00:00Z"),
    );
    const contexts = await repository.listContextItems(user.id, {
      status: "active",
    });

    expect(result).toMatchObject({
      candidatesActivated: 1,
      provisionalContextsCreated: 1,
    });
    expect(contexts).toHaveLength(1);
    expect(contexts[0]).toMatchObject({
      contextType: "project",
      approvalStatus: "provisional",
      status: "active",
      sourceType: "agent",
    });
    expect(contexts[0]!.confidence).toBeLessThanOrEqual(0.6);
    expect(contexts[0]!.effectiveTo).not.toBeNull();
  });

  it("requires repeated interest evidence across at least two days", async () => {
    const { repository, user, service } = await setup();
    await service.record(user.id, [
      observation({ key: "one", at: "2026-07-23T03:00:00Z" }),
      observation({ key: "two", at: "2026-07-23T05:00:00Z" }),
    ]);
    await service.consolidate(
      user,
      "2026-07-23",
      new Date("2026-07-23T10:00:00Z"),
    );
    expect(
      await repository.listContextItems(user.id, { status: "active" }),
    ).toHaveLength(0);

    await service.record(user.id, [
      observation({ key: "three", at: "2026-07-24T03:00:00Z" }),
    ]);
    const result = await service.consolidate(
      user,
      "2026-07-24",
      new Date("2026-07-24T10:00:00Z"),
    );
    const contexts = await repository.listContextItems(user.id, {
      status: "active",
    });

    expect(result.candidatesActivated).toBe(1);
    expect(contexts[0]).toMatchObject({
      contextType: "interest",
      approvalStatus: "provisional",
    });
  });

  it("runs consolidation at most once per local date", async () => {
    const { user, service } = await setup();
    const first = await service.consolidate(
      user,
      "2026-07-24",
      new Date("2026-07-24T10:00:00Z"),
    );
    const second = await service.consolidate(
      user,
      "2026-07-24",
      new Date("2026-07-24T10:05:00Z"),
    );
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
  });
});
