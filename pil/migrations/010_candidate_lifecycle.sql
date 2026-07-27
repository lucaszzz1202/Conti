ALTER TABLE context_candidates
  DROP CONSTRAINT context_candidates_status_check;

ALTER TABLE context_candidates
  ADD CONSTRAINT context_candidates_status_check
    CHECK (
      status IN (
        'observed',
        'active',
        'approved',
        'expired',
        'rejected'
      )
    ),
  ADD COLUMN lifecycle_score NUMERIC(5, 4) NOT NULL DEFAULT 0
    CHECK (lifecycle_score >= -0.2 AND lifecycle_score <= 0.15),
  ADD COLUMN supportive_signal_count INTEGER NOT NULL DEFAULT 0
    CHECK (supportive_signal_count >= 0),
  ADD COLUMN contradictory_signal_count INTEGER NOT NULL DEFAULT 0
    CHECK (contradictory_signal_count >= 0),
  ADD COLUMN decided_at TIMESTAMPTZ;

CREATE TABLE context_candidate_signals (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  candidate_id UUID NOT NULL,
  signal_type VARCHAR(32) NOT NULL
    CHECK (
      signal_type IN (
        'brief_useful',
        'brief_irrelevant',
        'brief_correction',
        'action_completed',
        'action_failed',
        'explicit_approve',
        'explicit_reject',
        'expired'
      )
    ),
  polarity VARCHAR(16) NOT NULL
    CHECK (polarity IN ('supportive', 'contradictory', 'decisive', 'neutral')),
  weight NUMERIC(5, 4) NOT NULL
    CHECK (weight >= -1 AND weight <= 1),
  source_type VARCHAR(32) NOT NULL
    CHECK (source_type IN ('feedback_signal', 'user_directive', 'system')),
  source_id UUID,
  idempotency_key VARCHAR(200) NOT NULL,
  evidence_json JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id, candidate_id)
    REFERENCES context_candidates(user_id, id)
    ON DELETE CASCADE,
  UNIQUE (user_id, idempotency_key),
  UNIQUE (user_id, id)
);

CREATE INDEX context_candidate_signals_candidate_created_idx
  ON context_candidate_signals (
    user_id,
    candidate_id,
    created_at DESC
  );
