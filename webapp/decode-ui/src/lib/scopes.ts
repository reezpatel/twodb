import type { Space } from "@twodb/app-kit/lib";
import type { Overview, Scope } from "../api/decode.ts";

/** Also the value in a list of choices. */
export const keyOf = (s: Scope) => `${s.kind}:${s.kind === "agent" ? s.name : s.id}`;

export interface Titles {
  spaces: readonly Space[];
  title: (s: Scope) => string;
  about: (s: Scope) => string | undefined;
  /** The other way round. */
  scope: (key: string) => Scope | undefined;
}
export function titlesOf(shared: Pick<Overview, "folders" | "workers" | "agents" | "subagents">, spaces: readonly Space[]): Titles {
  const folder = (id: string) => shared.folders.find((f) => f.folder.id === id)?.folder;
  const machine = (id: string) => shared.workers.find((w) => w.id === id)?.name ?? "?";
  return {
    spaces,
    title(s) {
      switch (s.kind) {
        case "space":
          return spaces.find((x) => x.id === s.id)?.name ?? "A deleted space";
        case "folder": {
          const f = folder(s.id);
          // The server does not tell which one it is.
          return f ? `${f.title ?? f.name}, ${machine(f.worker_id)}` : "Another folder";
        }
        case "agent":
          return shared.agents.find((a) => a.name === s.name)?.title ?? "A deleted agent";
        case "subagent":
          return shared.subagents.find((a) => a.id === s.id)?.name ?? "A deleted sub-agent";
      }
    },
    about(s) {
      if (s.kind === "folder") return folder(s.id)?.path ?? "Of another member, or not in the list any more";
      if (s.kind === "agent") return s.name.split("/")[0]!.replace(/^./, (c) => c.toUpperCase());
      return undefined;
    },
    scope(key) {
      const at = key.indexOf(":");
      const [kind, id] = [key.slice(0, at), key.slice(at + 1)];
      return kind === "agent" ? { kind, name: id } : kind === "space" || kind === "folder" || kind === "subagent" ? ({ kind, id } as Scope) : undefined;
    },
  };
}
/** Workers from before this told no real version. */
export const hasScopes = (version: string) => version !== "0.1.0";
/** For the filter of a list: what is used at all, without what is for all. */
export function used(items: readonly { scopes: Scope[] | null }[]): Scope[] {
  const all = new Map(items.flatMap((i) => i.scopes ?? []).map((s) => [keyOf(s), s]));
  return [...all.values()];
}
