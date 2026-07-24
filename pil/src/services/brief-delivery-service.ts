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

function safeHttpUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) ? url.toString() : null;
  } catch {
    return null;
  }
}

const impactPresentation: Record<
  BriefItem["impactType"],
  { label: string; foreground: string; background: string }
> = {
  opportunity: {
    label: "机会",
    foreground: "#0f766e",
    background: "#ccfbf1",
  },
  risk: {
    label: "风险",
    foreground: "#b42318",
    background: "#fee4e2",
  },
  watch: {
    label: "持续关注",
    foreground: "#b54708",
    background: "#fef0c7",
  },
  no_action: {
    label: "仅供参考",
    foreground: "#475467",
    background: "#eaecf0",
  },
};

function displayBriefDate(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return value;
  return `${match[1]} 年 ${Number(match[2])} 月 ${Number(match[3])} 日`;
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

export function renderBriefEmail(
  brief: Brief,
  items: BriefItem[],
): Omit<EmailMessage, "to"> {
  const subject = `[PIL Daily Brief] ${brief.briefDate} · ${items.length} 条值得关注`;
  const textItems = items
    .map((item, index) => {
      const citation = item.citations[0];
      const source = citation
        ? `${citation.sourceTitle}\n${citation.sourceUrl}`
        : "未提供";
      return `${String(index + 1).padStart(2, "0")} · ${impactPresentation[item.impactType].label}

发生了什么
${item.whatHappened}

为什么与你有关
${item.whyItMatters}

建议下一步
${item.suggestedAction}

来源
${source}`;
    })
    .join("\n\n");
  const htmlItems = items
    .map((item, index) => {
      const citation = item.citations[0];
      const sourceUrl = citation ? safeHttpUrl(citation.sourceUrl) : null;
      const impact = impactPresentation[item.impactType];
      const source = citation
        ? sourceUrl
          ? `<a href="${escapeHtml(sourceUrl)}" style="color:#175cd3;text-decoration:none;font-weight:600" rel="noopener noreferrer">${escapeHtml(citation.sourceTitle)} <span aria-hidden="true">↗</span></a>`
          : `<span style="color:#475467">${escapeHtml(citation.sourceTitle)}</span>`
        : `<span style="color:#667085">未提供</span>`;
      return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;margin:0 0 20px;border:1px solid #e4e7ec;border-radius:12px;background:#ffffff">
  <tr>
    <td style="padding:24px">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
        <tr>
          <td style="font-size:12px;line-height:18px;color:#667085;font-weight:700;letter-spacing:.08em">INTELLIGENCE ${String(index + 1).padStart(2, "0")}</td>
          <td align="right"><span style="display:inline-block;padding:3px 9px;border-radius:999px;background:${impact.background};color:${impact.foreground};font-size:12px;line-height:18px;font-weight:700">${impact.label}</span></td>
        </tr>
      </table>
      <h2 style="margin:14px 0 20px;color:#101828;font-size:20px;line-height:30px;font-weight:700">${escapeHtml(item.whatHappened)}</h2>
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
        <tr>
          <td style="padding:0 0 18px">
            <div style="margin:0 0 5px;color:#667085;font-size:12px;line-height:18px;font-weight:700;letter-spacing:.04em">为什么与你有关</div>
            <div style="color:#344054;font-size:15px;line-height:24px">${escapeHtml(item.whyItMatters)}</div>
          </td>
        </tr>
        <tr>
          <td style="padding:16px 18px;border-radius:10px;background:#f0fdf9">
            <div style="margin:0 0 5px;color:#08745f;font-size:12px;line-height:18px;font-weight:700;letter-spacing:.04em">建议下一步</div>
            <div style="color:#134e48;font-size:15px;line-height:24px;font-weight:600">${escapeHtml(item.suggestedAction)}</div>
          </td>
        </tr>
        <tr>
          <td style="padding:18px 0 0;color:#667085;font-size:13px;line-height:20px">
            <span style="font-weight:700">来源：</span>${source}
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>`;
    })
    .join("\n");
  return {
    subject,
    text: `PIL DAILY BRIEF
${displayBriefDate(brief.briefDate)}

今日摘要
${brief.summary}

${textItems}

---
由 PIL 基于已验证来源生成，请以原始来源为准。`,
    html: `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="light">
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background:#f2f4f7">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${escapeHtml(brief.summary)}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;background:#f2f4f7">
    <tr>
      <td align="center" style="padding:28px 12px">
        <table role="presentation" width="640" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:640px">
          <tr>
            <td style="padding:26px 28px;border-radius:16px 16px 0 0;background:#101828">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td>
                    <div style="margin:0 0 8px;color:#84adff;font-size:12px;line-height:18px;font-weight:700;letter-spacing:.14em">PERSONAL INTELLIGENCE LAYER</div>
                    <h1 style="margin:0;color:#ffffff;font-size:28px;line-height:36px;font-weight:750">Daily Brief</h1>
                  </td>
                  <td align="right" valign="bottom" style="color:#d0d5dd;font-size:13px;line-height:20px;white-space:nowrap">${escapeHtml(displayBriefDate(brief.briefDate))}</td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:28px;border-radius:0 0 16px 16px;background:#ffffff">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 24px">
                <tr>
                  <td style="padding:20px 22px;border-left:4px solid #2e90fa;border-radius:8px;background:#eff8ff">
                    <div style="margin:0 0 7px;color:#175cd3;font-size:12px;line-height:18px;font-weight:700;letter-spacing:.08em">TODAY'S SIGNAL</div>
                    <div style="color:#1849a9;font-size:16px;line-height:26px;font-weight:600">${escapeHtml(brief.summary)}</div>
                  </td>
                </tr>
              </table>
              ${htmlItems}
              <div style="padding:6px 4px 0;color:#98a2b3;font-size:12px;line-height:19px;text-align:center">
                由 PIL 基于已验证来源生成 · 请以原始来源为准
              </div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`,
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
        const rendered = renderBriefEmail(brief, items);
        const sent = await this.emailSender.send({
          to: channel.destination,
          ...rendered,
        });
        result.sent.push(
          await this.store.completeDelivery(
            user.id,
            pending.delivery.id,
            sent.messageId,
            items.map((item) => item.id),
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
