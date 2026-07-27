import type { Pool } from "pg";
import type {
  ActivityRuntime,
  ContextCandidateStatus,
  ContextCandidateType,
  ContextUsageOutcome,
} from "../domain/types.js";

export interface ControlPlaneStats {
  activeContexts: number;
  provisionalContexts: number;
  reviewCandidates: number;
  exposures7d: number;
  outcomes7d: number;
}

export interface ControlPlaneCandidate {
  id: string;
  contextItemId: string | null;
  candidateType: ContextCandidateType;
  candidateKey: string;
  summary: string;
  occurrenceCount: number;
  distinctDayCount: number;
  confidence: number;
  lifecycleScore: number;
  supportiveSignalCount: number;
  contradictorySignalCount: number;
  status: ContextCandidateStatus;
  firstObservedAt: Date;
  lastObservedAt: Date;
  expiresAt: Date;
  decidedAt: Date | null;
  updatedAt: Date;
}

export interface ControlPlaneOutcome {
  id: string;
  outcome: ContextUsageOutcome;
  confidence: number;
  contextItemIds: string[];
  reportedAt: Date;
}

export interface ControlPlaneExposure {
  id: string;
  runtime: ActivityRuntime;
  projectRef: string | null;
  contextItemIds: string[];
  resultCount: number;
  createdAt: Date;
  outcomes: ControlPlaneOutcome[];
}

export interface ControlPlaneStore {
  getStats(userId: string): Promise<ControlPlaneStats>;
  listCandidates(
    userId: string,
    limit: number,
  ): Promise<ControlPlaneCandidate[]>;
  listExposures(
    userId: string,
    limit: number,
  ): Promise<ControlPlaneExposure[]>;
}

interface CandidateRow {
  id: string;
  context_item_id: string | null;
  candidate_type: ContextCandidateType;
  candidate_key: string;
  summary: string;
  occurrence_count: number;
  distinct_day_count: number;
  confidence: string | number;
  lifecycle_score: string | number;
  supportive_signal_count: number;
  contradictory_signal_count: number;
  status: ContextCandidateStatus;
  first_observed_at: Date;
  last_observed_at: Date;
  expires_at: Date;
  decided_at: Date | null;
  updated_at: Date;
}

interface ExposureRow {
  id: string;
  runtime: ActivityRuntime;
  project_ref: string | null;
  context_item_ids: string[];
  result_count: number;
  created_at: Date;
}

interface OutcomeRow {
  id: string;
  exposure_id: string;
  outcome: ContextUsageOutcome;
  confidence: string | number;
  context_item_ids: string[];
  reported_at: Date;
}

export class PostgresControlPlaneStore implements ControlPlaneStore {
  constructor(private readonly pool: Pool) {}

  async getStats(userId: string): Promise<ControlPlaneStats> {
    const result = await this.pool.query<{
      active_contexts: string;
      provisional_contexts: string;
      review_candidates: string;
      exposures_7d: string;
      outcomes_7d: string;
    }>(
      `
        SELECT
          (SELECT COUNT(*) FROM context_items
            WHERE user_id = $1 AND status = 'active') AS active_contexts,
          (SELECT COUNT(*) FROM context_items
            WHERE user_id = $1 AND status = 'active'
              AND approval_status = 'provisional') AS provisional_contexts,
          (SELECT COUNT(*) FROM context_candidates
            WHERE user_id = $1 AND status IN ('observed', 'active'))
            AS review_candidates,
          (SELECT COUNT(*) FROM context_exposures
            WHERE user_id = $1
              AND created_at >= CURRENT_TIMESTAMP - INTERVAL '7 days')
            AS exposures_7d,
          (SELECT COUNT(*) FROM context_usage_outcomes
            WHERE user_id = $1
              AND created_at >= CURRENT_TIMESTAMP - INTERVAL '7 days')
            AS outcomes_7d
      `,
      [userId],
    );
    const row = result.rows[0]!;
    return {
      activeContexts: Number(row.active_contexts),
      provisionalContexts: Number(row.provisional_contexts),
      reviewCandidates: Number(row.review_candidates),
      exposures7d: Number(row.exposures_7d),
      outcomes7d: Number(row.outcomes_7d),
    };
  }

  async listCandidates(
    userId: string,
    limit: number,
  ): Promise<ControlPlaneCandidate[]> {
    const result = await this.pool.query<CandidateRow>(
      `
        SELECT id, context_item_id, candidate_type, candidate_key, summary,
          occurrence_count, distinct_day_count, confidence, lifecycle_score,
          supportive_signal_count, contradictory_signal_count, status,
          first_observed_at, last_observed_at, expires_at, decided_at,
          updated_at
        FROM context_candidates
        WHERE user_id = $1
        ORDER BY
          CASE status
            WHEN 'active' THEN 0
            WHEN 'observed' THEN 1
            ELSE 2
          END,
          updated_at DESC
        LIMIT $2
      `,
      [userId, limit],
    );
    return result.rows.map((row) => ({
      id: row.id,
      contextItemId: row.context_item_id,
      candidateType: row.candidate_type,
      candidateKey: row.candidate_key,
      summary: row.summary,
      occurrenceCount: row.occurrence_count,
      distinctDayCount: row.distinct_day_count,
      confidence: Number(row.confidence),
      lifecycleScore: Number(row.lifecycle_score),
      supportiveSignalCount: row.supportive_signal_count,
      contradictorySignalCount: row.contradictory_signal_count,
      status: row.status,
      firstObservedAt: row.first_observed_at,
      lastObservedAt: row.last_observed_at,
      expiresAt: row.expires_at,
      decidedAt: row.decided_at,
      updatedAt: row.updated_at,
    }));
  }

  async listExposures(
    userId: string,
    limit: number,
  ): Promise<ControlPlaneExposure[]> {
    const exposures = await this.pool.query<ExposureRow>(
      `
        SELECT id, runtime, project_ref, context_item_ids, result_count,
          created_at
        FROM context_exposures
        WHERE user_id = $1
        ORDER BY created_at DESC
        LIMIT $2
      `,
      [userId, limit],
    );
    const ids = exposures.rows.map((row) => row.id);
    const outcomes =
      ids.length === 0
        ? []
        : (
            await this.pool.query<OutcomeRow>(
              `
                SELECT id, exposure_id, outcome, confidence,
                  context_item_ids, reported_at
                FROM context_usage_outcomes
                WHERE user_id = $1 AND exposure_id = ANY($2::uuid[])
                ORDER BY reported_at DESC
              `,
              [userId, ids],
            )
          ).rows;
    return exposures.rows.map((row) => ({
      id: row.id,
      runtime: row.runtime,
      projectRef: row.project_ref,
      contextItemIds: row.context_item_ids,
      resultCount: row.result_count,
      createdAt: row.created_at,
      outcomes: outcomes
        .filter((outcome) => outcome.exposure_id === row.id)
        .map((outcome) => ({
          id: outcome.id,
          outcome: outcome.outcome,
          confidence: Number(outcome.confidence),
          contextItemIds: outcome.context_item_ids,
          reportedAt: outcome.reported_at,
        })),
    }));
  }
}
