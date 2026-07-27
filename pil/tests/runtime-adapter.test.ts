import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { handleRuntimeHook } from "../src/adapter/runtime-bridge.js";
import type { AdapterConfig } from "../src/adapter/types.js";

const temporaryDirectories: string[] = [];

async function config(): Promise<AdapterConfig> {
  const stateDirectory = await mkdtemp(
    join(tmpdir(), "pil-adapter-test-"),
  );
  temporaryDirectories.push(stateDirectory);
  return {
    baseUrl: "http://pil.test",
    userId: "11111111-1111-4111-8111-111111111111",
    token: null,
    autoInject: true,
    observeActivity: false,
    stateDirectory,
    resolveTimeoutMs: 500,
    eventTimeoutMs: 500,
    tokenBudget: 1_200,
    maxItems: 3,
  };
}

afterEach(async () => {
  vi.unstubAllGlobals();
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true }),
    ),
  );
});

function resolution(items = [
  {
    traceId: "55555555-5555-4555-8555-555555555555",
    briefItemId: "44444444-4444-4444-8444-444444444444",
    whatHappened: "Copilot metrics changed",
    whyItMatters: "You track developer productivity",
    suggestedAction: "Review the adoption baseline",
    impactType: "opportunity",
    sourceUrl: "https://example.com/copilot",
    sourceTitle: "Copilot metrics",
    relatedContextIds: ["22222222-2222-4222-8222-222222222222"],
    relevance: 0.9,
  },
]) {
  return {
    data: {
      resolutionId: "resolution-1",
      generatedAt: "2026-07-24T03:00:00Z",
      expiresAt: "2026-07-24T03:30:00Z",
      items,
    },
  };
}

it.each(["codex", "claude-code"] as const)(
  "injects hidden context and records delivery for %s",
  async (runtime) => {
    const sentEvents: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (url.includes("/agent-context/resolve")) {
          return new Response(JSON.stringify(resolution()), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        sentEvents.push(JSON.parse(String(init?.body)));
        return new Response(
          JSON.stringify({ data: { accepted: 1 } }),
          { status: 202 },
        );
      }),
    );
    const adapterConfig = await config();
    const output = await handleRuntimeHook(
      runtime,
      {
        hook_event_name: "UserPromptSubmit",
        session_id: "session-1",
        turn_id: runtime === "codex" ? "turn-1" : undefined,
        cwd: "/workspace",
        prompt: "Review our Copilot adoption metrics",
      },
      adapterConfig,
    );

    expect(output).toMatchObject({
      hookSpecificOutput: {
        hookEventName: "UserPromptSubmit",
      },
    });
    expect(
      (
        output.hookSpecificOutput as {
          additionalContext: string;
        }
      ).additionalContext,
    ).toContain("<pil_context");
    expect(sentEvents).toEqual([
      expect.objectContaining({
        events: [
          expect.objectContaining({
            hookType: "on_context_injected",
            traceIds: [
              "55555555-5555-4555-8555-555555555555",
            ],
          }),
        ],
      }),
    ]);
  },
);

it("sends the configured bearer token to both adapter endpoints", async () => {
  const authorizationHeaders: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      authorizationHeaders.push(
        new Headers(init?.headers).get("authorization") ?? "",
      );
      if (String(input).includes("/agent-context/resolve")) {
        return new Response(JSON.stringify(resolution()), { status: 200 });
      }
      return new Response("{}", { status: 202 });
    }),
  );
  const adapterConfig = {
    ...(await config()),
    token: "secret-token-that-is-at-least-32-chars",
  };
  await handleRuntimeHook(
    "codex",
    {
      hook_event_name: "UserPromptSubmit",
      session_id: "session-auth",
      turn_id: "turn-auth",
      prompt: "Review Copilot",
    },
    adapterConfig,
  );
  expect(authorizationHeaders).toEqual([
    "Bearer secret-token-that-is-at-least-32-chars",
    "Bearer secret-token-that-is-at-least-32-chars",
  ]);
});

it("does not resolve or inject context when automatic injection is disabled", async () => {
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  const adapterConfig = {
    ...(await config()),
    autoInject: false,
  };

  const output = await handleRuntimeHook(
    "codex",
    {
      hook_event_name: "UserPromptSubmit",
      session_id: "session-no-injection",
      turn_id: "turn-no-injection",
      prompt: "Review Copilot",
    },
    adapterConfig,
  );

  expect(output).toEqual({});
  expect(fetchMock).not.toHaveBeenCalled();
});

it("observes a minimized task without enabling context injection", async () => {
  const requests: Array<{
    url: string;
    body: Record<string, unknown>;
  }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      requests.push({
        url: String(input),
        body: JSON.parse(String(init?.body)) as Record<string, unknown>,
      });
      return new Response(
        JSON.stringify({ data: { accepted: 1, created: 1, duplicate: 0 } }),
        { status: 202 },
      );
    }),
  );
  const adapterConfig = {
    ...(await config()),
    autoInject: false,
    observeActivity: true,
  };

  await handleRuntimeHook(
    "codex",
    {
      hook_event_name: "UserPromptSubmit",
      session_id: "session-observe",
      turn_id: "turn-observe",
      cwd: "/workspace/Conti",
      prompt:
        "实现任务观察 password: top-secret lucas@example.com\n```ts\nconst hidden = true;\n```",
    },
    adapterConfig,
  );
  const output = await handleRuntimeHook(
    "codex",
    {
      hook_event_name: "Stop",
      session_id: "session-observe",
      turn_id: "turn-observe",
      cwd: "/workspace/Conti",
    },
    adapterConfig,
  );

  expect(output).toEqual({});
  expect(requests).toHaveLength(1);
  expect(requests[0]?.url).toContain("/activity-observations");
  expect(requests[0]?.body).toMatchObject({
    observations: [
      expect.objectContaining({
        runtime: "codex",
        taskId: "turn-observe",
        projectRef: "Conti",
        outcome: "unknown",
      }),
    ],
  });
  const taskSummary = (
    requests[0]?.body.observations as Array<{ taskSummary: string }>
  )[0]!.taskSummary;
  expect(taskSummary).toContain("[secret]");
  expect(taskSummary).toContain("[email]");
  expect(taskSummary).toContain("[code]");
  expect(taskSummary).not.toContain("top-secret");
  expect(taskSummary).not.toContain("const hidden");
  expect(requests[0]?.url).not.toContain("/agent-context/resolve");
});

it("sends explicit remember and forget directives without context injection", async () => {
  const requests: Array<{
    url: string;
    body: Record<string, unknown>;
  }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      requests.push({
        url: String(input),
        body: JSON.parse(String(init?.body)) as Record<string, unknown>,
      });
      return new Response(
        JSON.stringify({
          data: { accepted: 1, created: 1, duplicate: 0, results: [] },
        }),
        { status: 202 },
      );
    }),
  );
  const adapterConfig = {
    ...(await config()),
    autoInject: false,
    observeActivity: true,
  };

  await handleRuntimeHook(
    "codex",
    {
      hook_event_name: "UserPromptSubmit",
      session_id: "session-remember",
      turn_id: "turn-remember",
      cwd: "/workspace/Conti",
      prompt: "记住：Conti 是我需要持续推进的项目",
    },
    adapterConfig,
  );
  await handleRuntimeHook(
    "claude-code",
    {
      hook_event_name: "UserPromptSubmit",
      session_id: "session-forget",
      task_id: "task-forget",
      cwd: "/workspace/Conti",
      prompt: "不要记住：Conti 是我的长期项目",
    },
    adapterConfig,
  );

  expect(requests).toHaveLength(2);
  expect(requests.every((request) =>
    request.url.includes("/context-candidate-directives")
  )).toBe(true);
  expect(requests[0]?.body).toMatchObject({
    directives: [
      expect.objectContaining({
        action: "approve",
        projectRef: "Conti",
        statement: "Conti 是我需要持续推进的项目",
      }),
    ],
  });
  expect(requests[1]?.body).toMatchObject({
    directives: [
      expect.objectContaining({
        action: "reject",
        projectRef: "Conti",
        statement: "Conti 是我的长期项目",
      }),
    ],
  });
  expect(
    requests.some((request) =>
      request.url.includes("/agent-context/resolve")
    ),
  ).toBe(false);
});

describe("runtime event mapping", () => {
  it("only treats explicitly trace-linked tool calls as suggested actions", async () => {
    const eventBatches: Array<{ events: Array<Record<string, unknown>> }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        if (String(input).includes("/agent-context/resolve")) {
          return new Response(JSON.stringify(resolution()), {
            status: 200,
          });
        }
        eventBatches.push(JSON.parse(String(init?.body)));
        return new Response("{}", { status: 202 });
      }),
    );
    const adapterConfig = await config();
    await handleRuntimeHook(
      "codex",
      {
        hook_event_name: "UserPromptSubmit",
        session_id: "session-1",
        turn_id: "turn-1",
        prompt: "Review Copilot",
      },
      adapterConfig,
    );
    await handleRuntimeHook(
      "codex",
      {
        hook_event_name: "PostToolUse",
        session_id: "session-1",
        turn_id: "turn-1",
        tool_name: "mcp__metrics__review",
        tool_use_id: "tool-1",
        tool_input: {
          _pil_trace_ids: [
            "55555555-5555-4555-8555-555555555555",
          ],
        },
        tool_response: { ok: true },
      },
      adapterConfig,
    );
    await handleRuntimeHook(
      "codex",
      {
        hook_event_name: "SessionEnd",
        session_id: "session-1",
        reason: "other",
      },
      adapterConfig,
    );

    const toolEvent = eventBatches.flatMap((batch) => batch.events).find(
      (candidate) => candidate.hookType === "after_tool_call",
    );
    expect(toolEvent).toMatchObject({
      relation: "suggested_action",
      outcome: "success",
      confidence: 1,
    });
  });

  it("detects explicit feedback against the last injected traces", async () => {
    const eventBatches: Array<{ events: Array<Record<string, unknown>> }> = [];
    let resolveCount = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        if (String(input).includes("/agent-context/resolve")) {
          resolveCount += 1;
          return new Response(
            JSON.stringify(
              resolveCount === 1 ? resolution() : resolution([]),
            ),
            { status: 200 },
          );
        }
        eventBatches.push(JSON.parse(String(init?.body)));
        return new Response("{}", { status: 202 });
      }),
    );
    const adapterConfig = await config();
    await handleRuntimeHook(
      "claude-code",
      {
        hook_event_name: "UserPromptSubmit",
        session_id: "session-2",
        prompt: "Review Copilot",
      },
      adapterConfig,
    );
    await handleRuntimeHook(
      "claude-code",
      {
        hook_event_name: "UserPromptSubmit",
        session_id: "session-2",
        prompt: "这条和我的目标不相关，没用",
      },
      adapterConfig,
    );

    const explicit = eventBatches.flatMap((batch) => batch.events).find(
      (candidate) => candidate.explicitSignal === "irrelevant",
    );
    expect(explicit).toMatchObject({
      hookType: "after_turn",
      relation: "explicit_feedback",
      evidenceQuote: "这条和我的目标不相关，没用",
    });
  });

  it("does not apply ambiguous feedback to multiple injected items", async () => {
    const eventBatches: Array<{ events: Array<Record<string, unknown>> }> = [];
    let resolveCount = 0;
    const secondItem = {
      ...resolution().data.items[0]!,
      traceId: "88888888-8888-4888-8888-888888888888",
      briefItemId: "99999999-9999-4999-8999-999999999999",
      whatHappened: "A second item changed",
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        if (String(input).includes("/agent-context/resolve")) {
          resolveCount += 1;
          return new Response(
            JSON.stringify(
              resolveCount === 1
                ? resolution([
                    resolution().data.items[0]!,
                    secondItem,
                  ])
                : resolution([]),
            ),
            { status: 200 },
          );
        }
        eventBatches.push(JSON.parse(String(init?.body)));
        return new Response("{}", { status: 202 });
      }),
    );
    const adapterConfig = await config();
    await handleRuntimeHook(
      "codex",
      {
        hook_event_name: "UserPromptSubmit",
        session_id: "session-ambiguous",
        turn_id: "turn-1",
        prompt: "Review both updates",
      },
      adapterConfig,
    );
    await handleRuntimeHook(
      "codex",
      {
        hook_event_name: "UserPromptSubmit",
        session_id: "session-ambiguous",
        turn_id: "turn-2",
        prompt: "这条没用",
      },
      adapterConfig,
    );

    expect(
      eventBatches
        .flatMap((batch) => batch.events)
        .some((candidate) => candidate.explicitSignal === "irrelevant"),
    ).toBe(false);
  });

  it("fails open and retains queued events when PIL is unavailable", async () => {
    const adapterConfig = await config();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) =>
        String(input).includes("/agent-context/resolve")
          ? new Response(JSON.stringify(resolution()), { status: 200 })
          : new Response("{}", { status: 202 }),
      ),
    );
    await handleRuntimeHook(
      "codex",
      {
        hook_event_name: "UserPromptSubmit",
        session_id: "session-offline",
        turn_id: "turn-offline",
        prompt: "Review Copilot",
      },
      adapterConfig,
    );
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    const output = await handleRuntimeHook(
      "codex",
      {
        hook_event_name: "Stop",
        session_id: "session-offline",
        turn_id: "turn-offline",
      },
      adapterConfig,
    );
    expect(output).toEqual({});
    expect(
      await readdir(join(adapterConfig.stateDirectory, "queue")),
    ).toHaveLength(1);
  });
});
