import type { Changes, LocalNode, LocalStore, PushOp, RemoteApi } from "../src/sync/types.js";

export class MemLocal implements LocalStore {
  nodes = new Map<string, LocalNode>();
  seq = 10;
  constructor() {
    this.nodes.set("1", { id: "1", parentId: "0", title: "Bookmarks bar", index: 0, root: "bar" });
    this.nodes.set("2", { id: "2", parentId: "0", title: "Other bookmarks", index: 1, root: "other" });
  }
  private kids(p: string) {
    return [...this.nodes.values()].filter((n) => n.parentId === p).sort((a, b) => a.index - b.index);
  }
  private reindex(p: string) {
    this.kids(p).forEach((n, i) => (n.index = i));
  }
  async list() {
    return [...this.nodes.values()].map((n) => ({ ...n }));
  }
  async create(parentId: string, index: number | undefined, node: { title: string; url?: string }) {
    const id = String(++this.seq);
    const n = this.kids(parentId).length;
    const at = index === undefined ? n : Math.min(index, n);
    for (const k of this.kids(parentId)) if (k.index >= at) k.index++;
    this.nodes.set(id, { id, parentId, title: node.title, url: node.url, index: at });
    return id;
  }
  async update(id: string, p: { title?: string; url?: string }) {
    Object.assign(this.nodes.get(id)!, p);
  }
  async move(id: string, parentId: string, index?: number) {
    const n = this.nodes.get(id)!;
    const old = n.parentId!;
    n.parentId = parentId;
    n.index = 1e9;
    this.reindex(old);
    const cnt = this.kids(parentId).length - 1;
    const at = index === undefined ? cnt : Math.min(index, cnt);
    for (const k of this.kids(parentId)) if (k !== n && k.index >= at) k.index++;
    n.index = at;
    this.reindex(parentId);
  }
  async remove(id: string) {
    const n = this.nodes.get(id)!;
    for (const k of this.kids(id)) await this.remove(k.id);
    this.nodes.delete(id);
    if (n.parentId) this.reindex(n.parentId);
  }
  // test helpers
  add(parent: string, title: string, url?: string) {
    return this.create(parent, undefined, { title, url });
  }
  titles(parent: string): string[] {
    return this.kids(parent).map((n) => n.title);
  }
  /** "folder/sub/title" paths of all bookmarks under a root. */
  urls(root: string): string[] {
    const out: string[] = [];
    const walk = (id: string, path: string) => {
      for (const k of this.kids(id)) {
        if (k.url !== undefined) out.push(`${path}${k.title}=${k.url}`);
        else walk(k.id, `${path}${k.title}/`);
      }
    };
    walk(root, "");
    return out.sort();
  }
  findFolder(title: string) {
    return [...this.nodes.values()].find((n) => n.url === undefined && n.title === title && !n.root)?.id;
  }
  findUrl(url: string) {
    return [...this.nodes.values()].find((n) => n.url === url)?.id;
  }
}

interface Row {
  id: string;
  parentId: string | null;
  folder: boolean;
  name: string;
  url: string | null;
  position: number;
  rev: number;
}

/** Behaves like apps/twopin/src/sync.ts: revs, soft delete into "Deleted", edit-keeps-delete, idempotent creates. */
export class FakeServer implements RemoteApi {
  rows = new Map<string, Row>();
  rev = 0;
  DEL = "DELETED";
  pushes = 0;
  constructor() {
    this.rows.set(this.DEL, { id: this.DEL, parentId: null, folder: true, name: "Deleted", url: null, position: 1e12, rev: ++this.rev });
  }
  private dead(): Set<string> {
    const s = new Set([this.DEL]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const r of this.rows.values())
        if (r.parentId && s.has(r.parentId) && !s.has(r.id)) {
          s.add(r.id);
          grew = true;
        }
    }
    return s;
  }
  async changes(since: number): Promise<Changes> {
    const dead = this.dead();
    const rs = [...this.rows.values()].filter((r) => r.rev > since && r.id !== this.DEL);
    return {
      deletedFolderId: this.DEL,
      rev: this.rev,
      full: since === 0,
      folders: rs
        .filter((r) => r.folder)
        .map((r) => ({
          id: r.id,
          parentId: r.parentId === this.DEL ? null : r.parentId,
          name: r.name,
          position: r.position,
          rev: r.rev,
          deleted: dead.has(r.id),
        })),
      bookmarks: rs
        .filter((r) => !r.folder)
        .map((r) => ({
          id: r.id,
          folderId: r.parentId,
          url: r.url!,
          title: r.name,
          position: r.position,
          rev: r.rev,
          deleted: r.parentId != null && dead.has(r.parentId),
        })),
    };
  }
  private touchSub(id: string) {
    const q = [id];
    while (q.length) {
      const c = q.shift()!;
      this.rows.get(c)!.rev = ++this.rev;
      for (const r of this.rows.values()) if (r.parentId === c) q.push(r.id);
    }
  }
  async push(ops: PushOp[]) {
    this.pushes++;
    const errors: { index: number; error: string }[] = [];
    ops.forEach((op, index) => {
      const dead = this.dead();
      if (op.op === "createFolder" || op.op === "createBookmark") {
        if (this.rows.has(op.id)) return;
        const pid = op.op === "createFolder" ? op.parentId : op.folderId;
        if (pid && !this.rows.has(pid)) return void errors.push({ index, error: "parent not found" });
        this.rows.set(op.id, {
          id: op.id,
          parentId: pid,
          folder: op.op === "createFolder",
          name: op.op === "createFolder" ? op.name : (op.title ?? op.url),
          url: op.op === "createFolder" ? null : op.url,
          position: op.position ?? 0,
          rev: ++this.rev,
        });
      } else if (op.op === "updateFolder" || op.op === "updateBookmark") {
        const r = this.rows.get(op.id);
        if (!r) return void errors.push({ index, error: "not found" });
        const isDead = dead.has(r.id);
        if (op.op === "updateFolder" && op.name !== undefined) r.name = op.name;
        if (op.op === "updateBookmark") {
          if (op.title !== undefined) r.name = op.title ?? r.name;
          if (op.url !== undefined) r.url = op.url;
        }
        const np = op.op === "updateFolder" ? op.parentId : op.folderId;
        if (np !== undefined && !isDead) r.parentId = np;
        if (op.position !== undefined) r.position = op.position;
        r.rev = ++this.rev;
      } else {
        const r = this.rows.get(op.id);
        if (!r || dead.has(r.id)) return;
        r.parentId = this.DEL;
        this.touchSub(r.id);
      }
    });
    return { errors };
  }
  // test helpers (act like the Inkeep web UI)
  live() {
    const d = this.dead();
    return [...this.rows.values()].filter((r) => !d.has(r.id));
  }
  path(r: Row): string {
    const p = r.parentId ? this.rows.get(r.parentId) : null;
    return (p && p.id !== this.DEL ? this.path(p) + "/" : "") + r.name;
  }
  liveUrls() {
    return this.live()
      .filter((r) => !r.folder)
      .map((r) => `${this.path(r)}=${r.url}`)
      .sort();
  }
  deletedUrls() {
    const d = this.dead();
    return [...this.rows.values()]
      .filter((r) => d.has(r.id) && !r.folder)
      .map((r) => r.url!)
      .sort();
  }
  webDelete(id: string) {
    this.rows.get(id)!.parentId = this.DEL;
    this.touchSub(id);
  }
  webRestore(id: string, to: string | null = null) {
    this.rows.get(id)!.parentId = to;
    this.touchSub(id);
  }
  webRename(id: string, name: string) {
    const r = this.rows.get(id)!;
    r.name = name;
    r.rev = ++this.rev;
  }
  webAddBookmark(parent: string | null, name: string, url: string) {
    const id = "w" + this.rev + name;
    this.rows.set(id, { id, parentId: parent, folder: false, name, url, position: 0, rev: ++this.rev });
    return id;
  }
  find(url: string) {
    return [...this.rows.values()].find((r) => r.url === url)!;
  }
  webPurge(id: string) {
    this.rows.delete(id);
  }
}
