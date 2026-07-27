import { randomUUID } from "node:crypto";
import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from "../../src/domain/errors.js";
import type {
  Actor,
  AgentEvent,
  AgentHookEventInput,
  ApprovalStatus,
  AuditEvent,
  BeginBriefGenerationInput,
  Brief,
  BriefCandidate,
  CompleteSourceSyncInput,
  CompleteBriefInput,
  ContextItem,
  ContextItemFilters,
  ContextStatus,
  CreateContextItemInput,
  CreateSourceConnectionInput,
  CreateUserInput,
  DerivedFeedbackSignalInput,
  EmbeddingState,
  FeedbackSignal,
  HybridContextCandidate,
  HookTraceContext,
  NearestSourceItem,
  RelevanceEvaluation,
  RelevanceEvaluationFilters,
  SourceConnection,
  SourceItem,
  SourceItemFilters,
  SourceItemUpsertResult,
  UpsertRelevanceEvaluationInput,
  UpsertSourceItemInput,
  UpdateContextItemInput,
  User,
  RankingAdjustment,
  RecordAgentEventResult,
} from "../../src/domain/types.js";
import type { PilRepository } from "../../src/repositories/pil-repository.js";

function clone<T>(value: T): T {
  return structuredClone(value);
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

function normalizedTerms(value: string): Set<string> {
  return new Set(
    value
      .normalize("NFKC")
      .toLowerCase()
      .split(/[^\p{Letter}\p{Number}]+/u)
      .filter((term) => term.length > 1),
  );
}

function statusForApproval(approvalStatus: ApprovalStatus): ContextStatus {
  return ["approved", "provisional"].includes(approvalStatus)
    ? "active"
    : "pending";
}

export class InMemoryPilRepository implements PilRepository {
  private readonly users = new Map<string, User>();
  private readonly contextItems = new Map<string, ContextItem>();
  private readonly sourceConnections = new Map<string, SourceConnection>();
  private readonly sourceItems = new Map<string, SourceItem>();
  private readonly contextEmbeddings = new Map<
    string,
    { embedding: number[]; model: string; contentHash: string }
  >();
  private readonly sourceEmbeddings = new Map<
    string,
    { embedding: number[]; model: string; contentHash: string }
  >();
  private readonly briefs = new Map<string, Brief>();
  private readonly agentEvents = new Map<string, AgentEvent>();
  private readonly feedbackSignals = new Map<string, FeedbackSignal>();
  private readonly rankingAdjustments = new Map<string, RankingAdjustment>();
  private readonly relevanceEvaluations = new Map<
    string,
    RelevanceEvaluation
  >();
  private readonly auditEvents: AuditEvent[] = [];

  private addAudit(
    userId: string,
    actor: Actor,
    action: AuditEvent["action"],
    resourceType: string,
    resourceId: string,
    detail: Record<string, unknown>,
  ): void {
    this.auditEvents.push({
      id: randomUUID(),
      userId,
      actorType: actor.type,
      actorId: actor.id,
      action,
      resourceType,
      resourceId,
      detail,
      createdAt: new Date(),
    });
  }

  async createUser(input: CreateUserInput, actor: Actor): Promise<User> {
    const now = new Date();
    const user: User = {
      id: randomUUID(),
      status: "active",
      timezone: input.timezone,
      locale: input.locale,
      createdAt: now,
      updatedAt: now,
    };
    this.users.set(user.id, user);
    this.addAudit(user.id, actor, "create", "user", user.id, {
      timezone: input.timezone,
      locale: input.locale,
    });
    return clone(user);
  }

  async getUser(userId: string): Promise<User | null> {
    const user = this.users.get(userId);
    return user ? clone(user) : null;
  }

  async createContextItem(
    userId: string,
    input: CreateContextItemInput,
    actor: Actor,
  ): Promise<ContextItem> {
    if (!this.users.has(userId)) throw new NotFoundError("User not found");
    const now = new Date();
    const item: ContextItem = {
      id: randomUUID(),
      userId,
      contextType: input.contextType,
      key: input.key,
      value: clone(input.value),
      summary: input.summary,
      sourceType: input.sourceType,
      sourceRef: input.sourceRef,
      confidence: input.confidence,
      approvalStatus: input.approvalStatus,
      status: statusForApproval(input.approvalStatus),
      effectiveFrom: input.effectiveFrom,
      effectiveTo: input.effectiveTo,
      supersedesId: null,
      createdAt: now,
      updatedAt: now,
    };
    this.contextItems.set(item.id, item);
    this.addAudit(userId, actor, "create", "context_item", item.id, {
      contextType: item.contextType,
      key: item.key,
    });
    return clone(item);
  }

  async listContextItems(
    userId: string,
    filters: ContextItemFilters,
  ): Promise<ContextItem[]> {
    return [...this.contextItems.values()]
      .filter((item) => item.userId === userId)
      .filter(
        (item) =>
          !filters.contextType || item.contextType === filters.contextType,
      )
      .filter((item) => !filters.status || item.status === filters.status)
      .filter(
        (item) =>
          !filters.approvalStatus ||
          item.approvalStatus === filters.approvalStatus,
      )
      .sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime())
      .map(clone);
  }

  async supersedeContextItem(
    userId: string,
    contextItemId: string,
    input: UpdateContextItemInput,
    actor: Actor,
  ): Promise<ContextItem> {
    const current = this.contextItems.get(contextItemId);
    if (!current || current.userId !== userId) {
      throw new NotFoundError("Context item not found");
    }
    if (!["active", "pending"].includes(current.status)) {
      throw new ConflictError("Only active or pending context can be updated");
    }

    const now = new Date();
    const approvalStatus = input.approvalStatus ?? current.approvalStatus;
    const effectiveFrom = input.effectiveFrom ?? current.effectiveFrom;
    const effectiveTo =
      input.effectiveTo === undefined
        ? current.effectiveTo
        : input.effectiveTo;
    if (effectiveTo && effectiveTo <= effectiveFrom) {
      throw new ValidationError(
        "effectiveTo must be later than effectiveFrom",
      );
    }

    current.status = "superseded";
    current.updatedAt = now;
    const replacement: ContextItem = {
      ...clone(current),
      id: randomUUID(),
      value: input.value === undefined ? clone(current.value) : clone(input.value),
      summary: input.summary ?? current.summary,
      sourceType: input.sourceType ?? current.sourceType,
      sourceRef:
        input.sourceRef === undefined ? current.sourceRef : input.sourceRef,
      confidence: input.confidence ?? current.confidence,
      approvalStatus,
      status: statusForApproval(approvalStatus),
      effectiveFrom,
      effectiveTo,
      supersedesId: current.id,
      createdAt: now,
      updatedAt: now,
    };
    this.contextItems.set(replacement.id, replacement);
    this.addAudit(userId, actor, "update", "context_item", replacement.id, {
      previousContextItemId: current.id,
      changedFields: Object.keys(input),
    });
    return clone(replacement);
  }

  async revokeContextItem(
    userId: string,
    contextItemId: string,
    actor: Actor,
  ): Promise<ContextItem> {
    const item = this.contextItems.get(contextItemId);
    if (
      !item ||
      item.userId !== userId ||
      !["active", "pending"].includes(item.status)
    ) {
      throw new NotFoundError("Active context item not found");
    }
    item.status = "revoked";
    item.updatedAt = new Date();
    this.addAudit(userId, actor, "revoke", "context_item", item.id, {});
    return clone(item);
  }

  async createSourceConnection(
    userId: string,
    input: CreateSourceConnectionInput,
    actor: Actor,
  ): Promise<SourceConnection> {
    if (!this.users.has(userId)) throw new NotFoundError("User not found");
    if (
      [...this.sourceConnections.values()].some(
        (connection) =>
          connection.userId === userId &&
          connection.feedUrl === input.feedUrl,
      )
    ) {
      throw new ConflictError("Source connection already exists");
    }
    const now = new Date();
    const connection: SourceConnection = {
      id: randomUUID(),
      userId,
      connectorType: input.connectorType,
      displayName: input.displayName,
      feedUrl: input.feedUrl,
      status: "active",
      etag: null,
      lastModified: null,
      lastSyncedAt: null,
      lastError: null,
      createdAt: now,
      updatedAt: now,
    };
    this.sourceConnections.set(connection.id, connection);
    this.addAudit(
      userId,
      actor,
      "create",
      "source_connection",
      connection.id,
      {
        connectorType: connection.connectorType,
        displayName: connection.displayName,
        feedUrl: connection.feedUrl,
      },
    );
    return clone(connection);
  }

  async getSourceConnection(
    userId: string,
    connectionId: string,
  ): Promise<SourceConnection | null> {
    const connection = this.sourceConnections.get(connectionId);
    return connection?.userId === userId ? clone(connection) : null;
  }

  async listSourceConnections(userId: string): Promise<SourceConnection[]> {
    return [...this.sourceConnections.values()]
      .filter((connection) => connection.userId === userId)
      .sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime())
      .map(clone);
  }

  async completeSourceSync(
    userId: string,
    connectionId: string,
    input: CompleteSourceSyncInput,
    actor: Actor,
  ): Promise<SourceConnection> {
    const connection = this.sourceConnections.get(connectionId);
    if (
      !connection ||
      connection.userId !== userId ||
      connection.status === "revoked"
    ) {
      throw new NotFoundError("Active source connection not found");
    }
    connection.status = "active";
    connection.etag = input.etag;
    connection.lastModified = input.lastModified;
    connection.lastSyncedAt = input.syncedAt;
    connection.lastError = null;
    connection.updatedAt = new Date();
    this.addAudit(
      userId,
      actor,
      "update",
      "source_connection",
      connection.id,
      {
        operation: "sync",
        received: input.received,
        created: input.created,
        updated: input.updated,
        unchanged: input.unchanged,
        notModified: input.notModified,
      },
    );
    return clone(connection);
  }

  async failSourceSync(
    userId: string,
    connectionId: string,
    message: string,
  ): Promise<void> {
    const connection = this.sourceConnections.get(connectionId);
    if (
      connection &&
      connection.userId === userId &&
      connection.status !== "revoked"
    ) {
      connection.status = "error";
      connection.lastError = message.slice(0, 2_000);
      connection.updatedAt = new Date();
    }
  }

  async revokeSourceConnection(
    userId: string,
    connectionId: string,
    actor: Actor,
  ): Promise<SourceConnection> {
    const connection = this.sourceConnections.get(connectionId);
    if (
      !connection ||
      connection.userId !== userId ||
      connection.status === "revoked"
    ) {
      throw new NotFoundError("Active source connection not found");
    }
    connection.status = "revoked";
    connection.updatedAt = new Date();
    this.addAudit(
      userId,
      actor,
      "revoke",
      "source_connection",
      connection.id,
      {},
    );
    return clone(connection);
  }

  async upsertSourceItem(
    userId: string,
    connectionId: string,
    input: UpsertSourceItemInput,
  ): Promise<SourceItemUpsertResult> {
    const existing = [...this.sourceItems.values()].find(
      (item) =>
        item.userId === userId &&
        item.connectionId === connectionId &&
        item.externalId === input.externalId,
    );
    if (existing?.contentHash === input.contentHash) {
      return { item: clone(existing), status: "unchanged" };
    }
    if (existing) {
      existing.sourceUrl = input.sourceUrl;
      existing.title = input.title;
      existing.contentText = input.contentText;
      existing.author = input.author;
      existing.publishedAt = input.publishedAt;
      existing.fetchedAt = input.fetchedAt;
      existing.contentHash = input.contentHash;
      existing.metadata = clone(input.metadata);
      existing.updatedAt = new Date();
      return { item: clone(existing), status: "updated" };
    }

    const now = new Date();
    const item: SourceItem = {
      id: randomUUID(),
      userId,
      connectionId,
      externalId: input.externalId,
      sourceType: "feed_item",
      sourceUrl: input.sourceUrl,
      title: input.title,
      contentText: input.contentText,
      author: input.author,
      publishedAt: input.publishedAt,
      fetchedAt: input.fetchedAt,
      contentHash: input.contentHash,
      metadata: clone(input.metadata),
      createdAt: now,
      updatedAt: now,
    };
    this.sourceItems.set(item.id, item);
    return { item: clone(item), status: "created" };
  }

  async listSourceItems(
    userId: string,
    filters: SourceItemFilters,
  ): Promise<SourceItem[]> {
    return [...this.sourceItems.values()]
      .filter((item) => item.userId === userId)
      .filter(
        (item) =>
          !filters.connectionId ||
          item.connectionId === filters.connectionId,
      )
      .sort(
        (left, right) =>
          (right.publishedAt?.getTime() ?? right.fetchedAt.getTime()) -
          (left.publishedAt?.getTime() ?? left.fetchedAt.getTime()),
      )
      .slice(0, filters.limit)
      .map(clone);
  }

  async getSourceItem(
    userId: string,
    sourceItemId: string,
  ): Promise<SourceItem | null> {
    const item = this.sourceItems.get(sourceItemId);
    return item?.userId === userId ? clone(item) : null;
  }

  async listContextEmbeddingStates(
    userId: string,
    contextItemIds: string[],
  ): Promise<EmbeddingState[]> {
    return contextItemIds.flatMap((id) => {
      const context = this.contextItems.get(id);
      const state = this.contextEmbeddings.get(id);
      return context?.userId === userId && state
        ? [{ id, model: state.model, contentHash: state.contentHash }]
        : [];
    });
  }

  async saveContextEmbedding(
    userId: string,
    contextItemId: string,
    embedding: number[],
    model: string,
    contentHash: string,
  ): Promise<void> {
    const context = this.contextItems.get(contextItemId);
    if (context?.userId !== userId) {
      throw new NotFoundError("Context item not found");
    }
    this.contextEmbeddings.set(contextItemId, {
      embedding: [...embedding],
      model,
      contentHash,
    });
  }

  async saveSourceItemEmbedding(
    userId: string,
    sourceItemId: string,
    embedding: number[],
    model: string,
    contentHash: string,
  ): Promise<void> {
    const item = this.sourceItems.get(sourceItemId);
    if (item?.userId !== userId) {
      throw new NotFoundError("Source item not found");
    }
    this.sourceEmbeddings.set(sourceItemId, {
      embedding: [...embedding],
      model,
      contentHash,
    });
  }

  async searchContextCandidates(
    userId: string,
    queryText: string,
    queryEmbedding: number[],
    limit: number,
  ): Promise<HybridContextCandidate[]> {
    const now = new Date();
    const queryTerms = normalizedTerms(queryText);
    return [...this.contextItems.values()]
      .filter(
        (item) =>
          item.userId === userId &&
          item.status === "active" &&
          ["approved", "provisional"].includes(item.approvalStatus) &&
          item.effectiveFrom <= now &&
          (!item.effectiveTo || item.effectiveTo > now),
      )
      .map((context) => {
        const state = this.contextEmbeddings.get(context.id);
        const vectorSimilarity = state
          ? cosine(queryEmbedding, state.embedding)
          : null;
        const candidateTerms = normalizedTerms(
          `${context.key} ${context.summary}`,
        );
        const overlap = [...queryTerms].filter((term) =>
          candidateTerms.has(term),
        ).length;
        const lexicalSimilarity =
          overlap === 0
            ? null
            : overlap / Math.max(queryTerms.size, candidateTerms.size, 1);
        const rawScore =
          (vectorSimilarity === null ? 0 : Math.max(0, vectorSimilarity)) +
          (lexicalSimilarity ?? 0);
        const score =
          rawScore * (context.approvalStatus === "provisional" ? 0.35 : 1);
        return {
          context,
          contextItemId: context.id,
          contextType: context.contextType,
          approvalStatus: context.approvalStatus,
          summary: context.summary,
          score,
          vectorSimilarity,
          lexicalSimilarity,
        };
      })
      .filter(
        (candidate) =>
          candidate.vectorSimilarity !== null ||
          candidate.lexicalSimilarity !== null,
      )
      .sort(
        (left, right) =>
          right.score - left.score ||
          left.contextItemId.localeCompare(right.contextItemId),
      )
      .slice(0, limit)
      .map(clone);
  }

  async findNearestPriorSourceItem(
    userId: string,
    sourceItem: SourceItem,
    queryEmbedding: number[],
  ): Promise<NearestSourceItem | null> {
    const sourceTime =
      sourceItem.publishedAt?.getTime() ?? sourceItem.fetchedAt.getTime();
    const candidates = [...this.sourceItems.values()]
      .filter(
        (item) =>
          item.userId === userId &&
          item.id !== sourceItem.id &&
          (item.publishedAt?.getTime() ?? item.fetchedAt.getTime()) <
            sourceTime,
      )
      .flatMap((item) => {
        const state = this.sourceEmbeddings.get(item.id);
        return state
          ? [
              {
                sourceItemId: item.id,
                similarity: cosine(queryEmbedding, state.embedding),
              },
            ]
          : [];
      })
      .sort((left, right) => right.similarity - left.similarity);
    return candidates[0] ? clone(candidates[0]) : null;
  }

  async listBriefCandidates(
    userId: string,
    briefDate: string,
    _timezone: string,
    lookbackHours: number,
    scoringVersion: string,
    minimumScore: number,
    limit: number,
  ): Promise<BriefCandidate[]> {
    const end =
      new Date(`${briefDate}T00:00:00.000Z`).getTime() + 24 * 3_600_000;
    const start = end - lookbackHours * 3_600_000;
    const seenHashes = new Set<string>();
    return [...this.relevanceEvaluations.values()]
      .filter(
        (evaluation) =>
          evaluation.userId === userId &&
          evaluation.scoringVersion === scoringVersion &&
          evaluation.score >= Math.max(0, minimumScore - 0.25) &&
          evaluation.userRelevanceScore >= 0.45 &&
          evaluation.relatedContextIds.length > 0 &&
          evaluation.judgement.keep === true,
      )
      .flatMap((evaluation) => {
        const sourceItem = this.sourceItems.get(evaluation.sourceItemId);
        if (!sourceItem) return [];
        const timestamp =
          sourceItem.publishedAt?.getTime() ?? sourceItem.fetchedAt.getTime();
        if (timestamp < start || timestamp >= end) return [];
        const rawAdjustment = [...this.rankingAdjustments.values()]
          .filter(
            (adjustment) =>
              adjustment.userId === userId &&
              adjustment.expiresAt.getTime() > Date.now() &&
              (!adjustment.contextItemId ||
                evaluation.relatedContextIds.includes(
                  adjustment.contextItemId,
                )) &&
              (!adjustment.sourceConnectionId ||
                adjustment.sourceConnectionId === sourceItem.connectionId),
          )
          .reduce((sum, adjustment) => sum + adjustment.delta, 0);
        const rankingAdjustment = Math.max(
          -0.25,
          Math.min(0.25, rawAdjustment),
        );
        const effectiveScore = Math.max(
          0,
          Math.min(1, evaluation.score + rankingAdjustment),
        );
        return effectiveScore >= minimumScore
          ? [
              {
                evaluation,
                sourceItem,
                baseScore: evaluation.score,
                effectiveScore,
                rankingAdjustment,
              },
            ]
          : [];
      })
      .sort(
        (left, right) =>
          right.effectiveScore - left.effectiveScore ||
          (right.sourceItem.publishedAt?.getTime() ??
            right.sourceItem.fetchedAt.getTime()) -
            (left.sourceItem.publishedAt?.getTime() ??
              left.sourceItem.fetchedAt.getTime()),
      )
      .filter((candidate) => {
        if (seenHashes.has(candidate.sourceItem.contentHash)) return false;
        seenHashes.add(candidate.sourceItem.contentHash);
        return true;
      })
      .slice(0, limit)
      .map(clone);
  }

  async getBriefByDate(
    userId: string,
    briefDate: string,
  ): Promise<Brief | null> {
    const brief = [...this.briefs.values()].find(
      (candidate) =>
        candidate.userId === userId &&
        candidate.briefDate === briefDate,
    );
    return brief ? clone(brief) : null;
  }

  async beginBriefGeneration(
    userId: string,
    input: BeginBriefGenerationInput,
    actor: Actor,
  ): Promise<{ brief: Brief; created: boolean }> {
    const existing = await this.getBriefByDate(userId, input.briefDate);
    if (existing && existing.status !== "failed") {
      return { brief: existing, created: false };
    }
    const now = new Date();
    const brief: Brief = {
      id: existing?.id ?? randomUUID(),
      userId,
      briefDate: input.briefDate,
      status: "generating",
      summary: "",
      generationVersion: input.generationVersion,
      generationModel: input.generationModel,
      promptVersion: input.promptVersion,
      inputEvaluationIds: [],
      generation: {},
      failureMessage: null,
      deliveredAt: null,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      items: [],
    };
    this.briefs.set(brief.id, brief);
    this.addAudit(
      userId,
      actor,
      existing ? "update" : "create",
      "brief",
      brief.id,
      { briefDate: brief.briefDate },
    );
    return { brief: clone(brief), created: true };
  }

  async completeBrief(
    userId: string,
    briefId: string,
    input: CompleteBriefInput,
    actor: Actor,
  ): Promise<Brief> {
    const brief = this.briefs.get(briefId);
    if (brief?.userId !== userId || brief.status !== "generating") {
      throw new ConflictError("Brief is not in generating state");
    }
    const now = new Date();
    brief.status = "ready";
    brief.summary = input.summary;
    brief.inputEvaluationIds = clone(input.inputEvaluationIds);
    brief.generation = clone(input.generation);
    brief.failureMessage = null;
    brief.updatedAt = now;
    brief.items = input.items.map((item) => ({
      id: randomUUID(),
      traceId: item.traceId,
      userId,
      briefId,
      sourceItemId: item.sourceItemId,
      relevanceEvaluationId: item.relevanceEvaluationId,
      rank: item.rank,
      whatHappened: item.whatHappened,
      whyItMatters: item.whyItMatters,
      impactType: item.impactType,
      suggestedAction: item.suggestedAction,
      relatedContextIds: clone(item.relatedContextIds),
      citations: clone(item.citations),
      uncertainty: item.uncertainty,
      createdAt: now,
    }));
    this.addAudit(userId, actor, "update", "brief", brief.id, {
      operation: "complete_generation",
      itemCount: brief.items.length,
    });
    return clone(brief);
  }

  async failBrief(
    userId: string,
    briefId: string,
    message: string,
  ): Promise<void> {
    const brief = this.briefs.get(briefId);
    if (brief?.userId === userId && brief.status === "generating") {
      brief.status = "failed";
      brief.failureMessage = message.slice(0, 2_000);
      brief.updatedAt = new Date();
    }
  }

  async getHookTraceContexts(
    userId: string,
    traceIds: string[],
  ): Promise<HookTraceContext[]> {
    const traceIdSet = new Set(traceIds);
    return [...this.briefs.values()]
      .filter((brief) => brief.userId === userId)
      .flatMap((brief) => brief.items)
      .filter((item) => traceIdSet.has(item.traceId))
      .flatMap((briefItem) => {
        const sourceItem = this.sourceItems.get(briefItem.sourceItemId);
        return sourceItem
          ? [{ briefItem: clone(briefItem), sourceItem: clone(sourceItem) }]
          : [];
      });
  }

  async recordAgentEvent(
    userId: string,
    input: AgentHookEventInput,
    derivedSignals: DerivedFeedbackSignalInput[],
    actor: Actor,
  ): Promise<RecordAgentEventResult> {
    const existing = [...this.agentEvents.values()].find(
      (event) =>
        event.userId === userId &&
        event.idempotencyKey === input.idempotencyKey,
    );
    if (existing) {
      const signals = [...this.feedbackSignals.values()].filter(
        (signal) => signal.agentEventId === existing.id,
      );
      const signalIds = new Set(signals.map((signal) => signal.id));
      return {
        event: clone(existing),
        created: false,
        signals: signals.map(clone),
        adjustments: [...this.rankingAdjustments.values()]
          .filter((adjustment) =>
            signalIds.has(adjustment.feedbackSignalId),
          )
          .map(clone),
      };
    }

    const now = new Date();
    const event: AgentEvent = {
      id: randomUUID(),
      userId,
      ...clone(input),
      createdAt: now,
    };
    this.agentEvents.set(event.id, event);
    const signals: FeedbackSignal[] = [];
    const adjustments: RankingAdjustment[] = [];
    for (const derived of derivedSignals) {
      const signal: FeedbackSignal = {
        id: randomUUID(),
        userId,
        agentEventId: event.id,
        briefItemId: derived.briefItemId,
        signalType: derived.signalType,
        dimension: derived.dimension,
        explicitness: derived.explicitness,
        confidence: derived.confidence,
        applicationStatus: derived.applicationStatus,
        evidence: clone(derived.evidence),
        derivationVersion: derived.derivationVersion,
        createdAt: now,
      };
      this.feedbackSignals.set(signal.id, signal);
      signals.push(signal);
      for (const inputAdjustment of derived.adjustments) {
        const adjustment: RankingAdjustment = {
          id: randomUUID(),
          userId,
          feedbackSignalId: signal.id,
          briefItemId: derived.briefItemId,
          contextItemId: inputAdjustment.contextItemId,
          sourceConnectionId: inputAdjustment.sourceConnectionId,
          dimension: inputAdjustment.dimension,
          delta: inputAdjustment.delta,
          adjustmentVersion: inputAdjustment.adjustmentVersion,
          expiresAt: inputAdjustment.expiresAt,
          createdAt: now,
        };
        this.rankingAdjustments.set(adjustment.id, adjustment);
        adjustments.push(adjustment);
      }
    }
    this.addAudit(userId, actor, "create", "agent_event", event.id, {
      hookType: event.hookType,
      signalCount: signals.length,
      adjustmentCount: adjustments.length,
    });
    return {
      event: clone(event),
      created: true,
      signals: signals.map(clone),
      adjustments: adjustments.map(clone),
    };
  }

  async upsertRelevanceEvaluation(
    userId: string,
    input: UpsertRelevanceEvaluationInput,
    actor: Actor,
  ): Promise<RelevanceEvaluation> {
    const existing = [...this.relevanceEvaluations.values()].find(
      (evaluation) =>
        evaluation.userId === userId &&
        evaluation.sourceItemId === input.sourceItemId &&
        evaluation.scoringVersion === input.scoringVersion,
    );
    const now = new Date();
    const evaluation: RelevanceEvaluation = {
      id: existing?.id ?? randomUUID(),
      userId,
      sourceItemId: input.sourceItemId,
      score: input.score,
      importanceScore: input.importanceScore,
      userRelevanceScore: input.userRelevanceScore,
      timeSensitivityScore: input.timeSensitivityScore,
      actionValueScore: input.actionValueScore,
      noveltyScore: input.noveltyScore,
      relatedContextIds: clone(input.relatedContextIds),
      reasons: clone(input.reasons),
      scoringVersion: input.scoringVersion,
      judgeModel: input.judgeModel,
      promptVersion: input.promptVersion,
      sourceContentHash: input.sourceContentHash,
      judgement: clone(input.judgement),
      retrieval: clone(input.retrieval),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    this.relevanceEvaluations.set(evaluation.id, evaluation);
    this.addAudit(
      userId,
      actor,
      existing ? "update" : "create",
      "relevance_evaluation",
      evaluation.id,
      {
        sourceItemId: input.sourceItemId,
        score: input.score,
        scoringVersion: input.scoringVersion,
        relatedContextIds: input.relatedContextIds,
      },
    );
    return clone(evaluation);
  }

  async listRelevanceEvaluations(
    userId: string,
    filters: RelevanceEvaluationFilters,
  ): Promise<RelevanceEvaluation[]> {
    return [...this.relevanceEvaluations.values()]
      .filter((evaluation) => evaluation.userId === userId)
      .filter(
        (evaluation) =>
          !filters.sourceItemId ||
          evaluation.sourceItemId === filters.sourceItemId,
      )
      .filter(
        (evaluation) =>
          filters.minimumScore === undefined ||
          evaluation.score >= filters.minimumScore,
      )
      .filter(
        (evaluation) =>
          !filters.scoringVersion ||
          evaluation.scoringVersion === filters.scoringVersion,
      )
      .sort(
        (left, right) =>
          right.score - left.score ||
          right.updatedAt.getTime() - left.updatedAt.getTime(),
      )
      .slice(0, filters.limit)
      .map(clone);
  }

  async listAuditEvents(
    userId: string,
    limit: number,
  ): Promise<AuditEvent[]> {
    return this.auditEvents
      .filter((event) => event.userId === userId)
      .sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime())
      .slice(0, limit)
      .map(clone);
  }
}
