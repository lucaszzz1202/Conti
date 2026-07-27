import { createHash } from "node:crypto";
import {
  NotFoundError,
  ValidationError,
} from "../domain/errors.js";
import type {
  ActivityRuntime,
  ContextUsageOutcome,
  ContextUsageOutcomeResult,
  TaskContextSearchResult,
  User,
} from "../domain/types.js";
import type { PilRepository } from "../repositories/pil-repository.js";
import type { ContextUsageStore } from "../repositories/context-usage-store.js";
import type { RelevanceService } from "./relevance-engine.js";

const EXPOSURE_VERSION = "mcp-context-exposure-v1";

export interface TaskContextServiceOptions {
  repository: PilRepository;
  relevanceService: RelevanceService;
  usageStore: ContextUsageStore;
  minimumVectorSimilarity?: number;
  minimumLexicalSimilarity?: number;
}

export interface SearchTaskContextInput {
  runtime: ActivityRuntime;
  query: string;
  projectRef: string | null;
  maxItems: number;
}

export interface RecordTaskContextOutcomeInput {
  runtime: ActivityRuntime;
  usageTraceId: string;
  contextItemIds: string[];
  outcome: ContextUsageOutcome;
  confidence: number;
  idempotencyKey: string;
  reportedAt: Date;
}

function round(value: number): number {
  return Math.round(Math.max(0, Math.min(1, value)) * 10_000) / 10_000;
}

function relevance(
  vectorSimilarity: number | null,
  lexicalSimilarity: number | null,
  provisional: boolean,
): number {
  const raw = Math.max(vectorSimilarity ?? 0, lexicalSimilarity ?? 0);
  return round(raw * (provisional ? 0.35 : 1));
}

export class TaskContextService {
  private readonly minimumVectorSimilarity: number;
  private readonly minimumLexicalSimilarity: number;

  constructor(private readonly options: TaskContextServiceOptions) {
    this.minimumVectorSimilarity =
      options.minimumVectorSimilarity ?? 0.5;
    this.minimumLexicalSimilarity =
      options.minimumLexicalSimilarity ?? 0.08;
  }

  async search(
    user: User,
    input: SearchTaskContextInput,
    now = new Date(),
  ): Promise<TaskContextSearchResult> {
    const contexts = await this.options.repository.listContextItems(
      user.id,
      { status: "active" },
    );
    const contextById = new Map(
      contexts.map((context) => [context.id, context]),
    );
    const matches = await this.options.relevanceService.retrieveContexts(
      user.id,
      input.query,
      contexts,
      Math.min(15, Math.max(input.maxItems * 3, 5)),
      now,
    );
    const cards = matches
      .filter(
        (match) =>
          ((match.vectorSimilarity ?? 0) >=
            this.minimumVectorSimilarity ||
            (match.lexicalSimilarity ?? 0) >=
              this.minimumLexicalSimilarity) &&
          ["approved", "provisional"].includes(match.approvalStatus),
      )
      .flatMap((match) => {
        const context = contextById.get(match.contextItemId);
        if (
          !context ||
          !["approved", "provisional"].includes(
            context.approvalStatus,
          )
        ) {
          return [];
        }
        return [
          {
            contextItemId: context.id,
            contextType: context.contextType,
            summary: context.summary,
            approvalStatus: context.approvalStatus as
              | "approved"
              | "provisional",
            confidence: round(context.confidence),
            relevance: relevance(
              match.vectorSimilarity,
              match.lexicalSimilarity,
              context.approvalStatus === "provisional",
            ),
            effectiveTo: context.effectiveTo,
          },
        ];
      })
      .sort(
        (left, right) =>
          right.relevance - left.relevance ||
          right.confidence - left.confidence,
      )
      .slice(0, input.maxItems);

    const exposure = await this.options.usageStore.recordExposure(
      user.id,
      {
        runtime: input.runtime,
        queryHash: createHash("sha256")
          .update(input.query.trim())
          .digest("hex"),
        projectRef: input.projectRef,
        contextItemIds: cards.map((card) => card.contextItemId),
        exposureVersion: EXPOSURE_VERSION,
      },
    );
    return {
      usageTraceId: exposure.id,
      generatedAt: now,
      contexts: cards,
    };
  }

  async recordOutcome(
    user: User,
    input: RecordTaskContextOutcomeInput,
  ): Promise<ContextUsageOutcomeResult> {
    if (input.confidence < 0 || input.confidence > 0.7) {
      throw new ValidationError(
        "Agent-reported confidence must be between 0 and 0.7",
      );
    }
    const contextItemIds = [...new Set(input.contextItemIds)];
    if (
      contextItemIds.length === 0 ||
      contextItemIds.length !== input.contextItemIds.length
    ) {
      throw new ValidationError(
        "contextItemIds must be a non-empty unique list",
      );
    }
    const exposure = await this.options.usageStore.getExposure(
      user.id,
      input.usageTraceId,
    );
    if (!exposure) throw new NotFoundError("Context exposure not found");
    if (exposure.runtime !== input.runtime) {
      throw new ValidationError(
        "Outcome runtime must match the exposure runtime",
      );
    }
    const exposedIds = new Set(exposure.contextItemIds);
    if (contextItemIds.some((contextId) => !exposedIds.has(contextId))) {
      throw new ValidationError(
        "Outcome can only reference contexts from this exposure",
      );
    }
    const result = await this.options.usageStore.recordOutcome(
      user.id,
      {
        exposureId: exposure.id,
        runtime: input.runtime,
        contextItemIds,
        outcome: input.outcome,
        confidence: input.confidence,
        idempotencyKey: input.idempotencyKey,
        reportedAt: input.reportedAt,
      },
    );
    return {
      usageTraceId: exposure.id,
      ...result,
    };
  }
}
