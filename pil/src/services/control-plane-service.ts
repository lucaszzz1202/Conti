import type {
  ContextCandidateDirectiveAction,
  ContextItem,
  CreateContextItemInput,
  User,
} from "../domain/types.js";
import type { PilRepository } from "../repositories/pil-repository.js";
import type { ControlPlaneStore } from "../repositories/control-plane-store.js";
import type { ActivityContextService } from "./activity-context-service.js";

export interface ControlPlaneSnapshot {
  user: User;
  stats: Awaited<ReturnType<ControlPlaneStore["getStats"]>>;
  contexts: ContextItem[];
  candidates: Awaited<ReturnType<ControlPlaneStore["listCandidates"]>>;
  exposures: Awaited<ReturnType<ControlPlaneStore["listExposures"]>>;
}

export class ControlPlaneService {
  constructor(
    private readonly options: {
      repository: PilRepository;
      store: ControlPlaneStore;
      activityContextService: ActivityContextService;
    },
  ) {}

  async snapshot(user: User): Promise<ControlPlaneSnapshot> {
    const [stats, contexts, candidates, exposures] = await Promise.all([
      this.options.store.getStats(user.id),
      this.options.repository.listContextItems(user.id, {}),
      this.options.store.listCandidates(user.id, 100),
      this.options.store.listExposures(user.id, 50),
    ]);
    return {
      user,
      stats,
      contexts: contexts
        .sort((left, right) => right.updatedAt.getTime() - left.updatedAt.getTime())
        .slice(0, 100),
      candidates,
      exposures,
    };
  }

  createContext(user: User, input: CreateContextItemInput) {
    return this.options.repository.createContextItem(user.id, input, {
      type: "user",
      id: "pil-control-plane",
    });
  }

  revokeContext(user: User, contextItemId: string) {
    return this.options.repository.revokeContextItem(
      user.id,
      contextItemId,
      { type: "user", id: "pil-control-plane" },
    );
  }

  decideCandidate(
    user: User,
    candidateId: string,
    action: ContextCandidateDirectiveAction,
  ) {
    return this.options.activityContextService.applyControlDecision(
      user,
      candidateId,
      action,
    );
  }
}
