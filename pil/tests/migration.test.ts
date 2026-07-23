import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";

const migrationPath = fileURLToPath(
  new URL("../migrations/001_initial.sql", import.meta.url),
);

describe("PostgreSQL migration", () => {
  it("creates the Sprint 1 schema and enforces context rules", async () => {
    const database = new PGlite();
    const migration = await readFile(migrationPath, "utf8");
    await database.exec(migration);

    const tables = await database.query<{ table_name: string }>(`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
      ORDER BY table_name
    `);
    expect(tables.rows.map((row) => row.table_name)).toEqual([
      "audit_events",
      "context_items",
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

    await database.close();
  });
});
