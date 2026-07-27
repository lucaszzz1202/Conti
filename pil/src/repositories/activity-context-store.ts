import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import type {
  ActivityConsolidationResult,
  ActivityObservation,
  ActivityObservationInput,
  ContextCandidate,
  ContextCandidateStatus,
  ContextCandidateType,
} from "../domain/types.js";

export interface ExpiredContextCandidate {
  candidateId: string;
  contextItemId: string | null;
  expiresAt: Date;
}

export interface ContextCandidateUpsertInput {
  candidateType: ContextCandidateType;
  candidateKey: string;
  summary: string;
  evidenceObservationIds: string[];
  occurrenceCount: number;
  distinctDayCount: number;
  confidence: number;
  status: ContextCandidateStatus;
  centroidEmbedding: number[];
  embeddingModel: string;
  firstObservedAt: Date;
  lastObservedAt: Date;
  expiresAt: Date;
  candidateVersion: string;
}

export interface ActivityContextStore {
  recordObservations(
    userId: string,
    observations: ActivityObservationInput[],
  ): Promise<{ accepted: number; created: number; duplicate: number }>;
  beginConsolidation(
    userId: string,
    localDate: string,
  ): Promise<boolean>;
  completeConsolidation(
    userId: string,
    localDate: string,
    result: ActivityConsolidationResult,
  ): Promise<void>;
  failConsolidation(
    userId: string,
    localDate: string,
    message: string,
  ): Promise<void>;
  listPendingObservations(
    userId: string,
    limit: number,
  ): Promise<ActivityObservation[]>;
  saveObservationEmbeddings(
    userId: string,
    records: Array<{
      observationId: string;
      embedding: number[];
      model: string;
    }>,
  ): Promise<void>;
  listRecentObservations(
    userId: string,
    since: Date,
    limit: number,
  ): Promise<ActivityObservation[]>;
  upsertCandidate(
    userId: string,
    input: ContextCandidateUpsertInput,
  ): Promise<ContextCandidate>;
  linkCandidateContext(
    userId: string,
    candidateId: string,
    contextItemId: string,
  ): Promise<void>;
  findCandidateByKey(
    userId: string,
    candidateKey: string,
  ): Promise<ContextCandidate | null>;
  findCandidateById(
    userId: string,
    candidateId: string,
  ): Promise<ContextCandidate | null>;
  updateCandidateDecision(
    userId: string,
    candidateId: string,
    input: {
      status: "approved" | "rejected";
      summary?: string;
      confidence?: number;
      decidedAt: Date;
    },
  ): Promise<ContextCandidate>;
  recordCandidateSignal(
    userId: string,
    input: {
      candidateId: string;
      signalType:
        | "explicit_approve"
        | "explicit_reject"
        | "expired";
      polarity: "decisive" | "neutral";
      weight: number;
      sourceType: "user_directive" | "system";
      idempotencyKey: string;
      evidence: Record<string, unknown>;
    },
  ): Promise<boolean>;
  removeCandidateSignal(
    userId: string,
    idempotencyKey: string,
  ): Promise<void>;
  expireCandidates(
    userId: string,
    now: Date,
  ): Promise<ExpiredContextCandidate[]>;
  ingestFeedbackEvidence(userId: string): Promise<number>;
}

interface ActivityObservationRow {
  id: string;
  user_id: string;
  runtime: ActivityObservation["runtime"];
  session_id: string;
  task_id: string;
  idempotency_key: string;
  observed_at: Date;
  outcome: ActivityObservation["outcome"];
  task_summary: string;
  task_fingerprint: string;
  project_ref: string | null;
  metadata_json: Record<string, unknown>;
  embedding: string | number[] | null;
  embedding_model: string | null;
  embedded_at: Date | null;
  observation_version: string;
  created_at: Date;
}

interface ContextCandidateRow {
  id: string;
  user_id: string;
  context_item_id: string | null;
  candidate_type: ContextCandidate["candidateType"];
  candidate_key: string;
  summary: string;
  evidence_observation_ids: string[];
  occurrence_count: number;
  distinct_day_count: number;
  confidence: string | number;
  lifecycle_score: string | number;
  supportive_signal_count: number;
  contradictory_signal_count: number;
  status: ContextCandidate["status"];
  centroid_embedding: string | number[];
  embedding_model: string;
  first_observed_at: Date;
  last_observed_at: Date;
  expires_at: Date;
  candidate_version: string;
  decided_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

function vectorLiteral(values: number[]): string {
  return `[${values.join(",")}]`;
}

function vectorValues(value: string | number[] | null): number[] | null {
  if (value === null) return null;
  if (Array.isArray(value)) return value.map(Number);
  return value
    .replace(/^\[/, "")
    .replace(/\]$/, "")
    .split(",")
    .filter(Boolean)
    .map(Number);
}

function mapObservation(row: ActivityObservationRow): ActivityObservation {
  return {
    id: row.id,
    userId: row.user_id,
    runtime: row.runtime,
    sessionId: row.session_id,
    taskId: row.task_id,
    idempotencyKey: row.idempotency_key,
    observedAt: row.observed_at,
    outcome: row.outcome,
    taskSummary: row.task_summary,
    taskFingerprint: row.task_fingerprint,
    projectRef: row.project_ref,
    metadata: row.metadata_json,
    observationVersion: row.observation_version,
    embedding: vectorValues(row.embedding),
    embeddingModel: row.embedding_model,
    embeddedAt: row.embedded_at,
    createdAt: row.created_at,
  };
}

function mapCandidate(row: ContextCandidateRow): ContextCandidate {
  return {
    id: row.id,
    userId: row.user_id,
    contextItemId: row.context_item_id,
    candidateType: row.candidate_type,
    candidateKey: row.candidate_key,
    summary: row.summary,
    evidenceObservationIds: row.evidence_observation_ids,
    occurrenceCount: row.occurrence_count,
    distinctDayCount: row.distinct_day_count,
    confidence: Number(row.confidence),
    lifecycleScore: Number(row.lifecycle_score),
    supportiveSignalCount: row.supportive_signal_count,
    contradictorySignalCount: row.contradictory_signal_count,
    status: row.status,
    centroidEmbedding: vectorValues(row.centroid_embedding) ?? [],
    embeddingModel: row.embedding_model,
    firstObservedAt: row.first_observed_at,
    lastObservedAt: row.last_observed_at,
    expiresAt: row.expires_at,
    candidateVersion: row.candidate_version,
    decidedAt: row.decided_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class PostgresActivityContextStore implements ActivityContextStore {
  constructor(private readonly pool: Pool) {}

  async recordObservations(
    userId: string,
    observations: ActivityObservationInput[],
  ): Promise<{ accepted: number; created: number; duplicate: number }> {
    let created = 0;
    for (const observation of observations) {
      const result = await this.pool.query(
        `
          INSERT INTO activity_observations (
            id, user_id, runtime, session_id, task_id,
            idempotency_key, observed_at, outcome, task_summary,
            task_fingerprint, project_ref, metadata_json,
            observation_version
          )
          VALUES (
            $1, $2, $3, $4, $5,
            $6, $7, $8, $9,
            $10, $11, $12::JSONB, $13
          )
          ON CONFLICT (user_id, idempotency_key) DO NOTHING
        `,
        [
          randomUUID(),
          userId,
          observation.runtime,
          observation.sessionId,
          observation.taskId,
          observation.idempotencyKey,
          observation.observedAt,
          observation.outcome,
          observation.taskSummary,
          observation.taskFingerprint,
          observation.projectRef,
          JSON.stringify(observation.metadata),
          observation.observationVersion,
        ],
      );
      created += result.rowCount ?? 0;
    }
    return {
      accepted: observations.length,
      created,
      duplicate: observations.length - created,
    };
  }

  async beginConsolidation(
    userId: string,
    localDate: string,
  ): Promise<boolean> {
    const result = await this.pool.query(
      `
        INSERT INTO activity_consolidation_runs (
          id, user_id, local_date, status
        )
        VALUES ($1, $2, $3, 'running')
        ON CONFLICT (user_id, local_date) DO UPDATE
        SET status = 'running',
            stats_json = '{}'::JSONB,
            error_message = NULL,
            started_at = CURRENT_TIMESTAMP,
            completed_at = NULL
        WHERE activity_consolidation_runs.status = 'failed'
      `,
      [randomUUID(), userId, localDate],
    );
    return (result.rowCount ?? 0) > 0;
  }

  async completeConsolidation(
    userId: string,
    localDate: string,
    result: ActivityConsolidationResult,
  ): Promise<void> {
    await this.pool.query(
      `
        UPDATE activity_consolidation_runs
        SET status = 'completed',
            stats_json = $3::JSONB,
            completed_at = CURRENT_TIMESTAMP
        WHERE user_id = $1 AND local_date = $2
      `,
      [userId, localDate, JSON.stringify(result)],
    );
  }

  async failConsolidation(
    userId: string,
    localDate: string,
    message: string,
  ): Promise<void> {
    await this.pool.query(
      `
        UPDATE activity_consolidation_runs
        SET status = 'failed',
            error_message = $3,
            completed_at = CURRENT_TIMESTAMP
        WHERE user_id = $1 AND local_date = $2
      `,
      [userId, localDate, message.slice(0, 4_000)],
    );
  }

  async listPendingObservations(
    userId: string,
    limit: number,
  ): Promise<ActivityObservation[]> {
    const result = await this.pool.query<ActivityObservationRow>(
      `
        SELECT *
        FROM activity_observations
        WHERE user_id = $1 AND embedding IS NULL
        ORDER BY observed_at, id
        LIMIT $2
      `,
      [userId, limit],
    );
    return result.rows.map(mapObservation);
  }

  async saveObservationEmbeddings(
    userId: string,
    records: Array<{
      observationId: string;
      embedding: number[];
      model: string;
    }>,
  ): Promise<void> {
    for (const record of records) {
      await this.pool.query(
        `
          UPDATE activity_observations
          SET embedding = $3::vector,
              embedding_model = $4,
              embedded_at = CURRENT_TIMESTAMP
          WHERE user_id = $1 AND id = $2
        `,
        [
          userId,
          record.observationId,
          vectorLiteral(record.embedding),
          record.model,
        ],
      );
    }
  }

  async listRecentObservations(
    userId: string,
    since: Date,
    limit: number,
  ): Promise<ActivityObservation[]> {
    const result = await this.pool.query<ActivityObservationRow>(
      `
        SELECT *
        FROM activity_observations
        WHERE user_id = $1
          AND observed_at >= $2
          AND embedding IS NOT NULL
        ORDER BY observed_at, id
        LIMIT $3
      `,
      [userId, since, limit],
    );
    return result.rows.map(mapObservation);
  }

  async upsertCandidate(
    userId: string,
    input: ContextCandidateUpsertInput,
  ): Promise<ContextCandidate> {
    const result = await this.pool.query<ContextCandidateRow>(
      `
        INSERT INTO context_candidates (
          id, user_id, candidate_type, candidate_key, summary,
          evidence_observation_ids, occurrence_count,
          distinct_day_count, confidence, status,
          centroid_embedding, embedding_model, first_observed_at,
          last_observed_at, expires_at, candidate_version
        )
        VALUES (
          $1, $2, $3, $4, $5,
          $6, $7, $8, $9, $10,
          $11::vector, $12, $13, $14, $15, $16
        )
        ON CONFLICT (user_id, candidate_key) DO UPDATE
        SET summary = CASE
              WHEN context_candidates.status IN ('approved', 'rejected')
                THEN context_candidates.summary
              ELSE EXCLUDED.summary
            END,
            evidence_observation_ids = EXCLUDED.evidence_observation_ids,
            occurrence_count = EXCLUDED.occurrence_count,
            distinct_day_count = EXCLUDED.distinct_day_count,
            confidence = CASE
              WHEN context_candidates.status IN ('approved', 'rejected')
                THEN context_candidates.confidence
              ELSE EXCLUDED.confidence
            END,
            status = CASE
              WHEN context_candidates.status IN ('approved', 'rejected')
                THEN context_candidates.status
              ELSE EXCLUDED.status
            END,
            centroid_embedding = EXCLUDED.centroid_embedding,
            embedding_model = EXCLUDED.embedding_model,
            first_observed_at = EXCLUDED.first_observed_at,
            last_observed_at = EXCLUDED.last_observed_at,
            expires_at = EXCLUDED.expires_at,
            candidate_version = EXCLUDED.candidate_version,
            updated_at = CURRENT_TIMESTAMP
        RETURNING *
      `,
      [
        randomUUID(),
        userId,
        input.candidateType,
        input.candidateKey,
        input.summary,
        input.evidenceObservationIds,
        input.occurrenceCount,
        input.distinctDayCount,
        input.confidence,
        input.status,
        vectorLiteral(input.centroidEmbedding),
        input.embeddingModel,
        input.firstObservedAt,
        input.lastObservedAt,
        input.expiresAt,
        input.candidateVersion,
      ],
    );
    return mapCandidate(result.rows[0]!);
  }

  async linkCandidateContext(
    userId: string,
    candidateId: string,
    contextItemId: string,
  ): Promise<void> {
    await this.pool.query(
      `
        UPDATE context_candidates
        SET context_item_id = $3,
            updated_at = CURRENT_TIMESTAMP
        WHERE user_id = $1 AND id = $2
      `,
      [userId, candidateId, contextItemId],
    );
  }

  async findCandidateByKey(
    userId: string,
    candidateKey: string,
  ): Promise<ContextCandidate | null> {
    const result = await this.pool.query<ContextCandidateRow>(
      `
        SELECT *
        FROM context_candidates
        WHERE user_id = $1 AND candidate_key = $2
      `,
      [userId, candidateKey],
    );
    return result.rows[0] ? mapCandidate(result.rows[0]) : null;
  }

  async findCandidateById(
    userId: string,
    candidateId: string,
  ): Promise<ContextCandidate | null> {
    const result = await this.pool.query<ContextCandidateRow>(
      `
        SELECT *
        FROM context_candidates
        WHERE user_id = $1 AND id = $2
      `,
      [userId, candidateId],
    );
    return result.rows[0] ? mapCandidate(result.rows[0]) : null;
  }

  async updateCandidateDecision(
    userId: string,
    candidateId: string,
    input: {
      status: "approved" | "rejected";
      summary?: string;
      confidence?: number;
      decidedAt: Date;
    },
  ): Promise<ContextCandidate> {
    const result = await this.pool.query<ContextCandidateRow>(
      `
        UPDATE context_candidates
        SET status = $3,
            summary = COALESCE($4, summary),
            confidence = COALESCE($5, confidence),
            decided_at = $6,
            updated_at = CURRENT_TIMESTAMP
        WHERE user_id = $1 AND id = $2
        RETURNING *
      `,
      [
        userId,
        candidateId,
        input.status,
        input.summary ?? null,
        input.confidence ?? null,
        input.decidedAt,
      ],
    );
    if (!result.rows[0]) throw new Error("Context candidate not found");
    return mapCandidate(result.rows[0]);
  }

  async recordCandidateSignal(
    userId: string,
    input: {
      candidateId: string;
      signalType:
        | "explicit_approve"
        | "explicit_reject"
        | "expired";
      polarity: "decisive" | "neutral";
      weight: number;
      sourceType: "user_directive" | "system";
      idempotencyKey: string;
      evidence: Record<string, unknown>;
    },
  ): Promise<boolean> {
    const result = await this.pool.query(
      `
        INSERT INTO context_candidate_signals (
          id, user_id, candidate_id, signal_type, polarity,
          weight, source_type, idempotency_key, evidence_json
        )
        VALUES (
          $1, $2, $3, $4, $5,
          $6, $7, $8, $9::JSONB
        )
        ON CONFLICT (user_id, idempotency_key) DO NOTHING
      `,
      [
        randomUUID(),
        userId,
        input.candidateId,
        input.signalType,
        input.polarity,
        input.weight,
        input.sourceType,
        input.idempotencyKey,
        JSON.stringify(input.evidence),
      ],
    );
    return (result.rowCount ?? 0) > 0;
  }

  async removeCandidateSignal(
    userId: string,
    idempotencyKey: string,
  ): Promise<void> {
    await this.pool.query(
      `
        DELETE FROM context_candidate_signals
        WHERE user_id = $1 AND idempotency_key = $2
      `,
      [userId, idempotencyKey],
    );
  }

  async expireCandidates(
    userId: string,
    now: Date,
  ): Promise<ExpiredContextCandidate[]> {
    const result = await this.pool.query<{
      id: string;
      context_item_id: string | null;
      expires_at: Date;
    }>(
      `
        UPDATE context_candidates
        SET status = 'expired',
            updated_at = CURRENT_TIMESTAMP
        WHERE user_id = $1
          AND status IN ('observed', 'active')
          AND expires_at <= $2
        RETURNING id, context_item_id, expires_at
      `,
      [userId, now],
    );
    return result.rows.map((row) => ({
      candidateId: row.id,
      contextItemId: row.context_item_id,
      expiresAt: row.expires_at,
    }));
  }

  async ingestFeedbackEvidence(userId: string): Promise<number> {
    const result = await this.pool.query<{ applied: string }>(
      `
        WITH mapped AS (
          SELECT
            cc.id AS candidate_id,
            fs.id AS feedback_signal_id,
            CASE fs.signal_type
              WHEN 'useful' THEN 'brief_useful'
              WHEN 'irrelevant' THEN 'brief_irrelevant'
              WHEN 'correction' THEN 'brief_correction'
              WHEN 'action_completed' THEN 'action_completed'
              WHEN 'action_failed' THEN 'action_failed'
            END AS candidate_signal_type,
            CASE
              WHEN fs.signal_type IN ('useful', 'action_completed')
                THEN 'supportive'
              ELSE 'contradictory'
            END AS polarity,
            CASE fs.signal_type
              WHEN 'useful' THEN 0.05
              WHEN 'irrelevant' THEN -0.04
              WHEN 'correction' THEN -0.06
              WHEN 'action_completed' THEN 0.06
              WHEN 'action_failed' THEN -0.02
            END AS weight
          FROM feedback_signals fs
          JOIN brief_items bi
            ON bi.user_id = fs.user_id
           AND bi.id = fs.brief_item_id
          JOIN LATERAL unnest(bi.related_context_ids)
            AS related(context_item_id) ON TRUE
          JOIN context_items ci
            ON ci.user_id = fs.user_id
           AND ci.id = related.context_item_id
          JOIN context_candidates cc
            ON cc.user_id = fs.user_id
           AND ci.source_ref = 'activity-candidate:' || cc.id::TEXT
          WHERE fs.user_id = $1
            AND cc.status IN ('observed', 'active')
            AND fs.signal_type IN (
              'useful',
              'irrelevant',
              'correction',
              'action_completed',
              'action_failed'
            )
        ),
        inserted AS (
          INSERT INTO context_candidate_signals (
            id, user_id, candidate_id, signal_type, polarity,
            weight, source_type, source_id, idempotency_key,
            evidence_json
          )
          SELECT
            gen_random_uuid(),
            $1,
            mapped.candidate_id,
            mapped.candidate_signal_type,
            mapped.polarity,
            mapped.weight,
            'feedback_signal',
            mapped.feedback_signal_id,
            'feedback:' || mapped.feedback_signal_id::TEXT
              || ':' || mapped.candidate_id::TEXT,
            jsonb_build_object(
              'feedbackSignalId',
              mapped.feedback_signal_id
            )
          FROM mapped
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
          FROM inserted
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
          WHERE cc.user_id = $1
            AND cc.id = aggregated.candidate_id
          RETURNING cc.id
        )
        SELECT COUNT(*)::TEXT AS applied
        FROM inserted
      `,
      [userId],
    );
    return Number(result.rows[0]?.applied ?? 0);
  }
}
