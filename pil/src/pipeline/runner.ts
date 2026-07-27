import type { RelevanceEvaluation } from "../domain/types.js";
import { RELEVANCE_SCORING_VERSION } from "../services/relevance-engine.js";
import type { PipelineApi } from "./http-client.js";
import type {
  PipelineRunStatus,
  PipelineRunStore,
  PipelineStats,
} from "./run-store.js";
import type { EmailReplyFeedbackResult } from "../services/email-reply-feedback-service.js";

export interface PipelineFeedbackPoller {
  pollUser(userId: string): Promise<EmailReplyFeedbackResult>;
}

export interface PipelineRunnerOptions {
  store: PipelineRunStore;
  api: PipelineApi;
  maxItemsPerRun: number;
  maxEvaluationsPer24Hours: number;
  briefLocalTime: string;
  activityConsolidationLocalTime?: string;
  feedbackPoller?: PipelineFeedbackPoller;
  now?: () => Date;
}

function localDateTime(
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

function judgeWasInvoked(evaluation: RelevanceEvaluation): boolean {
  const novelty = evaluation.retrieval.novelty;
  return !(
    novelty &&
    typeof novelty === "object" &&
    "status" in novelty
  );
}

function initialStats(limit: number): PipelineStats {
  return {
    feedsChecked: 0,
    feedFailures: 0,
    created: 0,
    updated: 0,
    unchanged: 0,
    evaluated: 0,
    embeddingCalls: 0,
    judgeCalls: 0,
    budgetUsedBeforeRun: 0,
    budgetLimit: limit,
    briefCreated: false,
    deliveriesSent: 0,
    deliveryFailures: 0,
    feedbackMessagesScanned: 0,
    feedbackRepliesMatched: 0,
    feedbackRecorded: 0,
    feedbackDuplicates: 0,
    feedbackSkipped: 0,
    feedbackFailures: 0,
    activityConsolidationCreated: false,
    activityObservationsEmbedded: 0,
    activityCandidatesActivated: 0,
    activityProvisionalContextsCreated: 0,
    activityContextVersionsRefreshed: 0,
    activityCandidatesExpired: 0,
    activityProvisionalContextsExpired: 0,
    activityFeedbackEvidenceApplied: 0,
    activityConsolidationFailures: 0,
  };
}

export class PipelineRunner {
  private readonly now: () => Date;

  constructor(private readonly options: PipelineRunnerOptions) {
    this.now = options.now ?? (() => new Date());
  }

  async runUser(userId: string): Promise<{
    status: Exclude<PipelineRunStatus, "running">;
    stats: PipelineStats;
  }> {
    const lock = await this.options.store.tryLock(userId);
    if (!lock) {
      await this.options.store.recordLockSkipped(userId);
      return {
        status: "lock_skipped",
        stats: initialStats(this.options.maxEvaluationsPer24Hours),
      };
    }

    const stats = initialStats(this.options.maxEvaluationsPer24Hours);
    let runId: string | null = null;
    let status: Exclude<PipelineRunStatus, "running"> = "completed";
    let errorMessage: string | undefined;
    try {
      runId = await this.options.store.start(userId);
      const user = await this.options.api.getUser(userId);
      if (this.options.feedbackPoller) {
        try {
          const feedback =
            await this.options.feedbackPoller.pollUser(userId);
          stats.feedbackMessagesScanned = feedback.messagesScanned;
          stats.feedbackRepliesMatched = feedback.repliesMatched;
          stats.feedbackRecorded = feedback.feedbackRecorded;
          stats.feedbackDuplicates = feedback.duplicates;
          stats.feedbackSkipped =
            feedback.skippedUnauthorized +
            feedback.skippedUnmatched +
            feedback.skippedUnrecognized +
            feedback.skippedAmbiguous;
        } catch {
          stats.feedbackFailures += 1;
        }
      }
      const connections = await this.options.api.listConnections(userId);
      for (const connection of connections) {
        if (connection.status === "revoked") continue;
        stats.feedsChecked += 1;
        try {
          const sync = await this.options.api.sync(userId, connection.id);
          stats.created += sync.created;
          stats.updated += sync.updated;
          stats.unchanged += sync.unchanged;
        } catch {
          stats.feedFailures += 1;
        }
      }

      const now = this.now();
      stats.budgetUsedBeforeRun =
        await this.options.store.countEvaluationAttemptsSince(
          userId,
          new Date(now.getTime() - 24 * 60 * 60_000),
        );
      const remainingBudget = Math.max(
        0,
        this.options.maxEvaluationsPer24Hours -
          stats.budgetUsedBeforeRun,
      );
      const evaluationLimit = Math.min(
        this.options.maxItemsPerRun,
        remainingBudget,
      );
      if (evaluationLimit > 0) {
        const pending =
          await this.options.store.listPendingSourceItemIds(
            userId,
            RELEVANCE_SCORING_VERSION,
            evaluationLimit,
          );
        if (pending.length > 0) {
          const evaluated = await this.options.api.evaluate(userId, pending);
          stats.evaluated = evaluated.evaluated;
          stats.embeddingCalls = evaluated.evaluated;
          stats.judgeCalls = evaluated.evaluations.filter(
            judgeWasInvoked,
          ).length;
        }
      } else {
        const pending =
          await this.options.store.listPendingSourceItemIds(
            userId,
            RELEVANCE_SCORING_VERSION,
            1,
          );
        if (pending.length > 0) status = "budget_exhausted";
      }

      const local = localDateTime(now, user.timezone);
      if (
        this.options.api.consolidateActivity &&
        local.time >=
          (this.options.activityConsolidationLocalTime ?? "02:00")
      ) {
        try {
          const consolidation =
            await this.options.api.consolidateActivity(
              userId,
              local.date,
            );
          stats.activityConsolidationCreated = consolidation.created;
          stats.activityObservationsEmbedded = consolidation.embedded;
          stats.activityCandidatesActivated =
            consolidation.candidatesActivated;
          stats.activityProvisionalContextsCreated =
            consolidation.provisionalContextsCreated;
          stats.activityContextVersionsRefreshed =
            consolidation.contextVersionsRefreshed;
          stats.activityCandidatesExpired =
            consolidation.candidatesExpired;
          stats.activityProvisionalContextsExpired =
            consolidation.provisionalContextsExpired;
          stats.activityFeedbackEvidenceApplied =
            consolidation.feedbackEvidenceApplied;
        } catch {
          stats.activityConsolidationFailures += 1;
        }
      }
      if (local.time >= this.options.briefLocalTime) {
        const brief = await this.options.api.generateBrief(userId);
        stats.briefCreated = brief.created;
        const delivery = await this.options.api.deliverBrief(
          userId,
          brief.brief.briefDate,
        );
        stats.deliveriesSent = delivery.sent.length;
        stats.deliveryFailures = delivery.failed.length;
      }

      if (
        status !== "budget_exhausted" &&
        (stats.feedFailures > 0 ||
          stats.deliveryFailures > 0 ||
          stats.feedbackFailures > 0 ||
          stats.activityConsolidationFailures > 0)
      ) {
        status = "partial";
      }
    } catch (error) {
      status = "failed";
      errorMessage =
        error instanceof Error ? error.message : "Pipeline run failed";
    } finally {
      try {
        if (runId) {
          await this.options.store.finish(
            runId,
            status,
            stats,
            errorMessage,
          );
        }
      } finally {
        await this.options.store.unlock(lock, userId);
      }
    }
    return { status, stats };
  }
}
