import type {
  Actor,
  AgentHookEventInput,
  AuditEvent,
  BeginBriefGenerationInput,
  Brief,
  BriefCandidate,
  CompleteBriefInput,
  CompleteSourceSyncInput,
  ContextItem,
  ContextItemFilters,
  CreateContextItemInput,
  CreateSourceConnectionInput,
  CreateUserInput,
  EmbeddingState,
  DerivedFeedbackSignalInput,
  HybridContextCandidate,
  HookTraceContext,
  NearestSourceItem,
  RelevanceEvaluation,
  RelevanceEvaluationFilters,
  RecordAgentEventResult,
  SourceConnection,
  SourceItem,
  SourceItemFilters,
  SourceItemUpsertResult,
  UpsertRelevanceEvaluationInput,
  UpsertSourceItemInput,
  UpdateContextItemInput,
  User,
} from "../domain/types.js";

export interface PilRepository {
  createUser(input: CreateUserInput, actor: Actor): Promise<User>;
  getUser(userId: string): Promise<User | null>;

  createContextItem(
    userId: string,
    input: CreateContextItemInput,
    actor: Actor,
  ): Promise<ContextItem>;

  listContextItems(
    userId: string,
    filters: ContextItemFilters,
  ): Promise<ContextItem[]>;

  supersedeContextItem(
    userId: string,
    contextItemId: string,
    input: UpdateContextItemInput,
    actor: Actor,
  ): Promise<ContextItem>;

  revokeContextItem(
    userId: string,
    contextItemId: string,
    actor: Actor,
  ): Promise<ContextItem>;

  createSourceConnection(
    userId: string,
    input: CreateSourceConnectionInput,
    actor: Actor,
  ): Promise<SourceConnection>;

  getSourceConnection(
    userId: string,
    connectionId: string,
  ): Promise<SourceConnection | null>;

  listSourceConnections(userId: string): Promise<SourceConnection[]>;

  completeSourceSync(
    userId: string,
    connectionId: string,
    input: CompleteSourceSyncInput,
    actor: Actor,
  ): Promise<SourceConnection>;

  failSourceSync(
    userId: string,
    connectionId: string,
    message: string,
  ): Promise<void>;

  revokeSourceConnection(
    userId: string,
    connectionId: string,
    actor: Actor,
  ): Promise<SourceConnection>;

  upsertSourceItem(
    userId: string,
    connectionId: string,
    input: UpsertSourceItemInput,
  ): Promise<SourceItemUpsertResult>;

  listSourceItems(
    userId: string,
    filters: SourceItemFilters,
  ): Promise<SourceItem[]>;

  getSourceItem(userId: string, sourceItemId: string): Promise<SourceItem | null>;

  listContextEmbeddingStates(
    userId: string,
    contextItemIds: string[],
  ): Promise<EmbeddingState[]>;

  saveContextEmbedding(
    userId: string,
    contextItemId: string,
    embedding: number[],
    model: string,
    contentHash: string,
  ): Promise<void>;

  saveSourceItemEmbedding(
    userId: string,
    sourceItemId: string,
    embedding: number[],
    model: string,
    contentHash: string,
  ): Promise<void>;

  searchContextCandidates(
    userId: string,
    queryText: string,
    queryEmbedding: number[],
    limit: number,
  ): Promise<HybridContextCandidate[]>;

  findNearestPriorSourceItem(
    userId: string,
    sourceItem: SourceItem,
    queryEmbedding: number[],
  ): Promise<NearestSourceItem | null>;

  listBriefCandidates(
    userId: string,
    briefDate: string,
    timezone: string,
    lookbackHours: number,
    scoringVersion: string,
    minimumScore: number,
    limit: number,
  ): Promise<BriefCandidate[]>;

  getBriefByDate(userId: string, briefDate: string): Promise<Brief | null>;

  beginBriefGeneration(
    userId: string,
    input: BeginBriefGenerationInput,
    actor: Actor,
  ): Promise<{ brief: Brief; created: boolean }>;

  completeBrief(
    userId: string,
    briefId: string,
    input: CompleteBriefInput,
    actor: Actor,
  ): Promise<Brief>;

  failBrief(
    userId: string,
    briefId: string,
    message: string,
  ): Promise<void>;

  getHookTraceContexts(
    userId: string,
    traceIds: string[],
  ): Promise<HookTraceContext[]>;

  recordAgentEvent(
    userId: string,
    input: AgentHookEventInput,
    derivedSignals: DerivedFeedbackSignalInput[],
    actor: Actor,
  ): Promise<RecordAgentEventResult>;

  upsertRelevanceEvaluation(
    userId: string,
    input: UpsertRelevanceEvaluationInput,
    actor: Actor,
  ): Promise<RelevanceEvaluation>;

  listRelevanceEvaluations(
    userId: string,
    filters: RelevanceEvaluationFilters,
  ): Promise<RelevanceEvaluation[]>;

  listAuditEvents(userId: string, limit: number): Promise<AuditEvent[]>;
}
