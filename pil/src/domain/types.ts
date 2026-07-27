export const contextTypes = [
  "identity",
  "goal",
  "project",
  "interest",
  "preference",
  "constraint",
  "decision",
  "state",
] as const;

export type ContextType = (typeof contextTypes)[number];

export const sourceTypes = ["user", "connector", "agent", "system"] as const;
export type SourceType = (typeof sourceTypes)[number];

export const approvalStatuses = [
  "pending",
  "provisional",
  "approved",
  "rejected",
] as const;
export type ApprovalStatus = (typeof approvalStatuses)[number];

export const contextStatuses = [
  "pending",
  "active",
  "superseded",
  "revoked",
  "deleted",
] as const;
export type ContextStatus = (typeof contextStatuses)[number];

export interface User {
  id: string;
  status: "active" | "suspended" | "deleted";
  timezone: string;
  locale: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateUserInput {
  timezone: string;
  locale: string;
}

export interface ContextItem {
  id: string;
  userId: string;
  contextType: ContextType;
  key: string;
  value: unknown;
  summary: string;
  sourceType: SourceType;
  sourceRef: string | null;
  confidence: number;
  approvalStatus: ApprovalStatus;
  status: ContextStatus;
  effectiveFrom: Date;
  effectiveTo: Date | null;
  supersedesId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateContextItemInput {
  contextType: ContextType;
  key: string;
  value: unknown;
  summary: string;
  sourceType: SourceType;
  sourceRef: string | null;
  confidence: number;
  approvalStatus: ApprovalStatus;
  effectiveFrom: Date;
  effectiveTo: Date | null;
}

export type UpdateContextItemInput = Partial<
  Pick<
    CreateContextItemInput,
    | "value"
    | "summary"
    | "sourceType"
    | "sourceRef"
    | "confidence"
    | "approvalStatus"
    | "effectiveFrom"
    | "effectiveTo"
  >
>;

export interface ContextItemFilters {
  contextType?: ContextType;
  status?: ContextStatus;
  approvalStatus?: ApprovalStatus;
}

export interface AuditEvent {
  id: string;
  userId: string;
  actorType: "user" | "agent" | "system" | "admin";
  actorId: string;
  action: "create" | "read" | "update" | "revoke" | "delete" | "export";
  resourceType: string;
  resourceId: string;
  detail: Record<string, unknown>;
  createdAt: Date;
}

export interface Actor {
  type: AuditEvent["actorType"];
  id: string;
}

export const activityRuntimes = ["claude-code", "codex"] as const;
export type ActivityRuntime = (typeof activityRuntimes)[number];

export const contextUsageOutcomes = [
  "used",
  "helpful",
  "not_used",
  "incorrect",
] as const;
export type ContextUsageOutcome = (typeof contextUsageOutcomes)[number];

export interface ContextExposure {
  id: string;
  userId: string;
  runtime: ActivityRuntime;
  queryHash: string;
  projectRef: string | null;
  contextItemIds: string[];
  resultCount: number;
  exposureVersion: string;
  createdAt: Date;
}

export interface ContextUsageOutcomeRecord {
  id: string;
  userId: string;
  exposureId: string;
  runtime: ActivityRuntime;
  contextItemIds: string[];
  outcome: ContextUsageOutcome;
  confidence: number;
  idempotencyKey: string;
  reportedAt: Date;
  createdAt: Date;
}

export interface TaskContextCard {
  contextItemId: string;
  contextType: ContextType;
  summary: string;
  approvalStatus: Extract<ApprovalStatus, "provisional" | "approved">;
  confidence: number;
  relevance: number;
  effectiveTo: Date | null;
}

export interface TaskContextSearchResult {
  usageTraceId: string;
  generatedAt: Date;
  contexts: TaskContextCard[];
}

export interface ContextUsageOutcomeResult {
  usageTraceId: string;
  created: boolean;
  affectedCandidates: number;
}

export interface ActivityObservationInput {
  runtime: ActivityRuntime;
  sessionId: string;
  taskId: string;
  idempotencyKey: string;
  observedAt: Date;
  outcome: AgentEventOutcome;
  taskSummary: string;
  taskFingerprint: string;
  projectRef: string | null;
  metadata: Record<string, unknown>;
  observationVersion: string;
}

export interface ActivityObservation extends ActivityObservationInput {
  id: string;
  userId: string;
  embedding: number[] | null;
  embeddingModel: string | null;
  embeddedAt: Date | null;
  createdAt: Date;
}

export type ContextCandidateType = "interest" | "project";
export type ContextCandidateStatus =
  | "observed"
  | "active"
  | "approved"
  | "expired"
  | "rejected";

export interface ContextCandidate {
  id: string;
  userId: string;
  contextItemId: string | null;
  candidateType: ContextCandidateType;
  candidateKey: string;
  summary: string;
  evidenceObservationIds: string[];
  occurrenceCount: number;
  distinctDayCount: number;
  confidence: number;
  lifecycleScore: number;
  supportiveSignalCount: number;
  contradictorySignalCount: number;
  status: ContextCandidateStatus;
  centroidEmbedding: number[];
  embeddingModel: string;
  firstObservedAt: Date;
  lastObservedAt: Date;
  expiresAt: Date;
  candidateVersion: string;
  decidedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export const contextCandidateDirectiveActions = [
  "approve",
  "reject",
] as const;
export type ContextCandidateDirectiveAction =
  (typeof contextCandidateDirectiveActions)[number];

export interface ContextCandidateDirectiveInput {
  runtime: ActivityRuntime;
  sessionId: string;
  taskId: string;
  idempotencyKey: string;
  observedAt: Date;
  action: ContextCandidateDirectiveAction;
  projectRef: string;
  statement: string;
  directiveVersion: string;
}

export interface ContextCandidateDirectiveResult {
  action: ContextCandidateDirectiveAction;
  created: boolean;
  candidateId: string;
  candidateStatus: ContextCandidateStatus;
  contextItemId: string | null;
}

export interface ActivityConsolidationResult {
  localDate: string;
  created: boolean;
  embedded: number;
  observationsConsidered: number;
  candidatesObserved: number;
  candidatesActivated: number;
  provisionalContextsCreated: number;
  contextVersionsRefreshed: number;
  candidatesExpired: number;
  provisionalContextsExpired: number;
  feedbackEvidenceApplied: number;
}

export type SourceConnectionStatus = "active" | "error" | "revoked";

export interface SourceConnection {
  id: string;
  userId: string;
  connectorType: "rss";
  displayName: string;
  feedUrl: string;
  status: SourceConnectionStatus;
  etag: string | null;
  lastModified: string | null;
  lastSyncedAt: Date | null;
  lastError: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateSourceConnectionInput {
  connectorType: "rss";
  displayName: string;
  feedUrl: string;
}

export interface SourceItem {
  id: string;
  userId: string;
  connectionId: string;
  externalId: string;
  sourceType: "feed_item";
  sourceUrl: string;
  title: string;
  contentText: string;
  author: string | null;
  publishedAt: Date | null;
  fetchedAt: Date;
  contentHash: string;
  metadata: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

export interface UpsertSourceItemInput {
  externalId: string;
  sourceUrl: string;
  title: string;
  contentText: string;
  author: string | null;
  publishedAt: Date | null;
  fetchedAt: Date;
  contentHash: string;
  metadata: Record<string, unknown>;
}

export type SourceItemUpsertStatus = "created" | "updated" | "unchanged";

export interface SourceItemUpsertResult {
  item: SourceItem;
  status: SourceItemUpsertStatus;
}

export interface SourceItemFilters {
  connectionId?: string;
  limit: number;
}

export interface CompleteSourceSyncInput {
  syncedAt: Date;
  etag: string | null;
  lastModified: string | null;
  received: number;
  created: number;
  updated: number;
  unchanged: number;
  notModified: boolean;
}

export interface ContextMatch {
  contextItemId: string;
  contextType: ContextType;
  approvalStatus: ApprovalStatus;
  summary: string;
  score: number;
  vectorSimilarity: number | null;
  lexicalSimilarity: number | null;
}

export interface EmbeddingState {
  id: string;
  model: string;
  contentHash: string;
}

export interface HybridContextCandidate extends ContextMatch {
  context: ContextItem;
}

export interface NearestSourceItem {
  sourceItemId: string;
  similarity: number;
}

export interface RelevanceEvidence {
  contextItemId: string;
  sourceQuote: string;
  contextQuote: string;
  explanation: string;
}

export interface RelevanceJudgement {
  keep: boolean;
  importanceScore: number;
  userRelevanceScore: number;
  timeSensitivityScore: number;
  actionValueScore: number;
  relatedContextIds: string[];
  reasons: string[];
  evidence: RelevanceEvidence[];
  uncertainty: number;
}

export interface RelevanceEvaluation {
  id: string;
  userId: string;
  sourceItemId: string;
  score: number;
  importanceScore: number;
  userRelevanceScore: number;
  timeSensitivityScore: number;
  actionValueScore: number;
  noveltyScore: number;
  relatedContextIds: string[];
  reasons: string[];
  scoringVersion: string;
  judgeModel: string;
  promptVersion: string;
  sourceContentHash: string;
  judgement: RelevanceJudgement | Record<string, never>;
  retrieval: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

export interface UpsertRelevanceEvaluationInput {
  sourceItemId: string;
  score: number;
  importanceScore: number;
  userRelevanceScore: number;
  timeSensitivityScore: number;
  actionValueScore: number;
  noveltyScore: number;
  relatedContextIds: string[];
  reasons: string[];
  scoringVersion: string;
  judgeModel: string;
  promptVersion: string;
  sourceContentHash: string;
  judgement: RelevanceJudgement;
  retrieval: Record<string, unknown>;
}

export interface RelevanceEvaluationFilters {
  sourceItemId?: string;
  minimumScore?: number;
  scoringVersion?: string;
  limit: number;
}

export type BriefStatus = "generating" | "ready" | "delivered" | "failed";
export type BriefImpactType =
  | "opportunity"
  | "risk"
  | "watch"
  | "no_action";

export interface BriefItemCitation {
  sourceUrl: string;
  sourceTitle: string;
  publishedAt: string | null;
  sourceItemId: string;
}

export interface BriefItem {
  id: string;
  traceId: string;
  userId: string;
  briefId: string;
  sourceItemId: string;
  relevanceEvaluationId: string;
  rank: number;
  whatHappened: string;
  whyItMatters: string;
  impactType: BriefImpactType;
  suggestedAction: string;
  relatedContextIds: string[];
  citations: BriefItemCitation[];
  uncertainty: number;
  createdAt: Date;
}

export interface Brief {
  id: string;
  userId: string;
  briefDate: string;
  status: BriefStatus;
  summary: string;
  generationVersion: string;
  generationModel: string;
  promptVersion: string;
  inputEvaluationIds: string[];
  generation: Record<string, unknown>;
  failureMessage: string | null;
  deliveredAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  items: BriefItem[];
}

export interface BriefCandidate {
  evaluation: RelevanceEvaluation;
  sourceItem: SourceItem;
  baseScore: number;
  effectiveScore: number;
  rankingAdjustment: number;
}

export interface ResolveAgentContextInput {
  runtime: "claude-code" | "codex";
  sessionId: string;
  taskId: string;
  taskText: string;
  tokenBudget: number;
  maxItems: number;
}

export interface ResolvedAgentContextItem {
  traceId: string;
  briefItemId: string;
  whatHappened: string;
  whyItMatters: string;
  suggestedAction: string;
  impactType: BriefImpactType;
  sourceUrl: string;
  sourceTitle: string;
  relatedContextIds: string[];
  relevance: number;
}

export interface AgentContextResolution {
  resolutionId: string;
  runtime: ResolveAgentContextInput["runtime"];
  sessionId: string;
  taskId: string;
  generatedAt: Date;
  expiresAt: Date;
  items: ResolvedAgentContextItem[];
}

export interface BeginBriefGenerationInput {
  briefDate: string;
  generationVersion: string;
  generationModel: string;
  promptVersion: string;
}

export interface GeneratedBriefItemInput {
  traceId: string;
  sourceItemId: string;
  relevanceEvaluationId: string;
  rank: number;
  whatHappened: string;
  whyItMatters: string;
  impactType: BriefImpactType;
  suggestedAction: string;
  relatedContextIds: string[];
  citations: BriefItemCitation[];
  uncertainty: number;
}

export interface CompleteBriefInput {
  summary: string;
  inputEvaluationIds: string[];
  generation: Record<string, unknown>;
  items: GeneratedBriefItemInput[];
}

export const agentHookTypes = [
  "on_context_injected",
  "after_turn",
  "after_tool_call",
  "on_task_completed",
] as const;
export type AgentHookType = (typeof agentHookTypes)[number];

export const agentEventOutcomes = [
  "success",
  "failed",
  "cancelled",
  "unknown",
] as const;
export type AgentEventOutcome = (typeof agentEventOutcomes)[number];

export const agentEventRelations = [
  "context_available",
  "context_used",
  "suggested_action",
  "explicit_feedback",
] as const;
export type AgentEventRelation = (typeof agentEventRelations)[number];

export const explicitFeedbackSignals = [
  "useful",
  "irrelevant",
  "already_known",
  "duplicate",
  "correction",
  "mute_requested",
] as const;
export type ExplicitFeedbackSignal =
  (typeof explicitFeedbackSignals)[number];

export interface AgentHookEventInput {
  hookType: AgentHookType;
  traceIds: string[];
  sessionId: string;
  taskId: string;
  idempotencyKey: string;
  observedAt: Date;
  relation: AgentEventRelation | null;
  outcome: AgentEventOutcome | null;
  explicitSignal: ExplicitFeedbackSignal | null;
  evidenceQuote: string | null;
  confidence: number;
  metadata: Record<string, unknown>;
  hookVersion: string;
}

export interface AgentEvent extends AgentHookEventInput {
  id: string;
  userId: string;
  createdAt: Date;
}

export type FeedbackSignalType =
  | ExplicitFeedbackSignal
  | "action_completed"
  | "action_failed";

export type FeedbackDimension =
  | "relevance"
  | "novelty"
  | "deduplication"
  | "action_value"
  | "context"
  | "filter";

export type FeedbackApplicationStatus =
  | "recorded"
  | "applied"
  | "candidate";

export interface FeedbackSignal {
  id: string;
  userId: string;
  agentEventId: string;
  briefItemId: string;
  signalType: FeedbackSignalType;
  dimension: FeedbackDimension;
  explicitness: "explicit" | "observed";
  confidence: number;
  applicationStatus: FeedbackApplicationStatus;
  evidence: Record<string, unknown>;
  derivationVersion: string;
  createdAt: Date;
}

export interface RankingAdjustment {
  id: string;
  userId: string;
  feedbackSignalId: string;
  briefItemId: string;
  contextItemId: string | null;
  sourceConnectionId: string | null;
  dimension: FeedbackDimension;
  delta: number;
  adjustmentVersion: string;
  expiresAt: Date;
  createdAt: Date;
}

export interface HookTraceContext {
  briefItem: BriefItem;
  sourceItem: SourceItem;
}

export interface DerivedFeedbackSignalInput {
  briefItemId: string;
  signalType: FeedbackSignalType;
  dimension: FeedbackDimension;
  explicitness: "explicit" | "observed";
  confidence: number;
  applicationStatus: FeedbackApplicationStatus;
  evidence: Record<string, unknown>;
  derivationVersion: string;
  adjustments: Array<{
    contextItemId: string | null;
    sourceConnectionId: string | null;
    dimension: FeedbackDimension;
    delta: number;
    adjustmentVersion: string;
    expiresAt: Date;
  }>;
}

export interface RecordAgentEventResult {
  event: AgentEvent;
  created: boolean;
  signals: FeedbackSignal[];
  adjustments: RankingAdjustment[];
}

export type DeliveryChannelType = "email";

export interface DeliveryChannel {
  id: string;
  userId: string;
  channelType: DeliveryChannelType;
  destination: string;
  scheduleLocalTime: string;
  timezone: string;
  minimumScore: number;
  maxItems: number;
  enabled: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateDeliveryChannelInput {
  channelType: DeliveryChannelType;
  destination: string;
  scheduleLocalTime: string;
  timezone: string;
  minimumScore: number;
  maxItems: number;
}

export type BriefDeliveryStatus = "pending" | "sent" | "failed";

export interface BriefDelivery {
  id: string;
  userId: string;
  briefId: string;
  channelId: string;
  status: BriefDeliveryStatus;
  attemptCount: number;
  providerMessageId: string | null;
  errorMessage: string | null;
  lastAttemptAt: Date | null;
  deliveredAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}
