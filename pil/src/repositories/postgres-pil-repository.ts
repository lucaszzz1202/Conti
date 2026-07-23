import { randomUUID } from "node:crypto";
import type pg from "pg";
import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from "../domain/errors.js";
import type {
  Actor,
  ApprovalStatus,
  AuditEvent,
  CompleteSourceSyncInput,
  ContextItem,
  ContextItemFilters,
  ContextStatus,
  CreateContextItemInput,
  CreateSourceConnectionInput,
  CreateUserInput,
  EmbeddingState,
  HybridContextCandidate,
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
    judgement: row.judgement_json,
    retrieval: row.retrieval_json,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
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
  return approvalStatus === "approved" ? "active" : "pending";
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
          current.sourceType,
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
            AND approval_status = 'approved'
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
            COALESCE(1.0 / (60 + vector_ranked.rank), 0)
              + COALESCE(1.0 / (60 + lexical_ranked.rank), 0) AS fused_score,
            vector_ranked.similarity AS vector_similarity,
            lexical_ranked.similarity AS lexical_similarity
          FROM vector_ranked
          FULL OUTER JOIN lexical_ranked USING (id)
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
            judgement_json, retrieval_json
          )
          VALUES (
            $1, $2, $3, $4, $5,
            $6, $7, $8, $9, $10,
            $11, $12, $13, $14,
            $15, $16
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
        ],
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
