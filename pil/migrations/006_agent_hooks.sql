ALTER TABLE brief_items
  ADD COLUMN trace_id UUID;

UPDATE brief_items
SET trace_id = id
WHERE trace_id IS NULL;

ALTER TABLE brief_items
  ALTER COLUMN trace_id SET NOT NULL;

CREATE UNIQUE INDEX brief_items_user_trace_idx
  ON brief_items (user_id, trace_id);

ALTER TABLE brief_items
  ADD CONSTRAINT brief_items_user_id_id_key
  UNIQUE (user_id, id);

ALTER TABLE context_items
  ADD CONSTRAINT context_items_user_id_id_key
  UNIQUE (user_id, id);

CREATE TABLE agent_events (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  hook_type VARCHAR(32) NOT NULL
    CHECK (
      hook_type IN (
        'on_context_injected',
        'after_turn',
        'after_tool_call',
        'on_task_completed'
      )
    ),
  trace_ids UUID[] NOT NULL DEFAULT '{}',
  session_id VARCHAR(200) NOT NULL,
  task_id VARCHAR(200) NOT NULL,
  idempotency_key VARCHAR(200) NOT NULL,
  observed_at TIMESTAMPTZ NOT NULL,
  relation VARCHAR(32)
    CHECK (
      relation IS NULL OR relation IN (
        'context_available',
        'context_used',
        'suggested_action',
        'explicit_feedback'
      )
    ),
  outcome VARCHAR(32)
    CHECK (
      outcome IS NULL OR outcome IN (
        'success',
        'failed',
        'cancelled',
        'unknown'
      )
    ),
  explicit_signal VARCHAR(32)
    CHECK (
      explicit_signal IS NULL OR explicit_signal IN (
        'useful',
        'irrelevant',
        'already_known',
        'duplicate',
        'correction',
        'mute_requested'
      )
    ),
  evidence_quote TEXT,
  confidence NUMERIC(5, 4) NOT NULL
    CHECK (confidence >= 0 AND confidence <= 1),
  metadata_json JSONB NOT NULL DEFAULT '{}'::JSONB,
  hook_version VARCHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (user_id, idempotency_key),
  CHECK (
    explicit_signal IS NULL
    OR (
      hook_type = 'after_turn'
      AND relation = 'explicit_feedback'
      AND evidence_quote IS NOT NULL
    )
  ),
  CHECK (
    hook_type <> 'after_tool_call'
    OR outcome IS NOT NULL
  )
);

CREATE INDEX agent_events_user_observed_idx
  ON agent_events (user_id, observed_at DESC);

CREATE INDEX agent_events_trace_ids_gin_idx
  ON agent_events USING GIN (trace_ids);

CREATE TABLE feedback_signals (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  agent_event_id UUID NOT NULL REFERENCES agent_events(id) ON DELETE CASCADE,
  brief_item_id UUID NOT NULL,
  signal_type VARCHAR(32) NOT NULL
    CHECK (
      signal_type IN (
        'useful',
        'irrelevant',
        'already_known',
        'duplicate',
        'correction',
        'mute_requested',
        'action_completed',
        'action_failed'
      )
    ),
  dimension VARCHAR(32) NOT NULL
    CHECK (
      dimension IN (
        'relevance',
        'novelty',
        'deduplication',
        'action_value',
        'context',
        'filter'
      )
    ),
  explicitness VARCHAR(16) NOT NULL
    CHECK (explicitness IN ('explicit', 'observed')),
  confidence NUMERIC(5, 4) NOT NULL
    CHECK (confidence >= 0 AND confidence <= 1),
  application_status VARCHAR(16) NOT NULL
    CHECK (application_status IN ('recorded', 'applied', 'candidate')),
  evidence_json JSONB NOT NULL DEFAULT '{}'::JSONB,
  derivation_version VARCHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id, brief_item_id)
    REFERENCES brief_items(user_id, id)
    ON DELETE CASCADE,
  UNIQUE (agent_event_id, brief_item_id, signal_type)
);

CREATE INDEX feedback_signals_user_created_idx
  ON feedback_signals (user_id, created_at DESC);

CREATE TABLE ranking_adjustments (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  feedback_signal_id UUID NOT NULL
    REFERENCES feedback_signals(id) ON DELETE CASCADE,
  brief_item_id UUID NOT NULL,
  context_item_id UUID,
  source_connection_id UUID,
  dimension VARCHAR(32) NOT NULL
    CHECK (
      dimension IN (
        'relevance',
        'novelty',
        'deduplication',
        'action_value',
        'context',
        'filter'
      )
    ),
  delta NUMERIC(5, 4) NOT NULL CHECK (delta >= -0.5 AND delta <= 0.5),
  adjustment_version VARCHAR(64) NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id, brief_item_id)
    REFERENCES brief_items(user_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (user_id, context_item_id)
    REFERENCES context_items(user_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (user_id, source_connection_id)
    REFERENCES source_connections(user_id, id)
    ON DELETE CASCADE,
  UNIQUE (
    feedback_signal_id,
    context_item_id,
    source_connection_id,
    dimension
  )
);

CREATE INDEX ranking_adjustments_active_lookup_idx
  ON ranking_adjustments (
    user_id,
    context_item_id,
    source_connection_id,
    expires_at
  );
