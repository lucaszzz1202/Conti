import Fastify, {
  type FastifyInstance,
  type FastifyRequest,
} from "fastify";
import { z } from "zod";
import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from "./domain/errors.js";
import {
  approvalStatuses,
  contextStatuses,
  contextTypes,
  sourceTypes,
  type Actor,
} from "./domain/types.js";
import type { PilRepository } from "./repositories/pil-repository.js";

const uuidSchema = z.string().uuid();
const dateSchema = z.iso.datetime({ offset: true });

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
  logger?: boolean;
}

export function buildApp(options: BuildAppOptions): FastifyInstance {
  const app = Fastify({ logger: options.logger ?? false });
  const { repository } = options;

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

    app.log.error(error);
    return reply
      .code(500)
      .send({ error: "INTERNAL_ERROR", message: "Unexpected server error" });
  });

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
