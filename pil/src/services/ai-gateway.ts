import { z } from "zod";
import { UpstreamError } from "../domain/errors.js";
import type {
  HybridContextCandidate,
  RelevanceJudgement,
  SourceItem,
} from "../domain/types.js";

const embeddingResponseSchema = z.object({
  data: z.array(
    z.object({
      index: z.number().int().nonnegative(),
      embedding: z.array(z.number()),
    }),
  ),
});

const judgementSchema = z.object({
  keep: z.boolean(),
  importanceScore: z.number().min(0).max(1),
  userRelevanceScore: z.number().min(0).max(1),
  timeSensitivityScore: z.number().min(0).max(1),
  actionValueScore: z.number().min(0).max(1),
  relatedContextIds: z.array(z.string().uuid()).max(8),
  reasons: z.array(z.string().min(1).max(500)).min(1).max(5),
  evidence: z
    .array(
      z.object({
        contextItemId: z.string().uuid(),
        sourceQuote: z.string().min(1).max(500),
        contextQuote: z.string().min(1).max(500),
        explanation: z.string().min(1).max(500),
      }),
    )
    .max(8),
  uncertainty: z.number().min(0).max(1),
});

const chatResponseSchema = z.object({
  choices: z
    .array(
      z.object({
        message: z.object({ content: z.string() }),
      }),
    )
    .min(1),
});

export interface EmbeddingProvider {
  readonly model: string;
  readonly dimensions: number;
  embed(texts: string[]): Promise<number[][]>;
}

export interface RelevanceJudge {
  readonly model: string;
  judge(input: {
    sourceItem: SourceItem;
    candidates: HybridContextCandidate[];
    noveltyScore: number;
    nearestPriorSimilarity: number | null;
    now: Date;
  }): Promise<RelevanceJudgement>;
}

export interface AiGatewayOptions {
  baseUrl: string;
  apiKey: string;
  embeddingModel: string;
  embeddingDimensions: number;
  judgeModel: string;
  timeoutMs: number;
}

export class OpenAiCompatibleGateway
  implements EmbeddingProvider, RelevanceJudge
{
  readonly model: string;
  readonly dimensions: number;
  private readonly judgeModel: string;
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly timeoutMs: number;

  constructor(options: AiGatewayOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.apiKey = options.apiKey;
    this.model = options.embeddingModel;
    this.dimensions = options.embeddingDimensions;
    this.judgeModel = options.judgeModel;
    this.timeoutMs = options.timeoutMs;
  }

  get judgementModel(): string {
    return this.judgeModel;
  }

  private async request(path: string, body: unknown): Promise<unknown> {
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${this.apiKey}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      throw new UpstreamError(
        `AI gateway request failed: ${
          error instanceof Error ? error.message : "network error"
        }`,
      );
    }

    const payload: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const message =
        typeof payload === "object" &&
        payload !== null &&
        "error" in payload &&
        typeof payload.error === "object" &&
        payload.error !== null &&
        "message" in payload.error &&
        typeof payload.error.message === "string"
          ? payload.error.message
          : `HTTP ${response.status}`;
      throw new UpstreamError(`AI gateway rejected request: ${message}`);
    }
    return payload;
  }

  async embed(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    let payload: z.infer<typeof embeddingResponseSchema>;
    try {
      payload = embeddingResponseSchema.parse(
        await this.request("/embeddings", {
          model: this.model,
          input: texts,
          encoding_format: "float",
        }),
      );
    } catch (error) {
      if (error instanceof UpstreamError) throw error;
      throw new UpstreamError("Embedding endpoint returned an invalid response");
    }
    const embeddings = [...payload.data]
      .sort((left, right) => left.index - right.index)
      .map((entry) => entry.embedding);
    if (
      embeddings.length !== texts.length ||
      embeddings.some((embedding) => embedding.length !== this.dimensions)
    ) {
      throw new UpstreamError(
        `Embedding response does not match ${this.dimensions} dimensions`,
      );
    }
    return embeddings;
  }

  async judge(input: {
    sourceItem: SourceItem;
    candidates: HybridContextCandidate[];
    noveltyScore: number;
    nearestPriorSimilarity: number | null;
    now: Date;
  }): Promise<RelevanceJudgement> {
    const candidatePayload = input.candidates.map((candidate) => ({
      id: candidate.contextItemId,
      type: candidate.contextType,
      key: candidate.context.key,
      summary: candidate.summary,
      value: candidate.context.value,
      confidence: candidate.context.confidence,
      retrieval: {
        rrfScore: candidate.score,
        vectorSimilarity: candidate.vectorSimilarity,
        lexicalSimilarity: candidate.lexicalSimilarity,
      },
    }));
    let payload: z.infer<typeof chatResponseSchema>;
    try {
      payload = chatResponseSchema.parse(
        await this.request("/chat/completions", {
        model: this.judgeModel,
        messages: [
          {
            role: "system",
            content:
              "你是 Personal Intelligence Layer 的相关性判定器。只使用输入中的 Source Item 和已确认 Context，不补充外部事实。相关不等于仅共享产品名：必须说明该信息如何影响用户的具体目标、项目、决策或约束。引用必须是输入中的短原文；不确定时提高 uncertainty。只返回符合 JSON Schema 的对象。",
          },
          {
            role: "user",
            content: JSON.stringify({
              evaluatedAt: input.now.toISOString(),
              sourceItem: {
                id: input.sourceItem.id,
                title: input.sourceItem.title,
                content: input.sourceItem.contentText.slice(0, 12_000),
                url: input.sourceItem.sourceUrl,
                publishedAt: input.sourceItem.publishedAt?.toISOString() ?? null,
              },
              contextCandidates: candidatePayload,
              computedNovelty: {
                score: input.noveltyScore,
                nearestPriorSimilarity: input.nearestPriorSimilarity,
                instruction:
                  "Novelty 已由历史向量相似度计算，不要重写该分数。",
              },
              decisionRules: {
                keep:
                  "仅当信息对至少一条 Context 有具体影响，且证据足以支持时为 true。",
                scores: "所有分项使用 0 到 1。",
                relatedContextIds:
                  "只能选择 contextCandidates 中实际被证据支持的 id。",
              },
            }),
          },
        ],
        response_format: {
          type: "json_schema",
          json_schema: {
            name: "pil_relevance_judgement",
            strict: true,
            schema: {
              type: "object",
              additionalProperties: false,
              properties: {
                keep: { type: "boolean" },
                importanceScore: { type: "number", minimum: 0, maximum: 1 },
                userRelevanceScore: {
                  type: "number",
                  minimum: 0,
                  maximum: 1,
                },
                timeSensitivityScore: {
                  type: "number",
                  minimum: 0,
                  maximum: 1,
                },
                actionValueScore: {
                  type: "number",
                  minimum: 0,
                  maximum: 1,
                },
                relatedContextIds: {
                  type: "array",
                  maxItems: 8,
                  items: { type: "string", format: "uuid" },
                },
                reasons: {
                  type: "array",
                  minItems: 1,
                  maxItems: 5,
                  items: { type: "string" },
                },
                evidence: {
                  type: "array",
                  maxItems: 8,
                  items: {
                    type: "object",
                    additionalProperties: false,
                    properties: {
                      contextItemId: { type: "string", format: "uuid" },
                      sourceQuote: { type: "string" },
                      contextQuote: { type: "string" },
                      explanation: { type: "string" },
                    },
                    required: [
                      "contextItemId",
                      "sourceQuote",
                      "contextQuote",
                      "explanation",
                    ],
                  },
                },
                uncertainty: { type: "number", minimum: 0, maximum: 1 },
              },
              required: [
                "keep",
                "importanceScore",
                "userRelevanceScore",
                "timeSensitivityScore",
                "actionValueScore",
                "relatedContextIds",
                "reasons",
                "evidence",
                "uncertainty",
              ],
            },
          },
        },
        }),
      );
    } catch (error) {
      if (error instanceof UpstreamError) throw error;
      throw new UpstreamError("Judge endpoint returned an invalid response");
    }
    let content: unknown;
    try {
      content = JSON.parse(payload.choices[0]?.message.content ?? "");
    } catch {
      throw new UpstreamError("Judge returned invalid JSON");
    }
    try {
      return judgementSchema.parse(content);
    } catch {
      throw new UpstreamError(
        "Judge response does not match the required schema",
      );
    }
  }
}
