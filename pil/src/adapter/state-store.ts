import { createHash, randomUUID } from "node:crypto";
import {
  mkdir,
  readFile,
  readdir,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import type {
  QueuedAgentEvent,
  QueuedActivityObservation,
  QueuedContextCandidateDirective,
  SessionState,
} from "./types.js";

function hash(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export class AdapterStateStore {
  private readonly sessionsDirectory: string;
  private readonly queueDirectory: string;
  private readonly activityQueueDirectory: string;
  private readonly directiveQueueDirectory: string;

  constructor(private readonly stateDirectory: string) {
    this.sessionsDirectory = join(stateDirectory, "sessions");
    this.queueDirectory = join(stateDirectory, "queue");
    this.activityQueueDirectory = join(stateDirectory, "activity-queue");
    this.directiveQueueDirectory = join(stateDirectory, "directive-queue");
  }

  async initialize(): Promise<void> {
    await mkdir(this.sessionsDirectory, { recursive: true, mode: 0o700 });
    await mkdir(this.queueDirectory, { recursive: true, mode: 0o700 });
    await mkdir(this.activityQueueDirectory, {
      recursive: true,
      mode: 0o700,
    });
    await mkdir(this.directiveQueueDirectory, {
      recursive: true,
      mode: 0o700,
    });
  }

  private sessionPath(sessionId: string): string {
    return join(this.sessionsDirectory, `${hash(sessionId)}.json`);
  }

  async readSession(sessionId: string): Promise<SessionState> {
    try {
      return JSON.parse(
        await readFile(this.sessionPath(sessionId), "utf8"),
      ) as SessionState;
    } catch {
      return {
        sessionId,
        activeTaskId: null,
        activeTraceIds: [],
        seenTraceIds: [],
        activeTaskSummary: null,
        activeTaskFingerprint: null,
        activeProjectRef: null,
        updatedAt: new Date(0).toISOString(),
      };
    }
  }

  async writeSession(state: SessionState): Promise<void> {
    const path = this.sessionPath(state.sessionId);
    const temporaryPath = `${path}.${randomUUID()}.tmp`;
    await writeFile(temporaryPath, JSON.stringify(state), {
      encoding: "utf8",
      mode: 0o600,
    });
    await rename(temporaryPath, path);
  }

  async enqueue(event: QueuedAgentEvent): Promise<void> {
    const path = join(
      this.queueDirectory,
      `${hash(event.idempotencyKey)}.json`,
    );
    try {
      await writeFile(path, JSON.stringify(event), {
        encoding: "utf8",
        mode: 0o600,
        flag: "wx",
      });
    } catch (error) {
      if (
        error instanceof Error &&
        "code" in error &&
        error.code === "EEXIST"
      ) {
        return;
      }
      throw error;
    }
  }

  async enqueueActivity(
    observation: QueuedActivityObservation,
  ): Promise<void> {
    const path = join(
      this.activityQueueDirectory,
      `${hash(observation.idempotencyKey)}.json`,
    );
    try {
      await writeFile(path, JSON.stringify(observation), {
        encoding: "utf8",
        mode: 0o600,
        flag: "wx",
      });
    } catch (error) {
      if (
        error instanceof Error &&
        "code" in error &&
        error.code === "EEXIST"
      ) {
        return;
      }
      throw error;
    }
  }

  async readBatch(limit = 100): Promise<
    Array<{ path: string; event: QueuedAgentEvent }>
  > {
    const names = (await readdir(this.queueDirectory))
      .filter((name) => name.endsWith(".json"))
      .sort()
      .slice(0, limit);
    const records = await Promise.all(
      names.map(async (name) => {
        const path = join(this.queueDirectory, name);
        try {
          return {
            path,
            event: JSON.parse(
              await readFile(path, "utf8"),
            ) as QueuedAgentEvent,
          };
        } catch {
          await unlink(path).catch(() => undefined);
          return null;
        }
      }),
    );
    return records.filter(
      (
        record,
      ): record is { path: string; event: QueuedAgentEvent } =>
        record !== null,
    );
  }

  async readActivityBatch(limit = 100): Promise<
    Array<{ path: string; observation: QueuedActivityObservation }>
  > {
    const names = (await readdir(this.activityQueueDirectory))
      .filter((name) => name.endsWith(".json"))
      .sort()
      .slice(0, limit);
    const records = await Promise.all(
      names.map(async (name) => {
        const path = join(this.activityQueueDirectory, name);
        try {
          return {
            path,
            observation: JSON.parse(
              await readFile(path, "utf8"),
            ) as QueuedActivityObservation,
          };
        } catch {
          await unlink(path).catch(() => undefined);
          return null;
        }
      }),
    );
    return records.filter(
      (
        record,
      ): record is {
        path: string;
        observation: QueuedActivityObservation;
      } => record !== null,
    );
  }

  async enqueueDirective(
    directive: QueuedContextCandidateDirective,
  ): Promise<void> {
    const path = join(
      this.directiveQueueDirectory,
      `${hash(directive.idempotencyKey)}.json`,
    );
    try {
      await writeFile(path, JSON.stringify(directive), {
        encoding: "utf8",
        mode: 0o600,
        flag: "wx",
      });
    } catch (error) {
      if (
        error instanceof Error &&
        "code" in error &&
        error.code === "EEXIST"
      ) {
        return;
      }
      throw error;
    }
  }

  async readDirectiveBatch(limit = 100): Promise<
    Array<{ path: string; directive: QueuedContextCandidateDirective }>
  > {
    const names = (await readdir(this.directiveQueueDirectory))
      .filter((name) => name.endsWith(".json"))
      .sort()
      .slice(0, limit);
    const records = await Promise.all(
      names.map(async (name) => {
        const path = join(this.directiveQueueDirectory, name);
        try {
          return {
            path,
            directive: JSON.parse(
              await readFile(path, "utf8"),
            ) as QueuedContextCandidateDirective,
          };
        } catch {
          await unlink(path).catch(() => undefined);
          return null;
        }
      }),
    );
    return records.filter(
      (
        record,
      ): record is {
        path: string;
        directive: QueuedContextCandidateDirective;
      } => record !== null,
    );
  }

  async remove(paths: string[]): Promise<void> {
    await Promise.all(paths.map((path) => unlink(path).catch(() => undefined)));
  }
}
