import type { ThemeInfo } from "../api/layers.ts";
import type { Drawn } from "../board/Drawings.tsx";
import type { Files } from "../board/ExportDialog.tsx";

export interface GuestBoard {
  name: string;
  theme: string;
  themes: ThemeInfo[];
  diagrams: Drawn[];
}
/** `gone`: wrong, ended, removed or switched off; the server does not say which. */
export class GuestError extends Error {
  readonly code: "gone" | "busy" | "offline";
  constructor(code: GuestError["code"], message: string) {
    super(message);
    this.code = code;
  }
}

/** What is after the `#` of the link: the workspace and the secret. Browsers never send it by themselves. */
export function readLink(hash: string): { workspace: string; secret: string } | undefined {
  const m = /^#([0-9A-Z]{26})\.([0-9a-f]{64})$/.exec(hash);
  return m ? { workspace: m[1]!, secret: m[2]! } : undefined;
}

const TYPES = { png: "image/png", svg: "image/svg+xml", json: "application/json", markdown: "text/markdown" };

export function guest({ workspace, secret }: { workspace: string; secret: string }, send: typeof fetch = (...a) => fetch(...a)) {
  let last: { seen: string; board: GuestBoard } | undefined;
  const ask = async (path: string, more: Record<string, string> = {}) => {
    let r: Response;
    try {
      r = await send(`/api/hooks/layers/${workspace}${path}`, { headers: { "x-layers-link": secret, ...more }, credentials: "omit", cache: "no-store" });
    } catch {
      throw new GuestError("offline", "There is no connection to the server.");
    }
    if (r.status === 404) throw new GuestError("gone", "This link does not work any more.");
    if (r.status === 429) throw new GuestError("busy", "That was too much at once. Wait a minute.");
    if (!r.ok) throw new GuestError("offline", "The server does not answer.");
    return r;
  };
  const files: Files = async (kind, key) => {
    const query = new URLSearchParams({ ...(kind === "png" ? {} : { format: kind }), ...(key === undefined ? {} : { key }) });
    const r = await ask(`${kind === "png" ? "/picture" : "/file"}?${query}`);
    // The type decides how a picture is shown, and the server only says "a file".
    return new Blob([await r.arrayBuffer()], { type: TYPES[kind] });
  };
  return {
    files,
    /** The same object as long as nothing is different. */
    async board(): Promise<GuestBoard> {
      const r = await ask("/board", last ? { "x-layers-seen": last.seen } : {});
      if (r.status === 204 && last) return last.board;
      const board = (await r.json()) as GuestBoard;
      last = { seen: r.headers.get("x-layers-seen") ?? "", board };
      return board;
    },
  };
}

