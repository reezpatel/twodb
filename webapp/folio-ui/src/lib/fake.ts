/** A small server in memory for tests, with the rules of the contract for pages. Not part of the app. */
import { HostError, newId } from "@twodb/app-kit/lib";
import { cleanBlock, plainText, sameBlock, type PageBlock } from "@twodb/blocks/page";
import type { BlockChange, BlockInfo, News, PageInfo, PageText, Written } from "../api/folio.ts";
import type { Host } from "../host.ts";
import { compare } from "./order.ts";

export const PAGE = "01PAGE00000000000000000001";
export class Fake {
  blocks = new Map<string, BlockInfo>();
  /** Every text that the server ever had, to find what got lost. */
  ears = new Set<(n: News) => void>();
  writes: { by: string; groups: BlockChange[][] }[] = [];
  reads = 0;
  open = 0;
  mostOpen = 0;
  constructor(texts: string[] = []) {
    texts.forEach((t, i) => this.put({ id: `b${i}`, kind: "text", depth: 0, content: { text: t ? [{ text: t }] : [] } }, `a${i}`));
  }
  put(b: PageBlock, place: string, by = "other") {
    const old = this.blocks.get(b.id);
    this.blocks.set(b.id, { ...cleanBlock(b), place, version: (old?.version ?? 0) + 1, edited_by: by });
  }
  sorted = () => [...this.blocks.values()].sort((a, b) => compare(a.place, b.place) || compare(a.id, b.id));
  texts = () => this.sorted().map((b) => plainText(cleanBlock(b as PageBlock)));
  tell(n: News) {
    this.ears.forEach((e) => e(n));
  }
  info: PageInfo = { id: PAGE, kind: "page", parent: null, database: null, title: "Page", icon: "", place: "a0", template: false, copying: false, edited_by: "me", edited_at: 1 };
  text = (): PageText => structuredClone({ page: this.info, path: [], blocks: this.sorted(), row: null, columns: [], titles: {} });
  private write(by: string, groups: BlockChange[][]): Written[] {
    this.writes.push({ by, groups: structuredClone(groups) });
    const told = new Set<string>();
    const out = groups.map((g): Written => {
      const next = new Map(this.blocks);
      const versions: [string, number][] = [];
      const ids = g.map((c) => ("Add" in c ? c.Add.block.id : Object.values(c)[0]!.id as string));
      const conflict = { Conflict: { now: ids.flatMap((id) => this.blocks.get(id) ?? []) } };
      for (const c of g) {
        if ("Add" in c) {
          const b = c.Add.block;
          const old = next.get(b.id);
          if (JSON.stringify(b.content).includes("refuse")) return { Refused: { code: "folio.block", message: "Not like this." } };
          if (old && !sameBlock(cleanBlock(old as PageBlock), cleanBlock(b as PageBlock))) return conflict;
          if (!old) next.set(b.id, { ...b, version: 1, edited_by: by });
          versions.push([b.id, next.get(b.id)!.version]);
        } else {
          const id = Object.values(c)[0]!.id as string;
          const old = next.get(id);
          // Deleting it twice is the same.
          if (!old && "Delete" in c) continue;
          if (!old) return conflict;
          if ("Move" in c) next.set(id, { ...old, place: c.Move.place });
          else {
            const v = "Edit" in c ? c.Edit.version : c.Delete.version;
            if (v !== old.version) return conflict;
            if ("Delete" in c) next.delete(id);
            else if (JSON.stringify(c.Edit.content).includes("refuse")) return { Refused: { code: "folio.block", message: "Not like this." } };
            else next.set(id, { ...old, kind: c.Edit.kind, depth: c.Edit.depth, content: c.Edit.content, version: old.version + 1, edited_by: by });
          }
          if (next.has(id)) versions.push([id, next.get(id)!.version]);
        }
      }
      this.blocks = next;
      ids.forEach((id) => told.add(id));
      return { Saved: { versions } };
    });
    if (told.size) this.tell({ Page: { id: PAGE, blocks: [...told] } });
    return out;
  }
  /** One window. Its connection can be cut before a request arrives, or before the answer does. */
  window(by: string) {
    const w = {
      cut: undefined as undefined | (() => "before" | "after" | undefined),
      delay: () => 0,
      calls: 0,
      host: undefined as unknown as Host,
    };
    const offline = () => new HostError("offline", "The server cannot be reached.");
    w.host = {
      call: async (method: string, params: { groups: BlockChange[][] }) => {
        w.calls++;
        this.open++;
        this.mostOpen = Math.max(this.mostOpen, this.open);
        try {
          const sent = structuredClone(params);
          await new Promise((ok) => setTimeout(ok, w.delay()));
          const cut = w.cut?.();
          if (cut === "before") throw offline();
          const answer = method === "folio.page.get" ? (this.reads++, this.text()) : structuredClone(this.write(by, sent.groups));
          await new Promise((ok) => setTimeout(ok, w.delay()));
          if (cut === "after") throw offline();
          return answer;
        } finally {
          this.open--;
        }
      },
    } as unknown as Host;
    return w;
  }
}
export const line = (text: string, id: string = newId()): PageBlock => ({ id, kind: "text", depth: 0, content: { text: text ? [{ text }] : [] } });
