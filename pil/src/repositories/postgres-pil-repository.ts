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
  ContextItem,
  ContextItemFilters,
  ContextStatus,
  CreateContextItemInput,
  CreateUserInput,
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

function statusForApproval(approvalStatus: ApprovalStatus): ContextStatus {
  return approvalStatus === "approved" ? "active" : "pending";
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
