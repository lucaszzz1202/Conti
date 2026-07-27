import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import type {
  ActivityRuntime,
  ContextExposure,
  ContextUsageOutcome,
} from "../domain/types.js";

export interface RecordContextExposureInput {
  runtime: ActivityRuntime;
  queryHash: string;
  projectRef: string | null;
  contextItemIds: string[];
  exposureVersion: string;
}

export interface RecordContextUsageOutcomeInput {
  exposureId: string;
  runtime: ActivityRuntime;
  contextItemIds: string[];
  outcome: ContextUsageOutcome;
  confidence: number;
  idempotencyKey: string;
  reportedAt: Date;
}

export interface ContextUsageStore {
  recordExposure(
    userId: string,
    input: RecordContextExposureInput,
  ): Promise<ContextExposure>;
  getExposure(
    userId: string,
    exposureId: string,
  ): Promise<ContextExposure | null>;
  recordOutcome(
    userId: string,
    input: RecordContextUsageOutcomeInput,
  ): Promise<{ created: boolean; affectedCandidates: number }>;
}

interface ContextExposureRow {
  id: string;
  user_id: string;
  runtime: ActivityRuntime;
  query_hash: string;
  project_ref: string | null;
  context_item_ids: string[];
  result_count: number;
  exposure_version: string;
  created_at: Date;
}

function mapExposure(row: ContextExposureRow): ContextExposure {
  return {
    id: row.id,
    userId: row.user_id,
    runtime: row.runtime,
    queryHash: row.query_hash,
    projectRef: row.project_ref,
    contextItemIds: row.context_item_ids,
    resultCount: row.result_count,
    exposureVersion: row.exposure_version,
    createdAt: row.created_at,
  };
}

export class PostgresContextUsageStore implements ContextUsageStore {
  constructor(private readonly pool: Pool) {}

  async recordExposure(
    userId: string,
    input: RecordContextExposureInput,
  ): Promise<ContextExposure> {
    const result = await this.pool.query<ContextExposureRow>(
      `
        INSERT INTO context_exposures (
          id, user_id, runtime, query_hash, project_ref,
          context_item_ids, result_count, exposure_version
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        RETURNING *
      `,
      [
        randomUUID(),
        userId,
        input.runtime,
        input.queryHash,
        input.projectRef,
        input.contextItemIds,
        input.contextItemIds.length,
        input.exposureVersion,
      ],
    );
    return mapExposure(result.rows[0]!);
  }

  async getExposure(
    userId: string,
    exposureId: string,
  ): Promise<ContextExposure | null> {
    const result = await this.pool.query<ContextExposureRow>(
      `
        SELECT *
        FROM context_exposures
        WHERE user_id = $1 AND id = $2
      `,
      [userId, exposureId],
    );
    return result.rows[0] ? mapExposure(result.rows[0]) : null;
  }

  async recordOutcome(
    userId: string,
    input: RecordContextUsageOutcomeInput,
  ): Promise<{ created: boolean; affectedCandidates: number }> {
    const outcomeId = randomUUID();
    const result = await this.pool.query<{
      created: boolean;
      affected_candidates: string;
    }>(
      `
        WITH inserted_outcome AS (
          INSERT INTO context_usage_outcomes (
            id, user_id, exposure_id, runtime, context_item_ids,
            outcome, confidence, idempotency_key, reported_at
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
          ON CONFLICT (user_id, idempotency_key) DO NOTHING
          RETURNING id, context_item_ids, outcome, confidence
        ),
        candidate_matches AS (
          SELECT DISTINCT
            io.id AS outcome_id,
            cc.id AS candidate_id,
            io.outcome,
            io.confidence
          FROM inserted_outcome io
          JOIN LATERAL unnest(io.context_item_ids)
            AS exposed(context_item_id) ON TRUE
          JOIN context_items ci
            ON ci.user_id = $2
           AND ci.id = exposed.context_item_id
          JOIN context_candidates cc
            ON cc.user_id = $2
           AND ci.source_ref = 'activity-candidate:' || cc.id::TEXT
          WHERE cc.status IN ('observed', 'active')
        ),
        inserted_signals AS (
          INSERT INTO context_candidate_signals (
            id, user_id, candidate_id, signal_type, polarity,
            weight, source_type, source_id, idempotency_key,
            evidence_json
          )
          SELECT
            gen_random_uuid(),
            $2,
            candidate_matches.candidate_id,
            CASE candidate_matches.outcome
              WHEN 'used' THEN 'mcp_used'
              WHEN 'helpful' THEN 'mcp_helpful'
              WHEN 'not_used' THEN 'mcp_not_used'
              WHEN 'incorrect' THEN 'mcp_incorrect'
            END,
            CASE candidate_matches.outcome
              WHEN 'used' THEN 'supportive'
              WHEN 'helpful' THEN 'supportive'
              WHEN 'incorrect' THEN 'contradictory'
              ELSE 'neutral'
            END,
            CASE candidate_matches.outcome
              WHEN 'used' THEN 0.02 * candidate_matches.confidence
              WHEN 'helpful' THEN 0.04 * candidate_matches.confidence
              WHEN 'incorrect' THEN -0.06 * candidate_matches.confidence
              ELSE 0
            END,
            'agent_reported',
            candidate_matches.outcome_id,
            'mcp-outcome:' || candidate_matches.outcome_id::TEXT
              || ':' || candidate_matches.candidate_id::TEXT,
            jsonb_build_object(
              'exposureId', $3::UUID,
              'outcome', candidate_matches.outcome,
              'confidence', candidate_matches.confidence,
              'attribution', 'agent_reported'
            )
          FROM candidate_matches
          ON CONFLICT (user_id, idempotency_key) DO NOTHING
          RETURNING candidate_id, polarity, weight
        ),
        aggregated AS (
          SELECT
            candidate_id,
            SUM(weight) AS total_weight,
            COUNT(*) FILTER (
              WHERE polarity = 'supportive'
            )::INTEGER AS supportive_count,
            COUNT(*) FILTER (
              WHERE polarity = 'contradictory'
            )::INTEGER AS contradictory_count
          FROM inserted_signals
          GROUP BY candidate_id
        ),
        updated AS (
          UPDATE context_candidates cc
          SET lifecycle_score = GREATEST(
                -0.2,
                LEAST(0.15, cc.lifecycle_score + aggregated.total_weight)
              ),
              supportive_signal_count =
                cc.supportive_signal_count + aggregated.supportive_count,
              contradictory_signal_count =
                cc.contradictory_signal_count
                + aggregated.contradictory_count,
              updated_at = CURRENT_TIMESTAMP
          FROM aggregated
          WHERE cc.user_id = $2
            AND cc.id = aggregated.candidate_id
          RETURNING cc.id
        )
        SELECT
          EXISTS(SELECT 1 FROM inserted_outcome) AS created,
          (SELECT COUNT(*)::TEXT FROM updated) AS affected_candidates
      `,
      [
        outcomeId,
        userId,
        input.exposureId,
        input.runtime,
        input.contextItemIds,
        input.outcome,
        input.confidence,
        input.idempotencyKey,
        input.reportedAt,
      ],
    );
    return {
      created: result.rows[0]?.created ?? false,
      affectedCandidates: Number(
        result.rows[0]?.affected_candidates ?? 0,
      ),
    };
  }
}
