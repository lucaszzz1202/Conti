import nodemailer from "nodemailer";
import type {
  Actor,
  Brief,
  BriefDelivery,
  BriefItem,
  CreateDeliveryChannelInput,
  DeliveryChannel,
  User,
} from "../domain/types.js";
import type { DeliveryStore } from "../delivery/delivery-store.js";

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface EmailSender {
  send(message: EmailMessage): Promise<{ messageId: string }>;
}

export interface SmtpEmailSenderOptions {
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  password?: string;
  from: string;
}

export class SmtpEmailSender implements EmailSender {
  private readonly transporter;

  constructor(private readonly options: SmtpEmailSenderOptions) {
    this.transporter = nodemailer.createTransport({
      host: options.host,
      port: options.port,
      secure: options.secure,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 30_000,
      ...(options.user && options.password
        ? { auth: { user: options.user, pass: options.password } }
        : {}),
    });
  }

  async send(message: EmailMessage): Promise<{ messageId: string }> {
    const result = await this.transporter.sendMail({
      from: this.options.from,
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html,
    });
    return { messageId: result.messageId };
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function localParts(
  date: Date,
  timezone: string,
): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const values = Object.fromEntries(
    parts.map((part) => [part.type, part.value]),
  );
  return {
    date: `${values.year}-${values.month}-${values.day}`,
    time: `${values.hour}:${values.minute}`,
  };
}

function renderEmail(
  brief: Brief,
  items: BriefItem[],
): Omit<EmailMessage, "to"> {
  const subject = `[PIL] ${brief.briefDate} · ${items.length} 条值得关注`;
  const textItems = items
    .map(
      (item, index) => `${index + 1}. ${item.whatHappened}
为什么与你有关：${item.whyItMatters}
建议行动：${item.suggestedAction}
来源：${item.citations[0]?.sourceUrl ?? "未提供"}`,
    )
    .join("\n\n");
  const htmlItems = items
    .map((item, index) => {
      const citation = item.citations[0];
      return `<section style="margin:0 0 24px">
  <h2 style="font-size:18px;margin:0 0 8px">${index + 1}. ${escapeHtml(item.whatHappened)}</h2>
  <p><strong>为什么与你有关：</strong>${escapeHtml(item.whyItMatters)}</p>
  <p><strong>建议行动：</strong>${escapeHtml(item.suggestedAction)}</p>
  ${
    citation
      ? `<p><a href="${escapeHtml(citation.sourceUrl)}" rel="noopener noreferrer">${escapeHtml(citation.sourceTitle)}</a></p>`
      : ""
  }
</section>`;
    })
    .join("\n");
  return {
    subject,
    text: `${brief.summary}\n\n${textItems}`,
    html: `<main style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;line-height:1.6;max-width:680px;margin:auto">
  <h1 style="font-size:24px">PIL Daily Brief · ${escapeHtml(brief.briefDate)}</h1>
  <p>${escapeHtml(brief.summary)}</p>
  ${htmlItems}
</main>`,
  };
}

export interface DeliveryResult {
  sent: BriefDelivery[];
  skippedNotDue: number;
  skippedEmpty: number;
  skippedAlreadySent: number;
  failed: BriefDelivery[];
  providerConfigured: boolean;
}

export class BriefDeliveryService {
  constructor(
    private readonly store: DeliveryStore,
    private readonly emailSender?: EmailSender,
  ) {}

  createChannel(
    userId: string,
    input: CreateDeliveryChannelInput,
    actor: Actor,
  ): Promise<DeliveryChannel> {
    return this.store.createChannel(userId, input, actor);
  }

  listChannels(userId: string): Promise<DeliveryChannel[]> {
    return this.store.listChannels(userId);
  }

  disableChannel(
    userId: string,
    channelId: string,
    actor: Actor,
  ): Promise<DeliveryChannel> {
    return this.store.disableChannel(userId, channelId, actor);
  }

  listDeliveries(
    userId: string,
    limit: number,
  ): Promise<BriefDelivery[]> {
    return this.store.listDeliveries(userId, limit);
  }

  async deliverDue(
    user: User,
    brief: Brief,
    now = new Date(),
  ): Promise<DeliveryResult> {
    const result: DeliveryResult = {
      sent: [],
      skippedNotDue: 0,
      skippedEmpty: 0,
      skippedAlreadySent: 0,
      failed: [],
      providerConfigured: Boolean(this.emailSender),
    };
    const channels = (await this.store.listChannels(user.id)).filter(
      (channel) => channel.enabled,
    );
    for (const channel of channels) {
      const local = localParts(now, channel.timezone);
      if (
        local.date !== brief.briefDate ||
        local.time < channel.scheduleLocalTime
      ) {
        result.skippedNotDue += 1;
        continue;
      }
      const eligibleIds = new Set(
        await this.store.listEligibleBriefItemIds(
          user.id,
          brief.id,
          channel.minimumScore,
          channel.maxItems,
        ),
      );
      const items = brief.items.filter((item) => eligibleIds.has(item.id));
      if (items.length === 0) {
        result.skippedEmpty += 1;
        continue;
      }
      if (!this.emailSender) continue;
      const pending = await this.store.beginDelivery(
        user.id,
        brief.id,
        channel.id,
      );
      if (!pending.shouldSend) {
        result.skippedAlreadySent += 1;
        continue;
      }
      try {
        const rendered = renderEmail(brief, items);
        const sent = await this.emailSender.send({
          to: channel.destination,
          ...rendered,
        });
        result.sent.push(
          await this.store.completeDelivery(
            user.id,
            pending.delivery.id,
            sent.messageId,
          ),
        );
      } catch (error) {
        result.failed.push(
          await this.store.failDelivery(
            user.id,
            pending.delivery.id,
            error instanceof Error ? error.message : "Email delivery failed",
          ),
        );
      }
    }
    return result;
  }
}
