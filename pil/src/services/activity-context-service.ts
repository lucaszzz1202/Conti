import { createHash } from "node:crypto";
import type {
  ActivityConsolidationResult,
  ActivityObservation,
  ActivityObservationInput,
  ContextCandidate,
  ContextCandidateDirectiveAction,
  ContextCandidateDirectiveInput,
  ContextCandidateDirectiveResult,
  ContextCandidateType,
  ContextItem,
  User,
} from "../domain/types.js";
import { NotFoundError } from "../domain/errors.js";
import type {
  ActivityContextStore,
  ContextCandidateUpsertInput,
} from "../repositories/activity-context-store.js";
import type { PilRepository } from "../repositories/pil-repository.js";
import type { EmbeddingProvider } from "./ai-gateway.js";

const CANDIDATE_VERSION = "activity-context-v1";
const RETENTION_DAYS = 14;
const INTEREST_SIMILARITY_THRESHOLD = 0.84;
const DIRECTIVE_VERSION = "explicit-context-directive-v1";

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

function projectCandidateKey(projectRef: string): string {
  return `project:${digest(
    projectRef.normalize("NFKC").toLowerCase(),
  ).slice(0, 24)}`;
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
    key: projectCandidateKey(projectRef),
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

function effectiveConfidence(candidate: ContextCandidate): number {
  return Math.max(
    0.1,
    Math.min(0.65, candidate.confidence + candidate.lifecycleScore),
  );
}

function contextNeedsRefresh(
  context: ContextItem,
  candidate: ContextCandidate,
  confidence: number,
): boolean {
  const value =
    context.value && typeof context.value === "object"
      ? context.value as Record<string, unknown>
      : {};
  return (
    context.approvalStatus !== "provisional" ||
    context.summary !== candidate.summary ||
    Math.abs(context.confidence - confidence) > 0.0001 ||
    context.effectiveFrom.getTime() !==
      candidate.lastObservedAt.getTime() ||
    context.effectiveTo?.getTime() !== candidate.expiresAt.getTime() ||
    value.occurrenceCount !== candidate.occurrenceCount ||
    value.distinctDayCount !== candidate.distinctDayCount
  );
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

  async applyDirectives(
    user: User,
    directives: ContextCandidateDirectiveInput[],
  ): Promise<ContextCandidateDirectiveResult[]> {
    const results: ContextCandidateDirectiveResult[] = [];
    for (const directive of directives) {
      const candidateKey = projectCandidateKey(directive.projectRef);
      let candidate = await this.options.store.findCandidateByKey(
        user.id,
        candidateKey,
      );
      if (!candidate) {
        const [embedding] = await this.options.embeddingProvider.embed([
          directive.statement,
        ]);
        if (!embedding) throw new Error("Directive embedding was not returned");
        candidate = await this.options.store.upsertCandidate(user.id, {
          candidateType: "project",
          candidateKey,
          summary: directive.statement,
          evidenceObservationIds: [],
          occurrenceCount: 1,
          distinctDayCount: 1,
          confidence: 0.45,
          status: "observed",
          centroidEmbedding: embedding,
          embeddingModel: this.options.embeddingProvider.model,
          firstObservedAt: directive.observedAt,
          lastObservedAt: directive.observedAt,
          expiresAt: new Date(
            directive.observedAt.getTime() +
              RETENTION_DAYS * 24 * 60 * 60_000,
          ),
          candidateVersion: DIRECTIVE_VERSION,
        });
      }

      const signalType =
        directive.action === "approve"
          ? "explicit_approve"
          : "explicit_reject";
      const signalCreated =
        await this.options.store.recordCandidateSignal(user.id, {
          candidateId: candidate.id,
          signalType,
          polarity: "decisive",
          weight: directive.action === "approve" ? 1 : -1,
          sourceType: "user_directive",
          idempotencyKey: directive.idempotencyKey,
          evidence: {
            runtime: directive.runtime,
            sessionId: directive.sessionId,
            taskId: directive.taskId,
            statement: directive.statement,
            directiveVersion: directive.directiveVersion,
          },
        });
      if (!signalCreated) {
        const current = await this.options.store.findCandidateByKey(
          user.id,
          candidateKey,
        );
        results.push({
          action: directive.action,
          created: false,
          candidateId: current?.id ?? candidate.id,
          candidateStatus: current?.status ?? candidate.status,
          contextItemId: current?.contextItemId ?? candidate.contextItemId,
        });
        continue;
      }

      try {
        const contexts = await this.options.repository.listContextItems(
          user.id,
          {},
        );
        const currentContext = candidate.contextItemId
          ? contexts.find((context) => context.id === candidate!.contextItemId)
          : undefined;
        if (directive.action === "reject") {
          if (
            currentContext &&
            ["active", "pending"].includes(currentContext.status)
          ) {
            await this.options.repository.revokeContextItem(
              user.id,
              currentContext.id,
              { type: "user", id: `pil-${directive.runtime}-adapter` },
            );
          }
          candidate = await this.options.store.updateCandidateDecision(
            user.id,
            candidate.id,
            {
              status: "rejected",
              decidedAt: directive.observedAt,
            },
          );
        } else {
          candidate = await this.options.store.updateCandidateDecision(
            user.id,
            candidate.id,
            {
              status: "approved",
              summary: directive.statement,
              confidence: 1,
              decidedAt: directive.observedAt,
            },
          );
          const contextInput = {
            value: {
              ...contextValue(candidate),
              provisional: false,
              explicitUserDirective: true,
              statement: directive.statement,
            },
            summary: directive.statement,
            sourceType: "user" as const,
            sourceRef: `activity-candidate:${candidate.id}`,
            confidence: 1,
            approvalStatus: "approved" as const,
            effectiveFrom: directive.observedAt,
            effectiveTo: null,
          };
          const context =
            currentContext &&
            ["active", "pending"].includes(currentContext.status)
              ? await this.options.repository.supersedeContextItem(
                  user.id,
                  currentContext.id,
                  contextInput,
                  { type: "user", id: `pil-${directive.runtime}-adapter` },
                )
              : await this.options.repository.createContextItem(
                  user.id,
                  {
                    contextType: "project",
                    key: candidate.candidateKey,
                    ...contextInput,
                  },
                  { type: "user", id: `pil-${directive.runtime}-adapter` },
                );
          await this.options.store.linkCandidateContext(
            user.id,
            candidate.id,
            context.id,
          );
          candidate = {
            ...candidate,
            contextItemId: context.id,
          };
        }
        results.push({
          action: directive.action,
          created: true,
          candidateId: candidate.id,
          candidateStatus: candidate.status,
          contextItemId: candidate.contextItemId,
        });
      } catch (error) {
        await this.options.store.removeCandidateSignal(
          user.id,
          directive.idempotencyKey,
        );
        throw error;
      }
    }
    return results;
  }

  async applyControlDecision(
    user: User,
    candidateId: string,
    action: ContextCandidateDirectiveAction,
    now = new Date(),
  ): Promise<ContextCandidateDirectiveResult> {
    let candidate = await this.options.store.findCandidateById(
      user.id,
      candidateId,
    );
    if (!candidate) throw new NotFoundError("Context candidate not found");
    const idempotencyKey = `control:${action}:${candidate.id}`;
    const signalCreated =
      await this.options.store.recordCandidateSignal(user.id, {
        candidateId: candidate.id,
        signalType:
          action === "approve" ? "explicit_approve" : "explicit_reject",
        polarity: "decisive",
        weight: action === "approve" ? 1 : -1,
        sourceType: "user_directive",
        idempotencyKey,
        evidence: {
          surface: "control_plane",
          action,
          decidedAt: now.toISOString(),
        },
      });
    if (!signalCreated) {
      const current = await this.options.store.findCandidateById(
        user.id,
        candidate.id,
      );
      return {
        action,
        created: false,
        candidateId: current?.id ?? candidate.id,
        candidateStatus: current?.status ?? candidate.status,
        contextItemId: current?.contextItemId ?? candidate.contextItemId,
      };
    }

    try {
      const contexts = await this.options.repository.listContextItems(
        user.id,
        {},
      );
      const linkedContextId = candidate.contextItemId;
      const currentContext = linkedContextId
        ? contexts.find((context) => context.id === linkedContextId)
        : undefined;
      if (action === "reject") {
        if (
          currentContext &&
          ["active", "pending"].includes(currentContext.status)
        ) {
          await this.options.repository.revokeContextItem(
            user.id,
            currentContext.id,
            { type: "user", id: "pil-control-plane" },
          );
        }
        candidate = await this.options.store.updateCandidateDecision(
          user.id,
          candidate.id,
          { status: "rejected", decidedAt: now },
        );
      } else {
        candidate = await this.options.store.updateCandidateDecision(
          user.id,
          candidate.id,
          {
            status: "approved",
            confidence: 1,
            decidedAt: now,
          },
        );
        const contextInput = {
          value: {
            ...contextValue(candidate),
            provisional: false,
            explicitControlDecision: true,
          },
          summary: candidate.summary,
          sourceType: "user" as const,
          sourceRef: `activity-candidate:${candidate.id}`,
          confidence: 1,
          approvalStatus: "approved" as const,
          effectiveFrom: now,
          effectiveTo: null,
        };
        const context =
          currentContext &&
          ["active", "pending"].includes(currentContext.status)
            ? await this.options.repository.supersedeContextItem(
                user.id,
                currentContext.id,
                contextInput,
                { type: "user", id: "pil-control-plane" },
              )
            : await this.options.repository.createContextItem(
                user.id,
                {
                  contextType: candidate.candidateType,
                  key: candidate.candidateKey,
                  ...contextInput,
                },
                { type: "user", id: "pil-control-plane" },
              );
        await this.options.store.linkCandidateContext(
          user.id,
          candidate.id,
          context.id,
        );
        candidate = { ...candidate, contextItemId: context.id };
      }
      return {
        action,
        created: true,
        candidateId: candidate.id,
        candidateStatus: candidate.status,
        contextItemId: candidate.contextItemId,
      };
    } catch (error) {
      await this.options.store.removeCandidateSignal(
        user.id,
        idempotencyKey,
      );
      throw error;
    }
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
      contextVersionsRefreshed: 0,
      candidatesExpired: 0,
      provisionalContextsExpired: 0,
      feedbackEvidenceApplied: 0,
    };
    if (!created) return empty;

    try {
      const contextsBefore =
        await this.options.repository.listContextItems(user.id, {});
      const contextById = new Map(
        contextsBefore.map((context) => [context.id, context]),
      );
      const expired = await this.options.store.expireCandidates(
        user.id,
        now,
      );
      let provisionalContextsExpired = 0;
      for (const candidate of expired) {
        const context = candidate.contextItemId
          ? contextById.get(candidate.contextItemId)
          : undefined;
        if (
          context?.approvalStatus === "provisional" &&
          ["active", "pending"].includes(context.status)
        ) {
          await this.options.repository.revokeContextItem(
            user.id,
            context.id,
            { type: "system", id: "activity-consolidation" },
          );
          provisionalContextsExpired += 1;
        }
        await this.options.store.recordCandidateSignal(user.id, {
          candidateId: candidate.candidateId,
          signalType: "expired",
          polarity: "neutral",
          weight: 0,
          sourceType: "system",
          idempotencyKey:
            `expired:${candidate.candidateId}:` +
            candidate.expiresAt.toISOString(),
          evidence: { expiresAt: candidate.expiresAt.toISOString() },
        });
      }
      const feedbackEvidenceApplied =
        await this.options.store.ingestFeedbackEvidence(user.id);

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
      let contextVersionsRefreshed = 0;
      for (const cluster of clusters) {
        const candidate = await this.options.store.upsertCandidate(
          user.id,
          candidateInput(cluster, user.timezone),
        );
        if (candidate.status !== "active") continue;
        candidatesActivated += 1;
        const confidence = effectiveConfidence(candidate);
        const contextInput = {
          value: contextValue(candidate),
          summary: candidate.summary,
          sourceRef: `activity-candidate:${candidate.id}`,
          confidence,
          approvalStatus: "provisional" as const,
          effectiveFrom: candidate.lastObservedAt,
          effectiveTo: candidate.expiresAt,
        };
        const currentContext = candidate.contextItemId
          ? contextById.get(candidate.contextItemId)
          : undefined;
        if (
          currentContext &&
          ["active", "pending"].includes(currentContext.status) &&
          !contextNeedsRefresh(currentContext, candidate, confidence)
        ) {
          continue;
        }
        const context =
          currentContext &&
          ["active", "pending"].includes(currentContext.status)
            ? await this.options.repository.supersedeContextItem(
              user.id,
              currentContext.id,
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
        if (currentContext) {
          contextVersionsRefreshed += 1;
        } else {
          provisionalContextsCreated += 1;
        }
        await this.options.store.linkCandidateContext(
          user.id,
          candidate.id,
          context.id,
        );
      }

      const result: ActivityConsolidationResult = {
        localDate,
        created: true,
        embedded: pending.length,
        observationsConsidered: observations.length,
        candidatesObserved: clusters.length,
        candidatesActivated,
        provisionalContextsCreated,
        contextVersionsRefreshed,
        candidatesExpired: expired.length,
        provisionalContextsExpired,
        feedbackEvidenceApplied,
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
