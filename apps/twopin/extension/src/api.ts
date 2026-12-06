import type { Changes, Config, PushOp, RemoteApi } from "./types.js";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

const trim = (s: string) => s.replace(/\/+$/, "");

export async function call<T>(cfg: Pick<Config, "base" | "apiKey">, path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${trim(cfg.base)}/apps/twopin/api${path}`, {
    ...init,
    headers: { "x-api-key": cfg.apiKey, "content-type": "application/json", ...(init?.headers ?? {}) },
  });
  if (!res.ok) {
    let detail = await res.text();
    try {
      detail = JSON.parse(detail).error ?? detail;
    } catch {
      /* raw */
    }
    throw new ApiError(res.status, `${res.status}: ${detail}`);
  }
  return res.json() as Promise<T>;
}

export function remoteApi(cfg: Config): RemoteApi {
  return {
    changes: (since) => call<Changes>(cfg, `/sync/changes?since=${since}`),
    push: async (ops: PushOp[]) => {
      const errors: { index: number; error: string }[] = [];
      // Chunk big first-time uploads; ids are client-generated so a retried chunk is harmless.
      for (let i = 0; i < ops.length; i += 200) {
        const r = await call<{ errors: { index: number; error: string }[] }>(cfg, "/sync/push", {
          method: "POST",
          body: JSON.stringify({ ops: ops.slice(i, i + 200) }),
        });
        for (const e of r.errors) errors.push({ index: e.index + i, error: e.error });
      }
      return { errors };
    },
  };
}

// ---- Deleted-folder management (used by the full-page UI) -------------------------------------------------------
export interface DeletedBookmark {
  id: string;
  folderId: string | null;
  url: string;
  title: string | null;
  createdAt: string;
}
export interface DeletedFolder {
  id: string;
  parentId: string | null;
  name: string;
  systemKind: string | null;
}
export const deletedApi = {
  async list(cfg: Config) {
    const folders = await call<DeletedFolder[]>(cfg, "/bookmark-folders");
    const del = folders.find((f) => f.systemKind === "deleted");
    if (!del) return { bookmarks: [] as DeletedBookmark[], folders: [] as DeletedFolder[], deletedId: null as string | null };
    const inside = new Set([del.id]);
    for (let grew = true; grew;) {
      grew = false;
      for (const f of folders)
        if (f.parentId && inside.has(f.parentId) && !inside.has(f.id)) {
          inside.add(f.id);
          grew = true;
        }
    }
    const bookmarks = await call<DeletedBookmark[]>(cfg, `/bookmarks?folderId=${del.id}`);
    return { bookmarks, folders: folders.filter((f) => inside.has(f.id) && f.id !== del.id), deletedId: del.id };
  },
  restore: (cfg: Config, ids: { bookmarkIds?: string[]; folderIds?: string[] }) =>
    call<{ restored: number }>(cfg, "/sync/deleted/restore", { method: "POST", body: JSON.stringify(ids) }),
  purge: (cfg: Config, ids: { bookmarkIds?: string[]; folderIds?: string[] } = {}) =>
    call<{ purged: number }>(cfg, "/sync/deleted/purge", { method: "POST", body: JSON.stringify(ids) }),
};
