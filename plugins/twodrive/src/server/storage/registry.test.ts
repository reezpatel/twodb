import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { Effect, Layer, Stream } from "effect";
import { ObjectMetadata, ObjectPage, PluginInvocation, SpaceFilter, WorkspaceActor } from "@twodb/plugin-protocol";
import { CurrentInvocation, PluginClient, type PluginClientService } from "@twodb/plugin-sdk/server";
import { Secrets } from "../secrets.js";
import { driverFor, driverFromRawConfig, publicConfigOf } from "./registry.js";

const invocation = (workspaceId: string) =>
  new PluginInvocation({
    invocationId: `invocation-${workspaceId}`,
    caller: { kind: "host", pluginId: null },
    actor: new WorkspaceActor({ kind: "user", userId: "user-1", workspaceId, spaceFilter: SpaceFilter.all, authzVersion: "v1" }),
    delegationId: null,
    capabilities: [],
    deadline: new Date(Date.now() + 60_000).toISOString(),
    traceId: `trace-${workspaceId}`,
    targetPluginId: "twodrive",
    proof: "unit-test",
  });

const metadata = (key: string, size = 1, contentType = "application/octet-stream") =>
  new ObjectMetadata({ key, size, contentType, etag: `"${key}-etag"`, lastModified: null });
const noopSecrets = Layer.succeed(Secrets, { encrypt: (value) => Effect.succeed(value), decrypt: (value) => Effect.succeed(value) });

const run = <A>(client: PluginClientService, workspaceId: string, effect: Effect.Effect<A, any, PluginClient | CurrentInvocation | Secrets>) =>
  Effect.runPromise(
    effect.pipe(
      Effect.provide(Layer.mergeAll(Layer.succeed(PluginClient, client), noopSecrets)),
      Effect.provideService(CurrentInvocation, invocation(workspaceId)),
    ) as Effect.Effect<A, any, never>,
  );

function consoleStorage() {
  const objects = new Map<string, { bytes: Uint8Array; contentType: string }>();
  const listPage = (prefix = "", options: { cursor?: string | null; limit?: number } = {}) => {
    const check = expectedWorkspace
      ? Effect.flatMap(expectedWorkspace(), (expected) => Effect.sync(() => assert.equal(expected, expectedInvocationWorkspace)))
      : Effect.void;
    const limit = options.limit ?? 1000;
    const start = options.cursor ? Number(options.cursor) : 0;
    const keys = [...objects.keys()].filter((key) => key.startsWith(prefix)).sort();
    const page = keys.slice(start, start + limit);
    return Effect.map(
      check,
      () =>
        new ObjectPage({
          objects: page.map((key) => metadata(key, objects.get(key)!.bytes.byteLength, objects.get(key)!.contentType)),
          nextCursor: start + limit < keys.length ? String(start + limit) : null,
        }),
    );
  };
  let expectedWorkspace: (() => Effect.Effect<string, never, CurrentInvocation>) | null = null;
  let expectedInvocationWorkspace = "";
  const client = {
    storage: {
      put: (key: string, data: Uint8Array, contentType = "application/octet-stream") =>
        Effect.sync(() => {
          objects.set(key, { bytes: new Uint8Array(data), contentType });
          return metadata(key, data.byteLength);
        }),
      get: (key: string) =>
        Effect.suspend(() => {
          const object = objects.get(key);
          if (!object) return Effect.die(new Error("missing test object"));
          return Effect.succeed({ metadata: metadata(key, object.bytes.byteLength, object.contentType), content: object.bytes });
        }),
      getStream: (key: string) =>
        Effect.suspend(() => {
          const object = objects.get(key);
          if (!object) return Effect.die(new Error("missing test object"));
          return Effect.succeed({ metadata: metadata(key, object.bytes.byteLength, object.contentType), stream: Stream.fromIterable([object.bytes]) });
        }),
      delete: (key: string) =>
        Effect.sync(() => {
          objects.delete(key);
        }),
      listPage,
    },
  } as unknown as PluginClientService;
  return {
    client,
    objects,
    listPage,
    expectInvocation: (workspace: string) => {
      expectedInvocationWorkspace = workspace;
      expectedWorkspace = () => Effect.map(CurrentInvocation, (current) => current.actor.workspaceId);
    },
  };
}

describe("console-managed S3 backend", () => {
  it("uses console object storage under an isolated backend prefix", async () => {
    const backend = consoleStorage();
    const config = { provider: "console", backendId: "backend-a" };
    const driver = await run(backend.client, "workspace-a", driverFor({ id: "backend-a", type: "s3", config }));
    await Effect.runPromise(driver.put("drive/docs/note.txt", Buffer.from("hello"), "text/plain"));
    assert.deepEqual([...backend.objects.keys()], ["backends/backend-a/drive/docs/note.txt"]);
    const downloaded = await Effect.runPromise(driver.get("drive/docs/note.txt"));
    assert.equal(downloaded.body.toString(), "hello");
    assert.equal(downloaded.contentType, "text/plain");
    const streamed = await Effect.runPromise(
      Effect.scoped(
        Effect.flatMap(driver.stream("drive/docs/note.txt"), (readable) =>
          Effect.promise(async () => {
            const [body] = await once(readable, "data");
            return String(body);
          }),
        ),
      ),
    );
    assert.equal(streamed, "hello");
    assert.deepEqual(publicConfigOf("s3", config), { provider: "console" });
    assert.equal(JSON.stringify(publicConfigOf("s3", config)).includes("backend-a"), false);
  });

  it("does not cache a managed driver's workspace invocation", async () => {
    const firstBackend = consoleStorage();
    const secondBackend = consoleStorage();
    const row = { id: "backend-a", type: "s3", config: { provider: "console", backendId: "backend-a" } };
    const first = await run(firstBackend.client, "workspace-a", driverFor(row));
    const second = await run(secondBackend.client, "workspace-b", driverFor(row));
    assert.notEqual(first, second);
    // Each fake client sees the invocation its driver captured, not the workspace used to construct it.
    firstBackend.expectInvocation("workspace-a");
    secondBackend.expectInvocation("workspace-b");
    assert.deepEqual(await Effect.runPromise(first.test()), undefined);
    assert.deepEqual(await Effect.runPromise(second.test()), undefined);
  });

  it("follows list cursors and deletes every object in a backend prefix", async () => {
    const backend = consoleStorage();
    const driver = await run(
      backend.client,
      "workspace-a",
      driverFor({ id: "backend-a", type: "s3", config: { provider: "console", backendId: "backend-a" } }),
    );
    for (const name of ["a.txt", "b.txt", "c.txt"]) await Effect.runPromise(driver.put(`drive/${name}`, Buffer.from(name)));
    assert.equal(await Effect.runPromise(driver.delPrefix("drive/")), 3);
    assert.equal(backend.objects.size, 0);
  });

  it("rejects a managed config whose backend id does not match the stored row", async () => {
    const backend = consoleStorage();
    await assert.rejects(
      run(backend.client, "workspace-a", driverFromRawConfig("s3", { provider: "console", backendId: "another-backend" }, "backend-a")),
      /invalid s3 config/,
    );
  });

  it("keeps legacy S3 configuration and secret filtering intact", async () => {
    const config = {
      endpoint: "http://localhost:9000",
      region: "us-east-1",
      bucket: "legacy",
      accessKeyId: "legacy-key",
      secretAccessKey: "legacy-secret",
      forcePathStyle: true,
    };
    const backend = consoleStorage();
    const built = await run(backend.client, "workspace-a", driverFromRawConfig("s3", config, "legacy-backend"));
    built.destroy();
    assert.deepEqual(publicConfigOf("s3", config), {
      endpoint: config.endpoint,
      region: config.region,
      bucket: config.bucket,
      accessKeyId: config.accessKeyId,
      forcePathStyle: true,
    });
  });
});
