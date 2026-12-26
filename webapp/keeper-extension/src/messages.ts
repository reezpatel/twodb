import { KeeperApiError } from "./api/client";
import type { IssueChoice, RootChoice } from "./api/keeper.generated";
import type { KeeperState } from "./state";
import type { SaveDraft } from "./sync/engine";

export type Request =
  | { type: "state" }
  | { type: "capture" }
  | { type: "roots" }
  | { type: "pair.start"; server: string; name: string }
  | { type: "pair.permission" }
  | { type: "pair.poll" }
  | { type: "sync" }
  | { type: "overview" }
  | { type: "roots.save"; roots: RootChoice[] }
  | { type: "save"; draft: SaveDraft; id?: string }
  | { type: "draft.retry"; id: string }
  | { type: "draft.discard"; id: string }
  | { type: "search"; text: string; scope: "all" | "bookmarks" | "pins" }
  | { type: "issue.resolve"; issue: KeeperState["issues"][number]; choice: IssueChoice }
  | { type: "disconnect" }
  | { type: "connect" }
  | { type: "revoke" }
  | { type: "reset" }
  | { type: "options.open" }
  | { type: "open"; url: string };

export type Response<T = unknown> = { ok: true; value: T } | { ok: false; error: { code: string; message: string } };
export async function message<T>(request: Request): Promise<T> {
  const response = await chrome.runtime.sendMessage(request) as Response<T>;
  if (!response?.ok) throw new KeeperApiError(response?.error?.code ?? "connection.lost", response?.error?.message ?? "Keeper's background worker did not answer.");
  return response.value;
}
