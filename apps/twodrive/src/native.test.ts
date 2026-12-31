import assert from "node:assert/strict";
import test from "node:test";
import type { FileLink, Host } from "@twodb/twodrive-ui";
import type { SpaceId } from "@twodb/app-kit/lib";
import { onlineHost, type NativeTransport } from "./host.ts";

const home = "home-id";
const spaces: SpaceId[] = [];
const fileLink: FileLink & { upload_id?: string } = {
  node_id: "node", url: "https://storage.example/file", name: "note.txt", size: 3, mime: "text/plain", expires_at: 1,
};
const nativeCalls: { method: string; params: unknown }[] = [];
const readCalls: { home: string; url: string }[] = [];
const base: NativeTransport["base"] = {
  canWorkOffline: true,
  call: (async (method: string, params: unknown) => { nativeCalls.push({ method, params }); return { remote: true }; }) as NativeTransport["base"]["call"],
  stream: async () => {},
  onChange: () => () => {},
  openFile: () => {},
  readFile: async () => new Blob(),
  sendFile: async () => {},
  openPage: () => {},
  server: "https://workspace.example",
};
const transport: NativeTransport = {
  base,
  onChange: () => () => {},
  readAsset: async (home, url) => { readCalls.push({ home, url }); return new Uint8Array([1, 2, 3]).buffer; },
  sendAsset: async () => {},
  saveAsset: async (_home, method) => `Saved ${method}`,
};

function host(resolve = async (): Promise<FileLink> => fileLink): Host { return onlineHost(home, spaces, transport, resolve); }

test("production calls use native RPC, no spaces, and the host is online-only", async () => {
  const called: { home: string; method: string; params: unknown }[] = [];
  const subject = onlineHost(home, spaces, transport, async (home, method, params) => { called.push({ home, method, params }); return fileLink; });
  assert.equal(subject.canWorkOffline, false);
  assert.equal(subject.server, "https://workspace.example");
  assert.deepEqual(await subject.call("twodrive.start", {}), { remote: true });
  assert.deepEqual(await subject.call("twodrive.file.download", { node_id: "node" } as never), fileLink);
  assert.deepEqual(await subject.call("twodrive.file.preview", { node_id: "node", image: "large" } as never), fileLink);
  assert.deepEqual(nativeCalls, [{ method: "twodrive.start", params: {} }]);
  assert.deepEqual(called.map((call) => call.method), ["twodrive.file.download", "twodrive.file.preview"]);
  assert.ok(called.every((call) => call.home === home));
});

test("an absolute native link is read through Rust, not fetched by the WebView", async () => {
  const blob = await host().readFile(fileLink.url);
  assert.deepEqual([...new Uint8Array(await blob.arrayBuffer())], [1, 2, 3]);
  assert.deepEqual(readCalls, [{ home, url: fileLink.url }]);
});

test("mount-cookie URLs cannot pretend to be API-key transfers", async () => {
  await assert.rejects(host().readFile("/api/b/twodrive/file/node?ticket=secret"), { code: "file.native_unavailable" });
  await assert.rejects(host().sendFile({ ...fileLink, url: "/api/x/twodrive/other?ticket=secret", upload_id: "upload", headers: [] }, new Blob(["x"]), () => {}), { code: "file.native_unavailable" });
});

test("all downloads, including ZIP archives, save through native Rust and never open an empty URL", async () => {
  const saved: unknown[] = [];
  const opened: string[] = [];
  const subject = onlineHost(home, spaces, { ...transport, base: { ...base, openFile: (url) => opened.push(url) }, saveAsset: async (home, method, params) => { saved.push({ home, method, params }); return "Saved file"; } }, async () => { throw new Error("A save must not resolve a second link in the WebView"); });
  const file = await subject.saveDownload!("twodrive.file.download", { node_id: "node" });
  const archive = await subject.saveDownload!("twodrive.archive.download", { archive_id: "archive" });
  assert.equal(file.url, "");
  assert.equal(file.name, "Saved file");
  assert.equal(archive.url, "");
  assert.deepEqual(opened, []);
  assert.deepEqual(saved, [
    { home, method: "twodrive.file.download", params: { node_id: "node" } },
    { home, method: "twodrive.archive.download", params: { archive_id: "archive" } },
  ]);
});

test("mounted device uploads use the bounded native transport with byte progress", async () => {
  const calls: unknown[] = [];
  const parts: number[] = [];
  const controller = new AbortController();
  const subject = onlineHost(home, spaces, { ...transport, sendAsset: async (home, link, file, progress, stop) => {
    calls.push({ home, link, size: file.size, stop });
    progress(0.5);
    progress(1);
  } }, async () => fileLink);
  await subject.sendFile({ ...fileLink, url: "/api/x/twodrive/mount-upload/01ARZ3NDEKTSV4RRFFQ69G5FAV?ticket=opaque", upload_id: "upload", headers: [] }, new Blob(["abc"]), (part) => parts.push(part), controller.signal);
  assert.equal(calls.length, 1);
  assert.deepEqual(parts, [0.5, 1, 1]);
});
test("S3 bytes and upload progress use XHR without persisting an offline operation", async () => {
  let request!: FakeRequest;
  const old = globalThis.XMLHttpRequest;
  globalThis.XMLHttpRequest = class extends FakeRequest { constructor() { super(); request = this; } } as never;
  try {
    const parts: number[] = [];
    const pending = host().sendFile({ ...fileLink, upload_id: "upload", headers: [["x-amz-meta-test", "yes"]] }, new Blob(["abc"]), (part) => parts.push(part));
    assert.equal(request.method, "PUT");
    assert.equal(request.url, fileLink.url);
    assert.deepEqual(request.headers, [["x-amz-meta-test", "yes"]]);
    request.upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 3 });
    request.status = 200;
    request.onload?.();
    await pending;
    assert.deepEqual(parts, [1 / 3, 1]);
  } finally { globalThis.XMLHttpRequest = old; }
});

class FakeRequest {
  method = "";
  url = "";
  headers: [string, string][] = [];
  status = 0;
  upload: { onprogress?: (event: { lengthComputable: boolean; loaded: number; total: number }) => void } = {};
  onload?: () => void;
  onerror?: () => void;
  onabort?: () => void;
  open(method: string, url: string) { this.method = method; this.url = url; }
  setRequestHeader(name: string, value: string) { this.headers.push([name, value]); }
  send() {}
  abort() { this.onabort?.(); }
}
