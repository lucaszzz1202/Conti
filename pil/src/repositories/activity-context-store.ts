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
  status: ContextCandidate["status"];
  centroid_embedding: string | number[];
  embedding_model: string;
  first_observed_at: Date;
  last_observed_at: Date;
  expires_at: Date;
  candidate_version: string;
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
    status: row.status,
    centroidEmbedding: vectorValues(row.centroid_embedding) ?? [],
    embeddingModel: row.embedding_model,
    firstObservedAt: row.first_observed_at,
    lastObservedAt: row.last_observed_at,
    expiresAt: row.expires_at,
    candidateVersion: row.candidate_version,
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
        SET summary = EXCLUDED.summary,
            evidence_observation_ids = EXCLUDED.evidence_observation_ids,
            occurrence_count = EXCLUDED.occurrence_count,
            distinct_day_count = EXCLUDED.distinct_day_count,
            confidence = EXCLUDED.confidence,
            status = CASE
              WHEN context_candidates.status = 'rejected'
                THEN 'rejected'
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
}
