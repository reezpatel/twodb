import test from "node:test";
import assert from "node:assert/strict";
import { createUploadController, makeUploadEntries, summarizeBatches, type UploadBatch } from "./uploads.ts";
import type { Host } from "../host.ts";
import type { DriveId, NodeId } from "../domain.ts";
import type { TransferLink } from "../api/twodrive.ts";

function file(path: string, contents = "bytes") {
  const [name] = path.split("/").reverse();
  const value = new File([contents], name!, { type: "text/plain" });
  if (path.includes("/")) Object.defineProperty(value, "webkitRelativePath", { value: path });
  return value;
}

function testHost(log: { method: string; params: unknown }[], fail?: (method: string) => boolean): Host {
  const node = (id: string, name: string) => ({ id: id as NodeId, drive_id: "d" as DriveId, parent_id: null, kind: "folder" as const, name, size: 0, mime: "", role: "owner" as const, updated_at: 1, trashed_at: null, starred: false, shared: false });
  return {
    canWorkOffline: false,
    call: async (method: string, params: any) => {
      log.push({ method, params });
      if (fail?.(method)) throw new Error("Network interrupted");
      if (method === "twodrive.batch.create") return { id: "server-batch", state: "running", ready: 0, failed: 0, pending: 1, cancelled: 0, bytes_done: 0, bytes_total: 1, entries: [] };
      if (method === "twodrive.folder.ensure") return node(`folder-${params.name}`, params.name);
      if (method === "twodrive.upload.start") return { upload_id: `upload-${params.name}`, url: "https://storage.invalid/put", headers: [], expires_at: Date.now() + 1000 } satisfies TransferLink;
      if (method === "twodrive.upload.finish") return node("finished", "file.txt");
      if (method === "twodrive.upload.abort") return null;
      throw new Error(`Unexpected method ${method}`);
    },
    stream: async () => { throw new Error("not used"); },
    onChange: () => () => {},
    openFile: () => {}, openPage: () => {},
    readFile: async () => new Blob(),
    sendFile: async () => {},
  } as Host;
}

const idle = () => new Promise((resolve) => setTimeout(resolve, 10));

test("recursive upload creates each folder once and finishes verified bytes", async () => {
  const log: { method: string; params: unknown }[] = [];
  const sent: string[] = [];
  const controller = createUploadController(testHost(log), 3, undefined, async (link, _blob, progress) => { sent.push(link.upload_id); progress(1); });
  await controller.add([file("root/nested/a.txt"), file("root/nested/b.txt")], { driveId: "d" as DriveId, parentId: null });
  await idle();
  assert.equal(sent.length, 2);
  assert.equal(log.filter((entry) => entry.method === "twodrive.folder.ensure").length, 2);
  assert.equal(log.filter((entry) => entry.method === "twodrive.upload.finish").length, 2);
  assert.equal(controller.getSnapshot().complete, 2);
  assert.equal(controller.getSnapshot().failed, 0);
  controller.dispose();
});

test("empty folders are ensured before a no-file batch completes", async () => {
  const log: { method: string; params: unknown }[] = [];
  const controller = createUploadController(testHost(log), 2);
  await controller.add([], { driveId: "d" as DriveId, parentId: null }, { emptyFolders: ["root/empty/deep"] });
  assert.equal(log.filter((entry) => entry.method === "twodrive.folder.ensure").length, 3);
  assert.equal(controller.getSnapshot().batches[0]?.status, "complete");
  controller.dispose();
});

test("a storage failure is visible and aborts the pending upload", async () => {
  const log: { method: string; params: unknown }[] = [];
  const controller = createUploadController(testHost(log), 1, undefined, async () => { throw new Error("PUT failed"); });
  await controller.add([file("failed.txt")], { driveId: "d" as DriveId, parentId: null });
  await idle();
  const entry = controller.getSnapshot().entries[0]!;
  assert.equal(entry.status, "failed");
  assert.match(entry.error ?? "", /PUT failed/);
  assert.ok(log.some((call) => call.method === "twodrive.upload.abort"));
  controller.retry(entry.id);
  controller.dispose();
});

test("replacement is explicit in upload.start", async () => {
  const log: { method: string; params: unknown }[] = [];
  const controller = createUploadController(testHost(log), 1, undefined, async () => {});
  await controller.add([file("new.txt")], { driveId: "d" as DriveId, parentId: null }, { replaceTarget: "old" as NodeId });
  await idle();
  const start = log.find((call) => call.method === "twodrive.upload.start")!.params as any;
  assert.equal(start.replace_node_id, "old");
  assert.equal(start.confirm_replace, start.replace_node_id);
  assert.equal(start.confirm_replace, "old");
  controller.dispose();
});

test("batch summaries never count cancelled bytes as complete", () => {
  const entries = makeUploadEntries([file("a.txt")], 1);
  entries[0]!.status = "cancelled";
  const batch: UploadBatch = { id: "b", driveId: "d" as DriveId, parentId: null, entries, folders: new Map(), status: "cancelled", createdAt: 1 };
  const summary = summarizeBatches([batch]);
  assert.equal(summary.complete, 0);
  assert.equal(summary.cancelled, 1);
  assert.equal(summary.active, false);
});
