import { ValidationError } from "../domain/errors.js";
import type {
  Actor,
  AgentHookEventInput,
  DerivedFeedbackSignalInput,
  ExplicitFeedbackSignal,
  FeedbackDimension,
  FeedbackSignalType,
  HookTraceContext,
  RecordAgentEventResult,
} from "../domain/types.js";
import type { PilRepository } from "../repositories/pil-repository.js";

export const HOOK_DERIVATION_VERSION = "agent-hook-rules-v1";
export const RANKING_ADJUSTMENT_VERSION = "bounded-context-source-v1";

interface SignalRule {
  signalType: FeedbackSignalType;
  dimension: FeedbackDimension;
  status: "applied" | "candidate" | "recorded";
  delta: number | null;
  expiresInDays: number;
}

const EXPLICIT_RULES: Record<ExplicitFeedbackSignal, SignalRule> = {
  useful: {
    signalType: "useful",
    dimension: "relevance",
    status: "applied",
    delta: 0.08,
    expiresInDays: 30,
  },
  irrelevant: {
    signalType: "irrelevant",
    dimension: "relevance",
    status: "applied",
    delta: -0.12,
    expiresInDays: 30,
  },
  already_known: {
    signalType: "already_known",
    dimension: "novelty",
    status: "applied",
    delta: -0.1,
    expiresInDays: 30,
  },
  duplicate: {
    signalType: "duplicate",
    dimension: "deduplication",
    status: "applied",
    delta: -0.12,
    expiresInDays: 30,
  },
  correction: {
    signalType: "correction",
    dimension: "context",
    status: "candidate",
    delta: null,
    expiresInDays: 0,
  },
  mute_requested: {
    signalType: "mute_requested",
    dimension: "filter",
    status: "candidate",
    delta: null,
    expiresInDays: 0,
  },
};

function round(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

function actionRule(
  input: AgentHookEventInput,
): SignalRule | null {
  if (
    !["after_tool_call", "on_task_completed"].includes(input.hookType) ||
    input.relation !== "suggested_action"
  ) {
    return null;
  }
  if (input.outcome === "success") {
    return {
      signalType: "action_completed",
      dimension: "action_value",
      status: "applied",
      delta: 0.12,
      expiresInDays: 30,
    };
  }
  if (["failed", "cancelled"].includes(input.outcome ?? "")) {
    return {
      signalType: "action_failed",
      dimension: "action_value",
      status: "recorded",
      delta: null,
      expiresInDays: 0,
    };
  }
  return null;
}

function deriveForTrace(
  input: AgentHookEventInput,
  traceContext: HookTraceContext,
): DerivedFeedbackSignalInput[] {
  const rule = input.explicitSignal
    ? EXPLICIT_RULES[input.explicitSignal]
    : actionRule(input);
  if (!rule) return [];

  const explicitness = input.explicitSignal ? "explicit" : "observed";
  const confidence = round(input.confidence);
  const adjustments: DerivedFeedbackSignalInput["adjustments"] = [];
  if (rule.delta !== null) {
    const contextTargets =
      traceContext.briefItem.relatedContextIds.length > 0
        ? traceContext.briefItem.relatedContextIds
        : [null];
    const expiresAt = new Date(
      input.observedAt.getTime() +
        rule.expiresInDays * 24 * 3_600_000,
    );
    for (const contextItemId of contextTargets) {
      adjustments.push({
        contextItemId,
        sourceConnectionId: traceContext.sourceItem.connectionId,
        dimension: rule.dimension,
        delta: round(rule.delta * confidence),
        adjustmentVersion: RANKING_ADJUSTMENT_VERSION,
        expiresAt,
      });
    }
  }
  return [
    {
      briefItemId: traceContext.briefItem.id,
      signalType: rule.signalType,
      dimension: rule.dimension,
      explicitness,
      confidence,
      applicationStatus: rule.status,
      evidence: {
        traceId: traceContext.briefItem.traceId,
        hookType: input.hookType,
        taskId: input.taskId,
        outcome: input.outcome,
        evidenceQuote: input.evidenceQuote,
      },
      derivationVersion: HOOK_DERIVATION_VERSION,
      adjustments,
    },
  ];
}

export class AgentHookService {
  constructor(private readonly repository: PilRepository) {}

  async recordBatch(
    userId: string,
    inputs: AgentHookEventInput[],
    actor: Actor,
  ): Promise<RecordAgentEventResult[]> {
    const normalizedInputs = inputs.map((input) => ({
      ...input,
      traceIds: [...new Set(input.traceIds)],
    }));
    const allTraceIds = [
      ...new Set(normalizedInputs.flatMap((input) => input.traceIds)),
    ];
    const allTraceContexts = await this.repository.getHookTraceContexts(
      userId,
      allTraceIds,
    );
    if (allTraceContexts.length !== allTraceIds.length) {
      throw new ValidationError(
        "One or more traceIds are unknown for this user",
      );
    }
    const traceContextsById = new Map(
      allTraceContexts.map((traceContext) => [
        traceContext.briefItem.traceId,
        traceContext,
      ]),
    );

    const results: RecordAgentEventResult[] = [];
    for (const input of normalizedInputs) {
      const traceContexts = input.traceIds.map(
        (traceId) => traceContextsById.get(traceId)!,
      );
      const derivedSignals = traceContexts.flatMap((traceContext) =>
        deriveForTrace(input, traceContext),
      );
      results.push(
        await this.repository.recordAgentEvent(
          userId,
          input,
          derivedSignals,
          actor,
        ),
      );
    }
    return results;
  }
}
