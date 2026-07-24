import { createHash } from "node:crypto";
import { z } from "zod";
import type {
  DeliveryFeedbackItem,
  DeliveryFeedbackTarget,
  DeliveryStore,
} from "../delivery/delivery-store.js";
import type { ExplicitFeedbackSignal } from "../domain/types.js";
import type { AgentHookService } from "./agent-hook-service.js";

const agentMailMessageSchema = z.object({
  inbox_id: z.string(),
  thread_id: z.string(),
  message_id: z.string(),
  labels: z.array(z.string()).default([]),
  timestamp: z.iso.datetime({ offset: true }),
  from: z.string(),
  to: z.array(z.string()).default([]),
  subject: z.string().optional().default(""),
  preview: z.string().optional().default(""),
  in_reply_to: z.string().optional(),
  references: z.array(z.string()).optional().default([]),
  headers: z.record(z.string(), z.string()).optional().default({}),
});

const agentMailMessageDetailSchema = agentMailMessageSchema.extend({
  text: z.string().optional(),
  html: z.string().optional(),
  extracted_text: z.string().optional(),
  extracted_html: z.string().optional(),
});

const agentMailListSchema = z.object({
  messages: z.array(agentMailMessageSchema),
});

export type AgentMailMessage = z.infer<typeof agentMailMessageSchema>;
export type AgentMailMessageDetail = z.infer<
  typeof agentMailMessageDetailSchema
>;

export interface AgentMailClient {
  listMessages(after: Date, limit: number): Promise<AgentMailMessage[]>;
  getMessage(messageId: string): Promise<AgentMailMessageDetail>;
}

export interface HttpAgentMailClientOptions {
  apiKey: string;
  inboxId: string;
  baseUrl?: string;
  timeoutMs?: number;
}

export class HttpAgentMailClient implements AgentMailClient {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(private readonly options: HttpAgentMailClientOptions) {
    this.baseUrl = (options.baseUrl ?? "https://api.agentmail.to").replace(
      /\/+$/,
      "",
    );
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  private async request(path: string): Promise<unknown> {
    const response = await fetch(`${this.baseUrl}${path}`, {
      headers: {
        authorization: `Bearer ${this.options.apiKey}`,
        accept: "application/json",
      },
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) {
      throw new Error(
        `AgentMail request failed with status ${response.status}`,
      );
    }
    return response.json();
  }

  async listMessages(
    after: Date,
    limit: number,
  ): Promise<AgentMailMessage[]> {
    const query = new URLSearchParams({
      after: after.toISOString(),
      limit: String(limit),
    });
    const result = await this.request(
      `/v0/inboxes/${encodeURIComponent(this.options.inboxId)}/messages?${query}`,
    );
    return agentMailListSchema.parse(result).messages;
  }

  async getMessage(messageId: string): Promise<AgentMailMessageDetail> {
    const result = await this.request(
      `/v0/inboxes/${encodeURIComponent(this.options.inboxId)}/messages/${encodeURIComponent(messageId)}`,
    );
    return agentMailMessageDetailSchema.parse(result);
  }
}

export interface ClassifiedEmailFeedback {
  signal: ExplicitFeedbackSignal;
  evidenceQuote: string;
  confidence: number;
}

const feedbackRules: Array<{
  signal: ExplicitFeedbackSignal;
  pattern: RegExp;
  confidence: number;
}> = [
  {
    signal: "mute_requested",
    pattern:
      /别再(?:推|发)|不要再(?:推|发)|不再关注|屏蔽|退订(?:这个|该)?(?:主题|话题)?/u,
    confidence: 0.98,
  },
  {
    signal: "duplicate",
    pattern: /重复(?:了)?|发过(?:了)?|推过(?:了)?|同一条/u,
    confidence: 0.95,
  },
  {
    signal: "already_known",
    pattern: /已经知道(?:了)?|我知道(?:了)?|早就知道|已知|看过(?:了)?/u,
    confidence: 0.95,
  },
  {
    signal: "correction",
    pattern: /(?:这里|这个|内容)?(?:不对|有误|错误)|纠正/u,
    confidence: 0.9,
  },
  {
    signal: "irrelevant",
    pattern:
      /与我无瓜|与我无关|和我无关|不相关|没关系|无关|没用|无用|不感兴趣/u,
    confidence: 0.98,
  },
  {
    signal: "useful",
    pattern: /有用|有帮助|相关|感兴趣|多来点|继续关注|值得关注/u,
    confidence: 0.95,
  },
];

export function extractNewReplyText(value: string): string {
  const kept: string[] = [];
  for (const rawLine of value.normalize("NFKC").split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (
      /^(?:Get Outlook|Sent from|发件人:|From:|On .+ wrote:)/iu.test(
        line,
      )
    ) {
      break;
    }
    if (line) kept.push(line);
  }
  return kept.join("\n").slice(0, 1_000);
}

export function classifyEmailFeedback(
  value: string,
): ClassifiedEmailFeedback | null {
  const evidenceQuote = extractNewReplyText(value);
  if (!evidenceQuote) return null;
  for (const rule of feedbackRules) {
    if (rule.pattern.test(evidenceQuote)) {
      return {
        signal: rule.signal,
        evidenceQuote,
        confidence: rule.confidence,
      };
    }
  }
  return null;
}

function normalizedMessageId(value: string): string {
  return value.trim().toLowerCase();
}

function header(
  headers: Record<string, string>,
  name: string,
): string | null {
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target) return value;
  }
  return null;
}

export function extractEmailAddress(value: string): string | null {
  const bracketed = /<([^<>@\s]+@[^<>@\s]+)>/u.exec(value);
  const raw =
    bracketed?.[1] ??
    /(?:^|\s)([^<>\s]+@[^<>\s]+)(?:\s|$)/u.exec(value)?.[1];
  return raw?.replace(/[>,;]+$/u, "").toLowerCase() ?? null;
}

function briefDateFromSubject(subject: string): string | null {
  return /\b(\d{4}-\d{2}-\d{2})\b/u.exec(subject)?.[1] ?? null;
}

function selectedItem(
  items: DeliveryFeedbackItem[],
  feedbackText: string,
): DeliveryFeedbackItem | null {
  if (items.length === 1) return items[0] ?? null;
  const ordinal =
    /(?:#|第)\s*([1-5])\s*(?:条|项|个)?/u.exec(feedbackText)?.[1] ??
    /\b([1-5])\s*(?:条|项|个|[.、:：])/u.exec(feedbackText)?.[1];
  if (!ordinal) return null;
  const rank = Number(ordinal);
  return items.find((item) => item.rank === rank) ?? null;
}

export interface EmailReplyFeedbackResult {
  messagesScanned: number;
  repliesMatched: number;
  feedbackRecorded: number;
  duplicates: number;
  skippedUnauthorized: number;
  skippedUnmatched: number;
  skippedUnrecognized: number;
  skippedAmbiguous: number;
}

export interface EmailReplyFeedbackServiceOptions {
  client: AgentMailClient;
  store: Pick<
    DeliveryStore,
    | "findFeedbackTargetByProviderMessageId"
    | "findFeedbackTargetByBriefDate"
  >;
  agentHookService: Pick<AgentHookService, "recordBatch">;
  lookbackDays: number;
  now?: () => Date;
}

type TargetMatch = {
  target: DeliveryFeedbackTarget;
  method: "message_id" | "brief_date";
};

export class EmailReplyFeedbackService {
  private readonly now: () => Date;

  constructor(private readonly options: EmailReplyFeedbackServiceOptions) {
    this.now = options.now ?? (() => new Date());
  }

  private async matchTarget(
    userId: string,
    message: AgentMailMessage,
    sentProviderIdByWireId: Map<string, string>,
    sender: string,
  ): Promise<TargetMatch | null> {
    const referencedIds = [
      ...(message.in_reply_to ? [message.in_reply_to] : []),
      ...[...message.references].reverse(),
    ];
    for (const referencedId of referencedIds) {
      const providerId =
        sentProviderIdByWireId.get(
          normalizedMessageId(referencedId),
        ) ?? referencedId;
      const target =
        await this.options.store.findFeedbackTargetByProviderMessageId(
          userId,
          providerId,
        );
      if (target) return { target, method: "message_id" };
    }

    const briefDate = briefDateFromSubject(message.subject);
    if (!briefDate) return null;
    const target = await this.options.store.findFeedbackTargetByBriefDate(
      userId,
      briefDate,
      sender,
    );
    return target ? { target, method: "brief_date" } : null;
  }

  async pollUser(userId: string): Promise<EmailReplyFeedbackResult> {
    const result: EmailReplyFeedbackResult = {
      messagesScanned: 0,
      repliesMatched: 0,
      feedbackRecorded: 0,
      duplicates: 0,
      skippedUnauthorized: 0,
      skippedUnmatched: 0,
      skippedUnrecognized: 0,
      skippedAmbiguous: 0,
    };
    const after = new Date(
      this.now().getTime() -
        this.options.lookbackDays * 24 * 60 * 60_000,
    );
    const messages = await this.options.client.listMessages(after, 100);
    const sentProviderIdByWireId = new Map<string, string>();
    for (const message of messages) {
      if (!message.labels.includes("sent")) continue;
      const providerId = header(message.headers, "message-id");
      if (providerId) {
        sentProviderIdByWireId.set(
          normalizedMessageId(message.message_id),
          providerId,
        );
      }
    }

    const received = messages
      .filter((message) => message.labels.includes("received"))
      .reverse();
    result.messagesScanned = received.length;
    for (const message of received) {
      const sender = extractEmailAddress(message.from);
      if (!sender) {
        result.skippedUnauthorized += 1;
        continue;
      }
      const match = await this.matchTarget(
        userId,
        message,
        sentProviderIdByWireId,
        sender,
      );
      if (!match) {
        result.skippedUnmatched += 1;
        continue;
      }
      if (sender !== match.target.channel.destination.toLowerCase()) {
        result.skippedUnauthorized += 1;
        continue;
      }
      result.repliesMatched += 1;

      const detail = await this.options.client.getMessage(
        message.message_id,
      );
      const classified = classifyEmailFeedback(
        detail.extracted_text ?? detail.text ?? detail.preview,
      );
      if (!classified) {
        result.skippedUnrecognized += 1;
        continue;
      }
      const item = selectedItem(
        match.target.items,
        classified.evidenceQuote,
      );
      if (!item) {
        result.skippedAmbiguous += 1;
        continue;
      }

      const digest = createHash("sha256")
        .update(message.message_id)
        .digest("hex");
      const [recorded] = await this.options.agentHookService.recordBatch(
        userId,
        [
          {
            hookType: "after_turn",
            traceIds: [item.traceId],
            sessionId: `email:${message.thread_id}`.slice(0, 200),
            taskId: `brief:${match.target.delivery.briefId}`,
            idempotencyKey: `agentmail-feedback:${digest}`,
            observedAt: new Date(message.timestamp),
            relation: "explicit_feedback",
            outcome: null,
            explicitSignal: classified.signal,
            evidenceQuote: classified.evidenceQuote,
            confidence: classified.confidence,
            metadata: {
              channel: "email",
              provider: "agentmail",
              messageId: message.message_id,
              threadId: message.thread_id,
              targetMethod: match.method,
            },
            hookVersion: "agentmail-reply-v1",
          },
        ],
        { type: "system", id: "agentmail-feedback-poller" },
      );
      if (recorded?.created) result.feedbackRecorded += 1;
      else result.duplicates += 1;
    }
    return result;
  }
}
