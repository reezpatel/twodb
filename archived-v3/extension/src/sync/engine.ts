import type { LocalNode, LocalStore, PushOp, RemoteApi, SnapEntry, SyncBookmark, SyncFolder, SyncState, SyncStats } from "./types.js";

/**
 * Sync engine — pure logic over two injected ports (browser store + Inkeep API) so it can be tested without Chrome.
 *
 * Model: three-way merge per item, keyed by *server id*. Three versions exist for each item:
 *   base   = `state.snap[id]` (what both sides looked like after the last successful sync)
 *   local  = the current browser node
 *   remote = the change feed from the server (everything with rev > lastRev)
 * A side "changed" a field if it differs from base. Only-one-side-changed → take it. Both changed → server wins the field
 * (the other machine's edit is already visible to everyone), but nothing is ever hard-deleted: deletes become moves to the
 * server's "Deleted" folder, and an edit always beats a delete (the edited item is resurrected as a new item).
 */

export const botId = (ws: string) => `tp-bar-${ws}`.slice(0, 64);
export const otherId = (ws: string) => `tp-other-${ws}`.slice(0, 64);
const ROOT_NAMES = { bar: "Bookmarks Bar", other: "Other Bookmarks" } as const;
/** Every N-th cycle ignores `lastRev` and re-reads everything (self-heals missed revs from out-of-order commits). */
const FULL_EVERY = 10;

export function newId(): string {
  const a = new Uint8Array(18);
  crypto.getRandomValues(a);
  return "tp" + [...a].map((b) => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join("");
}

export interface Deps {
  local: LocalStore;
  remote: RemoteApi;
  workspaceId: string;
  machine: string;
  /** Called with a JSON string of the whole browser tree before anything destructive happens. */
  /** Persist intermediate state (after the destructive import step). */
  persist?: (s: SyncState) => Promise<void> | void;
  backup?: (label: string, json: string) => Promise<void> | void;
  now?: () => Date;
}

const blank = (): SyncStats => ({ pulled: { created: 0, updated: 0, removed: 0 }, pushed: { created: 0, updated: 0, removed: 0 }, conflicts: 0, errors: [] });

export async function runSync(d: Deps, input: SyncState): Promise<{ state: SyncState; stats: SyncStats }> {
  const st: SyncState = structuredClone(input);
  const stats = blank();
  const firstRun = input.phase !== "ready";
  const BAR = botId(d.workspaceId);
  const OTHER = otherId(d.workspaceId);

  let nodes = await d.local.list();
  const bar = nodes.find((n) => n.root === "bar");
  const other = nodes.find((n) => n.root === "other");
  if (!bar || !other) throw new Error("browser bookmark roots not found");

  // ---- Phase 0: first run on this browser — move everything into one folder, back it up first ----------------------
  if (st.phase === "new") {
    await d.backup?.("before-first-sync", JSON.stringify(toTree(nodes), null, 1));
    const probe = await d.remote.changes(0);
    const serverHasData =
      probe.folders.some((f) => !f.deleted && f.id !== botId(d.workspaceId) && f.id !== otherId(d.workspaceId)) || probe.bookmarks.some((b) => !b.deleted);
    const browserHasData = nodes.some((n) => !n.root && (n.parentId === bar.id || n.parentId === other.id));
    // Nothing to merge on one side → there's nothing to protect, so skip the staging folder (browser or server becomes the source).
    if (!serverHasData || !browserHasData) {
      st.phase = "imported";
      st.importFolderId = null;
    } else {
      const when = (d.now?.() ?? new Date()).toISOString().slice(0, 10);
      const imp = await d.local.create(bar.id, 0, { title: `Imported from ${d.machine} (${when})` });
      for (const [root, name] of [
        [bar, ROOT_NAMES.bar],
        [other, ROOT_NAMES.other],
      ] as const) {
        const kids = nodes.filter((n) => n.parentId === root.id).sort((a, b) => a.index - b.index);
        if (!kids.length) continue;
        const holder = await d.local.create(imp, undefined, { title: name });
        for (const k of kids) await d.local.move(k.id, holder);
      }
      st.importFolderId = imp;
      st.phase = "imported";
      nodes = await d.local.list();
    }
    // Persist right away: if anything below fails, the next run must NOT stage a second import folder.
    await d.persist?.(st);
  }

  // Root mappings are fixed, never diffed.
  st.snap[BAR] = { chromeId: bar.id, parentId: null, title: ROOT_NAMES.bar, url: null, folder: true, position: 0 };
  st.snap[OTHER] = { chromeId: other.id, parentId: null, title: ROOT_NAMES.other, url: null, folder: true, position: 1 };
  const isRootSid = (sid: string) => sid === BAR || sid === OTHER;

  // ---- Phase 1: pull --------------------------------------------------------------------------------------------
  const full = st.lastRev === 0 || st.cycles % FULL_EVERY === FULL_EVERY - 1;
  const feed = await d.remote.changes(full ? 0 : st.lastRev);
  const remoteItems = new Map<
    string,
    { sid: string; deleted: boolean; folder: boolean; parentId: string | null; title: string; url: string | null; position: number }
  >();
  for (const f of feed.folders as SyncFolder[])
    if (!isRootSid(f.id))
      remoteItems.set(f.id, { sid: f.id, deleted: f.deleted, folder: true, parentId: f.parentId, title: f.name, url: null, position: f.position });
  for (const b of feed.bookmarks as SyncBookmark[])
    remoteItems.set(b.id, { sid: b.id, deleted: b.deleted, folder: false, parentId: b.folderId, title: b.title ?? b.url, url: b.url, position: b.position });
  const feedIds = new Set(remoteItems.keys());
  // A full read that no longer contains an item we know = it was permanently purged from Inkeep's Deleted folder while we
  // weren't looking. Treat as a remote delete. Guarded by the root folders being present so a bad/empty response can't wipe us.
  const sawRoots = feed.full && feed.folders.some((f) => f.id === BAR) && feed.folders.some((f) => f.id === OTHER);
  if (sawRoots) {
    for (const [sid, e] of Object.entries(st.snap)) {
      if (isRootSid(sid) || feedIds.has(sid)) continue;
      remoteItems.set(sid, { sid, deleted: true, folder: e.folder, parentId: e.parentId, title: e.title, url: e.url, position: e.position });
    }
  }

  const byChrome = new Map(nodes.map((n) => [n.id, n]));
  const sidOfChrome = () => new Map(Object.entries(st.snap).map(([sid, e]) => [e.chromeId, sid]));
  let c2s = sidOfChrome();
  const serverParentOf = (n: LocalNode): string | null => {
    if (!n.parentId) return null;
    if (n.parentId === bar.id) return BAR;
    if (n.parentId === other.id) return OTHER;
    return c2s.get(n.parentId) ?? null;
  };
  const chromeParentOf = (sp: string | null): string => (sp === BAR ? bar.id : sp === OTHER || sp == null ? other.id : (st.snap[sp]?.chromeId ?? other.id));

  // ---- Phase 2: local diff vs snapshot ---------------------------------------------------------------------------
  type LocalChange = { title?: string; url?: string; parent?: string | null };
  const localDeleted = new Set<string>();
  const localChanged = new Map<string, LocalChange>();
  for (const [sid, e] of Object.entries(st.snap)) {
    if (isRootSid(sid)) continue;
    const cur = byChrome.get(e.chromeId);
    if (!cur) {
      localDeleted.add(sid);
      continue;
    }
    const ch: LocalChange = {};
    if (cur.title !== e.title) ch.title = cur.title;
    if (!e.folder && (cur.url ?? null) !== e.url) ch.url = cur.url;
    const sp = serverParentOf(cur);
    // A top-level remote item lives in "Other Bookmarks" locally, so compare after folding null → OTHER.
    if ((sp ?? OTHER) !== (e.parentId ?? OTHER)) ch.parent = sp;
    if (Object.keys(ch).length) localChanged.set(sid, ch);
  }
  const unmapped = (n: LocalNode) => !n.root && !c2s.has(n.id);
  const dirtyLocal = (n: LocalNode): boolean => unmapped(n) || localChanged.has(c2s.get(n.id)!);

  // ---- Phase 3: resolve per item ---------------------------------------------------------------------------------
  const removeLocal: string[] = []; // server ids whose browser node must be removed
  const applyRemote: string[] = []; // server ids to create/update in the browser
  let forceFull = false;
  const unmap = (sid: string) => {
    delete st.snap[sid];
  };

  const childrenOf = (id: string) => nodes.filter((n) => n.parentId === id);
  const subtreeHasDirty = (n: LocalNode): boolean => childrenOf(n.id).some((c) => dirtyLocal(c) || subtreeHasDirty(c));

  for (const [sid, r] of remoteItems) {
    const e = st.snap[sid];
    if (r.deleted) {
      if (!e) continue; // deleted before we ever saw it
      const cur = byChrome.get(e.chromeId);
      if (!cur || localDeleted.has(sid)) {
        unmap(sid);
        continue;
      } // both sides deleted
      if (localChanged.has(sid) || (e.folder && subtreeHasDirty(cur))) {
        // Edit beats delete: keep the browser copy and re-upload it as a brand-new item. Server copy stays in Deleted.
        stats.conflicts++;
        const drop = (n: LocalNode) => {
          const s = c2s.get(n.id);
          if (s && !isRootSid(s) && (remoteItems.get(s)?.deleted ?? false)) {
            unmap(s);
            localChanged.delete(s);
          }
          childrenOf(n.id).forEach(drop);
        };
        drop(cur);
        localChanged.delete(sid);
        continue;
      }
      removeLocal.push(sid);
      continue;
    }
    if (!e) {
      applyRemote.push(sid);
      continue;
    }
    const rch = r.title !== e.title || (r.url ?? null) !== e.url || (r.parentId ?? OTHER) !== (e.parentId ?? OTHER);
    if (localDeleted.has(sid) && rch) {
      // Remote edit beats a local delete → bring it back (and everything that was under it).
      stats.conflicts++;
      localDeleted.delete(sid);
      for (const [s2, e2] of Object.entries(st.snap))
        if (s2 !== sid && localDeleted.has(s2) && isAncestor(st.snap, sid, s2)) {
          localDeleted.delete(s2);
          unmap(s2);
        }
      unmap(sid);
      forceFull = true;
      applyRemote.push(sid);
      continue;
    }
    if (rch) {
      if (localChanged.has(sid)) {
        stats.conflicts++;
        const lc = localChanged.get(sid)!;
        if (r.title !== e.title) delete lc.title;
        if ((r.url ?? null) !== e.url) delete lc.url;
        if ((r.parentId ?? OTHER) !== (e.parentId ?? OTHER)) delete lc.parent;
        if (!Object.keys(lc).length) localChanged.delete(sid);
      }
      applyRemote.push(sid);
    }
  }

  // Deleted locally and not touched remotely → push; only the top-most deleted node of each subtree is sent
  // (the server moves the whole subtree into Deleted, preserving its structure).
  const deleteOps: PushOp[] = [];
  for (const sid of localDeleted) {
    const e = st.snap[sid];
    if (!e) continue;
    const parentGone = e.parentId != null && localDeleted.has(e.parentId);
    if (!parentGone) deleteOps.push(e.folder ? { op: "deleteFolder", id: sid } : { op: "deleteBookmark", id: sid });
  }

  // ---- Phase 4: apply remote → browser ---------------------------------------------------------------------------
  const refresh = async () => {
    nodes = await d.local.list();
    byChrome.clear();
    nodes.forEach((n) => byChrome.set(n.id, n));
    c2s = sidOfChrome();
  };

  if (removeLocal.length >= 25) await d.backup?.("before-remote-deletes", JSON.stringify(toTree(nodes), null, 1));
  const removeSet = new Set(removeLocal);
  for (const sid of removeLocal) {
    const e = st.snap[sid]!;
    // Skip descendants: removing the top node removes them; just forget their snapshot entries.
    const top = !(e.parentId && removeSet.has(e.parentId));
    try {
      if (top && byChrome.has(e.chromeId)) await d.local.remove(e.chromeId);
      stats.pulled.removed++;
    } catch (err) {
      stats.errors.push(`remove ${e.title}: ${(err as Error).message}`);
      continue;
    }
    unmap(sid);
  }
  await refresh();

  // Parents before children. Items whose parent isn't resolvable yet wait for the next round; leftovers go to Other.
  const pending = applyRemote.filter((s) => remoteItems.has(s));
  let guard = pending.length + 2;
  const siblingsSorted = (parentChromeId: string) => nodes.filter((n) => n.parentId === parentChromeId).sort((a, b) => a.index - b.index);
  const indexFor = (parentChromeId: string, position: number, selfChromeId?: string) => {
    const sibs = siblingsSorted(parentChromeId).filter((n) => n.id !== selfChromeId);
    let i = 0;
    for (const sb of sibs) {
      const sp = c2s.get(sb.id);
      const pos = sp ? st.snap[sp]?.position : undefined;
      if (pos === undefined || pos <= position) i++;
      else break;
    }
    return i;
  };
  while (pending.length && guard-- > 0) {
    const waiting: string[] = [];
    for (const sid of pending) {
      const r = remoteItems.get(sid)!;
      const parentKnown = r.parentId == null || r.parentId === BAR || r.parentId === OTHER || !!st.snap[r.parentId];
      const parentWillArrive = r.parentId != null && !parentKnown && pending.includes(r.parentId) && guard > 0;
      if (parentWillArrive) {
        waiting.push(sid);
        continue;
      }
      const parentChrome = chromeParentOf(r.parentId);
      try {
        const e = st.snap[sid];
        if (e) {
          const cur = byChrome.get(e.chromeId);
          if (!cur) {
            unmap(sid);
            waiting.push(sid);
            continue;
          }
          if (cur.title !== r.title || (!r.folder && cur.url !== r.url)) await d.local.update(cur.id, { title: r.title, ...(r.folder ? {} : { url: r.url! }) });
          if (cur.parentId !== parentChrome) await d.local.move(cur.id, parentChrome, indexFor(parentChrome, r.position, cur.id));
          stats.pulled.updated++;
        } else {
          // Adopt an identical unmapped browser node instead of creating a duplicate (first run on a second machine,
          // or a push whose response we never saw).
          const twin = siblingsSorted(parentChrome).find(
            (n) => unmapped(n) && !(n.id === st.importFolderId) && (r.folder ? n.url === undefined && n.title === r.title : n.url === r.url),
          );
          const chromeId = twin
            ? twin.id
            : await d.local.create(parentChrome, indexFor(parentChrome, r.position), { title: r.title, ...(r.folder ? {} : { url: r.url! }) });
          if (twin && !r.folder && twin.title !== r.title) await d.local.update(twin.id, { title: r.title });
          st.snap[sid] = { chromeId, parentId: r.parentId, title: r.title, url: r.url, folder: r.folder, position: r.position };
          if (!twin) stats.pulled.created++;
        }
        const cur = st.snap[sid];
        st.snap[sid] = { chromeId: cur?.chromeId ?? "", parentId: r.parentId, title: r.title, url: r.url, folder: r.folder, position: r.position };
      } catch (err) {
        stats.errors.push(`apply ${r.title}: ${(err as Error).message}`);
      }
      await refresh();
    }
    pending.length = 0;
    pending.push(...waiting);
  }
  await refresh();

  // First sync: drop import-folder copies the server already had (same folder path + url). Nothing is lost —
  // each removed node has an identical twin that was just pulled in.
  if (st.phase === "imported" && st.importFolderId && byChrome.has(st.importFolderId)) {
    await dedupeImport(d.local, st.importFolderId, st);
    await refresh();
  }

  // ---- Phase 5: push browser → server ----------------------------------------------------------------------------
  const ops: PushOp[] = [];
  const snapUpdates: Record<string, SnapEntry> = {};
  const failOnly: Record<number, string> = {};
  // roots (idempotent: deterministic ids)
  if (firstRun) {
    ops.push(
      { op: "createFolder", id: BAR, name: ROOT_NAMES.bar, parentId: null, position: 0 },
      { op: "createFolder", id: OTHER, name: ROOT_NAMES.other, parentId: null, position: 1 },
    );
  }
  const opSid: (string | null)[] = ops.map(() => null);
  const opKind: ("root" | "create" | "update" | "delete")[] = ops.map(() => "root");
  const push = (op: PushOp, sid: string | null, kind: "create" | "update" | "delete") => {
    ops.push(op);
    opSid.push(sid);
    opKind.push(kind);
  };

  const reserved = new Map<string, string>(); // chromeId -> new server id
  const sidFor = (chromeId: string): string | null => c2s.get(chromeId) ?? reserved.get(chromeId) ?? null;
  const parentSid = (n: LocalNode): string | null => (n.parentId === bar.id ? BAR : n.parentId === other.id ? OTHER : n.parentId ? sidFor(n.parentId) : null);

  const walk = (parent: LocalNode) => {
    for (const n of nodes.filter((x) => x.parentId === parent.id).sort((a, b) => a.index - b.index)) {
      if (!n.root && !c2s.has(n.id)) {
        const id = newId();
        reserved.set(n.id, id);
        const p = parentSid(n);
        if (n.url === undefined) push({ op: "createFolder", id, name: n.title || "Untitled", parentId: p, position: n.index }, id, "create");
        else push({ op: "createBookmark", id, url: n.url, title: n.title, folderId: p, position: n.index }, id, "create");
        snapUpdates[id] = { chromeId: n.id, parentId: p, title: n.title || "Untitled", url: n.url ?? null, folder: n.url === undefined, position: n.index };
      }
      if (n.url === undefined) walk(n);
    }
  };
  walk(bar);
  walk(other);

  for (const [sid, ch] of localChanged) {
    const e = st.snap[sid];
    if (!e) continue;
    const cur = byChrome.get(e.chromeId);
    if (!cur) continue;
    const position = ch.parent !== undefined ? cur.index : undefined;
    if (e.folder)
      push(
        {
          op: "updateFolder",
          id: sid,
          ...(ch.title !== undefined ? { name: ch.title } : {}),
          ...(ch.parent !== undefined ? { parentId: ch.parent } : {}),
          ...(position !== undefined ? { position } : {}),
        },
        sid,
        "update",
      );
    else
      push(
        {
          op: "updateBookmark",
          id: sid,
          ...(ch.title !== undefined ? { title: ch.title } : {}),
          ...(ch.url !== undefined ? { url: ch.url } : {}),
          ...(ch.parent !== undefined ? { folderId: ch.parent } : {}),
          ...(position !== undefined ? { position } : {}),
        },
        sid,
        "update",
      );
    snapUpdates[sid] = {
      ...e,
      title: ch.title ?? e.title,
      url: ch.url !== undefined ? ch.url : e.url,
      parentId: ch.parent !== undefined ? ch.parent : e.parentId,
      position: position ?? e.position,
    };
  }
  for (const op of deleteOps) push(op, op.id, "delete");

  if (ops.length) {
    const res = await d.remote.push(ops);
    const failed = new Set(res.errors.map((e) => e.index));
    for (const e of res.errors) stats.errors.push(`push ${ops[e.index]?.op}: ${e.error}`);
    ops.forEach((op, i) => {
      const sid = opSid[i];
      if (!sid || failed.has(i)) {
        if (failed.has(i) && opKind[i] === "delete") unmap(sid!);
        return;
      }
      if (opKind[i] === "delete") {
        unmap(sid);
        stats.pushed.removed++;
      } else {
        st.snap[sid] = snapUpdates[sid]!;
        stats[opKind[i] === "create" ? "pushed" : "pushed"][opKind[i] === "create" ? "created" : "updated"]++;
      }
    });
    void failOnly;
  }
  // Deleted entries whose descendants were deleted too: forget them without ops.
  for (const sid of localDeleted) if (st.snap[sid] && !byChrome.has(st.snap[sid]!.chromeId)) unmap(sid);

  // ---- Done --------------------------------------------------------------------------------------------------------
  if (st.phase !== "ready") st.phase = "ready";
  st.lastRev = forceFull ? 0 : Math.max(st.lastRev, feed.rev);
  st.cycles += 1;
  st.lastError = null;
  st.lastSyncAt = (d.now?.() ?? new Date()).getTime();
  st.lastStats = stats;
  return { state: st, stats };
}

function isAncestor(snap: Record<string, SnapEntry>, anc: string, sid: string): boolean {
  for (let cur = snap[sid]?.parentId ?? null, hops = 0; cur && hops < 1000; cur = snap[cur]?.parentId ?? null, hops++) if (cur === anc) return true;
  return false;
}

/**
 * Removes bookmarks in the import folder whose URL already exists elsewhere in the synced tree (an identical copy was just
 * pulled from Inkeep), then prunes folders that became empty because of it. Nothing unique is ever removed.
 */
export async function dedupeImport(local: LocalStore, importId: string, st: SyncState): Promise<void> {
  const nodes = await local.list();
  const mapped = new Set(Object.values(st.snap).map((e) => e.chromeId));
  const inImport = new Set<string>();
  const collect = (id: string) =>
    nodes
      .filter((n) => n.parentId === id)
      .forEach((n) => {
        inImport.add(n.id);
        collect(n.id);
      });
  collect(importId);
  const known = new Set(nodes.filter((n) => n.url !== undefined && mapped.has(n.id) && !inImport.has(n.id)).map((n) => n.url!));
  const hadKids = new Set<string>();
  for (const n of nodes) if (inImport.has(n.id) && n.url === undefined && nodes.some((c) => c.parentId === n.id)) hadKids.add(n.id);
  for (const n of nodes) if (inImport.has(n.id) && n.url !== undefined && known.has(n.url)) await local.remove(n.id);
  // Prune bottom-up: only folders that had content before and are empty now.
  const fresh = await local.list();
  const prune = async (id: string): Promise<void> => {
    for (const c of fresh.filter((n) => n.parentId === id && n.url === undefined)) await prune(c.id);
    const stillHas = (await local.list()).some((n) => n.parentId === id);
    if (!stillHas && hadKids.has(id)) await local.remove(id);
  };
  await prune(importId);
}

export function toTree(nodes: LocalNode[]): unknown[] {
  const build = (pid: string | null): unknown[] =>
    nodes
      .filter((n) => n.parentId === pid)
      .sort((a, b) => a.index - b.index)
      .map((n) => (n.url !== undefined ? { title: n.title, url: n.url } : { title: n.title, children: build(n.id) }));
  const root = nodes.filter((n) => n.root);
  return root.map((r) => ({ title: r.root === "bar" ? "Bookmarks Bar" : "Other Bookmarks", children: build(r.id) }));
}
