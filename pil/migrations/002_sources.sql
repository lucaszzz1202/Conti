CREATE TABLE source_connections (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  connector_type VARCHAR(32) NOT NULL
    CHECK (connector_type IN ('rss')),
  display_name VARCHAR(160) NOT NULL,
  feed_url TEXT NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'error', 'revoked')),
  etag TEXT,
  last_modified TEXT,
  last_synced_at TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (user_id, feed_url),
  UNIQUE (user_id, id)
);

CREATE INDEX source_connections_user_status_idx
  ON source_connections (user_id, status);

CREATE TABLE source_items (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  connection_id UUID NOT NULL,
  external_id TEXT NOT NULL,
  source_type VARCHAR(32) NOT NULL DEFAULT 'feed_item'
    CHECK (source_type IN ('feed_item')),
  source_url TEXT NOT NULL,
  title TEXT NOT NULL,
  content_text TEXT NOT NULL,
  author TEXT,
  published_at TIMESTAMPTZ,
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  content_hash VARCHAR(64) NOT NULL,
  metadata_json JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id, connection_id)
    REFERENCES source_connections(user_id, id)
    ON DELETE CASCADE,
  UNIQUE (connection_id, external_id),
  UNIQUE (user_id, id)
);

CREATE INDEX source_items_user_published_idx
  ON source_items (user_id, published_at DESC);

CREATE INDEX source_items_connection_fetched_idx
  ON source_items (connection_id, fetched_at DESC);

CREATE INDEX source_items_content_hash_idx
  ON source_items (content_hash);
