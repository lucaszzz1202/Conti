import { randomUUID } from "node:crypto";
import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from "../../src/domain/errors.js";
import type {
  Actor,
  ApprovalStatus,
  AuditEvent,
  ContextItem,
  ContextItemFilters,
  ContextStatus,
  CreateContextItemInput,
  CreateUserInput,
  UpdateContextItemInput,
  User,
} from "../../src/domain/types.js";
import type { PilRepository } from "../../src/repositories/pil-repository.js";

function clone<T>(value: T): T {
  return structuredClone(value);
}

function statusForApproval(approvalStatus: ApprovalStatus): ContextStatus {
  return approvalStatus === "approved" ? "active" : "pending";
}

export class InMemoryPilRepository implements PilRepository {
  private readonly users = new Map<string, User>();
  private readonly contextItems = new Map<string, ContextItem>();
  private readonly auditEvents: AuditEvent[] = [];

  private addAudit(
    userId: string,
    actor: Actor,
    action: AuditEvent["action"],
    resourceType: string,
    resourceId: string,
    detail: Record<string, unknown>,
  ): void {
    this.auditEvents.push({
      id: randomUUID(),
      userId,
      actorType: actor.type,
      actorId: actor.id,
      action,
      resourceType,
      resourceId,
      detail,
      createdAt: new Date(),
    });
  }

  async createUser(input: CreateUserInput, actor: Actor): Promise<User> {
    const now = new Date();
    const user: User = {
      id: randomUUID(),
      status: "active",
      timezone: input.timezone,
      locale: input.locale,
      createdAt: now,
      updatedAt: now,
    };
    this.users.set(user.id, user);
    this.addAudit(user.id, actor, "create", "user", user.id, {
      timezone: input.timezone,
      locale: input.locale,
    });
    return clone(user);
  }

  async getUser(userId: string): Promise<User | null> {
    const user = this.users.get(userId);
    return user ? clone(user) : null;
  }

  async createContextItem(
    userId: string,
    input: CreateContextItemInput,
    actor: Actor,
  ): Promise<ContextItem> {
    if (!this.users.has(userId)) throw new NotFoundError("User not found");
    const now = new Date();
    const item: ContextItem = {
      id: randomUUID(),
      userId,
      contextType: input.contextType,
      key: input.key,
      value: clone(input.value),
      summary: input.summary,
      sourceType: input.sourceType,
      sourceRef: input.sourceRef,
      confidence: input.confidence,
      approvalStatus: input.approvalStatus,
      status: statusForApproval(input.approvalStatus),
      effectiveFrom: input.effectiveFrom,
      effectiveTo: input.effectiveTo,
      supersedesId: null,
      createdAt: now,
      updatedAt: now,
    };
    this.contextItems.set(item.id, item);
    this.addAudit(userId, actor, "create", "context_item", item.id, {
      contextType: item.contextType,
      key: item.key,
    });
    return clone(item);
  }

  async listContextItems(
    userId: string,
    filters: ContextItemFilters,
  ): Promise<ContextItem[]> {
    return [...this.contextItems.values()]
      .filter((item) => item.userId === userId)
      .filter(
        (item) =>
          !filters.contextType || item.contextType === filters.contextType,
      )
      .filter((item) => !filters.status || item.status === filters.status)
      .filter(
        (item) =>
          !filters.approvalStatus ||
          item.approvalStatus === filters.approvalStatus,
      )
      .sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime())
      .map(clone);
  }

  async supersedeContextItem(
    userId: string,
    contextItemId: string,
    input: UpdateContextItemInput,
    actor: Actor,
  ): Promise<ContextItem> {
    const current = this.contextItems.get(contextItemId);
    if (!current || current.userId !== userId) {
      throw new NotFoundError("Context item not found");
    }
    if (!["active", "pending"].includes(current.status)) {
      throw new ConflictError("Only active or pending context can be updated");
    }

    const now = new Date();
    const approvalStatus = input.approvalStatus ?? current.approvalStatus;
    const effectiveFrom = input.effectiveFrom ?? current.effectiveFrom;
    const effectiveTo =
      input.effectiveTo === undefined
        ? current.effectiveTo
        : input.effectiveTo;
    if (effectiveTo && effectiveTo <= effectiveFrom) {
      throw new ValidationError(
        "effectiveTo must be later than effectiveFrom",
      );
    }

    current.status = "superseded";
    current.updatedAt = now;
    const replacement: ContextItem = {
      ...clone(current),
      id: randomUUID(),
      value: input.value === undefined ? clone(current.value) : clone(input.value),
      summary: input.summary ?? current.summary,
      sourceRef:
        input.sourceRef === undefined ? current.sourceRef : input.sourceRef,
      confidence: input.confidence ?? current.confidence,
      approvalStatus,
      status: statusForApproval(approvalStatus),
      effectiveFrom,
      effectiveTo,
      supersedesId: current.id,
      createdAt: now,
      updatedAt: now,
    };
    this.contextItems.set(replacement.id, replacement);
    this.addAudit(userId, actor, "update", "context_item", replacement.id, {
      previousContextItemId: current.id,
      changedFields: Object.keys(input),
    });
    return clone(replacement);
  }

  async revokeContextItem(
    userId: string,
    contextItemId: string,
    actor: Actor,
  ): Promise<ContextItem> {
    const item = this.contextItems.get(contextItemId);
    if (
      !item ||
      item.userId !== userId ||
      !["active", "pending"].includes(item.status)
    ) {
      throw new NotFoundError("Active context item not found");
    }
    item.status = "revoked";
    item.updatedAt = new Date();
    this.addAudit(userId, actor, "revoke", "context_item", item.id, {});
    return clone(item);
  }

  async listAuditEvents(
    userId: string,
    limit: number,
  ): Promise<AuditEvent[]> {
    return this.auditEvents
      .filter((event) => event.userId === userId)
      .sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime())
      .slice(0, limit)
      .map(clone);
  }
}
