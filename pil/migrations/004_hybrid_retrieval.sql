CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

ALTER TABLE context_items
  ADD COLUMN embedding VECTOR(1024),
  ADD COLUMN embedding_model VARCHAR(128),
  ADD COLUMN embedding_content_hash VARCHAR(64),
  ADD COLUMN embedded_at TIMESTAMPTZ;

ALTER TABLE source_items
  ADD COLUMN embedding VECTOR(1024),
  ADD COLUMN embedding_model VARCHAR(128),
  ADD COLUMN embedding_content_hash VARCHAR(64),
  ADD COLUMN embedded_at TIMESTAMPTZ;

CREATE INDEX context_items_embedding_hnsw_idx
  ON context_items USING HNSW (embedding vector_cosine_ops)
  WHERE embedding IS NOT NULL;

CREATE INDEX context_items_text_trgm_idx
  ON context_items USING GIN (
    (LOWER(key || ' ' || summary)) gin_trgm_ops
  );

CREATE INDEX source_items_embedding_hnsw_idx
  ON source_items USING HNSW (embedding vector_cosine_ops)
  WHERE embedding IS NOT NULL;

ALTER TABLE relevance_evaluations
  ADD COLUMN judge_model VARCHAR(128) NOT NULL DEFAULT 'legacy',
  ADD COLUMN prompt_version VARCHAR(64) NOT NULL DEFAULT 'legacy',
  ADD COLUMN judgement_json JSONB NOT NULL DEFAULT '{}'::JSONB,
  ADD COLUMN retrieval_json JSONB NOT NULL DEFAULT '{}'::JSONB;

CREATE INDEX relevance_evaluations_judge_version_idx
  ON relevance_evaluations (judge_model, prompt_version);
