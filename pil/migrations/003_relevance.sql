CREATE TABLE relevance_evaluations (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_item_id UUID NOT NULL,
  score NUMERIC(5, 4) NOT NULL CHECK (score >= 0 AND score <= 1),
  importance_score NUMERIC(5, 4) NOT NULL
    CHECK (importance_score >= 0 AND importance_score <= 1),
  user_relevance_score NUMERIC(5, 4) NOT NULL
    CHECK (user_relevance_score >= 0 AND user_relevance_score <= 1),
  time_sensitivity_score NUMERIC(5, 4) NOT NULL
    CHECK (time_sensitivity_score >= 0 AND time_sensitivity_score <= 1),
  action_value_score NUMERIC(5, 4) NOT NULL
    CHECK (action_value_score >= 0 AND action_value_score <= 1),
  novelty_score NUMERIC(5, 4) NOT NULL
    CHECK (novelty_score >= 0 AND novelty_score <= 1),
  related_context_ids UUID[] NOT NULL DEFAULT '{}',
  reasons_json JSONB NOT NULL DEFAULT '[]'::JSONB,
  matched_terms_json JSONB NOT NULL DEFAULT '{}'::JSONB,
  scoring_version VARCHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id, source_item_id)
    REFERENCES source_items(user_id, id)
    ON DELETE CASCADE,
  UNIQUE (user_id, source_item_id, scoring_version)
);

CREATE INDEX relevance_evaluations_user_score_idx
  ON relevance_evaluations (user_id, score DESC, updated_at DESC);

CREATE INDEX relevance_evaluations_source_idx
  ON relevance_evaluations (source_item_id, scoring_version);
