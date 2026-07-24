ALTER TABLE context_items
  DROP CONSTRAINT context_items_approval_status_check,
  DROP CONSTRAINT context_items_check1;

ALTER TABLE context_items
  ADD CONSTRAINT context_items_approval_status_check
    CHECK (
      approval_status IN (
        'pending',
        'provisional',
        'approved',
        'rejected'
      )
    ),
  ADD CONSTRAINT context_items_approval_status_state_check
    CHECK (
      (
        approval_status IN ('approved', 'provisional')
        AND status IN (
          'active',
          'superseded',
          'revoked',
          'deleted'
        )
      )
      OR
      (
        approval_status NOT IN ('approved', 'provisional')
        AND status IN (
          'pending',
          'superseded',
          'revoked',
          'deleted'
        )
      )
    );

CREATE TABLE activity_observations (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  runtime VARCHAR(32) NOT NULL
    CHECK (runtime IN ('claude-code', 'codex')),
  session_id VARCHAR(200) NOT NULL,
  task_id VARCHAR(200) NOT NULL,
  idempotency_key VARCHAR(200) NOT NULL,
  observed_at TIMESTAMPTZ NOT NULL,
  outcome VARCHAR(32) NOT NULL
    CHECK (outcome IN ('success', 'failed', 'cancelled', 'unknown')),
  task_summary TEXT NOT NULL,
  task_fingerprint VARCHAR(64) NOT NULL,
  project_ref VARCHAR(160),
  metadata_json JSONB NOT NULL DEFAULT '{}'::JSONB,
  embedding VECTOR(1024),
  embedding_model VARCHAR(128),
  embedded_at TIMESTAMPTZ,
  observation_version VARCHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (user_id, idempotency_key),
  UNIQUE (user_id, id)
);

CREATE INDEX activity_observations_user_observed_idx
  ON activity_observations (user_id, observed_at DESC);

CREATE INDEX activity_observations_pending_embedding_idx
  ON activity_observations (user_id, observed_at)
  WHERE embedding IS NULL;

CREATE TABLE context_candidates (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  context_item_id UUID,
  candidate_type VARCHAR(32) NOT NULL
    CHECK (candidate_type IN ('interest', 'project')),
  candidate_key VARCHAR(160) NOT NULL,
  summary TEXT NOT NULL,
  evidence_observation_ids UUID[] NOT NULL DEFAULT '{}',
  occurrence_count INTEGER NOT NULL DEFAULT 1
    CHECK (occurrence_count >= 1),
  distinct_day_count INTEGER NOT NULL DEFAULT 1
    CHECK (distinct_day_count >= 1),
  confidence NUMERIC(5, 4) NOT NULL
    CHECK (confidence >= 0 AND confidence <= 1),
  status VARCHAR(32) NOT NULL
    CHECK (status IN ('observed', 'active', 'expired', 'rejected')),
  centroid_embedding VECTOR(1024) NOT NULL,
  embedding_model VARCHAR(128) NOT NULL,
  first_observed_at TIMESTAMPTZ NOT NULL,
  last_observed_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  candidate_version VARCHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id, context_item_id)
    REFERENCES context_items(user_id, id)
    ON DELETE RESTRICT,
  UNIQUE (user_id, candidate_key),
  UNIQUE (user_id, id)
);

CREATE INDEX context_candidates_user_status_idx
  ON context_candidates (user_id, status, last_observed_at DESC);

CREATE INDEX context_candidates_embedding_hnsw_idx
  ON context_candidates USING HNSW (
    centroid_embedding vector_cosine_ops
  );

CREATE TABLE activity_consolidation_runs (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  local_date DATE NOT NULL,
  status VARCHAR(32) NOT NULL
    CHECK (status IN ('running', 'completed', 'failed')),
  stats_json JSONB NOT NULL DEFAULT '{}'::JSONB,
  error_message TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TIMESTAMPTZ,
  UNIQUE (user_id, local_date)
);

CREATE INDEX activity_consolidation_runs_user_date_idx
  ON activity_consolidation_runs (user_id, local_date DESC);
