import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";

export type PipelineRunStatus =
  | "running"
  | "completed"
  | "partial"
  | "failed"
  | "budget_exhausted"
  | "lock_skipped";

export interface PipelineStats {
  feedsChecked: number;
  feedFailures: number;
  created: number;
  updated: number;
  unchanged: number;
  evaluated: number;
  embeddingCalls: number;
  judgeCalls: number;
  budgetUsedBeforeRun: number;
  budgetLimit: number;
  briefCreated: boolean;
  deliveriesSent: number;
  deliveryFailures: number;
  feedbackMessagesScanned: number;
  feedbackRepliesMatched: number;
  feedbackRecorded: number;
  feedbackDuplicates: number;
  feedbackSkipped: number;
  feedbackFailures: number;
  activityConsolidationCreated: boolean;
  activityObservationsEmbedded: number;
  activityCandidatesActivated: number;
  activityProvisionalContextsCreated: number;
  activityContextVersionsRefreshed: number;
  activityCandidatesExpired: number;
  activityProvisionalContextsExpired: number;
  activityFeedbackEvidenceApplied: number;
  activityConsolidationFailures: number;
}

export interface PipelineRunStore {
  tryLock(userId: string): Promise<PoolClient | null>;
  unlock(client: PoolClient, userId: string): Promise<void>;
  start(userId: string): Promise<string>;
  finish(
    runId: string,
    status: Exclude<PipelineRunStatus, "running">,
    stats: PipelineStats,
    errorMessage?: string,
  ): Promise<void>;
  recordLockSkipped(userId: string): Promise<void>;
  countEvaluationAttemptsSince(
    userId: string,
    since: Date,
  ): Promise<number>;
  listPendingSourceItemIds(
    userId: string,
    scoringVersion: string,
    limit: number,
  ): Promise<string[]>;
}

export class PostgresPipelineRunStore implements PipelineRunStore {
  constructor(private readonly pool: Pool) {}

  async tryLock(userId: string): Promise<PoolClient | null> {
    const client = await this.pool.connect();
    const result = await client.query<{ acquired: boolean }>(
      `
        SELECT pg_try_advisory_lock(
          hashtextextended('pil-pipeline:' || $1, 0)
        ) AS acquired
      `,
      [userId],
    );
    if (result.rows[0]?.acquired) return client;
    client.release();
    return null;
  }

  async unlock(client: PoolClient, userId: string): Promise<void> {
    try {
      await client.query(
        `
          SELECT pg_advisory_unlock(
            hashtextextended('pil-pipeline:' || $1, 0)
          )
        `,
        [userId],
      );
    } finally {
      client.release();
    }
  }

  async start(userId: string): Promise<string> {
    const id = randomUUID();
    await this.pool.query(
      `
        INSERT INTO pipeline_runs (id, user_id, status)
        VALUES ($1, $2, 'running')
      `,
      [id, userId],
    );
    return id;
  }

  async finish(
    runId: string,
    status: Exclude<PipelineRunStatus, "running">,
    stats: PipelineStats,
    errorMessage?: string,
  ): Promise<void> {
    await this.pool.query(
      `
        UPDATE pipeline_runs
        SET
          status = $2,
          stats_json = $3,
          error_message = $4,
          completed_at = CURRENT_TIMESTAMP
        WHERE id = $1
      `,
      [runId, status, JSON.stringify(stats), errorMessage ?? null],
    );
  }

  async recordLockSkipped(userId: string): Promise<void> {
    await this.pool.query(
      `
        INSERT INTO pipeline_runs (
          id, user_id, status, completed_at
        )
        VALUES ($1, $2, 'lock_skipped', CURRENT_TIMESTAMP)
      `,
      [randomUUID(), userId],
    );
  }

  async countEvaluationAttemptsSince(
    userId: string,
    since: Date,
  ): Promise<number> {
    const result = await this.pool.query<{ count: string }>(
      `
        SELECT COUNT(*)::TEXT AS count
        FROM audit_events
        WHERE user_id = $1
          AND resource_type = 'relevance_evaluation'
          AND created_at >= $2
          AND COALESCE(
            (detail_json ->> 'judgeInvoked')::BOOLEAN,
            TRUE
          )
      `,
      [userId, since],
    );
    return Number(result.rows[0]?.count ?? 0);
  }

  async listPendingSourceItemIds(
    userId: string,
    scoringVersion: string,
    limit: number,
  ): Promise<string[]> {
    const result = await this.pool.query<{ id: string }>(
      `
        SELECT item.id
        FROM source_items AS item
        LEFT JOIN relevance_evaluations AS evaluation
          ON evaluation.user_id = item.user_id
          AND evaluation.source_item_id = item.id
          AND evaluation.scoring_version = $2
        WHERE item.user_id = $1
          AND (
            evaluation.id IS NULL
            OR evaluation.source_content_hash <> item.content_hash
          )
        ORDER BY
          item.published_at ASC NULLS FIRST,
          item.fetched_at ASC,
          item.id ASC
        LIMIT $3
      `,
      [userId, scoringVersion, limit],
    );
    return result.rows.map((row) => row.id);
  }
}
