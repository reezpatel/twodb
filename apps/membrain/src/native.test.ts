import assert from "node:assert/strict";
import test from "node:test";
import type { SpaceId } from "@twodb/app-kit/lib";
import { onlineHost, type NativeTransport, type StreamEvent } from "./host.ts";

const home = "home-id";
const spaces = ["01ARZ3NDEKTSV4RRFFQ69G5FAV" as SpaceId];

function setup() {
  const calls: { method: string; params: unknown; space?: unknown }[] = [];
  const ownCalls: { method: string; params: unknown; spaces: SpaceId[] }[] = [];
  const assets: { home: string; url: string }[] = [];
  const stopped: string[] = [];
  let listener: ((event: StreamEvent) => void) | undefined;

  const base: NativeTransport["base"] = {
    canWorkOffline: true,
    call: (async (method: string, params: unknown, space?: unknown) => {
      calls.push({ method, params, space });
      return { ok: true };
    }) as NativeTransport["base"]["call"],
    stream: async () => {},
    onChange: () => () => {},
    openFile: () => {},
    readFile: async () => new Blob(),
    sendFile: async () => {},
    openPage: () => {},
    server: "https://hub.example",
  };

  const transport: NativeTransport = {
    base,
    callOwn: async (_home, method, params, sp) => {
      ownCalls.push({ method, params, spaces: sp });
      return { own: true };
    },
    readAsset: async (h, url) => {
      assets.push({ home: h, url });
      return new Uint8Array([9, 8, 7]).buffer;
    },
    startStream: async () => "stream-1",
    stopStream: async (id) => {
      stopped.push(id);
    },
    listenStream: async (tell) => {
      listener = tell;
      return () => {
        listener = undefined;
      };
    },
  };

  return {
    host: onlineHost(home, spaces, transport),
    calls,
    ownCalls,
    assets,
    stopped,
    emit: (event: StreamEvent) => listener?.(event),
  };
}

test("online host forwards Membrain RPCs with spaces and routes decode.own.* safely", async () => {
  const { host, calls, ownCalls } = setup();
  assert.equal(host.canWorkOffline, false);
  await host.call("membrain.start", { zone: "UTC" });
  await host.call("decode.own.list" as never, { agent: "membrain" } as never);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.method, "membrain.start");
  assert.deepEqual(calls[0]!.space, spaces);
  assert.equal(ownCalls.length, 1);
  assert.equal(ownCalls[0]!.method, "decode.own.list");
});

test("stream delivers pieces, invokes heard, and resolves on done", async () => {
  const { host, emit } = setup();
  const got: unknown[] = [];
  let heard = 0;
  const controller = new AbortController();
  const run = host.stream(
    "membrain.watch",
    {},
    (piece) => got.push(piece),
    controller.signal,
    () => {
      heard += 1;
    },
  );
  await new Promise((r) => setTimeout(r, 10));
  emit({ id: "stream-1", kind: "piece", data: "nora" });
  emit({ id: "stream-1", kind: "piece", data: "still" });
  emit({ id: "stream-1", kind: "done" });
  await run;
  assert.deepEqual(got, ["nora", "still"]);
  assert.ok(heard >= 2);
});

test("stream aborts cleanly and notifies Rust to stop", async () => {
  const { host, stopped } = setup();
  const controller = new AbortController();
  const run = host.stream("membrain.watch", {}, () => {}, controller.signal);
  await new Promise((r) => setTimeout(r, 10));
  controller.abort();
  await assert.rejects(run, { code: "cancelled" });
  assert.deepEqual(stopped, ["stream-1"]);
});

test("readFile fetches HTTPS image links through Rust and rejects unsafe schemes", async () => {
  const { host, assets } = setup();
  const blob = await host.readFile("https://files.example/img.png");
  assert.deepEqual([...new Uint8Array(await blob.arrayBuffer())], [9, 8, 7]);
  assert.deepEqual(assets, [{ home, url: "https://files.example/img.png" }]);
  await assert.rejects(host.readFile("file:///etc/passwd"), { code: "file.native_unavailable" });
  await assert.rejects(host.readFile("/api/b/membrain/secret"), { code: "file.native_unavailable" });
});
