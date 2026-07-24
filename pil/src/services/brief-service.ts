import { randomUUID } from "node:crypto";
import {
  ConflictError,
  NotFoundError,
  UpstreamError,
} from "../domain/errors.js";
import type {
  Actor,
  Brief,
  BriefCandidate,
  CompleteBriefInput,
  User,
} from "../domain/types.js";
import type { PilRepository } from "../repositories/pil-repository.js";
import type { BriefWriter } from "./ai-gateway.js";
import { RELEVANCE_SCORING_VERSION } from "./relevance-engine.js";

export const BRIEF_GENERATION_VERSION = "daily-brief-v1";
export const BRIEF_PROMPT_VERSION = "daily-brief-editor-v1";

export interface GenerateBriefOptions {
  briefDate?: string;
  minimumScore?: number;
  candidateLimit?: number;
  itemLimit?: number;
}

export interface BriefService {
  generate(
    user: User,
    options: GenerateBriefOptions,
    actor: Actor,
  ): Promise<{ brief: Brief; created: boolean; candidateCount: number }>;
  getByDate(userId: string, briefDate: string): Promise<Brief>;
  getToday(user: User): Promise<Brief>;
}

export interface DailyBriefServiceOptions {
  repository: PilRepository;
  writer: BriefWriter;
  generationModel: string;
  lookbackHours?: number;
}

function todayInTimezone(timezone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const values = Object.fromEntries(
    parts.map((part) => [part.type, part.value]),
  );
  return `${values.year}-${values.month}-${values.day}`;
}

function evaluationUncertainty(candidate: BriefCandidate): number {
  return "uncertainty" in candidate.evaluation.judgement
    ? candidate.evaluation.judgement.uncertainty
    : 1;
}

export class DailyBriefService implements BriefService {
  private readonly repository: PilRepository;
  private readonly writer: BriefWriter;
  private readonly generationModel: string;
  private readonly lookbackHours: number;

  constructor(options: DailyBriefServiceOptions) {
    this.repository = options.repository;
    this.writer = options.writer;
    this.generationModel = options.generationModel;
    this.lookbackHours = options.lookbackHours ?? 72;
  }

  async generate(
    user: User,
    options: GenerateBriefOptions,
    actor: Actor,
  ): Promise<{ brief: Brief; created: boolean; candidateCount: number }> {
    const briefDate = options.briefDate ?? todayInTimezone(user.timezone);
    const started = await this.repository.beginBriefGeneration(
      user.id,
      {
        briefDate,
        generationVersion: BRIEF_GENERATION_VERSION,
        generationModel: this.generationModel,
        promptVersion: BRIEF_PROMPT_VERSION,
      },
      actor,
    );
    if (!started.created) {
      if (["ready", "delivered"].includes(started.brief.status)) {
        return {
          brief:
            (await this.repository.getBriefByDate(user.id, briefDate)) ??
            started.brief,
          created: false,
          candidateCount: started.brief.inputEvaluationIds.length,
        };
      }
      throw new ConflictError("Brief generation is already in progress");
    }

    try {
      const minimumScore = options.minimumScore ?? 0.45;
      const candidateLimit = options.candidateLimit ?? 12;
      const itemLimit = options.itemLimit ?? 5;
      const candidates = await this.repository.listBriefCandidates(
        user.id,
        briefDate,
        user.timezone,
        this.lookbackHours,
        RELEVANCE_SCORING_VERSION,
        minimumScore,
        candidateLimit,
      );
      if (candidates.length === 0) {
        const brief = await this.repository.completeBrief(
          user.id,
          started.brief.id,
          {
            summary: "今天没有足够相关且证据完整的新情报。",
            inputEvaluationIds: [],
            generation: {
              candidateCount: 0,
              selection: "empty",
              lookbackHours: this.lookbackHours,
            },
            items: [],
          },
          actor,
        );
        return { brief, created: true, candidateCount: 0 };
      }

      const draft = await this.writer.generateBrief({
        briefDate,
        locale: user.locale,
        timezone: user.timezone,
        candidates,
        itemLimit: Math.min(itemLimit, candidates.length, 5),
      });
      const candidateByEvaluationId = new Map(
        candidates.map((candidate) => [
          candidate.evaluation.id,
          candidate,
        ]),
      );
      const seenEvaluationIds = new Set<string>();
      const selected = draft.items.flatMap((item) => {
        const candidate = candidateByEvaluationId.get(
          item.relevanceEvaluationId,
        );
        if (
          !candidate ||
          seenEvaluationIds.has(item.relevanceEvaluationId)
        ) {
          return [];
        }
        seenEvaluationIds.add(item.relevanceEvaluationId);
        return [{ item, candidate }];
      });
      if (selected.length === 0) {
        throw new UpstreamError(
          "Brief generator did not select a valid candidate",
        );
      }

      const completion: CompleteBriefInput = {
        summary: draft.summary,
        inputEvaluationIds: candidates.map(
          (candidate) => candidate.evaluation.id,
        ),
        generation: {
          candidateCount: candidates.length,
          selectedEvaluationIds: selected.map(
            ({ item }) => item.relevanceEvaluationId,
          ),
          lookbackHours: this.lookbackHours,
          minimumScore,
        },
        items: selected.map(({ item, candidate }, index) => ({
          traceId: randomUUID(),
          sourceItemId: candidate.sourceItem.id,
          relevanceEvaluationId: candidate.evaluation.id,
          rank: index + 1,
          whatHappened: item.whatHappened,
          whyItMatters: item.whyItMatters,
          impactType: item.impactType,
          suggestedAction: item.suggestedAction,
          relatedContextIds: candidate.evaluation.relatedContextIds,
          citations: [
            {
              sourceUrl: candidate.sourceItem.sourceUrl,
              sourceTitle: candidate.sourceItem.title,
              publishedAt:
                candidate.sourceItem.publishedAt?.toISOString() ?? null,
              sourceItemId: candidate.sourceItem.id,
            },
          ],
          uncertainty: Math.max(
            item.uncertainty,
            evaluationUncertainty(candidate),
          ),
        })),
      };
      const brief = await this.repository.completeBrief(
        user.id,
        started.brief.id,
        completion,
        actor,
      );
      return {
        brief,
        created: true,
        candidateCount: candidates.length,
      };
    } catch (error) {
      await this.repository.failBrief(
        user.id,
        started.brief.id,
        error instanceof Error ? error.message : "Brief generation failed",
      );
      throw error;
    }
  }

  async getByDate(userId: string, briefDate: string): Promise<Brief> {
    const brief = await this.repository.getBriefByDate(userId, briefDate);
    if (!brief) throw new NotFoundError("Brief not found");
    return brief;
  }

  async getToday(user: User): Promise<Brief> {
    return this.getByDate(user.id, todayInTimezone(user.timezone));
  }
}
