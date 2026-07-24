import { createHash } from "node:crypto";
import type {
  ActivityConsolidationResult,
  ActivityObservation,
  ActivityObservationInput,
  ContextCandidate,
  ContextCandidateType,
  User,
} from "../domain/types.js";
import type {
  ActivityContextStore,
  ContextCandidateUpsertInput,
} from "../repositories/activity-context-store.js";
import type { PilRepository } from "../repositories/pil-repository.js";
import type { EmbeddingProvider } from "./ai-gateway.js";

const CANDIDATE_VERSION = "activity-context-v1";
const RETENTION_DAYS = 14;
const INTEREST_SIMILARITY_THRESHOLD = 0.84;

interface ObservationCluster {
  type: ContextCandidateType;
  key: string;
  observations: ActivityObservation[];
  centroid: number[];
}

export interface ActivityContextServiceOptions {
  store: ActivityContextStore;
  repository: PilRepository;
  embeddingProvider: EmbeddingProvider;
  maxEmbeddingsPerRun?: number;
  maxObservationsConsidered?: number;
}

function digest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function cosine(left: number[], right: number[]): number {
  if (left.length !== right.length || left.length === 0) return 0;
  let dot = 0;
  let leftMagnitude = 0;
  let rightMagnitude = 0;
  for (let index = 0; index < left.length; index++) {
    const leftValue = left[index] ?? 0;
    const rightValue = right[index] ?? 0;
    dot += leftValue * rightValue;
    leftMagnitude += leftValue * leftValue;
    rightMagnitude += rightValue * rightValue;
  }
  if (leftMagnitude === 0 || rightMagnitude === 0) return 0;
  return dot / Math.sqrt(leftMagnitude * rightMagnitude);
}

function mean(vectors: number[][]): number[] {
  if (vectors.length === 0) return [];
  const result = Array.from({ length: vectors[0]?.length ?? 0 }, () => 0);
  for (const vector of vectors) {
    for (let index = 0; index < result.length; index++) {
      result[index] = (result[index] ?? 0) + (vector[index] ?? 0);
    }
  }
  return result.map((value) => value / vectors.length);
}

function localDay(date: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(
    parts.map((part) => [part.type, part.value]),
  );
  return `${values.year}-${values.month}-${values.day}`;
}

function buildProjectClusters(
  observations: ActivityObservation[],
): ObservationCluster[] {
  const grouped = new Map<string, ActivityObservation[]>();
  for (const observation of observations) {
    if (!observation.projectRef || !observation.embedding) continue;
    const key = observation.projectRef.normalize("NFKC").toLowerCase();
    grouped.set(key, [...(grouped.get(key) ?? []), observation]);
  }
  return [...grouped.entries()].map(([projectRef, records]) => ({
    type: "project",
    key: `project:${digest(projectRef).slice(0, 24)}`,
    observations: records,
    centroid: mean(records.flatMap((record) =>
      record.embedding ? [record.embedding] : []
    )),
  }));
}

function buildInterestClusters(
  observations: ActivityObservation[],
): ObservationCluster[] {
  const clusters: ObservationCluster[] = [];
  for (const observation of observations) {
    if (!observation.embedding) continue;
    const existing = clusters
      .map((cluster) => ({
        cluster,
        similarity: cosine(cluster.centroid, observation.embedding!),
      }))
      .filter(
        (candidate) =>
          candidate.similarity >= INTEREST_SIMILARITY_THRESHOLD,
      )
      .sort((left, right) => right.similarity - left.similarity)[0];
    if (existing) {
      existing.cluster.observations.push(observation);
      existing.cluster.centroid = mean(
        existing.cluster.observations.flatMap((record) =>
          record.embedding ? [record.embedding] : []
        ),
      );
      continue;
    }
    clusters.push({
      type: "interest",
      key: `interest:${observation.taskFingerprint.slice(0, 24)}`,
      observations: [observation],
      centroid: [...observation.embedding],
    });
  }
  return clusters.filter((cluster) => {
    const projects = new Set(
      cluster.observations
        .map((observation) => observation.projectRef)
        .filter((value): value is string => Boolean(value)),
    );
    return projects.size !== 1 || cluster.observations.some(
      (observation) => observation.projectRef === null,
    );
  });
}

function candidateInput(
  cluster: ObservationCluster,
  timezone: string,
): ContextCandidateUpsertInput {
  const observations = [...cluster.observations].sort(
    (left, right) =>
      left.observedAt.getTime() - right.observedAt.getTime() ||
      left.id.localeCompare(right.id),
  );
  const first = observations[0]!;
  const last = observations.at(-1)!;
  const distinctDayCount = new Set(
    observations.map((record) => localDay(record.observedAt, timezone)),
  ).size;
  const active =
    cluster.type === "project"
      ? observations.length >= 2
      : observations.length >= 3 && distinctDayCount >= 2;
  const confidence = Math.min(
    0.6,
    cluster.type === "project"
      ? 0.3 + observations.length * 0.06
      : 0.25 + observations.length * 0.05 + distinctDayCount * 0.03,
  );
  const projectRef = last.projectRef;
  const summary =
    cluster.type === "project"
      ? `近期持续在 ${projectRef ?? "同一项目"} 项目中工作。`
      : `近期多次任务涉及：${last.taskSummary}`;
  return {
    candidateType: cluster.type,
    candidateKey: cluster.key,
    summary,
    evidenceObservationIds: observations.map((record) => record.id),
    occurrenceCount: observations.length,
    distinctDayCount,
    confidence,
    status: active ? "active" : "observed",
    centroidEmbedding: cluster.centroid,
    embeddingModel: last.embeddingModel ?? "unknown",
    firstObservedAt: first.observedAt,
    lastObservedAt: last.observedAt,
    expiresAt: new Date(
      last.observedAt.getTime() + RETENTION_DAYS * 24 * 60 * 60_000,
    ),
    candidateVersion: CANDIDATE_VERSION,
  };
}

function contextValue(candidate: ContextCandidate): Record<string, unknown> {
  return {
    inference: "recent_repeated_activity",
    provisional: true,
    occurrenceCount: candidate.occurrenceCount,
    distinctDayCount: candidate.distinctDayCount,
    evidenceObservationIds: candidate.evidenceObservationIds,
    expiresAt: candidate.expiresAt.toISOString(),
  };
}

export class ActivityContextService {
  private readonly maxEmbeddingsPerRun: number;
  private readonly maxObservationsConsidered: number;

  constructor(private readonly options: ActivityContextServiceOptions) {
    this.maxEmbeddingsPerRun = options.maxEmbeddingsPerRun ?? 20;
    this.maxObservationsConsidered =
      options.maxObservationsConsidered ?? 200;
  }

  record(
    userId: string,
    observations: ActivityObservationInput[],
  ): Promise<{ accepted: number; created: number; duplicate: number }> {
    return this.options.store.recordObservations(userId, observations);
  }

  async consolidate(
    user: User,
    localDate: string,
    now = new Date(),
  ): Promise<ActivityConsolidationResult> {
    const created = await this.options.store.beginConsolidation(
      user.id,
      localDate,
    );
    const empty: ActivityConsolidationResult = {
      localDate,
      created,
      embedded: 0,
      observationsConsidered: 0,
      candidatesObserved: 0,
      candidatesActivated: 0,
      provisionalContextsCreated: 0,
    };
    if (!created) return empty;

    try {
      const pending = await this.options.store.listPendingObservations(
        user.id,
        this.maxEmbeddingsPerRun,
      );
      if (pending.length > 0) {
        const embeddings = await this.options.embeddingProvider.embed(
          pending.map((record) => record.taskSummary),
        );
        await this.options.store.saveObservationEmbeddings(
          user.id,
          pending.map((record, index) => ({
            observationId: record.id,
            embedding: embeddings[index] ?? [],
            model: this.options.embeddingProvider.model,
          })),
        );
      }

      const observations =
        await this.options.store.listRecentObservations(
          user.id,
          new Date(now.getTime() - RETENTION_DAYS * 24 * 60 * 60_000),
          this.maxObservationsConsidered,
        );
      const clusters = [
        ...buildProjectClusters(observations),
        ...buildInterestClusters(observations),
      ];
      let candidatesActivated = 0;
      let provisionalContextsCreated = 0;
      for (const cluster of clusters) {
        const candidate = await this.options.store.upsertCandidate(
          user.id,
          candidateInput(cluster, user.timezone),
        );
        if (candidate.status !== "active") continue;
        candidatesActivated += 1;
        const contextInput = {
          value: contextValue(candidate),
          summary: candidate.summary,
          sourceRef: `activity-candidate:${candidate.id}`,
          confidence: candidate.confidence,
          approvalStatus: "provisional" as const,
          effectiveFrom: candidate.firstObservedAt,
          effectiveTo: candidate.expiresAt,
        };
        const context = candidate.contextItemId
          ? await this.options.repository.supersedeContextItem(
              user.id,
              candidate.contextItemId,
              contextInput,
              { type: "system", id: "activity-consolidation" },
            )
          : await this.options.repository.createContextItem(
              user.id,
              {
                contextType: candidate.candidateType,
                key: candidate.candidateKey,
                ...contextInput,
                sourceType: "agent",
              },
              { type: "system", id: "activity-consolidation" },
            );
        await this.options.store.linkCandidateContext(
          user.id,
          candidate.id,
          context.id,
        );
        provisionalContextsCreated += 1;
      }

      const result: ActivityConsolidationResult = {
        localDate,
        created: true,
        embedded: pending.length,
        observationsConsidered: observations.length,
        candidatesObserved: clusters.length,
        candidatesActivated,
        provisionalContextsCreated,
      };
      await this.options.store.completeConsolidation(
        user.id,
        localDate,
        result,
      );
      return result;
    } catch (error) {
      await this.options.store.failConsolidation(
        user.id,
        localDate,
        error instanceof Error ? error.message : "Consolidation failed",
      );
      throw error;
    }
  }
}
