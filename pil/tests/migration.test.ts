import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite/vector";
import { describe, expect, it } from "vitest";
import type { Pool } from "pg";
import { PostgresPilRepository } from "../src/repositories/postgres-pil-repository.js";
import { PostgresActivityContextStore } from "../src/repositories/activity-context-store.js";
import { PostgresContextUsageStore } from "../src/repositories/context-usage-store.js";

const migrationsDirectory = fileURLToPath(
  new URL("../migrations", import.meta.url),
);

describe("PostgreSQL migration", () => {
  it("creates the current schema and enforces ownership and deduplication", async () => {
    const database = new PGlite({ extensions: { vector } });
    const migrationFiles = (await readdir(migrationsDirectory))
      .filter((name) => name.endsWith(".sql"))
      .sort();
    for (const migrationFile of migrationFiles) {
      const rawSql = await readFile(
        join(migrationsDirectory, migrationFile),
        "utf8",
      );
      if (migrationFile === "004_hybrid_retrieval.sql") {
        expect(rawSql).toContain("CREATE EXTENSION IF NOT EXISTS pg_trgm");
        expect(rawSql).toContain("context_items_text_trgm_idx");
      }
      const pgliteCompatibleSql =
        migrationFile === "004_hybrid_retrieval.sql"
          ? rawSql
              .replace("CREATE EXTENSION IF NOT EXISTS pg_trgm;\n", "")
              .replace(
                /CREATE INDEX context_items_text_trgm_idx[\s\S]*?;\n/,
                "",
              )
          : rawSql;
      await database.exec(pgliteCompatibleSql);
    }

    const tables = await database.query<{ table_name: string }>(`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
      ORDER BY table_name
    `);
    expect(tables.rows.map((row) => row.table_name)).toEqual([
      "activity_consolidation_runs",
      "activity_observations",
      "agent_events",
      "audit_events",
      "brief_deliveries",
      "brief_delivery_items",
      "brief_items",
      "briefs",
      "context_candidate_signals",
      "context_candidates",
      "context_exposures",
      "context_items",
      "context_usage_outcomes",
      "delivery_channels",
      "feedback_signals",
      "pipeline_runs",
      "ranking_adjustments",
      "relevance_evaluations",
      "source_connections",
      "source_items",
      "users",
    ]);

    const userId = "11111111-1111-4111-8111-111111111111";
    await database.query(
      `
        INSERT INTO users (id, timezone, locale)
        VALUES ($1, 'Asia/Shanghai', 'zh-CN')
      `,
      [userId],
    );
    await database.query(
      `
        INSERT INTO context_items (
          id, user_id, context_type, key, value_json, summary,
          source_type, confidence, approval_status, status
        )
        VALUES (
          '22222222-2222-4222-8222-222222222222',
          $1,
          'goal',
          'primary_goal',
          '{"name":"Build PIL"}'::JSONB,
          'Build PIL',
          'user',
          1,
          'approved',
          'active'
        )
      `,
      [userId],
    );

    await expect(
      database.query(
        `
          INSERT INTO context_items (
            id, user_id, context_type, key, value_json, summary,
            source_type, confidence, approval_status, status
          )
          VALUES (
            '33333333-3333-4333-8333-333333333333',
            $1,
            'unknown',
            'invalid',
            '{}'::JSONB,
            'Invalid type',
            'user',
            1,
            'approved',
            'active'
          )
        `,
        [userId],
      ),
    ).rejects.toThrow();

    await database.query(
      `
        INSERT INTO source_connections (
          id, user_id, connector_type, display_name, feed_url
        )
        VALUES (
          '44444444-4444-4444-8444-444444444444',
          $1,
          'rss',
          'Example feed',
          'https://example.com/feed.xml'
        )
      `,
      [userId],
    );
    await database.query(
      `
        INSERT INTO source_items (
          id, user_id, connection_id, external_id, source_url,
          title, content_text, content_hash
        )
        VALUES (
          '55555555-5555-4555-8555-555555555555',
          $1,
          '44444444-4444-4444-8444-444444444444',
          'item-1',
          'https://example.com/item-1',
          'Example item',
          'Example content',
          repeat('a', 64)
        )
      `,
      [userId],
    );
    await expect(
      database.query(
        `
          INSERT INTO source_items (
            id, user_id, connection_id, external_id, source_url,
            title, content_text, content_hash
          )
          VALUES (
            '66666666-6666-4666-8666-666666666666',
            $1,
            '44444444-4444-4444-8444-444444444444',
            'item-1',
            'https://example.com/duplicate',
            'Duplicate',
            'Duplicate',
            repeat('b', 64)
          )
        `,
        [userId],
      ),
    ).rejects.toThrow();

    await database.query(
      `
        INSERT INTO relevance_evaluations (
          id, user_id, source_item_id, score, importance_score,
          user_relevance_score, time_sensitivity_score, action_value_score,
          novelty_score, related_context_ids, reasons_json,
          matched_terms_json, scoring_version, judge_model,
          prompt_version, judgement_json, retrieval_json,
          source_content_hash
        )
        VALUES (
          '77777777-7777-4777-8777-777777777777',
          $1,
          '55555555-5555-4555-8555-555555555555',
          0.8,
          0.7,
          0.9,
          0.8,
          0.6,
          1,
          ARRAY['22222222-2222-4222-8222-222222222222']::UUID[],
          '["Matched goal"]'::JSONB,
          '{}'::JSONB,
          'hybrid-rrf-judge-v1',
          'test-judge',
          'relevance-judge-v1',
          '{"keep":true}'::JSONB,
          '{"fusion":"rrf-k60"}'::JSONB,
          repeat('a', 64)
        )
      `,
      [userId],
    );

    const repository = new PostgresPilRepository(
      database as unknown as Pool,
    );
    const briefCandidates = await repository.listBriefCandidates(
      userId,
      new Date().toISOString().slice(0, 10),
      "UTC",
      168,
      "hybrid-rrf-judge-v1",
      0.65,
      5,
    );
    expect(briefCandidates).toHaveLength(1);
    expect(briefCandidates[0]?.sourceItem.contentHash).toBe(
      "a".repeat(64),
    );

    await expect(
      database.query(
        `
          INSERT INTO relevance_evaluations (
            id, user_id, source_item_id, score, importance_score,
            user_relevance_score, time_sensitivity_score, action_value_score,
            novelty_score, scoring_version, judge_model,
            prompt_version, judgement_json, retrieval_json,
            source_content_hash
          )
          VALUES (
            '88888888-8888-4888-8888-888888888888',
            $1,
            '55555555-5555-4555-8555-555555555555',
            0.5,
            0.5,
            0.5,
            0.5,
            0.5,
            1,
            'hybrid-rrf-judge-v1',
            'test-judge',
            'relevance-judge-v1',
            '{}'::JSONB,
            '{}'::JSONB,
            repeat('a', 64)
          )
        `,
        [userId],
      ),
    ).rejects.toThrow();

    await database.query(
      `
        INSERT INTO briefs (
          id, user_id, brief_date, status, summary,
          generation_version, generation_model, prompt_version,
          input_evaluation_ids
        )
        VALUES (
          '99999999-9999-4999-8999-999999999999',
          $1,
          '2026-07-23',
          'ready',
          'Test brief',
          'daily-brief-v1',
          'test-model',
          'daily-brief-editor-v1',
          ARRAY['77777777-7777-4777-8777-777777777777']::UUID[]
        )
      `,
      [userId],
    );
    await database.query(
      `
        INSERT INTO brief_items (
          id, trace_id, user_id, brief_id, source_item_id,
          relevance_evaluation_id, rank, what_happened,
          why_it_matters, impact_type, suggested_action,
          related_context_ids, citations_json, uncertainty
        )
        VALUES (
          'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          $1,
          '99999999-9999-4999-8999-999999999999',
          '55555555-5555-4555-8555-555555555555',
          '77777777-7777-4777-8777-777777777777',
          1,
          'What happened',
          'Why it matters',
          'opportunity',
          'Test the change',
          ARRAY['22222222-2222-4222-8222-222222222222']::UUID[],
          '[{"sourceUrl":"https://example.com/item-1"}]'::JSONB,
          0.2
        )
      `,
      [userId],
    );
    await expect(
      database.query(
        `
          INSERT INTO brief_items (
            id, trace_id, user_id, brief_id, source_item_id,
            relevance_evaluation_id, rank, what_happened,
            why_it_matters, impact_type, suggested_action, uncertainty
          )
          VALUES (
            'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
            'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
            $1,
            '99999999-9999-4999-8999-999999999999',
            '55555555-5555-4555-8555-555555555555',
            '77777777-7777-4777-8777-777777777777',
            1,
            'Duplicate',
            'Duplicate',
            'watch',
            'No action',
            0.2
          )
        `,
        [userId],
      ),
    ).rejects.toThrow();

    await database.query(
      `
        INSERT INTO agent_events (
          id, user_id, hook_type, trace_ids, session_id, task_id,
          idempotency_key, observed_at, relation, explicit_signal,
          evidence_quote, confidence, hook_version
        )
        VALUES (
          'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
          $1,
          'after_turn',
          ARRAY['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa']::UUID[],
          'session-1',
          'task-1',
          'feedback-1',
          '2026-07-24T02:00:00Z',
          'explicit_feedback',
          'irrelevant',
          'Not relevant to my current goal',
          1,
          'test-hook-v1'
        )
      `,
      [userId],
    );
    await database.query(
      `
        INSERT INTO feedback_signals (
          id, user_id, agent_event_id, brief_item_id, signal_type,
          dimension, explicitness, confidence, application_status,
          evidence_json, derivation_version
        )
        VALUES (
          'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
          $1,
          'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
          'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          'irrelevant',
          'relevance',
          'explicit',
          1,
          'applied',
          '{"traceId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"}'::JSONB,
          'agent-hook-rules-v1'
        )
      `,
      [userId],
    );
    const candidateId = "f1111111-1111-4111-8111-111111111111";
    await database.query(
      `
        UPDATE context_items
        SET source_ref = 'activity-candidate:' || $2
        WHERE user_id = $1
          AND id = '22222222-2222-4222-8222-222222222222'
      `,
      [userId, candidateId],
    );
    await database.query(
      `
        INSERT INTO context_candidates (
          id, user_id, context_item_id, candidate_type,
          candidate_key, summary, evidence_observation_ids,
          occurrence_count, distinct_day_count, confidence, status,
          centroid_embedding, embedding_model, first_observed_at,
          last_observed_at, expires_at, candidate_version
        )
        VALUES (
          $2,
          $1,
          '22222222-2222-4222-8222-222222222222',
          'project',
          'project:test',
          'Test activity candidate',
          '{}'::UUID[],
          2,
          2,
          0.5,
          'active',
          $3::vector,
          'test-embedding',
          CURRENT_TIMESTAMP - INTERVAL '2 days',
          CURRENT_TIMESTAMP,
          CURRENT_TIMESTAMP + INTERVAL '14 days',
          'activity-context-v1'
        )
      `,
      [
        userId,
        candidateId,
        `[${Array.from({ length: 1_024 }, () => 0).join(",")}]`,
      ],
    );
    const activityStore = new PostgresActivityContextStore(
      database as unknown as Pool,
    );
    expect(await activityStore.ingestFeedbackEvidence(userId)).toBe(1);
    expect(await activityStore.ingestFeedbackEvidence(userId)).toBe(0);
    const candidateLifecycle = await database.query<{
      lifecycle_score: string | number;
      contradictory_signal_count: number;
      status: string;
    }>(
      `
        SELECT
          lifecycle_score,
          contradictory_signal_count,
          status
        FROM context_candidates
        WHERE user_id = $1 AND id = $2
      `,
      [userId, candidateId],
    );
    expect(Number(candidateLifecycle.rows[0]?.lifecycle_score)).toBe(-0.04);
    expect(
      candidateLifecycle.rows[0]?.contradictory_signal_count,
    ).toBe(1);
    expect(candidateLifecycle.rows[0]?.status).toBe("active");

    const usageStore = new PostgresContextUsageStore(
      database as unknown as Pool,
    );
    const exposure = await usageStore.recordExposure(userId, {
      runtime: "codex",
      queryHash: "a".repeat(64),
      projectRef: "Conti",
      contextItemIds: [
        "22222222-2222-4222-8222-222222222222",
      ],
      exposureVersion: "mcp-context-exposure-v1",
    });
    const firstUsage = await usageStore.recordOutcome(userId, {
      exposureId: exposure.id,
      runtime: "codex",
      contextItemIds: [
        "22222222-2222-4222-8222-222222222222",
      ],
      outcome: "helpful",
      confidence: 0.5,
      idempotencyKey: "mcp-usage-1",
      reportedAt: new Date("2026-07-27T00:00:00Z"),
    });
    expect(firstUsage).toEqual({
      created: true,
      affectedCandidates: 1,
    });
    expect(
      await usageStore.recordOutcome(userId, {
        exposureId: exposure.id,
        runtime: "codex",
        contextItemIds: [
          "22222222-2222-4222-8222-222222222222",
        ],
        outcome: "helpful",
        confidence: 0.5,
        idempotencyKey: "mcp-usage-1",
        reportedAt: new Date("2026-07-27T00:00:00Z"),
      }),
    ).toEqual({
      created: false,
      affectedCandidates: 0,
    });
    const lifecycleAfterUsage = await database.query<{
      lifecycle_score: string | number;
      supportive_signal_count: number;
      status: string;
    }>(
      `
        SELECT lifecycle_score, supportive_signal_count, status
        FROM context_candidates
        WHERE user_id = $1 AND id = $2
      `,
      [userId, candidateId],
    );
    expect(
      Number(lifecycleAfterUsage.rows[0]?.lifecycle_score),
    ).toBe(-0.02);
    expect(
      lifecycleAfterUsage.rows[0]?.supportive_signal_count,
    ).toBe(1);
    expect(lifecycleAfterUsage.rows[0]?.status).toBe("active");

    await database.query(
      `
        INSERT INTO ranking_adjustments (
          id, user_id, feedback_signal_id, brief_item_id,
          context_item_id, source_connection_id, dimension,
          delta, adjustment_version, expires_at
        )
        VALUES (
          'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
          $1,
          'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
          'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          '22222222-2222-4222-8222-222222222222',
          '44444444-4444-4444-8444-444444444444',
          'relevance',
          -0.12,
          'bounded-context-source-v1',
          '2026-08-23T02:00:00Z'
        )
      `,
      [userId],
    );
    await expect(
      database.query(
        `
          INSERT INTO agent_events (
            id, user_id, hook_type, session_id, task_id,
            idempotency_key, observed_at, confidence, hook_version
          )
          VALUES (
            'ffffffff-ffff-4fff-8fff-ffffffffffff',
            $1,
            'on_context_injected',
            'session-1',
            'task-1',
            'feedback-1',
            '2026-07-24T02:01:00Z',
            0.8,
            'test-hook-v1'
          )
        `,
        [userId],
      ),
    ).rejects.toThrow();

    await database.close();
  });
});
