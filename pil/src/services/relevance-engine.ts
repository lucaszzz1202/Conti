import type {
  ContextItem,
  ContextMatch,
  ContextType,
  SourceItem,
  UpsertRelevanceEvaluationInput,
} from "../domain/types.js";

export const RELEVANCE_SCORING_VERSION = "heuristic-v1";
const MINIMUM_USER_RELEVANCE = 0.15;

const ENGLISH_STOP_WORDS = new Set([
  "about",
  "after",
  "also",
  "and",
  "are",
  "been",
  "being",
  "current",
  "for",
  "from",
  "have",
  "into",
  "name",
  "new",
  "now",
  "status",
  "that",
  "the",
  "their",
  "this",
  "through",
  "user",
  "using",
  "with",
]);

const CHINESE_STOP_WORDS = new Set([
  "一个",
  "使用",
  "当前",
  "正在",
  "用户",
  "相关",
  "进行",
  "项目",
]);

const CONTEXT_TYPE_WEIGHTS: Record<ContextType, number> = {
  identity: 0.55,
  goal: 1,
  project: 1,
  interest: 0.78,
  preference: 0.72,
  constraint: 0.9,
  decision: 0.85,
  state: 0.82,
};

const IMPORTANCE_TERMS = new Set([
  "breaking",
  "critical",
  "deprecat",
  "launch",
  "major",
  "release",
  "security",
  "重大",
  "发布",
  "弃用",
  "漏洞",
  "安全",
]);

const ACTION_TERMS = new Set([
  "action",
  "available",
  "beta",
  "deadline",
  "migrat",
  "preview",
  "security",
  "test",
  "try",
  "upgrade",
  "可用",
  "升级",
  "尝试",
  "测试",
  "迁移",
]);

function roundScore(value: number): number {
  return Math.round(Math.max(0, Math.min(1, value)) * 10_000) / 10_000;
}

function tokenize(value: string): Set<string> {
  const normalized = value.normalize("NFKC").toLowerCase();
  const tokens = new Set<string>();
  const latinTokens = normalized.match(/[a-z0-9][a-z0-9.+#_-]*/g) ?? [];
  for (const rawToken of latinTokens) {
    const token = rawToken.replace(/^[-_.]+|[-_.]+$/g, "");
    if (token.length >= 2 && !ENGLISH_STOP_WORDS.has(token)) {
      tokens.add(token);
    }
  }

  const chineseRuns = normalized.match(/\p{Script=Han}+/gu) ?? [];
  for (const run of chineseRuns) {
    if (run.length <= 8 && !CHINESE_STOP_WORDS.has(run)) tokens.add(run);
    for (let index = 0; index < run.length - 1; index++) {
      const bigram = run.slice(index, index + 2);
      if (!CHINESE_STOP_WORDS.has(bigram)) tokens.add(bigram);
    }
  }
  return new Set([...tokens].slice(0, 120));
}

function contextText(context: ContextItem): string {
  return `${context.key}\n${context.summary}\n${JSON.stringify(context.value)}`;
}

function isEffectiveContext(context: ContextItem, now: Date): boolean {
  return (
    context.status === "active" &&
    context.approvalStatus === "approved" &&
    context.effectiveFrom <= now &&
    (!context.effectiveTo || context.effectiveTo > now)
  );
}

function intersect(left: Set<string>, right: Set<string>): string[] {
  return [...left].filter((token) => right.has(token)).sort();
}

function contextTypeLabel(contextType: ContextType): string {
  const labels: Record<ContextType, string> = {
    identity: "身份",
    goal: "目标",
    project: "项目",
    interest: "兴趣",
    preference: "偏好",
    constraint: "约束",
    decision: "决策",
    state: "近期状态",
  };
  return labels[contextType];
}

export function rankRelevantContexts(
  query: string,
  contexts: ContextItem[],
  options: { now?: Date; limit?: number } = {},
): ContextMatch[] {
  const now = options.now ?? new Date();
  const limit = options.limit ?? 10;
  const queryTokens = tokenize(query);
  if (queryTokens.size === 0) return [];

  return contexts
    .filter((context) => isEffectiveContext(context, now))
    .map((context): ContextMatch | null => {
      const candidateTokens = tokenize(contextText(context));
      const matchedTerms = intersect(queryTokens, candidateTokens);
      if (matchedTerms.length === 0) return null;
      const contextCoverage =
        matchedTerms.length / Math.max(2, Math.min(candidateTokens.size, 8));
      const queryCoverage =
        matchedTerms.length / Math.max(2, Math.min(queryTokens.size, 12));
      const score = roundScore(
        (contextCoverage * 0.6 + queryCoverage * 0.4) *
          CONTEXT_TYPE_WEIGHTS[context.contextType] *
          context.confidence,
      );
      return {
        contextItemId: context.id,
        contextType: context.contextType,
        summary: context.summary,
        score,
        matchedTerms: matchedTerms.slice(0, 12),
      };
    })
    .filter((match): match is ContextMatch => match !== null)
    .sort(
      (left, right) =>
        right.score - left.score ||
        left.contextItemId.localeCompare(right.contextItemId),
    )
    .slice(0, limit);
}

function containsTerm(tokens: Set<string>, terms: Set<string>): number {
  let count = 0;
  for (const token of tokens) {
    if ([...terms].some((term) => token.includes(term))) count++;
  }
  return count;
}

function importanceScore(item: SourceItem): number {
  const titleTokens = tokenize(item.title);
  const bodyTokens = tokenize(item.contentText);
  const titleSignals = containsTerm(titleTokens, IMPORTANCE_TERMS);
  const bodySignals = containsTerm(bodyTokens, IMPORTANCE_TERMS);
  return roundScore(
    0.35 +
      Math.min(0.35, titleSignals * 0.18) +
      Math.min(0.2, bodySignals * 0.08) +
      (item.contentText.length >= 500 ? 0.1 : 0),
  );
}

function timeSensitivityScore(item: SourceItem, now: Date): number {
  if (!item.publishedAt) return 0.2;
  const ageHours = Math.max(
    0,
    (now.getTime() - item.publishedAt.getTime()) / 3_600_000,
  );
  if (ageHours <= 24) return 1;
  if (ageHours <= 72) return 0.85;
  if (ageHours <= 168) return 0.65;
  if (ageHours <= 720) return 0.35;
  if (ageHours <= 2_160) return 0.15;
  return 0.05;
}

function actionValueScore(item: SourceItem): number {
  const tokens = tokenize(`${item.title}\n${item.contentText}`);
  const signals = containsTerm(tokens, ACTION_TERMS);
  return roundScore(0.25 + Math.min(0.7, signals * 0.14));
}

export function evaluateSourceItem(
  item: SourceItem,
  contexts: ContextItem[],
  now = new Date(),
): UpsertRelevanceEvaluationInput {
  const contextMatches = rankRelevantContexts(
    `${item.title}\n${item.contentText}`,
    contexts,
    { now, limit: 5 },
  );
  const titleTokens = tokenize(item.title);
  const boostedMatches = contextMatches
    .map((match) => {
      const titleMatches = match.matchedTerms.filter((term) =>
        titleTokens.has(term),
      ).length;
      return {
        ...match,
        score: roundScore(
          match.score + Math.min(0.2, titleMatches * 0.06),
        ),
      };
    })
    .sort((left, right) => right.score - left.score);

  const strongestMatch = boostedMatches[0]?.score ?? 0;
  const secondaryEvidence = boostedMatches
    .slice(1)
    .reduce((sum, match) => sum + match.score * 0.08, 0);
  const userRelevance = roundScore(
    Math.min(1, strongestMatch + Math.min(0.2, secondaryEvidence)),
  );
  const importance = importanceScore(item);
  const timeSensitivity = timeSensitivityScore(item, now);
  const actionValue = actionValueScore(item);
  const novelty = 1;
  const weightedScore =
    importance * 0.1 +
    userRelevance * 0.65 +
    timeSensitivity * 0.1 +
    actionValue * 0.1 +
    novelty * 0.05;
  const score =
    userRelevance < MINIMUM_USER_RELEVANCE
      ? 0
      : roundScore(weightedScore);

  const reasons =
    boostedMatches.length === 0
      ? ["未发现与当前已确认 Context 的明确关键词关联"]
      : boostedMatches.slice(0, 3).map(
          (match) =>
            `与${contextTypeLabel(match.contextType)}「${match.summary}」匹配：${match.matchedTerms.slice(0, 5).join("、")}`,
        );

  return {
    sourceItemId: item.id,
    score,
    importanceScore: importance,
    userRelevanceScore: userRelevance,
    timeSensitivityScore: timeSensitivity,
    actionValueScore: actionValue,
    noveltyScore: novelty,
    relatedContextIds: boostedMatches.map((match) => match.contextItemId),
    reasons,
    matchedTerms: Object.fromEntries(
      boostedMatches.map((match) => [
        match.contextItemId,
        match.matchedTerms,
      ]),
    ),
    scoringVersion: RELEVANCE_SCORING_VERSION,
  };
}
