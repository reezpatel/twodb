import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { Readable } from "node:stream";
import { Effect, Exit, Scope, Stream } from "effect";
import { HostError, ObjectMetadata } from "@twodb/plugin-protocol";
import { testInvocation } from "./testing.js";
import { createSocketStorageStreamClient, serveSocketStorageStreams, type SocketStorageStreamHandlers } from "./server.js";

const invocation = testInvocation();
const token = "stream-test-token";
let directory: string;
let server: { close(): Promise<void> };
let client: ReturnType<typeof createSocketStorageStreamClient>;
const uploads = new Map<string, Buffer>();
const activeDownloads = new Set<Readable>();

const handlers: SocketStorageStreamHandlers = {
  upload: (request, key) =>
    Effect.gen(function* () {
      if (request.headers["x-twodb-plugin-token"] !== token) return yield* new HostError({ code: "rpc_authenticated", message: "bad token", retryable: false });
      const expected = Number(request.headers["x-twodb-object-expected-size"]);
      return yield* Effect.tryPromise({
        try: async (signal) => {
          const chunks: Buffer[] = [];
          let size = 0;
          for await (const chunk of request) {
            size += chunk.length;
            if (size > expected) throw new HostError({ code: "size_mismatch", message: "too large", retryable: false });
            chunks.push(Buffer.from(chunk));
          }
          if (signal.aborted || size !== expected)
            throw new HostError({ code: "size_mismatch", message: `expected ${expected}, got ${size}`, retryable: false });
          const body = Buffer.concat(chunks);
          uploads.set(key, body);
          return new ObjectMetadata({ key, size, contentType: String(request.headers["content-type"]), etag: "test-etag", lastModified: null });
        },
        catch: (error) => (error instanceof HostError ? error : new HostError({ code: "stream_failed", message: String(error), retryable: true })),
      });
    }),
  download: (request, key) =>
    Effect.gen(function* () {
      if (request.headers["x-twodb-plugin-token"] !== token) return yield* new HostError({ code: "rpc_authenticated", message: "bad token", retryable: false });
      const body = uploads.get(key);
      if (!body) return yield* new HostError({ code: "storage_not_found", message: "missing", retryable: false });
      const readable = Readable.from(
        (async function* () {
          for (let offset = 0; offset < body.length; offset += 7) {
            await new Promise((resolve) => setTimeout(resolve, 1));
            yield body.subarray(offset, offset + 7);
          }
        })(),
      );
      activeDownloads.add(readable);
      readable.once("close", () => activeDownloads.delete(readable));
      return {
        metadata: new ObjectMetadata({ key, size: body.length, contentType: "application/test", etag: "download-etag", lastModified: null }),
        body: readable,
      };
    }),
};

describe("authenticated Unix-socket object streams", () => {
  before(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), "twodb-stream-sdk-"));
    server = await serveSocketStorageStreams(path.join(directory, "host.sock"), handlers);
    client = createSocketStorageStreamClient({ socketPath: path.join(directory, "host.sock"), token });
  });

  after(async () => {
    client.close();
    await server.close();
    await fs.rm(directory, { recursive: true, force: true });
  });

  it("round-trips binary chunks and preserves metadata", async () => {
    const bytes = Buffer.from(Array.from({ length: 256 }, (_, index) => index));
    const metadata = await Effect.runPromise(
      client.putStream(invocation, "binary/data.bin", Stream.fromIterable([bytes.subarray(0, 31), bytes.subarray(31)]), bytes.length, "application/test"),
    );
    assert.equal(metadata.size, bytes.length);
    assert.equal(metadata.contentType, "application/test");
    const result = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const download = yield* client.getStream(invocation, "binary/data.bin");
          const chunks = yield* Stream.runCollect(download.stream);
          return { metadata: download.metadata, body: Buffer.concat([...chunks].map((chunk) => Buffer.from(chunk))) };
        }),
      ),
    );
    assert.deepEqual(result.body, bytes);
    assert.equal(result.metadata.etag, "download-etag");
  });

  it("propagates source failures without acknowledging the upload", async () => {
    const source = Stream.concat(Stream.fromIterable([new Uint8Array([1, 2, 3])]), Stream.fail(new Error("source failed")));
    const exit = await Effect.runPromiseExit(client.putStream(invocation, "failed", source, 3, "application/octet-stream"));
    assert.equal(Exit.isFailure(exit), true);
    assert.equal(uploads.has("failed"), false);
  });

  it("surfaces structured host failures and rejects short bodies", async () => {
    const badToken = createSocketStorageStreamClient({ socketPath: path.join(directory, "host.sock"), token: "wrong" });
    const denied = await Effect.runPromiseExit(badToken.getStream(invocation, "missing").pipe(Effect.scoped));
    assert.equal(Exit.isFailure(denied), true);
    badToken.close();
    const short = await Effect.runPromiseExit(client.putStream(invocation, "short", Stream.fromIterable([new Uint8Array([1])]), 2, "application/octet-stream"));
    assert.equal(Exit.isFailure(short), true);
    assert.equal(uploads.has("short"), false);
  });

  it("closes a download when its caller scope ends before EOF", async () => {
    const body = Buffer.alloc(1024, 1);
    uploads.set("scope", body);
    const scope = await Effect.runPromise(Scope.make());
    const download = await Effect.runPromise(client.getStream(invocation, "scope").pipe(Effect.provideService(Scope.Scope, scope)));
    const first = await Effect.runPromise(Stream.runHead(download.stream));
    assert.equal(first._tag, "Some");
    assert.equal(activeDownloads.size, 1);
    await Effect.runPromise(Scope.close(scope, Exit.void));
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(activeDownloads.size, 0);
  });
});
