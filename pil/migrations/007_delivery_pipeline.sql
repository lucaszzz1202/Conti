ALTER TABLE relevance_evaluations
  ADD COLUMN source_content_hash VARCHAR(64);

UPDATE relevance_evaluations AS evaluation
SET source_content_hash = source_item.content_hash
FROM source_items AS source_item
WHERE source_item.user_id = evaluation.user_id
  AND source_item.id = evaluation.source_item_id;

ALTER TABLE relevance_evaluations
  ALTER COLUMN source_content_hash SET NOT NULL;

CREATE INDEX relevance_evaluations_incremental_idx
  ON relevance_evaluations (
    user_id,
    scoring_version,
    source_item_id,
    source_content_hash
  );

CREATE TABLE delivery_channels (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel_type VARCHAR(32) NOT NULL
    CHECK (channel_type IN ('email')),
  destination VARCHAR(320) NOT NULL,
  schedule_local_time TIME NOT NULL DEFAULT '08:00',
  timezone VARCHAR(64) NOT NULL,
  minimum_score NUMERIC(5, 4) NOT NULL DEFAULT 0.65
    CHECK (minimum_score >= 0 AND minimum_score <= 1),
  max_items INTEGER NOT NULL DEFAULT 3
    CHECK (max_items >= 1 AND max_items <= 5),
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (user_id, channel_type, destination),
  UNIQUE (user_id, id)
);

CREATE INDEX delivery_channels_user_enabled_idx
  ON delivery_channels (user_id, enabled);

CREATE TABLE brief_deliveries (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  brief_id UUID NOT NULL,
  channel_id UUID NOT NULL,
  status VARCHAR(32) NOT NULL
    CHECK (status IN ('pending', 'sent', 'failed')),
  attempt_count INTEGER NOT NULL DEFAULT 0
    CHECK (attempt_count >= 0),
  provider_message_id VARCHAR(320),
  error_message TEXT,
  last_attempt_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id, brief_id)
    REFERENCES briefs(user_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (user_id, channel_id)
    REFERENCES delivery_channels(user_id, id)
    ON DELETE CASCADE,
  UNIQUE (brief_id, channel_id)
);

CREATE INDEX brief_deliveries_user_created_idx
  ON brief_deliveries (user_id, created_at DESC);

CREATE TABLE pipeline_runs (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status VARCHAR(32) NOT NULL
    CHECK (
      status IN (
        'running',
        'completed',
        'partial',
        'failed',
        'budget_exhausted',
        'lock_skipped'
      )
    ),
  stats_json JSONB NOT NULL DEFAULT '{}'::JSONB,
  error_message TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TIMESTAMPTZ
);

CREATE INDEX pipeline_runs_user_started_idx
  ON pipeline_runs (user_id, started_at DESC);
