import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";

const migrationsDirectory = fileURLToPath(
  new URL("../migrations", import.meta.url),
);

describe("PostgreSQL migration", () => {
  it("creates the current schema and enforces ownership and deduplication", async () => {
    const database = new PGlite();
    const migrationFiles = (await readdir(migrationsDirectory))
      .filter((name) => name.endsWith(".sql"))
      .sort();
    for (const migrationFile of migrationFiles) {
      await database.exec(
        await readFile(join(migrationsDirectory, migrationFile), "utf8"),
      );
    }

    const tables = await database.query<{ table_name: string }>(`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
      ORDER BY table_name
    `);
    expect(tables.rows.map((row) => row.table_name)).toEqual([
      "audit_events",
      "context_items",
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

    await database.close();
  });
});
