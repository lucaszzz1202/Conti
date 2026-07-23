CREATE TABLE briefs (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  brief_date DATE NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'generating'
    CHECK (status IN ('generating', 'ready', 'delivered', 'failed')),
  summary TEXT NOT NULL DEFAULT '',
  generation_version VARCHAR(64) NOT NULL,
  generation_model VARCHAR(128) NOT NULL,
  prompt_version VARCHAR(64) NOT NULL,
  input_evaluation_ids UUID[] NOT NULL DEFAULT '{}',
  generation_json JSONB NOT NULL DEFAULT '{}'::JSONB,
  failure_message TEXT,
  delivered_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (user_id, brief_date),
  UNIQUE (user_id, id)
);

CREATE INDEX briefs_user_date_idx
  ON briefs (user_id, brief_date DESC);

ALTER TABLE relevance_evaluations
  ADD CONSTRAINT relevance_evaluations_user_id_id_key
  UNIQUE (user_id, id);

CREATE TABLE brief_items (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  brief_id UUID NOT NULL,
  source_item_id UUID NOT NULL,
  relevance_evaluation_id UUID NOT NULL,
  rank INTEGER NOT NULL CHECK (rank >= 1 AND rank <= 5),
  what_happened TEXT NOT NULL,
  why_it_matters TEXT NOT NULL,
  impact_type VARCHAR(32) NOT NULL
    CHECK (impact_type IN ('opportunity', 'risk', 'watch', 'no_action')),
  suggested_action TEXT NOT NULL,
  related_context_ids UUID[] NOT NULL DEFAULT '{}',
  citations_json JSONB NOT NULL DEFAULT '[]'::JSONB,
  uncertainty NUMERIC(5, 4) NOT NULL
    CHECK (uncertainty >= 0 AND uncertainty <= 1),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id, brief_id)
    REFERENCES briefs(user_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (user_id, source_item_id)
    REFERENCES source_items(user_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (user_id, relevance_evaluation_id)
    REFERENCES relevance_evaluations(user_id, id)
    ON DELETE RESTRICT,
  UNIQUE (brief_id, rank),
  UNIQUE (brief_id, source_item_id)
);

CREATE INDEX brief_items_user_source_idx
  ON brief_items (user_id, source_item_id);
