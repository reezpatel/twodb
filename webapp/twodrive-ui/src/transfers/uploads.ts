import type { Host } from "../host.ts";
import type { DriveId, NodeId } from "../domain.ts";

import { cleanName, isCancel, operationKey, relativeParts } from "../domain.ts";
import { sendTransfer } from "./send.ts";
import { uploadPath } from "./entries.ts";

export type UploadStatus = "waiting" | "creating" | "uploading" | "finishing" | "complete" | "failed" | "cancelled";
export interface UploadEntry {
  id: string;
  file: File;
  relativePath: string;
  name: string;
  parts: string[];
  status: UploadStatus;
  progress: number;
  error: string | null;
  uploadId?: string;
  replaceNodeId?: NodeId | null;
}
export interface UploadBatch {
  id: string;
  serverId?: string;
  folders: Map<string, Promise<NodeId | null>>;
  driveId: DriveId;
  parentId: NodeId | null;
  entries: UploadEntry[];
  status: "running" | "cancelled" | "complete" | "failed";
  createdAt: number;
}
export interface UploadDestination { driveId: DriveId; parentId: NodeId | null }
export interface UploadSummary {
  batches: UploadBatch[];
  active: boolean;
  entries: UploadEntry[];
  complete: number;
  failed: number;
  cancelled: number;
  uploadedBytes: number;
  totalBytes: number;
}
export interface UploadOptions {
  replaceTarget?: NodeId;
  emptyFolders?: string[];
}

export interface UploadController {
  getSnapshot(): UploadSummary;
  subscribe(listen: () => void): () => void;
  add(files: File[], destination: UploadDestination, options?: UploadOptions): Promise<UploadBatch>;
  retry(entryId: string): void;
  retryFailed(batchId?: string): void;
  cancel(entryId: string): void;
  cancelBatch(batchId: string): void;
  clearFinished(): void;
  dispose(): void;
}

export function summarizeBatches(batches: UploadBatch[]): UploadSummary {
  const entries = batches.flatMap((batch) => batch.entries);
  const value = (status: UploadStatus) => entries.filter((entry) => entry.status === status).length;
  return {
    batches,
    entries,
    active: entries.some((entry) => ["waiting", "creating", "uploading", "finishing"].includes(entry.status)),
    complete: value("complete"),
    failed: value("failed"),
    cancelled: value("cancelled"),
    uploadedBytes: entries.reduce((sum, entry) => sum + (entry.status === "complete" ? entry.file.size : entry.file.size * entry.progress), 0),
    totalBytes: entries.reduce((sum, entry) => sum + entry.file.size, 0),
  };
}

export function makeUploadEntries(files: File[], now = Date.now()): UploadEntry[] {
  return files.map((file, index) => {
    const raw = uploadPath(file);
    const parts = relativeParts(raw);
    const name = parts.at(-1)!;
    return {
      id: `browser-${now}-${index}-${Math.random().toString(36).slice(2)}`,
      file,
      relativePath: parts.join("/"),
      name,
      parts,
      status: "waiting",
      progress: 0,
      error: null,
    };
  });
}

/** One live, in-memory scheduler. There is deliberately no offline queue. */
export function createUploadController(host: Host, concurrency = 3, onSettled?: () => void, send: typeof sendTransfer = sendTransfer): UploadController {
  const batches = new Map<string, UploadBatch>();
  const controllers = new Map<string, AbortController>();
  const aborting = new Set<string>();
  const listeners = new Set<() => void>();
  let running = 0;
  let scheduled = false;
  let disposed = false;
  let sequence = 0;
  let snapshot = summarizeBatches([]);

  const notify = () => { snapshot = summarizeBatches([...batches.values()]); for (const listen of listeners) listen(); };
  const all = () => [...batches.values()];
  const pending = () => all().flatMap((batch) => batch.status === "running" ? batch.entries : []).find((entry) => entry.status === "waiting");
  const patch = (entry: UploadEntry, change: Partial<UploadEntry>) => Object.assign(entry, change);
  const abortPending = (entry: UploadEntry) => {
    if (!entry.uploadId || aborting.has(entry.uploadId)) return;
    aborting.add(entry.uploadId);
    void host.call("twodrive.upload.abort", { upload_id: entry.uploadId }).catch((error) => {
      patch(entry, { error: `${entry.error ?? "Cancelled"} Server cleanup needs attention: ${error instanceof Error ? error.message : "try again"}` });
      notify();
    });
  };

  function schedule() {
    if (scheduled || disposed) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      while (!disposed && running < Math.max(1, concurrency)) {
        const entry = pending();
        if (!entry) break;
        void upload(entry);
      }
      notify();
    });
  }

  async function ensurePath(batch: UploadBatch, parts: string[]): Promise<NodeId | null> {
    let parent = batch.parentId;
    let path = "";
    for (const part of parts) {
      path = path ? `${path}/${part}` : part;
      const requested = path;
      let work = batch.folders.get(requested);
      if (!work) {
        const at = requested;
        const from = parent;
        work = host.call("twodrive.folder.ensure", {
          drive_id: batch.driveId,
          parent_id: from,
          name: cleanName(part),
          batch_id: batch.serverId!,
          operation_key: `${batch.id}:folder:${at}`,
        }).then((folder) => folder.id).catch((error) => {
          batch.folders.delete(requested);
          throw error;
        });
        batch.folders.set(requested, work);
      }
      parent = await work;
    }
    return parent;
  }

  async function upload(entry: UploadEntry) {
    const batch = all().find((candidate) => candidate.entries.includes(entry));
    if (!batch || batch.status !== "running" || entry.status !== "waiting") return;
    running += 1;
    const stop = new AbortController();
    controllers.set(entry.id, stop);
    let started = false;
    try {
      patch(entry, { status: "creating", error: null });
      notify();
      const parent = await ensurePath(batch, entry.parts.slice(0, -1));
      if (stop.signal.aborted) throw new DOMException("Upload cancelled.", "AbortError");
      const link = await host.call("twodrive.upload.start", {
        parent_id: parent!,
        name: entry.name,
        size: entry.file.size,
        mime: entry.file.type || "application/octet-stream",
        batch_id: batch.serverId,
        replace_node_id: entry.replaceNodeId ?? null,
        confirm_replace: entry.replaceNodeId ?? null,
        operation_key: `${batch.id}:file:${entry.relativePath}`,
      });
      started = true;
      patch(entry, { status: "uploading", uploadId: link.upload_id, progress: 0 });
      notify();
      await send(link, entry.file, (part) => { patch(entry, { progress: part }); notify(); }, stop.signal);
      patch(entry, { status: "finishing", progress: 1 });
      notify();
      await host.call("twodrive.upload.finish", { upload_id: link.upload_id, operation_key: `${batch.id}:finish:${entry.relativePath}` });
      patch(entry, { status: "complete", error: null });
    } catch (error) {
      const cancelled = (batch.status as UploadBatch["status"]) === "cancelled" || isCancel(error);
      patch(entry, { status: cancelled ? "cancelled" : "failed", error: cancelled ? "Cancelled. Select the file again to retry." : error instanceof Error ? error.message : "Upload failed." });
      if (started && entry.uploadId && !cancelled) {
        // The pending server object must not look like a completed file. A cleanup
        // failure stays visible in the entry rather than being turned into success.
        abortPending(entry);
      }
    } finally {
      controllers.delete(entry.id);
      running -= 1;
      updateBatch(batch);
      notify();
      onSettled?.();
      schedule();
    }
  }

  function updateBatch(batch: UploadBatch) {
    if (batch.status === "cancelled") return;
    if (batch.entries.some((entry) => ["waiting", "creating", "uploading", "finishing"].includes(entry.status))) return;
    batch.status = batch.entries.some((entry) => entry.status === "failed") ? "failed" : "complete";
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listen) { listeners.add(listen); return () => { listeners.delete(listen); }; },
    async add(files, destination, options) {
      if (disposed) throw new Error("The upload manager is closed.");
      if (!files.length && !options?.emptyFolders?.length) throw new Error("Choose at least one file or folder.");
      if (files.length > 1000) throw new Error("One upload batch can contain at most 1,000 files.");
      const entries = makeUploadEntries(files);
      if (options?.replaceTarget) {
        if (entries.length !== 1) throw new Error("Replacement requires exactly one file.");
        entries[0]!.replaceNodeId = options.replaceTarget;
      }
      const id = operationKey(`batch-${++sequence}`);
      const batch: UploadBatch = { id, driveId: destination.driveId, parentId: destination.parentId, entries, status: "running", createdAt: Date.now(), folders: new Map([["", Promise.resolve(destination.parentId)]]) };
      batches.set(id, batch);
      notify();
      try {
        const folderPaths = new Set<string>();
        for (const entry of entries) for (let i = 1; i < entry.parts.length; i += 1) folderPaths.add(entry.parts.slice(0, i).join("/"));
        const created = await host.call("twodrive.batch.create", {
          drive_id: destination.driveId,
          destination_parent_id: destination.parentId,
          expected_files: entries.length,
          expected_folders: folderPaths.size,
          expected_bytes: entries.reduce((sum, entry) => sum + entry.file.size, 0),
        });
        batch.serverId = created.id;
        for (const empty of options?.emptyFolders ?? []) {
          const parts = relativeParts(empty);
          await ensurePath(batch, parts);
        }
        if (!entries.length) batch.status = created.state === "complete" ? "complete" : created.state === "failed" ? "failed" : created.state === "cancelled" ? "cancelled" : "complete";
        schedule();
        return batch;
      } catch (error) {
        batch.status = "failed";
        for (const entry of entries) { entry.status = "failed"; entry.error = error instanceof Error ? error.message : "The upload batch could not be created."; }
        notify();
        throw error;
      }
    },
    retry(entryId) {
      const batch = all().find((candidate) => candidate.entries.some((entry) => entry.id === entryId));
      const entry = batch?.entries.find((candidate) => candidate.id === entryId);
      if (!batch || !entry || entry.status !== "failed") return;
      batch.status = "running";
      patch(entry, { status: "waiting", progress: 0, error: null, uploadId: undefined });
      schedule();
    },
    retryFailed(batchId) {
      for (const batch of all()) {
        if (batchId && batch.id !== batchId) continue;
        for (const entry of batch.entries) if (entry.status === "failed") patch(entry, { status: "waiting", progress: 0, error: null, uploadId: undefined });
        if (batch.entries.some((entry) => entry.status === "waiting")) batch.status = "running";
      }
      schedule();
    },
    cancel(entryId) {
      const entry = all().flatMap((batch) => batch.entries).find((candidate) => candidate.id === entryId);
      if (!entry || ["complete", "failed", "cancelled"].includes(entry.status)) return;
      controllers.get(entryId)?.abort();
      if (entry.uploadId) abortPending(entry);
      if (entry.status === "waiting") patch(entry, { status: "cancelled", error: "Cancelled before upload." });
      const batch = all().find((candidate) => candidate.entries.includes(entry));
      if (batch) updateBatch(batch);
    },
    cancelBatch(batchId) {
      const batch = batches.get(batchId);
      if (!batch || batch.status !== "running") return;
      batch.status = "cancelled";
      for (const entry of batch.entries) {
        if (["complete", "failed", "cancelled"].includes(entry.status)) continue;
        controllers.get(entry.id)?.abort();
        if (entry.status === "waiting") patch(entry, { status: "cancelled", error: "Cancelled before upload." });
        if (entry.uploadId) abortPending(entry);
      }
      notify();
      schedule();
    },
    clearFinished() {
      for (const [id, batch] of batches) if (["complete", "cancelled"].includes(batch.status) || (batch.status === "failed" && !batch.entries.some((entry) => entry.status === "failed"))) batches.delete(id);
      notify();
    },
    dispose() {
      disposed = true;
      for (const stop of controllers.values()) stop.abort();
      listeners.clear();
      batches.clear();
    },
  };
}
