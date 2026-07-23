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

export const approvalStatuses = ["pending", "approved", "rejected"] as const;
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
