import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type {
  DeliveryFeedbackTarget,
  DeliveryStore,
} from "../src/delivery/delivery-store.js";
import type {
  AgentMailClient,
  AgentMailMessage,
  AgentMailMessageDetail,
} from "../src/services/email-reply-feedback-service.js";
import {
  classifyEmailFeedback,
  EmailReplyFeedbackService,
  extractEmailAddress,
} from "../src/services/email-reply-feedback-service.js";
import type { AgentHookService } from "../src/services/agent-hook-service.js";

const userId = randomUUID();
const providerMessageId = "<nodemailer@agentmail.to>";
const wireMessageId = "<ses@email.amazonses.com>";

function target(itemCount = 1): DeliveryFeedbackTarget {
  const briefId = randomUUID();
  return {
    delivery: {
      id: randomUUID(),
      userId,
      briefId,
      channelId: randomUUID(),
      status: "sent",
      attemptCount: 1,
      providerMessageId,
      errorMessage: null,
      lastAttemptAt: new Date(),
      deliveredAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    channel: {
      id: randomUUID(),
      userId,
      channelType: "email",
      destination: "lucas.zhuang@cn.mcd.com",
      scheduleLocalTime: "08:00",
      timezone: "Asia/Shanghai",
      minimumScore: 0.65,
      maxItems: 3,
      enabled: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    items: Array.from({ length: itemCount }, (_, index) => ({
      id: randomUUID(),
      traceId: randomUUID(),
      rank: index + 1,
    })),
  };
}

function message(
  overrides: Partial<AgentMailMessage> = {},
): AgentMailMessage {
  return {
    inbox_id: "pil-brief@agentmail.to",
    thread_id: randomUUID(),
    message_id: randomUUID(),
    labels: ["received"],
    timestamp: "2026-07-24T09:44:01.000Z",
    from: '"Zhuang, Lucas (CN)" <lucas.zhuang@cn.mcd.com>',
    to: ["PIL <pil-brief@agentmail.to>"],
    subject: "答复: [PIL Daily Brief] 2026-07-24",
    preview: "与我无瓜",
    references: [],
    headers: {},
    ...overrides,
  };
}

describe("email reply feedback", () => {
  it("recognizes natural Chinese feedback without using a model", () => {
    expect(
      classifyEmailFeedback(
        "与我无瓜\n\nGet Outlook for Mac<https://example.com>",
      ),
    ).toMatchObject({
      signal: "irrelevant",
      evidenceQuote: "与我无瓜",
    });
    expect(classifyEmailFeedback("这个我已经知道了")?.signal).toBe(
      "already_known",
    );
    expect(classifyEmailFeedback("别再推这个主题")?.signal).toBe(
      "mute_requested",
    );
  });

  it("extracts a configured sender address from a display address", () => {
    expect(
      extractEmailAddress(
        '"Zhuang, Lucas (CN)" <lucas.zhuang@cn.mcd.com>',
      ),
    ).toBe("lucas.zhuang@cn.mcd.com");
  });

  it("maps the AgentMail wire id back to the stored SMTP message id", async () => {
    const feedbackTarget = target();
    const sent = message({
      message_id: wireMessageId,
      labels: ["sent"],
      from: "PIL <pil-brief@agentmail.to>",
      to: ["lucas.zhuang@cn.mcd.com"],
      headers: { "message-id": providerMessageId },
    });
    const reply = message({
      message_id: "<reply@outlook.com>",
      in_reply_to: wireMessageId,
      references: [wireMessageId],
    });
    const client: AgentMailClient = {
      listMessages: vi.fn(async () => [reply, sent]),
      getMessage: vi.fn(
        async () =>
          ({
            ...reply,
            extracted_text:
              "与我无瓜\n\nGet Outlook for Mac<https://example.com>",
          }) satisfies AgentMailMessageDetail,
      ),
    };
    const findByProvider = vi.fn(async () => feedbackTarget);
    const recordBatchMock = vi.fn(
      async (
        ..._args: Parameters<AgentHookService["recordBatch"]>
      ) => [{ created: true }],
    );
    const recordBatch =
      recordBatchMock as unknown as AgentHookService["recordBatch"];
    const service = new EmailReplyFeedbackService({
      client,
      store: {
        findFeedbackTargetByProviderMessageId: findByProvider,
        findFeedbackTargetByBriefDate: vi.fn(async () => null),
      } satisfies Pick<
        DeliveryStore,
        | "findFeedbackTargetByProviderMessageId"
        | "findFeedbackTargetByBriefDate"
      >,
      agentHookService: { recordBatch },
      lookbackDays: 7,
      now: () => new Date("2026-07-24T10:00:00Z"),
    });

    const result = await service.pollUser(userId);

    expect(findByProvider).toHaveBeenCalledWith(
      userId,
      providerMessageId,
    );
    expect(result.feedbackRecorded).toBe(1);
    expect(recordBatchMock).toHaveBeenCalledOnce();
    expect(recordBatchMock.mock.calls[0]?.[1]?.[0]).toMatchObject({
      traceIds: [feedbackTarget.items[0]!.traceId],
      explicitSignal: "irrelevant",
      evidenceQuote: "与我无瓜",
      relation: "explicit_feedback",
    });
  });

  it("does not apply an unnumbered reply to multiple Brief items", async () => {
    const feedbackTarget = target(2);
    const reply = message({
      message_id: "<reply@outlook.com>",
      in_reply_to: providerMessageId,
    });
    const recordBatch = vi.fn();
    const service = new EmailReplyFeedbackService({
      client: {
        listMessages: vi.fn(async () => [reply]),
        getMessage: vi.fn(
          async () =>
            ({
              ...reply,
              extracted_text: "不相关",
            }) satisfies AgentMailMessageDetail,
        ),
      },
      store: {
        findFeedbackTargetByProviderMessageId: vi.fn(
          async () => feedbackTarget,
        ),
        findFeedbackTargetByBriefDate: vi.fn(async () => null),
      },
      agentHookService: {
        recordBatch:
          recordBatch as unknown as AgentHookService["recordBatch"],
      },
      lookbackDays: 7,
    });

    const result = await service.pollUser(userId);

    expect(result.skippedAmbiguous).toBe(1);
    expect(recordBatch).not.toHaveBeenCalled();
  });
});
