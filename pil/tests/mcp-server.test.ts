import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { describe, expect, it } from "vitest";

const projectDirectory = fileURLToPath(
  new URL("..", import.meta.url),
);

describe("PIL MCP stdio server", () => {
  it("initializes and exposes the two bounded Context tools", async () => {
    const api = createServer((_request, response) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          data: {
            usageTraceId:
              "11111111-1111-4111-8111-111111111111",
            generatedAt: "2026-07-27T00:00:00.000Z",
            contexts: [
              {
                contextItemId:
                  "22222222-2222-4222-8222-222222222222",
                contextType: "project",
                summary: "Recently working on Conti",
                approvalStatus: "provisional",
                confidence: 0.6,
                relevance: 0.28,
                effectiveTo: "2026-08-10T00:00:00.000Z",
              },
            ],
          },
        }),
      );
    });
    await new Promise<void>((resolve) => {
      api.listen(0, "127.0.0.1", resolve);
    });
    const address = api.address() as AddressInfo;
    const environment = Object.fromEntries(
      Object.entries(process.env).filter(
        (entry): entry is [string, string] =>
          typeof entry[1] === "string",
      ),
    );
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [
        "--import",
        "tsx",
        "src/mcp/cli.ts",
        "codex",
      ],
      cwd: projectDirectory,
      env: {
        ...environment,
        PIL_BASE_URL: `http://127.0.0.1:${address.port}`,
        PIL_USER_ID: "11111111-1111-4111-8111-111111111111",
      },
      stderr: "pipe",
    });
    const client = new Client({
      name: "pil-test-client",
      version: "0.1.0",
    });
    try {
      await client.connect(transport);
      const listed = await client.listTools();
      expect(listed.tools.map((tool) => tool.name)).toEqual([
        "pil_context_search",
        "pil_context_outcome",
      ]);
      expect(listed.tools[0]?.annotations).toEqual(
        expect.objectContaining({
          readOnlyHint: true,
          destructiveHint: false,
        }),
      );
      expect(listed.tools[1]?.annotations).toEqual(
        expect.objectContaining({
          idempotentHint: true,
          destructiveHint: false,
        }),
      );

      const searched = (await client.callTool(
        {
          name: "pil_context_search",
          arguments: {
            query: "Continue the current PIL project",
            maxItems: 3,
          },
        },
      )) as CallToolResult;
      expect(searched.isError).not.toBe(true);
      const block = searched.content.find(
        (item) => item.type === "text",
      );
      expect(block?.type).toBe("text");
      const payload =
        block?.type === "text" ? JSON.parse(block.text) : {};
      expect(payload.contexts).toEqual([
        expect.objectContaining({
          approvalStatus: "provisional",
          effectiveTo: "2026-08-10T00:00:00.000Z",
        }),
      ]);
    } finally {
      await client.close();
      await new Promise<void>((resolve, reject) => {
        api.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });
});
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
