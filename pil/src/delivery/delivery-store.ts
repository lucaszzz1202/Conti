import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import type {
  Actor,
  BriefDelivery,
  CreateDeliveryChannelInput,
  DeliveryChannel,
} from "../domain/types.js";
import { NotFoundError } from "../domain/errors.js";

interface DeliveryChannelRow {
  id: string;
  user_id: string;
  channel_type: DeliveryChannel["channelType"];
  destination: string;
  schedule_local_time: string;
  timezone: string;
  minimum_score: string | number;
  max_items: number;
  enabled: boolean;
  created_at: Date;
  updated_at: Date;
}

interface BriefDeliveryRow {
  id: string;
  user_id: string;
  brief_id: string;
  channel_id: string;
  status: BriefDelivery["status"];
  attempt_count: number;
  provider_message_id: string | null;
  error_message: string | null;
  last_attempt_at: Date | null;
  delivered_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

interface DeliveryFeedbackItemRow {
  id: string;
  trace_id: string;
  rank: number;
}

export interface DeliveryFeedbackItem {
  id: string;
  traceId: string;
  rank: number;
}

export interface DeliveryFeedbackTarget {
  delivery: BriefDelivery;
  channel: DeliveryChannel;
  items: DeliveryFeedbackItem[];
}

function mapChannel(row: DeliveryChannelRow): DeliveryChannel {
  return {
    id: row.id,
    userId: row.user_id,
    channelType: row.channel_type,
    destination: row.destination,
    scheduleLocalTime: row.schedule_local_time.slice(0, 5),
    timezone: row.timezone,
    minimumScore: Number(row.minimum_score),
    maxItems: row.max_items,
    enabled: row.enabled,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapDelivery(row: BriefDeliveryRow): BriefDelivery {
  return {
    id: row.id,
    userId: row.user_id,
    briefId: row.brief_id,
    channelId: row.channel_id,
    status: row.status,
    attemptCount: row.attempt_count,
    providerMessageId: row.provider_message_id,
    errorMessage: row.error_message,
    lastAttemptAt: row.last_attempt_at,
    deliveredAt: row.delivered_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function insertAudit(
  pool: Pool,
  input: {
    userId: string;
    actor: Actor;
    action: "create" | "update" | "revoke";
    resourceType: string;
    resourceId: string;
    detail: Record<string, unknown>;
  },
): Promise<void> {
  await pool.query(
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

export interface DeliveryStore {
  createChannel(
    userId: string,
    input: CreateDeliveryChannelInput,
    actor: Actor,
  ): Promise<DeliveryChannel>;
  listChannels(userId: string): Promise<DeliveryChannel[]>;
  disableChannel(
    userId: string,
    channelId: string,
    actor: Actor,
  ): Promise<DeliveryChannel>;
  listDeliveries(userId: string, limit: number): Promise<BriefDelivery[]>;
  listEligibleBriefItemIds(
    userId: string,
    briefId: string,
    minimumScore: number,
    limit: number,
  ): Promise<string[]>;
  beginDelivery(
    userId: string,
    briefId: string,
    channelId: string,
  ): Promise<{ delivery: BriefDelivery; shouldSend: boolean }>;
  completeDelivery(
    userId: string,
    deliveryId: string,
    providerMessageId: string,
    briefItemIds: string[],
  ): Promise<BriefDelivery>;
  failDelivery(
    userId: string,
    deliveryId: string,
    message: string,
  ): Promise<BriefDelivery>;
  findFeedbackTargetByProviderMessageId(
    userId: string,
    providerMessageId: string,
  ): Promise<DeliveryFeedbackTarget | null>;
  findFeedbackTargetByBriefDate(
    userId: string,
    briefDate: string,
    destination: string,
  ): Promise<DeliveryFeedbackTarget | null>;
}

export class PostgresDeliveryStore implements DeliveryStore {
  constructor(private readonly pool: Pool) {}

  async createChannel(
    userId: string,
    input: CreateDeliveryChannelInput,
    actor: Actor,
  ): Promise<DeliveryChannel> {
    const id = randomUUID();
    const result = await this.pool.query<DeliveryChannelRow>(
      `
        INSERT INTO delivery_channels (
          id, user_id, channel_type, destination, schedule_local_time,
          timezone, minimum_score, max_items
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        ON CONFLICT (user_id, channel_type, destination) DO UPDATE
        SET
          schedule_local_time = EXCLUDED.schedule_local_time,
          timezone = EXCLUDED.timezone,
          minimum_score = EXCLUDED.minimum_score,
          max_items = EXCLUDED.max_items,
          enabled = TRUE,
          updated_at = CURRENT_TIMESTAMP
        RETURNING *
      `,
      [
        id,
        userId,
        input.channelType,
        input.destination,
        input.scheduleLocalTime,
        input.timezone,
        input.minimumScore,
        input.maxItems,
      ],
    );
    const channel = mapChannel(result.rows[0] as DeliveryChannelRow);
    await insertAudit(this.pool, {
      userId,
      actor,
      action: channel.id === id ? "create" : "update",
      resourceType: "delivery_channel",
      resourceId: channel.id,
      detail: {
        channelType: channel.channelType,
        scheduleLocalTime: channel.scheduleLocalTime,
        timezone: channel.timezone,
      },
    });
    return channel;
  }

  async listChannels(userId: string): Promise<DeliveryChannel[]> {
    const result = await this.pool.query<DeliveryChannelRow>(
      `
        SELECT *
        FROM delivery_channels
        WHERE user_id = $1
        ORDER BY created_at ASC
      `,
      [userId],
    );
    return result.rows.map(mapChannel);
  }

  async disableChannel(
    userId: string,
    channelId: string,
    actor: Actor,
  ): Promise<DeliveryChannel> {
    const result = await this.pool.query<DeliveryChannelRow>(
      `
        UPDATE delivery_channels
        SET enabled = FALSE, updated_at = CURRENT_TIMESTAMP
        WHERE user_id = $1 AND id = $2
        RETURNING *
      `,
      [userId, channelId],
    );
    const row = result.rows[0];
    if (!row) throw new NotFoundError("Delivery channel not found");
    await insertAudit(this.pool, {
      userId,
      actor,
      action: "revoke",
      resourceType: "delivery_channel",
      resourceId: channelId,
      detail: {},
    });
    return mapChannel(row);
  }

  async listDeliveries(
    userId: string,
    limit: number,
  ): Promise<BriefDelivery[]> {
    const result = await this.pool.query<BriefDeliveryRow>(
      `
        SELECT *
        FROM brief_deliveries
        WHERE user_id = $1
        ORDER BY created_at DESC
        LIMIT $2
      `,
      [userId, limit],
    );
    return result.rows.map(mapDelivery);
  }

  async listEligibleBriefItemIds(
    userId: string,
    briefId: string,
    minimumScore: number,
    limit: number,
  ): Promise<string[]> {
    const result = await this.pool.query<{ id: string }>(
      `
        SELECT item.id
        FROM brief_items AS item
        JOIN relevance_evaluations AS evaluation
          ON evaluation.user_id = item.user_id
          AND evaluation.id = item.relevance_evaluation_id
        WHERE item.user_id = $1
          AND item.brief_id = $2
          AND evaluation.score >= $3
        ORDER BY item.rank ASC
        LIMIT $4
      `,
      [userId, briefId, minimumScore, limit],
    );
    return result.rows.map((row) => row.id);
  }

  async beginDelivery(
    userId: string,
    briefId: string,
    channelId: string,
  ): Promise<{ delivery: BriefDelivery; shouldSend: boolean }> {
    const id = randomUUID();
    const result = await this.pool.query<BriefDeliveryRow>(
      `
        INSERT INTO brief_deliveries (
          id, user_id, brief_id, channel_id, status,
          attempt_count, last_attempt_at
        )
        VALUES ($1, $2, $3, $4, 'pending', 1, CURRENT_TIMESTAMP)
        ON CONFLICT (brief_id, channel_id) DO UPDATE
        SET
          status = 'pending',
          attempt_count = brief_deliveries.attempt_count + 1,
          error_message = NULL,
          last_attempt_at = CURRENT_TIMESTAMP,
          updated_at = CURRENT_TIMESTAMP
        WHERE brief_deliveries.status <> 'sent'
          AND brief_deliveries.attempt_count < 3
        RETURNING *
      `,
      [id, userId, briefId, channelId],
    );
    const row = result.rows[0];
    if (row) {
      return { delivery: mapDelivery(row), shouldSend: true };
    }
    const existing = await this.pool.query<BriefDeliveryRow>(
      `
        SELECT *
        FROM brief_deliveries
        WHERE user_id = $1 AND brief_id = $2 AND channel_id = $3
      `,
      [userId, briefId, channelId],
    );
    return {
      delivery: mapDelivery(existing.rows[0] as BriefDeliveryRow),
      shouldSend: false,
    };
  }

  async completeDelivery(
    userId: string,
    deliveryId: string,
    providerMessageId: string,
    briefItemIds: string[],
  ): Promise<BriefDelivery> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await client.query<BriefDeliveryRow>(
        `
          UPDATE brief_deliveries
          SET
            status = 'sent',
            provider_message_id = $3,
            delivered_at = CURRENT_TIMESTAMP,
            updated_at = CURRENT_TIMESTAMP
          WHERE user_id = $1 AND id = $2
          RETURNING *
        `,
        [userId, deliveryId, providerMessageId],
      );
      const row = result.rows[0];
      if (!row) throw new NotFoundError("Brief delivery not found");
      await client.query(
        `
          INSERT INTO brief_delivery_items (
            user_id, delivery_id, brief_item_id
          )
          SELECT $1, $2, item.id
          FROM brief_items AS item
          WHERE item.user_id = $1
            AND item.brief_id = $3
            AND item.id = ANY($4::UUID[])
          ON CONFLICT (delivery_id, brief_item_id) DO NOTHING
        `,
        [userId, deliveryId, row.brief_id, briefItemIds],
      );
      await client.query(
        `
          UPDATE briefs
          SET
            status = 'delivered',
            delivered_at = COALESCE(delivered_at, CURRENT_TIMESTAMP),
            updated_at = CURRENT_TIMESTAMP
          WHERE user_id = $1 AND id = $2
        `,
        [userId, row.brief_id],
      );
      await client.query("COMMIT");
      return mapDelivery(row);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async failDelivery(
    userId: string,
    deliveryId: string,
    message: string,
  ): Promise<BriefDelivery> {
    const result = await this.pool.query<BriefDeliveryRow>(
      `
        UPDATE brief_deliveries
        SET
          status = 'failed',
          error_message = $3,
          updated_at = CURRENT_TIMESTAMP
        WHERE user_id = $1 AND id = $2
        RETURNING *
      `,
      [userId, deliveryId, message.slice(0, 2_000)],
    );
    const row = result.rows[0];
    if (!row) throw new NotFoundError("Brief delivery not found");
    return mapDelivery(row);
  }

  private async feedbackTarget(
    deliveryRow: BriefDeliveryRow,
  ): Promise<DeliveryFeedbackTarget | null> {
    const channelResult = await this.pool.query<DeliveryChannelRow>(
      `
        SELECT *
        FROM delivery_channels
        WHERE user_id = $1 AND id = $2
      `,
      [deliveryRow.user_id, deliveryRow.channel_id],
    );
    const channelRow = channelResult.rows[0];
    if (!channelRow) return null;

    let itemsResult = await this.pool.query<DeliveryFeedbackItemRow>(
      `
        SELECT item.id, item.trace_id, item.rank
        FROM brief_delivery_items AS delivered
        JOIN brief_items AS item
          ON item.user_id = delivered.user_id
          AND item.id = delivered.brief_item_id
        WHERE delivered.user_id = $1
          AND delivered.delivery_id = $2
        ORDER BY item.rank ASC
      `,
      [deliveryRow.user_id, deliveryRow.id],
    );
    if (itemsResult.rows.length === 0) {
      itemsResult = await this.pool.query<DeliveryFeedbackItemRow>(
        `
          SELECT item.id, item.trace_id, item.rank
          FROM brief_items AS item
          JOIN relevance_evaluations AS evaluation
            ON evaluation.user_id = item.user_id
            AND evaluation.id = item.relevance_evaluation_id
          WHERE item.user_id = $1
            AND item.brief_id = $2
            AND evaluation.score >= $3
          ORDER BY item.rank ASC
          LIMIT $4
        `,
        [
          deliveryRow.user_id,
          deliveryRow.brief_id,
          channelRow.minimum_score,
          channelRow.max_items,
        ],
      );
    }
    if (itemsResult.rows.length === 0) return null;

    return {
      delivery: mapDelivery(deliveryRow),
      channel: mapChannel(channelRow),
      items: itemsResult.rows.map((row) => ({
        id: row.id,
        traceId: row.trace_id,
        rank: row.rank,
      })),
    };
  }

  async findFeedbackTargetByProviderMessageId(
    userId: string,
    providerMessageId: string,
  ): Promise<DeliveryFeedbackTarget | null> {
    const result = await this.pool.query<BriefDeliveryRow>(
      `
        SELECT *
        FROM brief_deliveries
        WHERE user_id = $1
          AND status = 'sent'
          AND LOWER(provider_message_id) = LOWER($2)
        ORDER BY delivered_at DESC
        LIMIT 2
      `,
      [userId, providerMessageId],
    );
    if (result.rows.length !== 1) return null;
    return this.feedbackTarget(result.rows[0] as BriefDeliveryRow);
  }

  async findFeedbackTargetByBriefDate(
    userId: string,
    briefDate: string,
    destination: string,
  ): Promise<DeliveryFeedbackTarget | null> {
    const result = await this.pool.query<BriefDeliveryRow>(
      `
        SELECT delivery.*
        FROM brief_deliveries AS delivery
        JOIN briefs AS brief
          ON brief.user_id = delivery.user_id
          AND brief.id = delivery.brief_id
        JOIN delivery_channels AS channel
          ON channel.user_id = delivery.user_id
          AND channel.id = delivery.channel_id
        WHERE delivery.user_id = $1
          AND delivery.status = 'sent'
          AND brief.brief_date = $2::DATE
          AND LOWER(channel.destination) = LOWER($3)
        ORDER BY delivery.delivered_at DESC
        LIMIT 2
      `,
      [userId, briefDate, destination],
    );
    if (result.rows.length !== 1) return null;
    return this.feedbackTarget(result.rows[0] as BriefDeliveryRow);
  }
}
