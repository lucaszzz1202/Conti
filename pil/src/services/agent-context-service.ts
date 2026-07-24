import { createHash } from "node:crypto";
import { NotFoundError } from "../domain/errors.js";
import type {
  AgentContextResolution,
  BriefItem,
  ContextMatch,
  ResolveAgentContextInput,
  ResolvedAgentContextItem,
  User,
} from "../domain/types.js";
import type { PilRepository } from "../repositories/pil-repository.js";
import type { BriefService } from "./brief-service.js";
import type { RelevanceService } from "./relevance-engine.js";

const RESOLUTION_VERSION = "agent-context-resolution-v1";

export interface AgentContextServiceOptions {
  repository: PilRepository;
  relevanceService: RelevanceService;
  briefService: BriefService;
  minimumVectorSimilarity?: number;
  minimumLexicalSimilarity?: number;
}

function round(value: number): number {
  return Math.round(Math.max(0, Math.min(1, value)) * 10_000) / 10_000;
}

function matchConfidence(match: ContextMatch): number {
  const confidence = Math.max(
    match.vectorSimilarity ?? 0,
    match.lexicalSimilarity ?? 0,
  );
  return round(
    confidence * (match.approvalStatus === "provisional" ? 0.35 : 1),
  );
}

function estimateTokens(item: BriefItem): number {
  const text = [
    item.whatHappened,
    item.whyItMatters,
    item.suggestedAction,
    item.citations[0]?.sourceTitle ?? "",
  ].join("\n");
  const asciiCharacters = text.replace(/[^\x00-\x7F]/g, "").length;
  const nonAsciiCharacters = text.length - asciiCharacters;
  return Math.ceil(asciiCharacters / 4 + nonAsciiCharacters);
}

function resolutionId(
  userId: string,
  input: ResolveAgentContextInput,
): string {
  return createHash("sha256")
    .update(
      [
        RESOLUTION_VERSION,
        userId,
        input.runtime,
        input.sessionId,
        input.taskId,
        input.taskText,
        input.tokenBudget,
        input.maxItems,
      ].join("\u001f"),
    )
    .digest("hex");
}

export class AgentContextService {
  private readonly minimumVectorSimilarity: number;
  private readonly minimumLexicalSimilarity: number;

  constructor(private readonly options: AgentContextServiceOptions) {
    this.minimumVectorSimilarity =
      options.minimumVectorSimilarity ?? 0.5;
    this.minimumLexicalSimilarity =
      options.minimumLexicalSimilarity ?? 0.08;
  }

  async resolve(
    user: User,
    input: ResolveAgentContextInput,
    now = new Date(),
  ): Promise<AgentContextResolution> {
    const contexts = await this.options.repository.listContextItems(
      user.id,
      {
        status: "active",
      },
    );
    const matches = await this.options.relevanceService.retrieveContexts(
      user.id,
      input.taskText,
      contexts,
      Math.min(10, Math.max(input.maxItems * 3, 5)),
      now,
    );
    const eligibleMatches = matches.filter(
      (match) =>
        (match.vectorSimilarity ?? 0) >= this.minimumVectorSimilarity ||
        (match.lexicalSimilarity ?? 0) >= this.minimumLexicalSimilarity,
    );
    const confidenceByContextId = new Map(
      eligibleMatches.map((match) => [
        match.contextItemId,
        matchConfidence(match),
      ]),
    );

    let brief;
    try {
      brief = await this.options.briefService.getToday(user);
    } catch (error) {
      if (!(error instanceof NotFoundError)) throw error;
      brief = null;
    }

    const ranked = (brief?.items ?? [])
      .flatMap((item) => {
        const relevance = Math.max(
          ...item.relatedContextIds.map(
            (contextId) => confidenceByContextId.get(contextId) ?? 0,
          ),
          0,
        );
        if (relevance === 0) return [];
        return [{ item, relevance }];
      })
      .sort(
        (left, right) =>
          right.relevance - left.relevance ||
          left.item.rank - right.item.rank,
      );

    let remainingTokens = input.tokenBudget;
    const items: ResolvedAgentContextItem[] = [];
    for (const candidate of ranked) {
      if (items.length >= input.maxItems) break;
      const tokens = estimateTokens(candidate.item);
      if (tokens > remainingTokens) continue;
      remainingTokens -= tokens;
      const citation = candidate.item.citations[0];
      if (!citation) continue;
      items.push({
        traceId: candidate.item.traceId,
        briefItemId: candidate.item.id,
        whatHappened: candidate.item.whatHappened,
        whyItMatters: candidate.item.whyItMatters,
        suggestedAction: candidate.item.suggestedAction,
        impactType: candidate.item.impactType,
        sourceUrl: citation.sourceUrl,
        sourceTitle: citation.sourceTitle,
        relatedContextIds: candidate.item.relatedContextIds,
        relevance: candidate.relevance,
      });
    }

    return {
      resolutionId: resolutionId(user.id, input),
      runtime: input.runtime,
      sessionId: input.sessionId,
      taskId: input.taskId,
      generatedAt: now,
      expiresAt: new Date(now.getTime() + 30 * 60_000),
      items,
    };
  }
}
