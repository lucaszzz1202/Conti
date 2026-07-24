import { createHash } from "node:crypto";
import type {
  ContextItem,
  ContextMatch,
  HybridContextCandidate,
  RelevanceJudgement,
  SourceItem,
  UpsertRelevanceEvaluationInput,
} from "../domain/types.js";
import type { PilRepository } from "../repositories/pil-repository.js";
import type {
  EmbeddingProvider,
  RelevanceJudge,
} from "./ai-gateway.js";

export const RELEVANCE_SCORING_VERSION = "hybrid-rrf-judge-v1";
export const RELEVANCE_PROMPT_VERSION = "relevance-judge-v1";
const MINIMUM_USER_RELEVANCE = 0.45;
const MINIMUM_JUDGE_VECTOR_SIMILARITY = 0.3;
const MINIMUM_JUDGE_LEXICAL_SIMILARITY = 0.04;

function roundScore(value: number): number {
  return Math.round(Math.max(0, Math.min(1, value)) * 10_000) / 10_000;
}

function contentHash(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function contextText(context: ContextItem): string {
  return [
    `type: ${context.contextType}`,
    `key: ${context.key}`,
    `summary: ${context.summary}`,
    `value: ${JSON.stringify(context.value)}`,
  ].join("\n");
}

function sourceText(item: SourceItem): string {
  return [
    `title: ${item.title}`,
    `content: ${item.contentText.slice(0, 12_000)}`,
  ].join("\n");
}

function isEffectiveContext(context: ContextItem, now: Date): boolean {
  return (
    context.status === "active" &&
    ["approved", "provisional"].includes(context.approvalStatus) &&
    context.effectiveFrom <= now &&
    (!context.effectiveTo || context.effectiveTo > now)
  );
}

export interface RelevanceService {
  readonly scoringVersion: string;
  retrieveContexts(
    userId: string,
    query: string,
    contexts: ContextItem[],
    limit: number,
    now?: Date,
  ): Promise<ContextMatch[]>;
  evaluateSourceItem(
    userId: string,
    item: SourceItem,
    contexts: ContextItem[],
    now?: Date,
  ): Promise<UpsertRelevanceEvaluationInput>;
}

export interface HybridRelevanceServiceOptions {
  repository: PilRepository;
  embeddingProvider: EmbeddingProvider;
  judge: RelevanceJudge;
  judgeModel: string;
  candidateLimit?: number;
}

export class HybridRelevanceService implements RelevanceService {
  readonly scoringVersion = RELEVANCE_SCORING_VERSION;
  private readonly repository: PilRepository;
  private readonly embeddingProvider: EmbeddingProvider;
  private readonly judge: RelevanceJudge;
  private readonly judgeModel: string;
  private readonly candidateLimit: number;

  constructor(options: HybridRelevanceServiceOptions) {
    this.repository = options.repository;
    this.embeddingProvider = options.embeddingProvider;
    this.judge = options.judge;
    this.judgeModel = options.judgeModel;
    this.candidateLimit = options.candidateLimit ?? 12;
  }

  private async ensureContextEmbeddings(
    userId: string,
    contexts: ContextItem[],
  ): Promise<void> {
    const records = contexts.map((context) => {
      const text = contextText(context);
      return { context, text, hash: contentHash(text) };
    });
    const states = await this.repository.listContextEmbeddingStates(
      userId,
      records.map((record) => record.context.id),
    );
    const current = new Map(
      states.map((state) => [
        state.id,
        `${state.model}:${state.contentHash}`,
      ]),
    );
    const missing = records.filter(
      (record) =>
        current.get(record.context.id) !==
        `${this.embeddingProvider.model}:${record.hash}`,
    );
    if (missing.length === 0) return;

    const embeddings = await this.embeddingProvider.embed(
      missing.map((record) => record.text),
    );
    await Promise.all(
      missing.map((record, index) =>
        this.repository.saveContextEmbedding(
          userId,
          record.context.id,
          embeddings[index] ?? [],
          this.embeddingProvider.model,
          record.hash,
        ),
      ),
    );
  }

  private async candidates(
    userId: string,
    query: string,
    contexts: ContextItem[],
    limit: number,
    now: Date,
  ): Promise<{
    embedding: number[];
    candidates: HybridContextCandidate[];
  }> {
    const effectiveContexts = contexts.filter((context) =>
      isEffectiveContext(context, now),
    );
    if (effectiveContexts.length === 0) {
      return { embedding: [], candidates: [] };
    }
    await this.ensureContextEmbeddings(userId, effectiveContexts);
    const [embedding] = await this.embeddingProvider.embed([query]);
    if (!embedding) return { embedding: [], candidates: [] };
    return {
      embedding,
      candidates: await this.repository.searchContextCandidates(
        userId,
        query,
        embedding,
        limit,
      ),
    };
  }

  async retrieveContexts(
    userId: string,
    query: string,
    contexts: ContextItem[],
    limit: number,
    now = new Date(),
  ): Promise<ContextMatch[]> {
    const result = await this.candidates(
      userId,
      query,
      contexts,
      limit,
      now,
    );
    return result.candidates.map(
      ({ context: _context, ...candidate }) => candidate,
    );
  }

  async evaluateSourceItem(
    userId: string,
    item: SourceItem,
    contexts: ContextItem[],
    now = new Date(),
  ): Promise<UpsertRelevanceEvaluationInput> {
    const text = sourceText(item);
    const result = await this.candidates(
      userId,
      text,
      contexts,
      this.candidateLimit,
      now,
    );
    if (result.embedding.length === 0 || result.candidates.length === 0) {
      return this.droppedEvaluation(item, result.candidates);
    }

    await this.repository.saveSourceItemEmbedding(
      userId,
      item.id,
      result.embedding,
      this.embeddingProvider.model,
      contentHash(text),
    );
    const shouldJudge = result.candidates.some(
      (candidate) =>
        (candidate.vectorSimilarity ?? 0) *
          (candidate.approvalStatus === "provisional" ? 0.35 : 1) >=
          MINIMUM_JUDGE_VECTOR_SIMILARITY ||
        (candidate.lexicalSimilarity ?? 0) *
          (candidate.approvalStatus === "provisional" ? 0.35 : 1) >=
          MINIMUM_JUDGE_LEXICAL_SIMILARITY,
    );
    if (!shouldJudge) {
      return this.droppedEvaluation(
        item,
        result.candidates,
        "prejudge-low-context-similarity",
      );
    }
    const nearest = await this.repository.findNearestPriorSourceItem(
      userId,
      item,
      result.embedding,
    );
    const noveltyScore = roundScore(
      nearest ? 1 - Math.max(0, nearest.similarity) : 1,
    );
    const rawJudgement = await this.judge.judge({
      sourceItem: item,
      candidates: result.candidates,
      noveltyScore,
      nearestPriorSimilarity: nearest?.similarity ?? null,
      now,
    });
    const judgement = sanitizeJudgement(
      rawJudgement,
      result.candidates,
      item,
    );
    const score = finalScore(judgement, noveltyScore);

    return {
      sourceItemId: item.id,
      score,
      importanceScore: judgement.importanceScore,
      userRelevanceScore: judgement.userRelevanceScore,
      timeSensitivityScore: judgement.timeSensitivityScore,
      actionValueScore: judgement.actionValueScore,
      noveltyScore,
      relatedContextIds: judgement.relatedContextIds,
      reasons: judgement.reasons,
      scoringVersion: this.scoringVersion,
      judgeModel: this.judgeModel,
      promptVersion: RELEVANCE_PROMPT_VERSION,
      sourceContentHash: item.contentHash,
      judgement,
      retrieval: {
        embeddingModel: this.embeddingProvider.model,
        embeddingDimensions: this.embeddingProvider.dimensions,
        fusion: "rrf-k60",
        candidates: result.candidates.map((candidate) => ({
          contextItemId: candidate.contextItemId,
          rrfScore: roundScore(candidate.score),
          vectorSimilarity:
            candidate.vectorSimilarity === null
              ? null
              : roundScore(candidate.vectorSimilarity),
          lexicalSimilarity:
            candidate.lexicalSimilarity === null
              ? null
              : roundScore(candidate.lexicalSimilarity),
        })),
        novelty: {
          nearestPriorSourceItemId: nearest?.sourceItemId ?? null,
          nearestPriorSimilarity:
            nearest === null ? null : roundScore(nearest.similarity),
        },
      },
    };
  }

  private droppedEvaluation(
    item: SourceItem,
    candidates: HybridContextCandidate[],
    status = "not-computed-no-context-candidate",
  ): UpsertRelevanceEvaluationInput {
    const judgement: RelevanceJudgement = {
      keep: false,
      importanceScore: 0,
      userRelevanceScore: 0,
      timeSensitivityScore: 0,
      actionValueScore: 0,
      relatedContextIds: [],
      reasons: ["没有召回到可由当前已确认 Context 支持的候选关系"],
      evidence: [],
      uncertainty: 0,
    };
    return {
      sourceItemId: item.id,
      score: 0,
      importanceScore: 0,
      userRelevanceScore: 0,
      timeSensitivityScore: 0,
      actionValueScore: 0,
      noveltyScore: 1,
      relatedContextIds: [],
      reasons: judgement.reasons,
      scoringVersion: this.scoringVersion,
      judgeModel: this.judgeModel,
      promptVersion: RELEVANCE_PROMPT_VERSION,
      sourceContentHash: item.contentHash,
      judgement,
      retrieval: {
        embeddingModel: this.embeddingProvider.model,
        embeddingDimensions: this.embeddingProvider.dimensions,
        fusion: "rrf-k60",
        candidates: candidates.map((candidate) => ({
          contextItemId: candidate.contextItemId,
          rrfScore: roundScore(candidate.score),
        })),
        novelty: { status },
      },
    };
  }
}

export function sanitizeJudgement(
  judgement: RelevanceJudgement,
  candidates: HybridContextCandidate[],
  sourceItem: SourceItem,
): RelevanceJudgement {
  const allowedIds = new Set(
    candidates.map((candidate) => candidate.contextItemId),
  );
  const requestedContextIds = [
    ...new Set(
      judgement.relatedContextIds.filter((contextId) =>
        allowedIds.has(contextId),
      ),
    ),
  ];
  const contextsById = new Map(
    candidates.map((candidate) => [
      candidate.contextItemId,
      contextText(candidate.context),
    ]),
  );
  const normalizeQuote = (value: string): string =>
    value.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
  const sourceDocument = normalizeQuote(
    `${sourceItem.title}\n${sourceItem.contentText}`,
  );
  const evidence = judgement.evidence.filter((entry) => {
    const contextDocument = contextsById.get(entry.contextItemId);
    return (
      contextDocument !== undefined &&
      requestedContextIds.includes(entry.contextItemId) &&
      sourceDocument.includes(normalizeQuote(entry.sourceQuote)) &&
      normalizeQuote(contextDocument).includes(
        normalizeQuote(entry.contextQuote),
      )
    );
  });
  const evidenceContextIds = new Set(
    evidence.map((entry) => entry.contextItemId),
  );
  const relatedContextIds = requestedContextIds.filter((contextId) =>
    evidenceContextIds.has(contextId),
  );
  const keep =
    judgement.keep && relatedContextIds.length > 0 && evidence.length > 0;
  return {
    ...judgement,
    keep,
    relatedContextIds,
    evidence,
    uncertainty: roundScore(judgement.uncertainty),
  };
}

export function finalScore(
  judgement: RelevanceJudgement,
  noveltyScore: number,
): number {
  if (
    !judgement.keep ||
    judgement.userRelevanceScore < MINIMUM_USER_RELEVANCE ||
    judgement.relatedContextIds.length === 0 ||
    judgement.evidence.length === 0
  ) {
    return 0;
  }
  const weighted =
    judgement.importanceScore * 0.1 +
    judgement.userRelevanceScore * 0.65 +
    judgement.timeSensitivityScore * 0.1 +
    judgement.actionValueScore * 0.1 +
    noveltyScore * 0.05;
  return roundScore(weighted * (1 - judgement.uncertainty * 0.25));
}
