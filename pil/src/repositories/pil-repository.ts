import type {
  Actor,
  AuditEvent,
  ContextItem,
  ContextItemFilters,
  CreateContextItemInput,
  CreateUserInput,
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

  listAuditEvents(userId: string, limit: number): Promise<AuditEvent[]>;
}
