CREATE TABLE users (
  id UUID PRIMARY KEY,
  status VARCHAR(32) NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'suspended', 'deleted')),
  timezone VARCHAR(64) NOT NULL DEFAULT 'Asia/Shanghai',
  locale VARCHAR(32) NOT NULL DEFAULT 'zh-CN',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE context_items (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  context_type VARCHAR(32) NOT NULL
    CHECK (
      context_type IN (
        'identity',
        'goal',
        'project',
        'interest',
        'preference',
        'constraint',
        'decision',
        'state'
      )
    ),
  key VARCHAR(160) NOT NULL,
  value_json JSONB NOT NULL,
  summary TEXT NOT NULL,
  source_type VARCHAR(32) NOT NULL
    CHECK (source_type IN ('user', 'connector', 'agent', 'system')),
  source_ref TEXT,
  confidence NUMERIC(4, 3) NOT NULL DEFAULT 1
    CHECK (confidence >= 0 AND confidence <= 1),
  approval_status VARCHAR(32) NOT NULL DEFAULT 'pending'
    CHECK (approval_status IN ('pending', 'approved', 'rejected')),
  status VARCHAR(32) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'active', 'superseded', 'revoked', 'deleted')),
  effective_from TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  effective_to TIMESTAMPTZ,
  supersedes_id UUID UNIQUE REFERENCES context_items(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (effective_to IS NULL OR effective_to > effective_from),
  CHECK (
    (approval_status = 'approved' AND status IN ('active', 'superseded', 'revoked', 'deleted'))
    OR
    (approval_status <> 'approved' AND status IN ('pending', 'superseded', 'revoked', 'deleted'))
  )
);

CREATE INDEX context_items_user_status_idx
  ON context_items (user_id, status, context_type);

CREATE INDEX context_items_active_lookup_idx
  ON context_items (user_id, context_type, key)
  WHERE status = 'active';

CREATE INDEX context_items_value_gin_idx
  ON context_items USING GIN (value_json);

CREATE TABLE audit_events (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  actor_type VARCHAR(32) NOT NULL
    CHECK (actor_type IN ('user', 'agent', 'system', 'admin')),
  actor_id VARCHAR(160) NOT NULL,
  action VARCHAR(32) NOT NULL
    CHECK (action IN ('create', 'read', 'update', 'revoke', 'delete', 'export')),
  resource_type VARCHAR(64) NOT NULL,
  resource_id UUID NOT NULL,
  detail_json JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX audit_events_user_created_idx
  ON audit_events (user_id, created_at DESC);

CREATE INDEX audit_events_resource_idx
  ON audit_events (resource_type, resource_id);
