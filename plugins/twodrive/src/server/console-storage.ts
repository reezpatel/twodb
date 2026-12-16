import { Effect } from "effect";
import { ulid } from "ulid";
import { consoleS3Config } from "./storage/registry.js";
import * as repo from "./repository.js";

export const CONSOLE_STORAGE_NAME = "Console storage";
export const CONSOLE_STORAGE_PREFIX = "console";

/** Fixed internal IDs make first-use provisioning idempotent across concurrent requests. */
const consoleBackendId = (workspaceId: string) => `console-backend-${workspaceId}`;
const consoleStorageId = (workspaceId: string) => `console-storage-${workspaceId}`;

/**
 * A workspace always has a Console-backed default drive. Console owns the S3
 * bucket and credentials; TwoDrive stores only workspace routing. Existing
 * defaults, local/legacy backends, prefixes and app overrides are preserved.
 */
export const ensureConsoleStorage = (sql: repo.Db, workspaceId: string) =>
  Effect.gen(function* () {
    const backendId = consoleBackendId(workspaceId);
    yield* repo.insertConsoleBackend(sql, workspaceId, {
      id: backendId,
      name: "console-default-storage",
      type: "s3",
      config: consoleS3Config(backendId),
      enabled: true,
    });
    const storageId = consoleStorageId(workspaceId);
    yield* repo.insertConsoleStorage(sql, workspaceId, {
      id: storageId,
      backendId,
      name: CONSOLE_STORAGE_NAME,
      prefix: CONSOLE_STORAGE_PREFIX,
    });
    const defaultId = yield* repo.getDefaultStorageId(sql, workspaceId);
    if (!defaultId) yield* repo.setDefaultStorageId(sql, workspaceId, storageId);
    return { backendId, storageId };
  });
