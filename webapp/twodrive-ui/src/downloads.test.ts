import assert from "node:assert/strict";
import test from "node:test";
import { openDownload } from "./downloads.ts";
import type { FileLink } from "./api/twodrive.ts";
import type { Host } from "./host.ts";

function link(url: string): FileLink {
  return { node_id: "node", url, name: "note.txt", size: 3, mime: "text/plain", expires_at: 1 };
}

function host(saveDownload: Host["saveDownload"], opened: string[]): Host {
  return {
    call: async () => link("https://storage.example/note.txt"),
    openFile: (url: string) => opened.push(url),
    saveDownload,
  } as unknown as Host;
}

test("browser downloads open the normal live URL without saveDownload", async () => {
  const opened: string[] = [];
  await openDownload(host(undefined, opened), "twodrive.file.download", { node_id: "node" });
  assert.deepEqual(opened, ["https://storage.example/note.txt"]);
});

test("native saves never open the empty URL returned after the platform save", async () => {
  const opened: string[] = [];
  const saved: string[] = [];
  const subject = host(async (method, params) => {
    saved.push(`${method}:${JSON.stringify(params)}`);
    return { ...link(""), name: "Saved note.txt" };
  }, opened);
  await openDownload(subject, "twodrive.file.download", { node_id: "node" });
  await openDownload(subject, "twodrive.archive.download", { archive_id: "archive" });
  assert.deepEqual(opened, []);
  assert.deepEqual(saved, [
    'twodrive.file.download:{"node_id":"node"}',
    'twodrive.archive.download:{"archive_id":"archive"}',
  ]);
});

test("a host-provided browser saveDownload still opens its real URL", async () => {
  const opened: string[] = [];
  await openDownload(host(async () => link("https://storage.example/archive.zip"), opened), "twodrive.archive.download", { archive_id: "archive" });
  assert.deepEqual(opened, ["https://storage.example/archive.zip"]);
});
