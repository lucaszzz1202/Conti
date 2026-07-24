import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type {
  Actor,
  Brief,
  BriefDelivery,
  CreateDeliveryChannelInput,
  DeliveryChannel,
  User,
} from "../src/domain/types.js";
import type { DeliveryStore } from "../src/delivery/delivery-store.js";
import {
  BriefDeliveryService,
  renderBriefEmail,
  type EmailSender,
} from "../src/services/brief-delivery-service.js";

const actor: Actor = { type: "user", id: "test" };
const user: User = {
  id: randomUUID(),
  status: "active",
  timezone: "Asia/Shanghai",
  locale: "zh-CN",
  createdAt: new Date(),
  updatedAt: new Date(),
};

function channel(): DeliveryChannel {
  return {
    id: randomUUID(),
    userId: user.id,
    channelType: "email",
    destination: "user@example.com",
    scheduleLocalTime: "08:00",
    timezone: "Asia/Shanghai",
    minimumScore: 0.65,
    maxItems: 3,
    enabled: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

function brief(): Brief {
  const briefId = randomUUID();
  return {
    id: briefId,
    userId: user.id,
    briefDate: "2026-07-24",
    status: "ready",
    summary: "今天有一条值得关注的更新。",
    generationVersion: "test",
    generationModel: "test",
    promptVersion: "test",
    inputEvaluationIds: [],
    generation: {},
    failureMessage: null,
    deliveredAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    items: [
      {
        id: randomUUID(),
        traceId: randomUUID(),
        userId: user.id,
        briefId,
        sourceItemId: randomUUID(),
        relevanceEvaluationId: randomUUID(),
        rank: 1,
        whatHappened: "Copilot <metrics> 更新",
        whyItMatters: "影响 PIL adoption 目标",
        impactType: "opportunity",
        suggestedAction: "检查基线",
        relatedContextIds: [],
        citations: [
          {
            sourceUrl: "https://example.com/update?a=1&b=2",
            sourceTitle: "Example",
            publishedAt: null,
            sourceItemId: randomUUID(),
          },
        ],
        uncertainty: 0.1,
        createdAt: new Date(),
      },
    ],
  };
}

class FakeDeliveryStore implements DeliveryStore {
  channel = channel();
  brief = brief();
  delivery: BriefDelivery = {
    id: randomUUID(),
    userId: user.id,
    briefId: this.brief.id,
    channelId: this.channel.id,
    status: "pending",
    attemptCount: 1,
    providerMessageId: null,
    errorMessage: null,
    lastAttemptAt: new Date(),
    deliveredAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  async createChannel(
    _userId: string,
    _input: CreateDeliveryChannelInput,
    _actor: Actor,
  ): Promise<DeliveryChannel> {
    return this.channel;
  }
  async listChannels(): Promise<DeliveryChannel[]> {
    return [this.channel];
  }
  async disableChannel(): Promise<DeliveryChannel> {
    return { ...this.channel, enabled: false };
  }
  async listDeliveries(): Promise<BriefDelivery[]> {
    return [this.delivery];
  }
  async listEligibleBriefItemIds(): Promise<string[]> {
    return [this.brief.items[0]!.id];
  }
  async beginDelivery(): Promise<{
    delivery: BriefDelivery;
    shouldSend: boolean;
  }> {
    return { delivery: this.delivery, shouldSend: true };
  }
  async completeDelivery(
    _userId: string,
    _deliveryId: string,
    providerMessageId: string,
    _briefItemIds: string[],
  ): Promise<BriefDelivery> {
    return {
      ...this.delivery,
      status: "sent",
      providerMessageId,
      deliveredAt: new Date(),
    };
  }
  async failDelivery(): Promise<BriefDelivery> {
    return { ...this.delivery, status: "failed" };
  }
  async findFeedbackTargetByProviderMessageId() {
    return null;
  }
  async findFeedbackTargetByBriefDate() {
    return null;
  }
}

describe("BriefDeliveryService", () => {
  it("sends a due brief once through the configured email provider", async () => {
    const store = new FakeDeliveryStore();
    const send = vi.fn(
      async (_message: Parameters<EmailSender["send"]>[0]) => ({
        messageId: "message-1",
      }),
    );
    const service = new BriefDeliveryService(store, {
      send,
    } satisfies EmailSender);

    const result = await service.deliverDue(
      user,
      store.brief,
      new Date("2026-07-24T00:05:00Z"),
    );

    expect(result.sent).toHaveLength(1);
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0]?.[0].html).toContain(
      "Copilot &lt;metrics&gt; 更新",
    );
    expect(send.mock.calls[0]?.[0].html).toContain("INTELLIGENCE 01");
    expect(send.mock.calls[0]?.[0].html).toContain("建议下一步");
    expect(send.mock.calls[0]?.[0].html).toContain(
      'href="https://example.com/update?a=1&amp;b=2"',
    );
    expect(send.mock.calls[0]?.[0].text).toContain("PIL DAILY BRIEF");
    expect(send.mock.calls[0]?.[0].text).toContain("2026 年 7 月 24 日");
  });

  it("does not attempt external delivery without a configured provider", async () => {
    const store = new FakeDeliveryStore();
    const service = new BriefDeliveryService(store);

    const result = await service.deliverDue(
      user,
      store.brief,
      new Date("2026-07-24T00:05:00Z"),
    );

    expect(result.providerConfigured).toBe(false);
    expect(result.sent).toEqual([]);
  });

  it("does not render non-HTTP citation URLs as clickable links", () => {
    const input = brief();
    input.items[0]!.citations[0]!.sourceUrl = "javascript:alert(1)";

    const rendered = renderBriefEmail(input, input.items);

    expect(rendered.html).toContain("Example");
    expect(rendered.html).not.toContain('href="javascript:');
  });
});
