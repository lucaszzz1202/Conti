import { randomBytes, timingSafeEqual } from "node:crypto";
import Fastify, {
  type FastifyInstance,
  type FastifyRequest,
} from "fastify";
import { z } from "zod";
import {
  AuthenticationError,
  ConflictError,
  NotFoundError,
  ServiceUnavailableError,
  UpstreamError,
  ValidationError,
} from "./domain/errors.js";
import {
  approvalStatuses,
  activityRuntimes,
  agentEventOutcomes,
  agentEventRelations,
  agentHookTypes,
  contextStatuses,
  contextCandidateDirectiveActions,
  contextUsageOutcomes,
  contextTypes,
  explicitFeedbackSignals,
  sourceTypes,
  type Actor,
} from "./domain/types.js";
import type { PilRepository } from "./repositories/pil-repository.js";
import type { FeedSource } from "./services/feed-source.js";
import type { BriefService } from "./services/brief-service.js";
import type { AgentHookService } from "./services/agent-hook-service.js";
import type { AgentContextService } from "./services/agent-context-service.js";
import type { BriefDeliveryService } from "./services/brief-delivery-service.js";
import type { ActivityContextService } from "./services/activity-context-service.js";
import type { TaskContextService } from "./services/task-context-service.js";
import type { ControlPlaneService } from "./services/control-plane-service.js";
import { renderControlPage } from "./control/control-page.js";
import {
  type RelevanceService,
} from "./services/relevance-engine.js";

const uuidSchema = z.string().uuid();
const dateSchema = z.iso.datetime({ offset: true });
const briefDateSchema = z.iso.date();

const actorTypeSchema = z.enum(["user", "agent", "system", "admin"]);

const createUserSchema = z.object({
  timezone: z.string().min(1).max(64).default("Asia/Shanghai"),
  locale: z.string().min(1).max(32).default("zh-CN"),
});

const createContextItemSchema = z
  .object({
    contextType: z.enum(contextTypes),
    key: z.string().min(1).max(160),
    value: z.unknown(),
    summary: z.string().min(1).max(4_000),
    sourceType: z.enum(sourceTypes).default("user"),
    sourceRef: z.string().max(2_000).nullable().optional(),
    confidence: z.number().min(0).max(1).default(1),
    approvalStatus: z.enum(approvalStatuses).default("pending"),
    effectiveFrom: dateSchema.optional(),
    effectiveTo: dateSchema.nullable().optional(),
  })
  .superRefine((value, context) => {
    if (
      value.effectiveFrom &&
      value.effectiveTo &&
      new Date(value.effectiveTo) <= new Date(value.effectiveFrom)
    ) {
      context.addIssue({
        code: "custom",
        path: ["effectiveTo"],
        message: "effectiveTo must be later than effectiveFrom",
      });
    }
  });

const updateContextItemSchema = z
  .object({
    value: z.unknown().optional(),
    summary: z.string().min(1).max(4_000).optional(),
    sourceRef: z.string().max(2_000).nullable().optional(),
    confidence: z.number().min(0).max(1).optional(),
    approvalStatus: z.enum(approvalStatuses).optional(),
    effectiveFrom: dateSchema.optional(),
    effectiveTo: dateSchema.nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one field must be provided",
  });

const userParamsSchema = z.object({ userId: uuidSchema });
const contextParamsSchema = z.object({
  userId: uuidSchema,
  contextItemId: uuidSchema,
});
const sourceConnectionParamsSchema = z.object({
  userId: uuidSchema,
  connectionId: uuidSchema,
});
const briefParamsSchema = z.object({
  userId: uuidSchema,
  briefDate: briefDateSchema,
});
const deliveryChannelParamsSchema = z.object({
  userId: uuidSchema,
  channelId: uuidSchema,
});

const createDeliveryChannelSchema = z.object({
  channelType: z.literal("email").default("email"),
  destination: z.email().max(320),
  scheduleLocalTime: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .default("08:00"),
  timezone: z.string().min(1).max(64).optional(),
  minimumScore: z.number().min(0).max(1).default(0.65),
  maxItems: z.number().int().min(1).max(5).default(3),
});

const createSourceConnectionSchema = z.object({
  connectorType: z.literal("rss").default("rss"),
  displayName: z.string().min(1).max(160),
  feedUrl: z
    .url()
    .max(2_000)
    .refine((value) => ["http:", "https:"].includes(new URL(value).protocol), {
      message: "feedUrl must use http or https",
    }),
});

const agentHookEventSchema = z
  .object({
    hookType: z.enum(agentHookTypes),
    traceIds: z.array(uuidSchema).max(20).default([]),
    sessionId: z.string().min(1).max(200),
    taskId: z.string().min(1).max(200),
    idempotencyKey: z.string().min(1).max(200),
    observedAt: dateSchema,
    relation: z.enum(agentEventRelations).nullable().default(null),
    outcome: z.enum(agentEventOutcomes).nullable().default(null),
    explicitSignal: z
      .enum(explicitFeedbackSignals)
      .nullable()
      .default(null),
    evidenceQuote: z.string().min(1).max(1_000).nullable().default(null),
    confidence: z.number().min(0).max(1).default(0.8),
    metadata: z.record(z.string(), z.unknown()).default({}),
    hookVersion: z.string().min(1).max(64).default("unknown"),
  })
  .superRefine((value, context) => {
    if (value.hookType === "after_tool_call" && value.outcome === null) {
      context.addIssue({
        code: "custom",
        path: ["outcome"],
        message: "after_tool_call requires outcome",
      });
    }
    if (
      value.explicitSignal !== null &&
      (value.hookType !== "after_turn" ||
        value.relation !== "explicit_feedback" ||
        value.evidenceQuote === null ||
        value.traceIds.length === 0)
    ) {
      context.addIssue({
        code: "custom",
        path: ["explicitSignal"],
        message:
          "explicit feedback requires after_turn, explicit_feedback relation, evidenceQuote, and traceIds",
      });
    }
    if (
      value.relation === "suggested_action" &&
      value.traceIds.length === 0
    ) {
      context.addIssue({
        code: "custom",
        path: ["traceIds"],
        message: "suggested_action requires traceIds",
      });
    }
    if (JSON.stringify(value.metadata).length > 8_000) {
      context.addIssue({
        code: "custom",
        path: ["metadata"],
        message: "metadata must be at most 8000 serialized characters",
      });
    }
  });

const activityObservationSchema = z.object({
  runtime: z.enum(activityRuntimes),
  sessionId: z.string().min(1).max(200),
  taskId: z.string().min(1).max(200),
  idempotencyKey: z.string().min(1).max(200),
  observedAt: dateSchema,
  outcome: z.enum(agentEventOutcomes),
  taskSummary: z.string().min(1).max(500),
  taskFingerprint: z.string().regex(/^[0-9a-f]{64}$/iu),
  projectRef: z.string().min(1).max(160).nullable().default(null),
  metadata: z.record(z.string(), z.unknown()).default({}),
  observationVersion: z.string().min(1).max(64),
});

const contextCandidateDirectiveSchema = z.object({
  runtime: z.enum(activityRuntimes),
  sessionId: z.string().min(1).max(200),
  taskId: z.string().min(1).max(200),
  idempotencyKey: z.string().min(1).max(200),
  observedAt: dateSchema,
  action: z.enum(contextCandidateDirectiveActions),
  projectRef: z.string().min(1).max(160),
  statement: z.string().min(1).max(300),
  directiveVersion: z.string().min(1).max(64),
});

const resolveAgentContextSchema = z.object({
  runtime: z.enum(["claude-code", "codex"]),
  sessionId: z.string().min(1).max(200),
  taskId: z.string().min(1).max(200),
  taskText: z.string().min(1).max(8_000),
  tokenBudget: z.number().int().min(128).max(4_000).default(1_200),
  maxItems: z.number().int().min(1).max(3).default(3),
});

const taskContextSearchSchema = z.object({
  runtime: z.enum(activityRuntimes),
  query: z.string().min(1).max(8_000),
  projectRef: z.string().min(1).max(160).nullable().default(null),
  maxItems: z.number().int().min(1).max(5).default(3),
});

const taskContextOutcomeSchema = z.object({
  runtime: z.enum(activityRuntimes),
  usageTraceId: uuidSchema,
  contextItemIds: z.array(uuidSchema).min(1).max(5),
  outcome: z.enum(contextUsageOutcomes),
  confidence: z.number().min(0).max(0.7).default(0.5),
  idempotencyKey: z.string().min(1).max(200),
  reportedAt: dateSchema,
});

const controlContextParamsSchema = z.object({ contextItemId: uuidSchema });
const controlCandidateParamsSchema = z.object({ candidateId: uuidSchema });
const controlDecisionSchema = z.object({
  action: z.enum(contextCandidateDirectiveActions),
});
const controlCreateContextSchema = z.object({
  contextType: z.enum(contextTypes),
  key: z.string().min(1).max(160),
  value: z.unknown().default({}),
  summary: z.string().min(1).max(4_000),
  confidence: z.number().min(0).max(1).default(1),
  effectiveTo: dateSchema.nullable().optional(),
});

function getActor(request: FastifyRequest): Actor {
  const actorId = request.headers["x-actor-id"];
  const rawActorType = request.headers["x-actor-type"];
  const actorType = actorTypeSchema.safeParse(rawActorType);

  return {
    type: actorType.success ? actorType.data : "agent",
    id:
      typeof actorId === "string" && actorId.length > 0
        ? actorId.slice(0, 160)
        : "pil-api",
  };
}

async function assertUserExists(
  repository: PilRepository,
  userId: string,
): Promise<void> {
  if (!(await repository.getUser(userId))) {
    throw new NotFoundError("User not found");
  }
}

export interface BuildAppOptions {
  repository: PilRepository;
  feedSource?: FeedSource;
  relevanceService?: RelevanceService;
  briefService?: BriefService;
  agentHookService?: AgentHookService;
  agentContextService?: AgentContextService;
  briefDeliveryService?: BriefDeliveryService;
  activityContextService?: ActivityContextService;
  taskContextService?: TaskContextService;
  controlPlaneService?: ControlPlaneService;
  controlUserId?: string;
  agentAdapterToken?: string;
  logger?: boolean;
}

export function buildApp(options: BuildAppOptions): FastifyInstance {
  const app = Fastify({ logger: options.logger ?? false });
  const { repository } = options;
  const controlSession = options.controlPlaneService && options.controlUserId
    ? {
        session: randomBytes(32).toString("hex"),
        csrf: randomBytes(32).toString("hex"),
      }
    : null;

  const requireRelevanceService = (): RelevanceService => {
    if (!options.relevanceService) {
      throw new ServiceUnavailableError(
        "Relevance service is not configured",
      );
    }
    return options.relevanceService;
  };

  const requireBriefService = (): BriefService => {
    if (!options.briefService) {
      throw new ServiceUnavailableError("Brief service is not configured");
    }
    return options.briefService;
  };

  const requireAgentHookService = (): AgentHookService => {
    if (!options.agentHookService) {
      throw new ServiceUnavailableError(
        "Agent hook service is not configured",
      );
    }
    return options.agentHookService;
  };

  const requireAgentContextService = (): AgentContextService => {
    if (!options.agentContextService) {
      throw new ServiceUnavailableError(
        "Agent context service is not configured",
      );
    }
    return options.agentContextService;
  };

  const requireBriefDeliveryService = (): BriefDeliveryService => {
    if (!options.briefDeliveryService) {
      throw new ServiceUnavailableError(
        "Brief delivery service is not configured",
      );
    }
    return options.briefDeliveryService;
  };

  const requireActivityContextService = (): ActivityContextService => {
    if (!options.activityContextService) {
      throw new ServiceUnavailableError(
        "Activity context service is not configured",
      );
    }
    return options.activityContextService;
  };

  const requireTaskContextService = (): TaskContextService => {
    if (!options.taskContextService) {
      throw new ServiceUnavailableError(
        "Task context service is not configured",
      );
    }
    return options.taskContextService;
  };

  const assertAgentAdapterAuthorized = (
    request: FastifyRequest,
  ): void => {
    if (!options.agentAdapterToken) return;
    const authorization = request.headers.authorization;
    if (!authorization?.startsWith("Bearer ")) {
      throw new AuthenticationError("Agent adapter authentication failed");
    }
    const supplied = Buffer.from(authorization.slice("Bearer ".length));
    const expected = Buffer.from(options.agentAdapterToken);
    if (
      supplied.length !== expected.length ||
      !timingSafeEqual(supplied, expected)
    ) {
      throw new AuthenticationError("Agent adapter authentication failed");
    }
  };

  const secureEqual = (supplied: string | undefined, expected: string): boolean => {
    if (!supplied) return false;
    const suppliedBuffer = Buffer.from(supplied);
    const expectedBuffer = Buffer.from(expected);
    return (
      suppliedBuffer.length === expectedBuffer.length &&
      timingSafeEqual(suppliedBuffer, expectedBuffer)
    );
  };

  const requireControlService = (): ControlPlaneService => {
    if (!options.controlPlaneService || !options.controlUserId || !controlSession) {
      throw new ServiceUnavailableError("Control plane is not configured");
    }
    return options.controlPlaneService;
  };

  const requireControlAuthorized = (request: FastifyRequest): void => {
    if (!controlSession) {
      throw new ServiceUnavailableError("Control plane is not configured");
    }
    const cookies = Object.fromEntries(
      (request.headers.cookie ?? "")
        .split(";")
        .map((part) => part.trim().split("=", 2))
        .filter(([key, value]) => Boolean(key && value)),
    );
    const rawCsrf = request.headers["x-pil-control-csrf"];
    const suppliedCsrf = Array.isArray(rawCsrf) ? rawCsrf[0] : rawCsrf;
    if (
      !secureEqual(cookies.pil_control_session, controlSession.session) ||
      !secureEqual(suppliedCsrf, controlSession.csrf)
    ) {
      throw new AuthenticationError("Control plane authentication failed");
    }
  };

  const getControlUser = async () => {
    requireControlService();
    const user = await repository.getUser(options.controlUserId!);
    if (!user) throw new NotFoundError("Control plane user not found");
    return user;
  };

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof z.ZodError) {
      return reply.code(400).send({
        error: "VALIDATION_ERROR",
        message: "Request validation failed",
        details: error.issues,
      });
    }
    if (error instanceof ValidationError) {
      return reply
        .code(400)
        .send({ error: "VALIDATION_ERROR", message: error.message });
    }
    if (error instanceof AuthenticationError) {
      return reply
        .code(401)
        .header("www-authenticate", "Bearer")
        .send({ error: "UNAUTHORIZED", message: error.message });
    }
    if (error instanceof NotFoundError) {
      return reply
        .code(404)
        .send({ error: "NOT_FOUND", message: error.message });
    }
    if (error instanceof ConflictError) {
      return reply
        .code(409)
        .send({ error: "CONFLICT", message: error.message });
    }
    if (error instanceof UpstreamError) {
      return reply
        .code(502)
        .send({ error: "UPSTREAM_ERROR", message: error.message });
    }
    if (error instanceof ServiceUnavailableError) {
      return reply
        .code(503)
        .send({ error: "SERVICE_UNAVAILABLE", message: error.message });
    }
    const frameworkStatusCode =
      typeof error === "object" &&
      error !== null &&
      "statusCode" in error &&
      typeof error.statusCode === "number"
        ? error.statusCode
        : null;
    if (
      frameworkStatusCode !== null &&
      frameworkStatusCode >= 400 &&
      frameworkStatusCode < 500
    ) {
      return reply.code(frameworkStatusCode).send({
        error: "REQUEST_ERROR",
        message: error instanceof Error ? error.message : "Invalid request",
      });
    }

    app.log.error(error);
    return reply
      .code(500)
      .send({ error: "INTERNAL_ERROR", message: "Unexpected server error" });
  });

  app.get("/control", async (_request, reply) => {
    requireControlService();
    reply
      .header(
        "content-security-policy",
        "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
      )
      .header("x-frame-options", "DENY")
      .header("referrer-policy", "no-referrer")
      .header("cache-control", "no-store")
      .header("set-cookie", `pil_control_session=${controlSession!.session}; Path=/; HttpOnly; SameSite=Strict; Max-Age=86400`)
      .type("text/html; charset=utf-8");
    return renderControlPage(controlSession!.csrf);
  });

  app.get("/v1/control/snapshot", async (request) => {
    requireControlAuthorized(request);
    const user = await getControlUser();
    return { data: await requireControlService().snapshot(user) };
  });

  app.post("/v1/control/contexts", async (request, reply) => {
    requireControlAuthorized(request);
    const user = await getControlUser();
    const input = controlCreateContextSchema.parse(request.body);
    const context = await requireControlService().createContext(user, {
      contextType: input.contextType,
      key: input.key,
      value: input.value,
      summary: input.summary,
      sourceType: "user",
      sourceRef: "control-plane",
      confidence: input.confidence,
      approvalStatus: "approved",
      effectiveFrom: new Date(),
      effectiveTo: input.effectiveTo ? new Date(input.effectiveTo) : null,
    });
    return reply.code(201).send({ data: context });
  });

  app.delete("/v1/control/contexts/:contextItemId", async (request) => {
    requireControlAuthorized(request);
    const { contextItemId } = controlContextParamsSchema.parse(request.params);
    const user = await getControlUser();
    return {
      data: await requireControlService().revokeContext(user, contextItemId),
    };
  });

  app.post(
    "/v1/control/candidates/:candidateId/decision",
    async (request) => {
      requireControlAuthorized(request);
      const { candidateId } = controlCandidateParamsSchema.parse(
        request.params,
      );
      const { action } = controlDecisionSchema.parse(request.body);
      const user = await getControlUser();
      return {
        data: await requireControlService().decideCandidate(
          user,
          candidateId,
          action,
        ),
      };
    },
  );

  app.get("/health", async () => ({ status: "ok" }));

  app.post("/v1/users", async (request, reply) => {
    const input = createUserSchema.parse(request.body ?? {});
    const user = await repository.createUser(input, getActor(request));
    return reply.code(201).send({ data: user });
  });

  app.get("/v1/users/:userId", async (request) => {
    const { userId } = userParamsSchema.parse(request.params);
    const user = await repository.getUser(userId);
    if (!user) throw new NotFoundError("User not found");
    return { data: user };
  });

  app.post("/v1/users/:userId/context", async (request, reply) => {
    const { userId } = userParamsSchema.parse(request.params);
    await assertUserExists(repository, userId);
    const input = createContextItemSchema.parse(request.body);
    const item = await repository.createContextItem(
      userId,
      {
        contextType: input.contextType,
        key: input.key,
        value: input.value,
        summary: input.summary,
        sourceType: input.sourceType,
        sourceRef: input.sourceRef ?? null,
        confidence: input.confidence,
        approvalStatus: input.approvalStatus,
        effectiveFrom: input.effectiveFrom
          ? new Date(input.effectiveFrom)
          : new Date(),
        effectiveTo: input.effectiveTo
          ? new Date(input.effectiveTo)
          : null,
      },
      getActor(request),
    );
    return reply.code(201).send({ data: item });
  });

  app.get("/v1/users/:userId/context", async (request) => {
    const { userId } = userParamsSchema.parse(request.params);
    await assertUserExists(repository, userId);
    const query = z
      .object({
        contextType: z.enum(contextTypes).optional(),
        status: z.enum(contextStatuses).optional(),
        approvalStatus: z.enum(approvalStatuses).optional(),
      })
      .parse(request.query);
    const items = await repository.listContextItems(userId, {
      ...(query.contextType === undefined
        ? {}
        : { contextType: query.contextType }),
      ...(query.status === undefined ? {} : { status: query.status }),
      ...(query.approvalStatus === undefined
        ? {}
        : { approvalStatus: query.approvalStatus }),
    });
    return { data: items };
  });

  app.get("/v1/users/:userId/context/relevant", async (request) => {
    const { userId } = userParamsSchema.parse(request.params);
    await assertUserExists(repository, userId);
    const query = z
      .object({
        q: z.string().min(1).max(4_000),
        limit: z.coerce.number().int().min(1).max(50).default(10),
      })
      .parse(request.query);
    const contexts = await repository.listContextItems(userId, {
      status: "active",
    });
    return {
      data: await requireRelevanceService().retrieveContexts(
        userId,
        query.q,
        contexts,
        query.limit,
      ),
    };
  });

  app.patch(
    "/v1/users/:userId/context/:contextItemId",
    async (request) => {
      const { userId, contextItemId } = contextParamsSchema.parse(
        request.params,
      );
      await assertUserExists(repository, userId);
      const input = updateContextItemSchema.parse(request.body);
      const item = await repository.supersedeContextItem(
        userId,
        contextItemId,
        {
          ...(input.value === undefined ? {} : { value: input.value }),
          ...(input.summary === undefined
            ? {}
            : { summary: input.summary }),
          ...(input.sourceRef === undefined
            ? {}
            : { sourceRef: input.sourceRef }),
          ...(input.confidence === undefined
            ? {}
            : { confidence: input.confidence }),
          ...(input.approvalStatus === undefined
            ? {}
            : { approvalStatus: input.approvalStatus }),
          ...(input.effectiveFrom === undefined
            ? {}
            : { effectiveFrom: new Date(input.effectiveFrom) }),
          ...(input.effectiveTo === undefined
            ? {}
            : {
                effectiveTo: input.effectiveTo
                  ? new Date(input.effectiveTo)
                  : null,
              }),
        },
        getActor(request),
      );
      return { data: item };
    },
  );

  app.delete(
    "/v1/users/:userId/context/:contextItemId",
    async (request) => {
      const { userId, contextItemId } = contextParamsSchema.parse(
        request.params,
      );
      await assertUserExists(repository, userId);
      const item = await repository.revokeContextItem(
        userId,
        contextItemId,
        getActor(request),
      );
      return { data: item };
    },
  );

  app.post(
    "/v1/users/:userId/source-connections",
    async (request, reply) => {
      const { userId } = userParamsSchema.parse(request.params);
      await assertUserExists(repository, userId);
      const input = createSourceConnectionSchema.parse(request.body);
      if (!options.feedSource) {
        throw new ServiceUnavailableError("Feed connector is not configured");
      }
      const feedUrl = new URL(input.feedUrl).toString();
      await options.feedSource.assertSafeUrl(feedUrl);
      const connection = await repository.createSourceConnection(
        userId,
        { ...input, feedUrl },
        getActor(request),
      );
      return reply.code(201).send({ data: connection });
    },
  );

  app.get("/v1/users/:userId/source-connections", async (request) => {
    const { userId } = userParamsSchema.parse(request.params);
    await assertUserExists(repository, userId);
    return { data: await repository.listSourceConnections(userId) };
  });

  app.post(
    "/v1/users/:userId/source-connections/:connectionId/sync",
    async (request) => {
      const { userId, connectionId } = sourceConnectionParamsSchema.parse(
        request.params,
      );
      await assertUserExists(repository, userId);
      if (!options.feedSource) {
        throw new ServiceUnavailableError("Feed connector is not configured");
      }
      const connection = await repository.getSourceConnection(
        userId,
        connectionId,
      );
      if (!connection) throw new NotFoundError("Source connection not found");
      if (connection.status === "revoked") {
        throw new ConflictError("Revoked source connection cannot be synced");
      }

      try {
        const fetched = await options.feedSource.fetchFeed({
          feedUrl: connection.feedUrl,
          etag: connection.etag,
          lastModified: connection.lastModified,
        });
        const counts = { created: 0, updated: 0, unchanged: 0 };
        const changedItemIds: string[] = [];
        for (const item of fetched.items) {
          const result = await repository.upsertSourceItem(
            userId,
            connectionId,
            item,
          );
          counts[result.status] += 1;
          if (result.status !== "unchanged") {
            changedItemIds.push(result.item.id);
          }
        }
        const syncedAt = new Date();
        const updatedConnection = await repository.completeSourceSync(
          userId,
          connectionId,
          {
            syncedAt,
            etag: fetched.etag,
            lastModified: fetched.lastModified,
            received: fetched.items.length,
            ...counts,
            notModified: fetched.notModified,
          },
          getActor(request),
        );
        return {
          data: {
            connection: updatedConnection,
            received: fetched.items.length,
            ...counts,
            changedItemIds,
            notModified: fetched.notModified,
          },
        };
      } catch (error) {
        await repository.failSourceSync(
          userId,
          connectionId,
          error instanceof Error ? error.message : "Unknown feed sync error",
        );
        throw error;
      }
    },
  );

  app.delete(
    "/v1/users/:userId/source-connections/:connectionId",
    async (request) => {
      const { userId, connectionId } = sourceConnectionParamsSchema.parse(
        request.params,
      );
      await assertUserExists(repository, userId);
      return {
        data: await repository.revokeSourceConnection(
          userId,
          connectionId,
          getActor(request),
        ),
      };
    },
  );

  app.get("/v1/users/:userId/source-items", async (request) => {
    const { userId } = userParamsSchema.parse(request.params);
    await assertUserExists(repository, userId);
    const query = z
      .object({
        connectionId: uuidSchema.optional(),
        limit: z.coerce.number().int().min(1).max(200).default(50),
      })
      .parse(request.query);
    const items = await repository.listSourceItems(userId, {
      ...(query.connectionId === undefined
        ? {}
        : { connectionId: query.connectionId }),
      limit: query.limit,
    });
    return { data: items };
  });

  app.post(
    "/v1/users/:userId/relevance-evaluations/run",
    async (request) => {
      const { userId } = userParamsSchema.parse(request.params);
      await assertUserExists(repository, userId);
      const input = z
        .object({
          connectionId: uuidSchema.optional(),
          sourceItemIds: z
            .array(uuidSchema)
            .min(1)
            .max(100)
            .refine(
              (ids) => new Set(ids).size === ids.length,
              "sourceItemIds must be unique",
            )
            .optional(),
          limit: z.number().int().min(1).max(100).default(50),
        })
        .refine(
          (value) => !(value.connectionId && value.sourceItemIds),
          "connectionId and sourceItemIds cannot be combined",
        )
        .parse(request.body ?? {});

      if (input.connectionId) {
        const connection = await repository.getSourceConnection(
          userId,
          input.connectionId,
        );
        if (!connection) {
          throw new NotFoundError("Source connection not found");
        }
      }
      const sourceItems = input.sourceItemIds
        ? (
            await Promise.all(
              input.sourceItemIds.map((sourceItemId) =>
                repository.getSourceItem(userId, sourceItemId),
              ),
            )
          ).filter((item) => item !== null)
        : await repository.listSourceItems(userId, {
            ...(input.connectionId === undefined
              ? {}
              : { connectionId: input.connectionId }),
            limit: input.limit,
          });
      if (
        input.sourceItemIds &&
        sourceItems.length !== input.sourceItemIds.length
      ) {
        throw new NotFoundError("One or more source items were not found");
      }

      const contexts = await repository.listContextItems(userId, {
        status: "active",
      });
      const now = new Date();
      const evaluations = [];
      const relevanceService = requireRelevanceService();
      const chronologicalSourceItems = [...sourceItems].sort(
        (left, right) =>
          (left.publishedAt?.getTime() ?? left.fetchedAt.getTime()) -
            (right.publishedAt?.getTime() ?? right.fetchedAt.getTime()) ||
          left.id.localeCompare(right.id),
      );
      for (const sourceItem of chronologicalSourceItems) {
        evaluations.push(
          await repository.upsertRelevanceEvaluation(
            userId,
            await relevanceService.evaluateSourceItem(
              userId,
              sourceItem,
              contexts,
              now,
            ),
            getActor(request),
          ),
        );
      }
      evaluations.sort((left, right) => right.score - left.score);
      return {
        data: {
          evaluated: evaluations.length,
          contextCount: contexts.length,
          scoringVersion: relevanceService.scoringVersion,
          evaluations,
        },
      };
    },
  );

  app.get("/v1/users/:userId/relevance-evaluations", async (request) => {
    const { userId } = userParamsSchema.parse(request.params);
    await assertUserExists(repository, userId);
    const query = z
      .object({
        sourceItemId: uuidSchema.optional(),
        minimumScore: z.coerce.number().min(0).max(1).optional(),
        scoringVersion: z.string().min(1).max(64).optional(),
        limit: z.coerce.number().int().min(1).max(200).default(50),
      })
      .parse(request.query);
    return {
      data: await repository.listRelevanceEvaluations(userId, {
        ...(query.sourceItemId === undefined
          ? {}
          : { sourceItemId: query.sourceItemId }),
        ...(query.minimumScore === undefined
          ? {}
          : { minimumScore: query.minimumScore }),
        ...(query.scoringVersion === undefined
          ? {}
          : { scoringVersion: query.scoringVersion }),
        limit: query.limit,
      }),
    };
  });

  app.post("/v1/users/:userId/briefs/generate", async (request, reply) => {
    const { userId } = userParamsSchema.parse(request.params);
    const user = await repository.getUser(userId);
    if (!user) throw new NotFoundError("User not found");
    const input = z
      .object({
        briefDate: briefDateSchema.optional(),
        minimumScore: z.number().min(0).max(1).default(0.45),
        candidateLimit: z.number().int().min(1).max(50).default(12),
        itemLimit: z.number().int().min(1).max(5).default(5),
      })
      .parse(request.body ?? {});
    const result = await requireBriefService().generate(
      user,
      {
        ...(input.briefDate ? { briefDate: input.briefDate } : {}),
        minimumScore: input.minimumScore,
        candidateLimit: input.candidateLimit,
        itemLimit: input.itemLimit,
      },
      getActor(request),
    );
    return reply.code(result.created ? 201 : 200).send({ data: result });
  });

  app.get("/v1/users/:userId/briefs/today", async (request) => {
    const { userId } = userParamsSchema.parse(request.params);
    const user = await repository.getUser(userId);
    if (!user) throw new NotFoundError("User not found");
    return { data: await requireBriefService().getToday(user) };
  });

  app.get("/v1/users/:userId/briefs/:briefDate", async (request) => {
    const { userId, briefDate } = briefParamsSchema.parse(request.params);
    await assertUserExists(repository, userId);
    return {
      data: await requireBriefService().getByDate(userId, briefDate),
    };
  });

  app.post(
    "/v1/users/:userId/delivery-channels",
    async (request, reply) => {
      const { userId } = userParamsSchema.parse(request.params);
      const user = await repository.getUser(userId);
      if (!user) throw new NotFoundError("User not found");
      const input = createDeliveryChannelSchema.parse(request.body);
      const channel = await requireBriefDeliveryService().createChannel(
        userId,
        {
          channelType: input.channelType,
          destination: input.destination,
          scheduleLocalTime: input.scheduleLocalTime,
          timezone: input.timezone ?? user.timezone,
          minimumScore: input.minimumScore,
          maxItems: input.maxItems,
        },
        getActor(request),
      );
      return reply.code(201).send({ data: channel });
    },
  );

  app.get("/v1/users/:userId/delivery-channels", async (request) => {
    const { userId } = userParamsSchema.parse(request.params);
    await assertUserExists(repository, userId);
    return {
      data: await requireBriefDeliveryService().listChannels(userId),
    };
  });

  app.delete(
    "/v1/users/:userId/delivery-channels/:channelId",
    async (request) => {
      const { userId, channelId } = deliveryChannelParamsSchema.parse(
        request.params,
      );
      await assertUserExists(repository, userId);
      return {
        data: await requireBriefDeliveryService().disableChannel(
          userId,
          channelId,
          getActor(request),
        ),
      };
    },
  );

  app.get("/v1/users/:userId/brief-deliveries", async (request) => {
    const { userId } = userParamsSchema.parse(request.params);
    await assertUserExists(repository, userId);
    const { limit } = z
      .object({
        limit: z.coerce.number().int().min(1).max(200).default(50),
      })
      .parse(request.query);
    return {
      data: await requireBriefDeliveryService().listDeliveries(
        userId,
        limit,
      ),
    };
  });

  app.post(
    "/v1/users/:userId/briefs/:briefDate/deliver",
    async (request) => {
      const { userId, briefDate } = briefParamsSchema.parse(request.params);
      const user = await repository.getUser(userId);
      if (!user) throw new NotFoundError("User not found");
      const brief = await requireBriefService().getByDate(userId, briefDate);
      return {
        data: await requireBriefDeliveryService().deliverDue(user, brief),
      };
    },
  );

  app.post(
    "/v1/users/:userId/agent-context/resolve",
    async (request) => {
      assertAgentAdapterAuthorized(request);
      const { userId } = userParamsSchema.parse(request.params);
      const user = await repository.getUser(userId);
      if (!user) throw new NotFoundError("User not found");
      const input = resolveAgentContextSchema.parse(request.body);
      return {
        data: await requireAgentContextService().resolve(user, input),
      };
    },
  );

  app.post(
    "/v1/users/:userId/context-exposures/search",
    async (request) => {
      assertAgentAdapterAuthorized(request);
      const { userId } = userParamsSchema.parse(request.params);
      const user = await repository.getUser(userId);
      if (!user) throw new NotFoundError("User not found");
      const input = taskContextSearchSchema.parse(request.body);
      return {
        data: await requireTaskContextService().search(user, input),
      };
    },
  );

  app.post(
    "/v1/users/:userId/context-usage-outcomes",
    async (request, reply) => {
      assertAgentAdapterAuthorized(request);
      const { userId } = userParamsSchema.parse(request.params);
      const user = await repository.getUser(userId);
      if (!user) throw new NotFoundError("User not found");
      const input = taskContextOutcomeSchema.parse(request.body);
      const result = await requireTaskContextService().recordOutcome(
        user,
        {
          ...input,
          reportedAt: new Date(input.reportedAt),
        },
      );
      return reply.code(result.created ? 202 : 200).send({ data: result });
    },
  );

  app.post("/v1/users/:userId/agent-events", async (request, reply) => {
    assertAgentAdapterAuthorized(request);
    const { userId } = userParamsSchema.parse(request.params);
    await assertUserExists(repository, userId);
    const input = z
      .object({
        events: z.array(agentHookEventSchema).min(1).max(100),
      })
      .parse(request.body);
    const results = await requireAgentHookService().recordBatch(
      userId,
      input.events.map((event) => ({
        ...event,
        observedAt: new Date(event.observedAt),
      })),
      getActor(request),
    );
    return reply.code(202).send({
      data: {
        accepted: results.length,
        created: results.filter((result) => result.created).length,
        duplicate: results.filter((result) => !result.created).length,
        results,
      },
    });
  });

  app.post(
    "/v1/users/:userId/activity-observations",
    async (request, reply) => {
      assertAgentAdapterAuthorized(request);
      const { userId } = userParamsSchema.parse(request.params);
      await assertUserExists(repository, userId);
      const input = z
        .object({
          observations: z.array(activityObservationSchema).min(1).max(100),
        })
        .parse(request.body);
      const result = await requireActivityContextService().record(
        userId,
        input.observations.map((observation) => ({
          ...observation,
          observedAt: new Date(observation.observedAt),
        })),
      );
      return reply.code(202).send({ data: result });
    },
  );

  app.post(
    "/v1/users/:userId/activity-context/consolidate",
    async (request) => {
      const { userId } = userParamsSchema.parse(request.params);
      const user = await repository.getUser(userId);
      if (!user) throw new NotFoundError("User not found");
      const input = z
        .object({
          localDate: briefDateSchema,
        })
        .parse(request.body);
      return {
        data: await requireActivityContextService().consolidate(
          user,
          input.localDate,
        ),
      };
    },
  );

  app.post(
    "/v1/users/:userId/context-candidate-directives",
    async (request, reply) => {
      assertAgentAdapterAuthorized(request);
      const { userId } = userParamsSchema.parse(request.params);
      const user = await repository.getUser(userId);
      if (!user) throw new NotFoundError("User not found");
      const input = z
        .object({
          directives: z
            .array(contextCandidateDirectiveSchema)
            .min(1)
            .max(20),
        })
        .parse(request.body);
      const results = await requireActivityContextService().applyDirectives(
        user,
        input.directives.map((directive) => ({
          ...directive,
          observedAt: new Date(directive.observedAt),
        })),
      );
      return reply.code(202).send({
        data: {
          accepted: results.length,
          created: results.filter((result) => result.created).length,
          duplicate: results.filter((result) => !result.created).length,
          results,
        },
      });
    },
  );

  app.get("/v1/users/:userId/audit-events", async (request) => {
    const { userId } = userParamsSchema.parse(request.params);
    await assertUserExists(repository, userId);
    const { limit } = z
      .object({
        limit: z.coerce.number().int().min(1).max(200).default(50),
      })
      .parse(request.query);
    const events = await repository.listAuditEvents(userId, limit);
    return { data: events };
  });

  return app;
}
