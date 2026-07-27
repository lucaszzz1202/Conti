import type {
  ActivityObservationInput,
  AgentHookEventInput,
  ContextCandidateDirectiveInput,
  ExplicitFeedbackSignal,
  ResolvedAgentContextItem,
} from "../domain/types.js";

export type SupportedRuntime = "claude-code" | "codex";

export interface AdapterConfig {
  baseUrl: string;
  userId: string;
  token: string | null;
  autoInject: boolean;
  observeActivity: boolean;
  stateDirectory: string;
  resolveTimeoutMs: number;
  eventTimeoutMs: number;
  tokenBudget: number;
  maxItems: number;
}

export interface RuntimeHookInput {
  session_id?: unknown;
  turn_id?: unknown;
  task_id?: unknown;
  cwd?: unknown;
  hook_event_name?: unknown;
  prompt?: unknown;
  tool_name?: unknown;
  tool_use_id?: unknown;
  tool_input?: unknown;
  tool_response?: unknown;
  error?: unknown;
  reason?: unknown;
  source?: unknown;
  [key: string]: unknown;
}

export interface SessionState {
  sessionId: string;
  activeTaskId: string | null;
  activeTraceIds: string[];
  seenTraceIds: string[];
  activeTaskSummary: string | null;
  activeTaskFingerprint: string | null;
  activeProjectRef: string | null;
  updatedAt: string;
}

export interface QueuedAgentEvent
  extends Omit<AgentHookEventInput, "observedAt"> {
  observedAt: string;
}

export interface QueuedActivityObservation
  extends Omit<ActivityObservationInput, "observedAt"> {
  observedAt: string;
}

export interface QueuedContextCandidateDirective
  extends Omit<ContextCandidateDirectiveInput, "observedAt"> {
  observedAt: string;
}

export interface ResolveResponse {
  data: {
    resolutionId: string;
    generatedAt: string;
    expiresAt: string;
    items: ResolvedAgentContextItem[];
  };
}

export interface ExplicitFeedback {
  signal: ExplicitFeedbackSignal;
  evidenceQuote: string;
}
