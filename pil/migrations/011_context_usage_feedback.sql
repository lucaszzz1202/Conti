ALTER TABLE context_candidate_signals
  DROP CONSTRAINT context_candidate_signals_signal_type_check,
  DROP CONSTRAINT context_candidate_signals_source_type_check;

ALTER TABLE context_candidate_signals
  ADD CONSTRAINT context_candidate_signals_signal_type_check
    CHECK (
      signal_type IN (
        'brief_useful',
        'brief_irrelevant',
        'brief_correction',
        'action_completed',
        'action_failed',
        'mcp_used',
        'mcp_helpful',
        'mcp_not_used',
        'mcp_incorrect',
        'explicit_approve',
        'explicit_reject',
        'expired'
      )
    ),
  ADD CONSTRAINT context_candidate_signals_source_type_check
    CHECK (
      source_type IN (
        'feedback_signal',
        'agent_reported',
        'user_directive',
        'system'
      )
    );

CREATE TABLE context_exposures (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  runtime VARCHAR(32) NOT NULL
    CHECK (runtime IN ('claude-code', 'codex')),
  query_hash CHAR(64) NOT NULL
    CHECK (query_hash ~ '^[0-9a-f]{64}$'),
  project_ref VARCHAR(160),
  context_item_ids UUID[] NOT NULL DEFAULT '{}',
  result_count INTEGER NOT NULL
    CHECK (result_count >= 0 AND result_count <= 5),
  exposure_version VARCHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (user_id, id)
);

CREATE INDEX context_exposures_user_created_idx
  ON context_exposures (user_id, created_at DESC);

CREATE TABLE context_usage_outcomes (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  exposure_id UUID NOT NULL,
  runtime VARCHAR(32) NOT NULL
    CHECK (runtime IN ('claude-code', 'codex')),
  context_item_ids UUID[] NOT NULL,
  outcome VARCHAR(32) NOT NULL
    CHECK (outcome IN ('used', 'helpful', 'not_used', 'incorrect')),
  confidence NUMERIC(4, 3) NOT NULL
    CHECK (confidence >= 0 AND confidence <= 0.7),
  idempotency_key VARCHAR(200) NOT NULL,
  reported_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id, exposure_id)
    REFERENCES context_exposures(user_id, id)
    ON DELETE CASCADE,
  UNIQUE (user_id, idempotency_key),
  UNIQUE (user_id, id)
);

CREATE INDEX context_usage_outcomes_exposure_idx
  ON context_usage_outcomes (user_id, exposure_id, created_at DESC);
