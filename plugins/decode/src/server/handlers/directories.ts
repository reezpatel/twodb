import { Effect } from "effect";
import { HostError } from "@twodb/plugin-sdk/server";
import { invalid, notFound } from "../errors.js";
import { checkpointOut, directoryOut } from "../domain/serializers.js";
import { resolveSpace } from "../scope.js";
import type { ProjectSettings } from "../repository.js";
import { parseJson } from "../repository.js";
import { handler, idOf, type Handler } from "./util.js";

export interface DirectoryRef {
  runner: string;
  directory: string;
  spaceId: string;
  sessions: number;
  id?: string;
  title?: string;
  defaultModel?: string | null;
  projectSettings?: unknown;
}

export const directoryHandlers: Record<string, Handler> = {
  "directories.registered.list": handler(({ repo, workspaceId }) => Effect.map(repo.listDirectories(workspaceId), (rows) => rows.map(directoryOut))),

  "directories.create": handler(({ repo, workspaceId, scope, body }) =>
    Effect.gen(function* () {
      const runner = typeof body.runner === "string" ? body.runner : "";
      const path = typeof body.path === "string" ? body.path : "";
      if (!runner || !path) return yield* Effect.fail(invalid("runner and path required"));
      const spaceId = resolveSpace(scope, body.spaceId);
      const existing = yield* repo.getDirectoryByPath(workspaceId, runner, path);
      // Legacy 409 also carried the existing row; the UI only shows the message.
      if (existing) return yield* Effect.fail(new HostError({ code: "conflict", message: "directory already registered", retryable: false }));
      const row = yield* repo.createDirectory({
        workspaceId,
        spaceId,
        runner,
        path,
        title: typeof body.title === "string" ? body.title : undefined,
        defaultModel: (body.defaultModel as string | null | undefined) ?? null,
        projectSettings: body.projectSettings as ProjectSettings | undefined,
      });
      return directoryOut(row);
    }),
  ),

  "directories.update": handler(({ repo, workspaceId, body }) =>
    Effect.gen(function* () {
      const id = yield* idOf(body);
      yield* repo.updateDirectory(workspaceId, id, {
        title: body.title as string | undefined,
        defaultModel: body.defaultModel as string | null | undefined,
        spaceId: body.spaceId as string | undefined,
        projectSettings: body.projectSettings as ProjectSettings | undefined,
      });
      const row = yield* repo.getDirectory(workspaceId, id);
      return row ? directoryOut(row) : yield* Effect.fail(notFound());
    }),
  ),

  "directories.delete": handler(({ repo, workspaceId, body }) =>
    Effect.gen(function* () {
      return { ok: yield* repo.deleteDirectory(workspaceId, yield* idOf(body)) };
    }),
  ),

  /** Registered directories and implicit directories derived from sessions. */
  "directories.list": handler(({ repo, workspaceId }) =>
    Effect.gen(function* () {
      const registered = yield* repo.listDirectories(workspaceId);
      const byPath = new Map(registered.map((d) => [`${d.runner}:${d.path}`, d]));
      const dirs = new Map<string, DirectoryRef>(
        registered.map((d) => [
          `${d.runner}:${d.path}`,
          {
            runner: d.runner,
            directory: d.path,
            spaceId: d.space_id,
            sessions: 0,
            id: d.id,
            title: d.title,
            defaultModel: d.default_model,
            projectSettings: parseJson<unknown>(d.project_settings_json || "{}", {}),
          },
        ]),
      );
      const rows = yield* repo.listSessions(workspaceId, {});
      for (const s of rows) {
        const key = `${s.runner}:${s.directory}`;
        const existing = dirs.get(key);
        if (existing) existing.sessions += 1;
        else {
          const reg = byPath.get(key);
          dirs.set(key, {
            runner: s.runner,
            directory: s.directory,
            spaceId: s.space_id,
            sessions: 1,
            id: reg?.id,
            title: reg?.title,
            defaultModel: reg?.default_model,
            projectSettings: reg ? parseJson<unknown>(reg.project_settings_json || "{}", {}) : undefined,
          });
        }
      }
      return [...dirs.values()];
    }),
  ),

  "sessions.checkpoints.list": handler(({ repo, workspaceId, body }) =>
    Effect.gen(function* () {
      const rows = yield* repo.listCheckpoints(workspaceId, yield* idOf(body));
      return rows.map(checkpointOut);
    }),
  ),
};
