import { randomUUID } from "node:crypto";
import type pg from "pg";
import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from "../domain/errors.js";
import type {
  Actor,
  AgentEvent,
  AgentHookEventInput,
  ApprovalStatus,
  AuditEvent,
  BeginBriefGenerationInput,
  Brief,
  BriefCandidate,
  BriefItem,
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
} from "../domain/types.js";
import type { PilRepository } from "./pil-repository.js";

interface UserRow {
  id: string;
  status: User["status"];
  timezone: string;
  locale: string;
  created_at: Date;
  updated_at: Date;
}

interface ContextItemRow {
  id: string;
  user_id: string;
  context_type: ContextItem["contextType"];
  key: string;
  value_json: unknown;
  summary: string;
  source_type: ContextItem["sourceType"];
  source_ref: string | null;
  confidence: string | number;
  approval_status: ApprovalStatus;
  status: ContextStatus;
  effective_from: Date;
  effective_to: Date | null;
  supersedes_id: string | null;
  created_at: Date;
  updated_at: Date;
}

interface AuditEventRow {
  id: string;
  user_id: string;
  actor_type: AuditEvent["actorType"];
  actor_id: string;
  action: AuditEvent["action"];
  resource_type: string;
  resource_id: string;
  detail_json: Record<string, unknown>;
  created_at: Date;
}

interface SourceConnectionRow {
  id: string;
  user_id: string;
  connector_type: SourceConnection["connectorType"];
  display_name: string;
  feed_url: string;
  status: SourceConnection["status"];
  etag: string | null;
  last_modified: string | null;
  last_synced_at: Date | null;
  last_error: string | null;
  created_at: Date;
  updated_at: Date;
}

interface SourceItemRow {
  id: string;
  user_id: string;
  connection_id: string;
  external_id: string;
  source_type: SourceItem["sourceType"];
  source_url: string;
  title: string;
  content_text: string;
  author: string | null;
  published_at: Date | null;
  fetched_at: Date;
  content_hash: string;
  metadata_json: Record<string, unknown>;
  created_at: Date;
  updated_at: Date;
}

interface RelevanceEvaluationRow {
  id: string;
  user_id: string;
  source_item_id: string;
  score: string | number;
  importance_score: string | number;
  user_relevance_score: string | number;
  time_sensitivity_score: string | number;
  action_value_score: string | number;
  novelty_score: string | number;
  related_context_ids: string[];
  reasons_json: string[];
  scoring_version: string;
  judge_model: string;
  prompt_version: string;
  source_content_hash: string;
  judgement_json: RelevanceEvaluation["judgement"];
  retrieval_json: Record<string, unknown>;
  created_at: Date;
  updated_at: Date;
}

interface HybridContextCandidateRow extends ContextItemRow {
  fused_score: string | number;
  vector_similarity: string | number | null;
  lexical_similarity: string | number | null;
}

interface BriefRow {
  id: string;
  user_id: string;
  brief_date: string | Date;
  status: Brief["status"];
  summary: string;
  generation_version: string;
  generation_model: string;
  prompt_version: string;
  input_evaluation_ids: string[];
  generation_json: Record<string, unknown>;
  failure_message: string | null;
  delivered_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

interface BriefItemRow {
  id: string;
  trace_id: string;
  user_id: string;
  brief_id: string;
  source_item_id: string;
  relevance_evaluation_id: string;
  rank: number;
  what_happened: string;
  why_it_matters: string;
  impact_type: BriefItem["impactType"];
  suggested_action: string;
  related_context_ids: string[];
  citations_json: BriefItem["citations"];
  uncertainty: string | number;
  created_at: Date;
}

interface AgentEventRow {
  id: string;
  user_id: string;
  hook_type: AgentEvent["hookType"];
  trace_ids: string[];
  session_id: string;
  task_id: string;
  idempotency_key: string;
  observed_at: Date;
  relation: AgentEvent["relation"];
  outcome: AgentEvent["outcome"];
  explicit_signal: AgentEvent["explicitSignal"];
  evidence_quote: string | null;
  confidence: string | number;
  metadata_json: Record<string, unknown>;
  hook_version: string;
  created_at: Date;
}

interface FeedbackSignalRow {
  id: string;
  user_id: string;
  agent_event_id: string;
  brief_item_id: string;
  signal_type: FeedbackSignal["signalType"];
  dimension: FeedbackSignal["dimension"];
  explicitness: FeedbackSignal["explicitness"];
  confidence: string | number;
  application_status: FeedbackSignal["applicationStatus"];
  evidence_json: Record<string, unknown>;
  derivation_version: string;
  created_at: Date;
}

interface RankingAdjustmentRow {
  id: string;
  user_id: string;
  feedback_signal_id: string;
  brief_item_id: string;
  context_item_id: string | null;
  source_connection_id: string | null;
  dimension: RankingAdjustment["dimension"];
  delta: string | number;
  adjustment_version: string;
  expires_at: Date;
  created_at: Date;
}

interface BriefCandidateRow extends RelevanceEvaluationRow {
  effective_score: string | number;
  ranking_adjustment: string | number;
  source_connection_id: string;
  source_external_id: string;
  source_type: SourceItem["sourceType"];
  source_url: string;
  source_title: string;
  source_content_text: string;
  source_author: string | null;
  source_published_at: Date | null;
  source_fetched_at: Date;
  source_item_content_hash: string;
  source_metadata_json: Record<string, unknown>;
  source_created_at: Date;
  source_updated_at: Date;
}

interface HookTraceContextRow extends BriefItemRow {
  source_connection_id: string;
  source_external_id: string;
  source_type: SourceItem["sourceType"];
  source_url: string;
  source_title: string;
  source_content_text: string;
  source_author: string | null;
  source_published_at: Date | null;
  source_fetched_at: Date;
  source_content_hash: string;
  source_metadata_json: Record<string, unknown>;
  source_created_at: Date;
  source_updated_at: Date;
}

function mapUser(row: UserRow): User {
  return {
    id: row.id,
    status: row.status,
    timezone: row.timezone,
    locale: row.locale,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapContextItem(row: ContextItemRow): ContextItem {
  return {
    id: row.id,
    userId: row.user_id,
    contextType: row.context_type,
    key: row.key,
    value: row.value_json,
    summary: row.summary,
    sourceType: row.source_type,
    sourceRef: row.source_ref,
    confidence: Number(row.confidence),
    approvalStatus: row.approval_status,
    status: row.status,
    effectiveFrom: row.effective_from,
    effectiveTo: row.effective_to,
    supersedesId: row.supersedes_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapAuditEvent(row: AuditEventRow): AuditEvent {
  return {
    id: row.id,
    userId: row.user_id,
    actorType: row.actor_type,
    actorId: row.actor_id,
    action: row.action,
    resourceType: row.resource_type,
    resourceId: row.resource_id,
    detail: row.detail_json,
    createdAt: row.created_at,
  };
}

function mapSourceConnection(row: SourceConnectionRow): SourceConnection {
  return {
    id: row.id,
    userId: row.user_id,
    connectorType: row.connector_type,
    displayName: row.display_name,
    feedUrl: row.feed_url,
    status: row.status,
    etag: row.etag,
    lastModified: row.last_modified,
    lastSyncedAt: row.last_synced_at,
    lastError: row.last_error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapSourceItem(row: SourceItemRow): SourceItem {
  return {
    id: row.id,
    userId: row.user_id,
    connectionId: row.connection_id,
    externalId: row.external_id,
    sourceType: row.source_type,
    sourceUrl: row.source_url,
    title: row.title,
    contentText: row.content_text,
    author: row.author,
    publishedAt: row.published_at,
    fetchedAt: row.fetched_at,
    contentHash: row.content_hash,
    metadata: row.metadata_json,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapRelevanceEvaluation(
  row: RelevanceEvaluationRow,
): RelevanceEvaluation {
  return {
    id: row.id,
    userId: row.user_id,
    sourceItemId: row.source_item_id,
    score: Number(row.score),
    importanceScore: Number(row.importance_score),
    userRelevanceScore: Number(row.user_relevance_score),
    timeSensitivityScore: Number(row.time_sensitivity_score),
    actionValueScore: Number(row.action_value_score),
    noveltyScore: Number(row.novelty_score),
    relatedContextIds: row.related_context_ids,
    reasons: row.reasons_json,
    scoringVersion: row.scoring_version,
    judgeModel: row.judge_model,
    promptVersion: row.prompt_version,
    sourceContentHash: row.source_content_hash,
    judgement: row.judgement_json,
    retrieval: row.retrieval_json,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapBriefItem(row: BriefItemRow): BriefItem {
  return {
    id: row.id,
    traceId: row.trace_id,
    userId: row.user_id,
    briefId: row.brief_id,
    sourceItemId: row.source_item_id,
    relevanceEvaluationId: row.relevance_evaluation_id,
    rank: row.rank,
    whatHappened: row.what_happened,
    whyItMatters: row.why_it_matters,
    impactType: row.impact_type,
    suggestedAction: row.suggested_action,
    relatedContextIds: row.related_context_ids,
    citations: row.citations_json,
    uncertainty: Number(row.uncertainty),
    createdAt: row.created_at,
  };
}

function mapAgentEvent(row: AgentEventRow): AgentEvent {
  return {
    id: row.id,
    userId: row.user_id,
    hookType: row.hook_type,
    traceIds: row.trace_ids,
    sessionId: row.session_id,
    taskId: row.task_id,
    idempotencyKey: row.idempotency_key,
    observedAt: row.observed_at,
    relation: row.relation,
    outcome: row.outcome,
    explicitSignal: row.explicit_signal,
    evidenceQuote: row.evidence_quote,
    confidence: Number(row.confidence),
    metadata: row.metadata_json,
    hookVersion: row.hook_version,
    createdAt: row.created_at,
  };
}

function mapFeedbackSignal(row: FeedbackSignalRow): FeedbackSignal {
  return {
    id: row.id,
    userId: row.user_id,
    agentEventId: row.agent_event_id,
    briefItemId: row.brief_item_id,
    signalType: row.signal_type,
    dimension: row.dimension,
    explicitness: row.explicitness,
    confidence: Number(row.confidence),
    applicationStatus: row.application_status,
    evidence: row.evidence_json,
    derivationVersion: row.derivation_version,
    createdAt: row.created_at,
  };
}

function mapRankingAdjustment(
  row: RankingAdjustmentRow,
): RankingAdjustment {
  return {
    id: row.id,
    userId: row.user_id,
    feedbackSignalId: row.feedback_signal_id,
    briefItemId: row.brief_item_id,
    contextItemId: row.context_item_id,
    sourceConnectionId: row.source_connection_id,
    dimension: row.dimension,
    delta: Number(row.delta),
    adjustmentVersion: row.adjustment_version,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
  };
}

function mapBrief(row: BriefRow, items: BriefItem[]): Brief {
  const briefDate =
    row.brief_date instanceof Date
      ? [
          row.brief_date.getFullYear(),
          String(row.brief_date.getMonth() + 1).padStart(2, "0"),
          String(row.brief_date.getDate()).padStart(2, "0"),
        ].join("-")
      : row.brief_date;
  return {
    id: row.id,
    userId: row.user_id,
    briefDate,
    status: row.status,
    summary: row.summary,
    generationVersion: row.generation_version,
    generationModel: row.generation_model,
    promptVersion: row.prompt_version,
    inputEvaluationIds: row.input_evaluation_ids,
    generation: row.generation_json,
    failureMessage: row.failure_message,
    deliveredAt: row.delivered_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    items,
  };
}

function toVectorLiteral(embedding: number[]): string {
  if (
    embedding.length !== 1024 ||
    embedding.some((value) => !Number.isFinite(value))
  ) {
    throw new ValidationError("Embedding must contain 1024 finite values");
  }
  return `[${embedding.join(",")}]`;
}

function statusForApproval(approvalStatus: ApprovalStatus): ContextStatus {
  return ["approved", "provisional"].includes(approvalStatus)
    ? "active"
    : "pending";
}

function isPostgresError(
  error: unknown,
  code: string,
): error is Error & { code: string } {
  return (
    error instanceof Error &&
    "code" in error &&
    (error as { code?: unknown }).code === code
  );
}

async function insertAudit(
  client: pg.PoolClient,
  input: {
    userId: string;
    actor: Actor;
    action: AuditEvent["action"];
    resourceType: string;
    resourceId: string;
    detail: Record<string, unknown>;
  },
): Promise<void> {
  await client.query(
    `
      INSERT INTO audit_events (
        id, user_id, actor_type, actor_id, action,
        resource_type, resource_id, detail_json
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
    `,
    [
      randomUUID(),
      input.userId,
      input.actor.type,
      input.actor.id,
      input.action,
      input.resourceType,
      input.resourceId,
      JSON.stringify(input.detail),
    ],
  );
}

export class PostgresPilRepository implements PilRepository {
  constructor(private readonly pool: pg.Pool) {}

  async createUser(input: CreateUserInput, actor: Actor): Promise<User> {
    const client = await this.pool.connect();
    const id = randomUUID();

    try {
      await client.query("BEGIN");
      const result = await client.query<UserRow>(
        `
          INSERT INTO users (id, timezone, locale)
          VALUES ($1, $2, $3)
          RETURNING *
        `,
        [id, input.timezone, input.locale],
      );
      await insertAudit(client, {
        userId: id,
        actor,
        action: "create",
        resourceType: "user",
        resourceId: id,
        detail: { timezone: input.timezone, locale: input.locale },
      });
      await client.query("COMMIT");
      return mapUser(result.rows[0] as UserRow);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async getUser(userId: string): Promise<User | null> {
    const result = await this.pool.query<UserRow>(
      "SELECT * FROM users WHERE id = $1 AND status <> 'deleted'",
      [userId],
    );
    return result.rows[0] ? mapUser(result.rows[0]) : null;
  }

  async createContextItem(
    userId: string,
    input: CreateContextItemInput,
    actor: Actor,
  ): Promise<ContextItem> {
    const client = await this.pool.connect();
    const id = randomUUID();

    try {
      await client.query("BEGIN");
      const result = await client.query<ContextItemRow>(
        `
          INSERT INTO context_items (
            id, user_id, context_type, key, value_json, summary,
            source_type, source_ref, confidence, approval_status, status,
            effective_from, effective_to
          )
          VALUES (
            $1, $2, $3, $4, $5, $6,
            $7, $8, $9, $10, $11,
            $12, $13
          )
          RETURNING *
        `,
        [
          id,
          userId,
          input.contextType,
          input.key,
          JSON.stringify(input.value),
          input.summary,
          input.sourceType,
          input.sourceRef,
          input.confidence,
          input.approvalStatus,
          statusForApproval(input.approvalStatus),
          input.effectiveFrom,
          input.effectiveTo,
        ],
      );
      await insertAudit(client, {
        userId,
        actor,
        action: "create",
        resourceType: "context_item",
        resourceId: id,
        detail: {
          contextType: input.contextType,
          key: input.key,
          approvalStatus: input.approvalStatus,
        },
      });
      await client.query("COMMIT");
      return mapContextItem(result.rows[0] as ContextItemRow);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async listContextItems(
    userId: string,
    filters: ContextItemFilters,
  ): Promise<ContextItem[]> {
    const clauses = ["user_id = $1"];
    const values: unknown[] = [userId];

    if (filters.contextType) {
      values.push(filters.contextType);
      clauses.push(`context_type = $${values.length}`);
    }
    if (filters.status) {
      values.push(filters.status);
      clauses.push(`status = $${values.length}`);
    }
    if (filters.approvalStatus) {
      values.push(filters.approvalStatus);
      clauses.push(`approval_status = $${values.length}`);
    }

    const result = await this.pool.query<ContextItemRow>(
      `
        SELECT *
        FROM context_items
        WHERE ${clauses.join(" AND ")}
        ORDER BY created_at DESC
      `,
      values,
    );
    return result.rows.map(mapContextItem);
  }

  async supersedeContextItem(
    userId: string,
    contextItemId: string,
    input: UpdateContextItemInput,
    actor: Actor,
  ): Promise<ContextItem> {
    const client = await this.pool.connect();

    try {
      await client.query("BEGIN");
      const currentResult = await client.query<ContextItemRow>(
        `
          SELECT *
          FROM context_items
          WHERE id = $1 AND user_id = $2
          FOR UPDATE
        `,
        [contextItemId, userId],
      );
      const currentRow = currentResult.rows[0];
      if (!currentRow) throw new NotFoundError("Context item not found");
      if (!["active", "pending"].includes(currentRow.status)) {
        throw new ConflictError("Only active or pending context can be updated");
      }

      const current = mapContextItem(currentRow);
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
      const replacementId = randomUUID();
      await client.query(
        `
          UPDATE context_items
          SET status = 'superseded', updated_at = CURRENT_TIMESTAMP
          WHERE id = $1
        `,
        [contextItemId],
      );
      const replacementResult = await client.query<ContextItemRow>(
        `
          INSERT INTO context_items (
            id, user_id, context_type, key, value_json, summary,
            source_type, source_ref, confidence, approval_status, status,
            effective_from, effective_to, supersedes_id
          )
          VALUES (
            $1, $2, $3, $4, $5, $6,
            $7, $8, $9, $10, $11,
            $12, $13, $14
          )
          RETURNING *
        `,
        [
          replacementId,
          userId,
          current.contextType,
          current.key,
          JSON.stringify(
            input.value === undefined ? current.value : input.value,
          ),
          input.summary ?? current.summary,
          input.sourceType ?? current.sourceType,
          input.sourceRef === undefined ? current.sourceRef : input.sourceRef,
          input.confidence ?? current.confidence,
          approvalStatus,
          statusForApproval(approvalStatus),
          effectiveFrom,
          effectiveTo,
          current.id,
        ],
      );
      await insertAudit(client, {
        userId,
        actor,
        action: "update",
        resourceType: "context_item",
        resourceId: replacementId,
        detail: {
          previousContextItemId: current.id,
          changedFields: Object.keys(input),
        },
      });
      await client.query("COMMIT");
      return mapContextItem(replacementResult.rows[0] as ContextItemRow);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async revokeContextItem(
    userId: string,
    contextItemId: string,
    actor: Actor,
  ): Promise<ContextItem> {
    const client = await this.pool.connect();

    try {
      await client.query("BEGIN");
      const result = await client.query<ContextItemRow>(
        `
          UPDATE context_items
          SET status = 'revoked', updated_at = CURRENT_TIMESTAMP
          WHERE id = $1
            AND user_id = $2
            AND status IN ('active', 'pending')
          RETURNING *
        `,
        [contextItemId, userId],
      );
      const row = result.rows[0];
      if (!row) throw new NotFoundError("Active context item not found");
      await insertAudit(client, {
        userId,
        actor,
        action: "revoke",
        resourceType: "context_item",
        resourceId: contextItemId,
        detail: {},
      });
      await client.query("COMMIT");
      return mapContextItem(row);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async createSourceConnection(
    userId: string,
    input: CreateSourceConnectionInput,
    actor: Actor,
  ): Promise<SourceConnection> {
    const client = await this.pool.connect();
    const id = randomUUID();
    try {
      await client.query("BEGIN");
      const result = await client.query<SourceConnectionRow>(
        `
          INSERT INTO source_connections (
            id, user_id, connector_type, display_name, feed_url
          )
          VALUES ($1, $2, $3, $4, $5)
          RETURNING *
        `,
        [
          id,
          userId,
          input.connectorType,
          input.displayName,
          input.feedUrl,
        ],
      );
      await insertAudit(client, {
        userId,
        actor,
        action: "create",
        resourceType: "source_connection",
        resourceId: id,
        detail: {
          connectorType: input.connectorType,
          displayName: input.displayName,
          feedUrl: input.feedUrl,
        },
      });
      await client.query("COMMIT");
      return mapSourceConnection(result.rows[0] as SourceConnectionRow);
    } catch (error) {
      await client.query("ROLLBACK");
      if (isPostgresError(error, "23505")) {
        throw new ConflictError("Source connection already exists");
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async getSourceConnection(
    userId: string,
    connectionId: string,
  ): Promise<SourceConnection | null> {
    const result = await this.pool.query<SourceConnectionRow>(
      `
        SELECT *
        FROM source_connections
        WHERE id = $1 AND user_id = $2
      `,
      [connectionId, userId],
    );
    return result.rows[0] ? mapSourceConnection(result.rows[0]) : null;
  }

  async listSourceConnections(userId: string): Promise<SourceConnection[]> {
    const result = await this.pool.query<SourceConnectionRow>(
      `
        SELECT *
        FROM source_connections
        WHERE user_id = $1
        ORDER BY created_at DESC
      `,
      [userId],
    );
    return result.rows.map(mapSourceConnection);
  }

  async completeSourceSync(
    userId: string,
    connectionId: string,
    input: CompleteSourceSyncInput,
    actor: Actor,
  ): Promise<SourceConnection> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await client.query<SourceConnectionRow>(
        `
          UPDATE source_connections
          SET
            status = 'active',
            etag = $3,
            last_modified = $4,
            last_synced_at = $5,
            last_error = NULL,
            updated_at = CURRENT_TIMESTAMP
          WHERE id = $1 AND user_id = $2 AND status <> 'revoked'
          RETURNING *
        `,
        [
          connectionId,
          userId,
          input.etag,
          input.lastModified,
          input.syncedAt,
        ],
      );
      const row = result.rows[0];
      if (!row) throw new NotFoundError("Active source connection not found");
      await insertAudit(client, {
        userId,
        actor,
        action: "update",
        resourceType: "source_connection",
        resourceId: connectionId,
        detail: {
          operation: "sync",
          received: input.received,
          created: input.created,
          updated: input.updated,
          unchanged: input.unchanged,
          notModified: input.notModified,
        },
      });
      await client.query("COMMIT");
      return mapSourceConnection(row);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async failSourceSync(
    userId: string,
    connectionId: string,
    message: string,
  ): Promise<void> {
    await this.pool.query(
      `
        UPDATE source_connections
        SET
          status = 'error',
          last_error = $3,
          updated_at = CURRENT_TIMESTAMP
        WHERE id = $1 AND user_id = $2 AND status <> 'revoked'
      `,
      [connectionId, userId, message.slice(0, 2_000)],
    );
  }

  async revokeSourceConnection(
    userId: string,
    connectionId: string,
    actor: Actor,
  ): Promise<SourceConnection> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await client.query<SourceConnectionRow>(
        `
          UPDATE source_connections
          SET status = 'revoked', updated_at = CURRENT_TIMESTAMP
          WHERE id = $1 AND user_id = $2 AND status <> 'revoked'
          RETURNING *
        `,
        [connectionId, userId],
      );
      const row = result.rows[0];
      if (!row) throw new NotFoundError("Active source connection not found");
      await insertAudit(client, {
        userId,
        actor,
        action: "revoke",
        resourceType: "source_connection",
        resourceId: connectionId,
        detail: {},
      });
      await client.query("COMMIT");
      return mapSourceConnection(row);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async upsertSourceItem(
    userId: string,
    connectionId: string,
    input: UpsertSourceItemInput,
  ): Promise<SourceItemUpsertResult> {
    const existing = await this.pool.query<SourceItemRow>(
      `
        SELECT *
        FROM source_items
        WHERE user_id = $1 AND connection_id = $2 AND external_id = $3
      `,
      [userId, connectionId, input.externalId],
    );
    const current = existing.rows[0];
    if (current?.content_hash === input.contentHash) {
      return { item: mapSourceItem(current), status: "unchanged" };
    }

    if (current) {
      const updated = await this.pool.query<SourceItemRow>(
        `
          UPDATE source_items
          SET
            source_url = $4,
            title = $5,
            content_text = $6,
            author = $7,
            published_at = $8,
            fetched_at = $9,
            content_hash = $10,
            metadata_json = $11,
            updated_at = CURRENT_TIMESTAMP
          WHERE user_id = $1 AND connection_id = $2 AND external_id = $3
          RETURNING *
        `,
        [
          userId,
          connectionId,
          input.externalId,
          input.sourceUrl,
          input.title,
          input.contentText,
          input.author,
          input.publishedAt,
          input.fetchedAt,
          input.contentHash,
          JSON.stringify(input.metadata),
        ],
      );
      return {
        item: mapSourceItem(updated.rows[0] as SourceItemRow),
        status: "updated",
      };
    }

    const inserted = await this.pool.query<SourceItemRow>(
      `
        INSERT INTO source_items (
          id, user_id, connection_id, external_id, source_url, title,
          content_text, author, published_at, fetched_at, content_hash,
          metadata_json
        )
        VALUES (
          $1, $2, $3, $4, $5, $6,
          $7, $8, $9, $10, $11, $12
        )
        ON CONFLICT (connection_id, external_id) DO UPDATE
        SET
          source_url = EXCLUDED.source_url,
          title = EXCLUDED.title,
          content_text = EXCLUDED.content_text,
          author = EXCLUDED.author,
          published_at = EXCLUDED.published_at,
          fetched_at = EXCLUDED.fetched_at,
          content_hash = EXCLUDED.content_hash,
          metadata_json = EXCLUDED.metadata_json,
          updated_at = CURRENT_TIMESTAMP
        RETURNING *
      `,
      [
        randomUUID(),
        userId,
        connectionId,
        input.externalId,
        input.sourceUrl,
        input.title,
        input.contentText,
        input.author,
        input.publishedAt,
        input.fetchedAt,
        input.contentHash,
        JSON.stringify(input.metadata),
      ],
    );
    return {
      item: mapSourceItem(inserted.rows[0] as SourceItemRow),
      status: "created",
    };
  }

  async listSourceItems(
    userId: string,
    filters: SourceItemFilters,
  ): Promise<SourceItem[]> {
    const values: unknown[] = [userId];
    const clauses = ["user_id = $1"];
    if (filters.connectionId) {
      values.push(filters.connectionId);
      clauses.push(`connection_id = $${values.length}`);
    }
    values.push(filters.limit);
    const result = await this.pool.query<SourceItemRow>(
      `
        SELECT *
        FROM source_items
        WHERE ${clauses.join(" AND ")}
        ORDER BY published_at DESC NULLS LAST, fetched_at DESC
        LIMIT $${values.length}
      `,
      values,
    );
    return result.rows.map(mapSourceItem);
  }

  async getSourceItem(
    userId: string,
    sourceItemId: string,
  ): Promise<SourceItem | null> {
    const result = await this.pool.query<SourceItemRow>(
      `
        SELECT *
        FROM source_items
        WHERE id = $1 AND user_id = $2
      `,
      [sourceItemId, userId],
    );
    return result.rows[0] ? mapSourceItem(result.rows[0]) : null;
  }

  async listContextEmbeddingStates(
    userId: string,
    contextItemIds: string[],
  ): Promise<EmbeddingState[]> {
    if (contextItemIds.length === 0) return [];
    const result = await this.pool.query<{
      id: string;
      embedding_model: string;
      embedding_content_hash: string;
    }>(
      `
        SELECT id, embedding_model, embedding_content_hash
        FROM context_items
        WHERE user_id = $1
          AND id = ANY($2::UUID[])
          AND embedding IS NOT NULL
          AND embedding_model IS NOT NULL
          AND embedding_content_hash IS NOT NULL
      `,
      [userId, contextItemIds],
    );
    return result.rows.map((row) => ({
      id: row.id,
      model: row.embedding_model,
      contentHash: row.embedding_content_hash,
    }));
  }

  async saveContextEmbedding(
    userId: string,
    contextItemId: string,
    embedding: number[],
    model: string,
    contentHash: string,
  ): Promise<void> {
    const result = await this.pool.query(
      `
        UPDATE context_items
        SET embedding = $3::vector,
            embedding_model = $4,
            embedding_content_hash = $5,
            embedded_at = CURRENT_TIMESTAMP
        WHERE user_id = $1 AND id = $2
      `,
      [userId, contextItemId, toVectorLiteral(embedding), model, contentHash],
    );
    if (!result.rowCount) throw new NotFoundError("Context item not found");
  }

  async saveSourceItemEmbedding(
    userId: string,
    sourceItemId: string,
    embedding: number[],
    model: string,
    contentHash: string,
  ): Promise<void> {
    const result = await this.pool.query(
      `
        UPDATE source_items
        SET embedding = $3::vector,
            embedding_model = $4,
            embedding_content_hash = $5,
            embedded_at = CURRENT_TIMESTAMP
        WHERE user_id = $1 AND id = $2
      `,
      [userId, sourceItemId, toVectorLiteral(embedding), model, contentHash],
    );
    if (!result.rowCount) throw new NotFoundError("Source item not found");
  }

  async searchContextCandidates(
    userId: string,
    queryText: string,
    queryEmbedding: number[],
    limit: number,
  ): Promise<HybridContextCandidate[]> {
    const candidateLimit = Math.max(limit * 3, 20);
    const result = await this.pool.query<HybridContextCandidateRow>(
      `
        WITH eligible AS MATERIALIZED (
          SELECT *
          FROM context_items
          WHERE user_id = $1
            AND status = 'active'
            AND approval_status IN ('approved', 'provisional')
            AND effective_from <= CURRENT_TIMESTAMP
            AND (effective_to IS NULL OR effective_to > CURRENT_TIMESTAMP)
        ),
        vector_ranked AS (
          SELECT
            id,
            ROW_NUMBER() OVER (ORDER BY embedding <=> $2::vector) AS rank,
            1 - (embedding <=> $2::vector) AS similarity
          FROM eligible
          WHERE embedding IS NOT NULL
          ORDER BY embedding <=> $2::vector
          LIMIT $4
        ),
        lexical_ranked AS (
          SELECT
            id,
            ROW_NUMBER() OVER (
              ORDER BY similarity(LOWER(key || ' ' || summary), LOWER($3)) DESC
            ) AS rank,
            similarity(LOWER(key || ' ' || summary), LOWER($3)) AS similarity
          FROM eligible
          WHERE similarity(LOWER(key || ' ' || summary), LOWER($3)) > 0.02
          ORDER BY similarity(LOWER(key || ' ' || summary), LOWER($3)) DESC
          LIMIT $4
        ),
        fused AS (
          SELECT
            COALESCE(vector_ranked.id, lexical_ranked.id) AS id,
            (
              COALESCE(1.0 / (60 + vector_ranked.rank), 0)
                + COALESCE(1.0 / (60 + lexical_ranked.rank), 0)
            ) * CASE
              WHEN eligible.approval_status = 'provisional' THEN 0.35
              ELSE 1
            END AS fused_score,
            vector_ranked.similarity AS vector_similarity,
            lexical_ranked.similarity AS lexical_similarity
          FROM vector_ranked
          FULL OUTER JOIN lexical_ranked USING (id)
          JOIN eligible
            ON eligible.id = COALESCE(
              vector_ranked.id,
              lexical_ranked.id
            )
        )
        SELECT eligible.*, fused.fused_score,
               fused.vector_similarity, fused.lexical_similarity
        FROM fused
        JOIN eligible USING (id)
        ORDER BY fused.fused_score DESC, eligible.id
        LIMIT $5
      `,
      [
        userId,
        toVectorLiteral(queryEmbedding),
        queryText,
        candidateLimit,
        limit,
      ],
    );
    return result.rows.map((row) => ({
      context: mapContextItem(row),
      contextItemId: row.id,
      contextType: row.context_type,
      approvalStatus: row.approval_status,
      summary: row.summary,
      score: Number(row.fused_score),
      vectorSimilarity:
        row.vector_similarity === null ? null : Number(row.vector_similarity),
      lexicalSimilarity:
        row.lexical_similarity === null
          ? null
          : Number(row.lexical_similarity),
    }));
  }

  async findNearestPriorSourceItem(
    userId: string,
    sourceItem: SourceItem,
    queryEmbedding: number[],
  ): Promise<NearestSourceItem | null> {
    const result = await this.pool.query<{
      id: string;
      similarity: string | number;
    }>(
      `
        SELECT id, 1 - (embedding <=> $3::vector) AS similarity
        FROM source_items
        WHERE user_id = $1
          AND id <> $2
          AND embedding IS NOT NULL
          AND COALESCE(published_at, fetched_at)
              < COALESCE($4::TIMESTAMPTZ, $5::TIMESTAMPTZ)
        ORDER BY embedding <=> $3::vector
        LIMIT 1
      `,
      [
        userId,
        sourceItem.id,
        toVectorLiteral(queryEmbedding),
        sourceItem.publishedAt,
        sourceItem.fetchedAt,
      ],
    );
    const row = result.rows[0];
    return row
      ? { sourceItemId: row.id, similarity: Number(row.similarity) }
      : null;
  }

  async listBriefCandidates(
    userId: string,
    briefDate: string,
    timezone: string,
    lookbackHours: number,
    scoringVersion: string,
    minimumScore: number,
    limit: number,
  ): Promise<BriefCandidate[]> {
    const result = await this.pool.query<BriefCandidateRow>(
      `
        WITH scored_rows AS (
          SELECT
            e.*,
            s.connection_id AS source_connection_id,
            s.external_id AS source_external_id,
            s.source_type,
            s.source_url,
            s.title AS source_title,
            s.content_text AS source_content_text,
            s.author AS source_author,
            s.published_at AS source_published_at,
            s.fetched_at AS source_fetched_at,
            s.content_hash AS source_item_content_hash,
            s.metadata_json AS source_metadata_json,
            s.created_at AS source_created_at,
            s.updated_at AS source_updated_at,
            GREATEST(
              0,
              LEAST(1, e.score + COALESCE(adjustment.delta, 0))
            ) AS effective_score,
            COALESCE(adjustment.delta, 0) AS ranking_adjustment
          FROM relevance_evaluations e
          JOIN source_items s
            ON s.user_id = e.user_id
           AND s.id = e.source_item_id
          LEFT JOIN LATERAL (
            SELECT GREATEST(
              -0.25,
              LEAST(0.25, COALESCE(SUM(ra.delta), 0))
            ) AS delta
            FROM ranking_adjustments ra
            WHERE ra.user_id = e.user_id
              AND ra.expires_at > CURRENT_TIMESTAMP
              AND (
                ra.context_item_id IS NULL
                OR ra.context_item_id = ANY(e.related_context_ids)
              )
              AND (
                ra.source_connection_id IS NULL
                OR ra.source_connection_id = s.connection_id
              )
          ) adjustment ON TRUE
          WHERE e.user_id = $1
            AND e.scoring_version = $5
            AND e.score >= GREATEST(0, $6 - 0.25)
            AND e.user_relevance_score >= 0.45
            AND e.related_context_ids <> '{}'
            AND e.judgement_json ->> 'keep' = 'true'
            AND COALESCE(s.published_at, s.fetched_at)
                < (($2::DATE + INTERVAL '1 day') AT TIME ZONE $3)
            AND COALESCE(s.published_at, s.fetched_at)
                >= (
                  (($2::DATE + INTERVAL '1 day') AT TIME ZONE $3)
                  - ($4 * INTERVAL '1 hour')
                )
        ),
        candidate_rows AS (
          SELECT
            scored_rows.*,
            ROW_NUMBER() OVER (
              PARTITION BY source_item_content_hash
              ORDER BY effective_score DESC, updated_at DESC
            ) AS duplicate_rank
          FROM scored_rows
        )
        SELECT *
        FROM candidate_rows
        WHERE duplicate_rank = 1 AND effective_score >= $6
        ORDER BY effective_score DESC, source_published_at DESC NULLS LAST
        LIMIT $7
      `,
      [
        userId,
        briefDate,
        timezone,
        lookbackHours,
        scoringVersion,
        minimumScore,
        limit,
      ],
    );
    return result.rows.map((row) => {
      const baseScore = Number(row.score);
      const effectiveScore = Number(row.effective_score);
      return {
        evaluation: mapRelevanceEvaluation(row),
        baseScore,
        effectiveScore,
        rankingAdjustment: Number(row.ranking_adjustment),
        sourceItem: mapSourceItem({
          id: row.source_item_id,
          user_id: row.user_id,
          connection_id: row.source_connection_id,
          external_id: row.source_external_id,
          source_type: row.source_type,
          source_url: row.source_url,
          title: row.source_title,
          content_text: row.source_content_text,
          author: row.source_author,
          published_at: row.source_published_at,
          fetched_at: row.source_fetched_at,
          content_hash: row.source_item_content_hash,
          metadata_json: row.source_metadata_json,
          created_at: row.source_created_at,
          updated_at: row.source_updated_at,
        }),
      };
    });
  }

  async getBriefByDate(
    userId: string,
    briefDate: string,
  ): Promise<Brief | null> {
    const result = await this.pool.query<BriefRow>(
      "SELECT * FROM briefs WHERE user_id = $1 AND brief_date = $2",
      [userId, briefDate],
    );
    const row = result.rows[0];
    if (!row) return null;
    const items = await this.pool.query<BriefItemRow>(
      `
        SELECT *
        FROM brief_items
        WHERE user_id = $1 AND brief_id = $2
        ORDER BY rank
      `,
      [userId, row.id],
    );
    return mapBrief(row, items.rows.map(mapBriefItem));
  }

  async beginBriefGeneration(
    userId: string,
    input: BeginBriefGenerationInput,
    actor: Actor,
  ): Promise<{ brief: Brief; created: boolean }> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const existing = await client.query<BriefRow>(
        `
          SELECT *
          FROM briefs
          WHERE user_id = $1 AND brief_date = $2
          FOR UPDATE
        `,
        [userId, input.briefDate],
      );
      const existingRow = existing.rows[0];
      if (existingRow && existingRow.status !== "failed") {
        await client.query("COMMIT");
        return { brief: mapBrief(existingRow, []), created: false };
      }

      const id = existingRow?.id ?? randomUUID();
      const result = await client.query<BriefRow>(
        `
          INSERT INTO briefs (
            id, user_id, brief_date, status, generation_version,
            generation_model, prompt_version
          )
          VALUES ($1, $2, $3, 'generating', $4, $5, $6)
          ON CONFLICT (user_id, brief_date) DO UPDATE
          SET status = 'generating',
              summary = '',
              generation_version = EXCLUDED.generation_version,
              generation_model = EXCLUDED.generation_model,
              prompt_version = EXCLUDED.prompt_version,
              input_evaluation_ids = '{}',
              generation_json = '{}'::JSONB,
              failure_message = NULL,
              updated_at = CURRENT_TIMESTAMP
          RETURNING *
        `,
        [
          id,
          userId,
          input.briefDate,
          input.generationVersion,
          input.generationModel,
          input.promptVersion,
        ],
      );
      await insertAudit(client, {
        userId,
        actor,
        action: existingRow ? "update" : "create",
        resourceType: "brief",
        resourceId: id,
        detail: {
          briefDate: input.briefDate,
          generationVersion: input.generationVersion,
        },
      });
      await client.query("COMMIT");
      return {
        brief: mapBrief(result.rows[0] as BriefRow, []),
        created: true,
      };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async completeBrief(
    userId: string,
    briefId: string,
    input: CompleteBriefInput,
    actor: Actor,
  ): Promise<Brief> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const updated = await client.query<BriefRow>(
        `
          UPDATE briefs
          SET status = 'ready',
              summary = $3,
              input_evaluation_ids = $4,
              generation_json = $5,
              failure_message = NULL,
              updated_at = CURRENT_TIMESTAMP
          WHERE user_id = $1 AND id = $2 AND status = 'generating'
          RETURNING *
        `,
        [
          userId,
          briefId,
          input.summary,
          input.inputEvaluationIds,
          JSON.stringify(input.generation),
        ],
      );
      const briefRow = updated.rows[0];
      if (!briefRow) {
        throw new ConflictError("Brief is not in generating state");
      }

      const items: BriefItem[] = [];
      for (const item of input.items) {
        const result = await client.query<BriefItemRow>(
          `
            INSERT INTO brief_items (
              id, trace_id, user_id, brief_id, source_item_id,
              relevance_evaluation_id, rank, what_happened,
              why_it_matters, impact_type, suggested_action,
              related_context_ids, citations_json, uncertainty
            )
            VALUES (
              $1, $2, $3, $4, $5,
              $6, $7, $8,
              $9, $10, $11,
              $12, $13, $14
            )
            RETURNING *
          `,
          [
            randomUUID(),
            item.traceId,
            userId,
            briefId,
            item.sourceItemId,
            item.relevanceEvaluationId,
            item.rank,
            item.whatHappened,
            item.whyItMatters,
            item.impactType,
            item.suggestedAction,
            item.relatedContextIds,
            JSON.stringify(item.citations),
            item.uncertainty,
          ],
        );
        items.push(mapBriefItem(result.rows[0] as BriefItemRow));
      }
      await insertAudit(client, {
        userId,
        actor,
        action: "update",
        resourceType: "brief",
        resourceId: briefId,
        detail: {
          operation: "complete_generation",
          itemCount: items.length,
          inputEvaluationIds: input.inputEvaluationIds,
        },
      });
      await client.query("COMMIT");
      return mapBrief(briefRow, items);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async failBrief(
    userId: string,
    briefId: string,
    message: string,
  ): Promise<void> {
    await this.pool.query(
      `
        UPDATE briefs
        SET status = 'failed',
            failure_message = $3,
            updated_at = CURRENT_TIMESTAMP
        WHERE user_id = $1 AND id = $2 AND status = 'generating'
      `,
      [userId, briefId, message.slice(0, 2_000)],
    );
  }

  async getHookTraceContexts(
    userId: string,
    traceIds: string[],
  ): Promise<HookTraceContext[]> {
    if (traceIds.length === 0) return [];
    const result = await this.pool.query<HookTraceContextRow>(
      `
        SELECT
          bi.*,
          s.connection_id AS source_connection_id,
          s.external_id AS source_external_id,
          s.source_type,
          s.source_url,
          s.title AS source_title,
          s.content_text AS source_content_text,
          s.author AS source_author,
          s.published_at AS source_published_at,
          s.fetched_at AS source_fetched_at,
          s.content_hash AS source_content_hash,
          s.metadata_json AS source_metadata_json,
          s.created_at AS source_created_at,
          s.updated_at AS source_updated_at
        FROM brief_items bi
        JOIN source_items s
          ON s.user_id = bi.user_id
         AND s.id = bi.source_item_id
        WHERE bi.user_id = $1
          AND bi.trace_id = ANY($2::UUID[])
      `,
      [userId, traceIds],
    );
    return result.rows.map((row) => ({
      briefItem: mapBriefItem(row),
      sourceItem: mapSourceItem({
        id: row.source_item_id,
        user_id: row.user_id,
        connection_id: row.source_connection_id,
        external_id: row.source_external_id,
        source_type: row.source_type,
        source_url: row.source_url,
        title: row.source_title,
        content_text: row.source_content_text,
        author: row.source_author,
        published_at: row.source_published_at,
        fetched_at: row.source_fetched_at,
        content_hash: row.source_content_hash,
        metadata_json: row.source_metadata_json,
        created_at: row.source_created_at,
        updated_at: row.source_updated_at,
      }),
    }));
  }

  async recordAgentEvent(
    userId: string,
    input: AgentHookEventInput,
    derivedSignals: DerivedFeedbackSignalInput[],
    actor: Actor,
  ): Promise<RecordAgentEventResult> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const inserted = await client.query<AgentEventRow>(
        `
          INSERT INTO agent_events (
            id, user_id, hook_type, trace_ids, session_id, task_id,
            idempotency_key, observed_at, relation, outcome,
            explicit_signal, evidence_quote, confidence, metadata_json,
            hook_version
          )
          VALUES (
            $1, $2, $3, $4, $5, $6,
            $7, $8, $9, $10,
            $11, $12, $13, $14,
            $15
          )
          ON CONFLICT (user_id, idempotency_key) DO NOTHING
          RETURNING *
        `,
        [
          randomUUID(),
          userId,
          input.hookType,
          input.traceIds,
          input.sessionId,
          input.taskId,
          input.idempotencyKey,
          input.observedAt,
          input.relation,
          input.outcome,
          input.explicitSignal,
          input.evidenceQuote,
          input.confidence,
          JSON.stringify(input.metadata),
          input.hookVersion,
        ],
      );
      let eventRow = inserted.rows[0];
      if (!eventRow) {
        const existing = await client.query<AgentEventRow>(
          `
            SELECT *
            FROM agent_events
            WHERE user_id = $1 AND idempotency_key = $2
          `,
          [userId, input.idempotencyKey],
        );
        eventRow = existing.rows[0];
        if (!eventRow) {
          throw new ConflictError("Agent event idempotency conflict");
        }
        const signals = await client.query<FeedbackSignalRow>(
          "SELECT * FROM feedback_signals WHERE agent_event_id = $1",
          [eventRow.id],
        );
        const adjustments = await client.query<RankingAdjustmentRow>(
          `
            SELECT ra.*
            FROM ranking_adjustments ra
            JOIN feedback_signals fs ON fs.id = ra.feedback_signal_id
            WHERE fs.agent_event_id = $1
          `,
          [eventRow.id],
        );
        await client.query("COMMIT");
        return {
          event: mapAgentEvent(eventRow),
          created: false,
          signals: signals.rows.map(mapFeedbackSignal),
          adjustments: adjustments.rows.map(mapRankingAdjustment),
        };
      }

      const signals: FeedbackSignal[] = [];
      const adjustments: RankingAdjustment[] = [];
      for (const derived of derivedSignals) {
        const signalId = randomUUID();
        const signalResult = await client.query<FeedbackSignalRow>(
          `
            INSERT INTO feedback_signals (
              id, user_id, agent_event_id, brief_item_id, signal_type,
              dimension, explicitness, confidence, application_status,
              evidence_json, derivation_version
            )
            VALUES (
              $1, $2, $3, $4, $5,
              $6, $7, $8, $9,
              $10, $11
            )
            RETURNING *
          `,
          [
            signalId,
            userId,
            eventRow.id,
            derived.briefItemId,
            derived.signalType,
            derived.dimension,
            derived.explicitness,
            derived.confidence,
            derived.applicationStatus,
            JSON.stringify(derived.evidence),
            derived.derivationVersion,
          ],
        );
        signals.push(
          mapFeedbackSignal(signalResult.rows[0] as FeedbackSignalRow),
        );
        for (const adjustment of derived.adjustments) {
          const adjustmentResult = await client.query<RankingAdjustmentRow>(
            `
              INSERT INTO ranking_adjustments (
                id, user_id, feedback_signal_id, brief_item_id,
                context_item_id, source_connection_id, dimension,
                delta, adjustment_version, expires_at
              )
              VALUES (
                $1, $2, $3, $4,
                $5, $6, $7,
                $8, $9, $10
              )
              RETURNING *
            `,
            [
              randomUUID(),
              userId,
              signalId,
              derived.briefItemId,
              adjustment.contextItemId,
              adjustment.sourceConnectionId,
              adjustment.dimension,
              adjustment.delta,
              adjustment.adjustmentVersion,
              adjustment.expiresAt,
            ],
          );
          adjustments.push(
            mapRankingAdjustment(
              adjustmentResult.rows[0] as RankingAdjustmentRow,
            ),
          );
        }
      }
      await insertAudit(client, {
        userId,
        actor,
        action: "create",
        resourceType: "agent_event",
        resourceId: eventRow.id,
        detail: {
          hookType: input.hookType,
          taskId: input.taskId,
          traceIds: input.traceIds,
          signalCount: signals.length,
          adjustmentCount: adjustments.length,
        },
      });
      await client.query("COMMIT");
      return {
        event: mapAgentEvent(eventRow),
        created: true,
        signals,
        adjustments,
      };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async upsertRelevanceEvaluation(
    userId: string,
    input: UpsertRelevanceEvaluationInput,
    actor: Actor,
  ): Promise<RelevanceEvaluation> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const existing = await client.query<{ id: string }>(
        `
          SELECT id
          FROM relevance_evaluations
          WHERE user_id = $1
            AND source_item_id = $2
            AND scoring_version = $3
        `,
        [userId, input.sourceItemId, input.scoringVersion],
      );
      const id = existing.rows[0]?.id ?? randomUUID();
      const result = await client.query<RelevanceEvaluationRow>(
        `
          INSERT INTO relevance_evaluations (
            id, user_id, source_item_id, score, importance_score,
            user_relevance_score, time_sensitivity_score,
            action_value_score, novelty_score, related_context_ids,
            reasons_json, scoring_version, judge_model, prompt_version,
            judgement_json, retrieval_json, source_content_hash
          )
          VALUES (
            $1, $2, $3, $4, $5,
            $6, $7, $8, $9, $10,
            $11, $12, $13, $14,
            $15, $16, $17
          )
          ON CONFLICT (user_id, source_item_id, scoring_version) DO UPDATE
          SET
            score = EXCLUDED.score,
            importance_score = EXCLUDED.importance_score,
            user_relevance_score = EXCLUDED.user_relevance_score,
            time_sensitivity_score = EXCLUDED.time_sensitivity_score,
            action_value_score = EXCLUDED.action_value_score,
            novelty_score = EXCLUDED.novelty_score,
            related_context_ids = EXCLUDED.related_context_ids,
            reasons_json = EXCLUDED.reasons_json,
            judge_model = EXCLUDED.judge_model,
            prompt_version = EXCLUDED.prompt_version,
            judgement_json = EXCLUDED.judgement_json,
            retrieval_json = EXCLUDED.retrieval_json,
            source_content_hash = EXCLUDED.source_content_hash,
            updated_at = CURRENT_TIMESTAMP
          RETURNING *
        `,
        [
          id,
          userId,
          input.sourceItemId,
          input.score,
          input.importanceScore,
          input.userRelevanceScore,
          input.timeSensitivityScore,
          input.actionValueScore,
          input.noveltyScore,
          input.relatedContextIds,
          JSON.stringify(input.reasons),
          input.scoringVersion,
          input.judgeModel,
          input.promptVersion,
          JSON.stringify(input.judgement),
          JSON.stringify(input.retrieval),
          input.sourceContentHash,
        ],
      );
      const novelty = input.retrieval.novelty;
      const judgeInvoked = !(
        novelty &&
        typeof novelty === "object" &&
        "status" in novelty
      );
      await insertAudit(client, {
        userId,
        actor,
        action: existing.rowCount ? "update" : "create",
        resourceType: "relevance_evaluation",
        resourceId: id,
        detail: {
          sourceItemId: input.sourceItemId,
          score: input.score,
          scoringVersion: input.scoringVersion,
          relatedContextIds: input.relatedContextIds,
          sourceContentHash: input.sourceContentHash,
          judgeInvoked,
        },
      });
      await client.query("COMMIT");
      return mapRelevanceEvaluation(
        result.rows[0] as RelevanceEvaluationRow,
      );
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async listRelevanceEvaluations(
    userId: string,
    filters: RelevanceEvaluationFilters,
  ): Promise<RelevanceEvaluation[]> {
    const clauses = ["user_id = $1"];
    const values: unknown[] = [userId];
    if (filters.sourceItemId) {
      values.push(filters.sourceItemId);
      clauses.push(`source_item_id = $${values.length}`);
    }
    if (filters.minimumScore !== undefined) {
      values.push(filters.minimumScore);
      clauses.push(`score >= $${values.length}`);
    }
    if (filters.scoringVersion) {
      values.push(filters.scoringVersion);
      clauses.push(`scoring_version = $${values.length}`);
    }
    values.push(filters.limit);
    const result = await this.pool.query<RelevanceEvaluationRow>(
      `
        SELECT *
        FROM relevance_evaluations
        WHERE ${clauses.join(" AND ")}
        ORDER BY score DESC, updated_at DESC
        LIMIT $${values.length}
      `,
      values,
    );
    return result.rows.map(mapRelevanceEvaluation);
  }

  async listAuditEvents(
    userId: string,
    limit: number,
  ): Promise<AuditEvent[]> {
    const result = await this.pool.query<AuditEventRow>(
      `
        SELECT *
        FROM audit_events
        WHERE user_id = $1
        ORDER BY created_at DESC
        LIMIT $2
      `,
      [userId, limit],
    );
    return result.rows.map(mapAuditEvent);
  }
}
