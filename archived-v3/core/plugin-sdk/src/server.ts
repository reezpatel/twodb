import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as fsp from "node:fs/promises";
import * as http from "node:http";
import * as net from "node:net";
import * as path from "node:path";
import { Readable } from "node:stream";
import { RpcClient, RpcGroup, RpcSerialization, RpcServer } from "@effect/rpc";
import { HttpClient, HttpClientError, HttpClientResponse } from "@effect/platform";
import { Cause, Effect, Exit, Layer, ManagedRuntime, Redacted, Schema, Scope, Stream } from "effect";
import { PgClient } from "@effect/sql-pg";
import {
  AuthHeaders,
  BootstrapAuth,
  TokenAuth,
  BOOTSTRAP_FILE_ENV,
  CurrentInvocation,
  HostError,
  HostRpcs,
  ObjectMetadata,
  ObjectPage,
  PLUGIN_PROTOCOL_VERSION,
  PluginInvocation,
  PluginRpcs,
  PreferenceValue,
  PresignedOperation,
  RPC_PATH,
  HTTP_GATEWAY_PREFIX,
  PUBLIC_GATEWAY_PREFIX,
  PublicHeaders,
  signInvocationBody,
  SpaceFilter,
  verifyPluginInvocation,
  WorkspaceActor,
  NotificationInput,
  DEFAULT_STORAGE_MAX_OBJECT_BYTES,
} from "@twodb/plugin-protocol";
import { createSocketStorageStreamClient, isStorageStreamRequest, type SocketStorageStreamHandlers, type StorageStreamDownload } from "./storage-stream.js";
import { listenSocket } from "./socket-server.js";

/** What a public (anonymous) request gets: the visitor's host and ways to run Effects on the plugin runtime. */
export interface PublicHttpContext {
  /** Host the visitor asked for, set by the console — never taken from a client header. */
  host: string;
  proto: string;
  path: string;
  query: URLSearchParams;
  /** Runs an Effect that needs no caller (the plugin's own database, its own caches). */
  run: <A>(effect: Effect.Effect<A, any, any>) => Promise<A>;
  /**
   * Runs an Effect as `invocation`. Public traffic has no user, so host capabilities that need a workspace (object
   * storage) are reached with a plugin-signed invocation the plugin mints itself.
   */
  runWith: <A>(invocation: PluginInvocation, effect: Effect.Effect<A, any, any>) => Promise<A>;
}

export interface StreamUploadOptions {
  readonly expectedSize: number;
  readonly contentType?: string;
}

export interface StreamListOptions {
  readonly cursor?: string | null;
  readonly limit?: number;
}

export type { StorageStreamDownload, SocketStorageStreamHandlers } from "./storage-stream.js";
export { createSocketStorageStreamClient, createSocketStorageStreamHandler, isStorageStreamRequest } from "./storage-stream.js";
export { serveSocketStorageStreams } from "./socket-server.js";

export interface PluginBootstrap {
  protocolVersion: number;
  pluginId: string;
  version: string;
  installationId: string;
  generation: number;
  token: string;
  /** Derived key for verifying host-signed browser WebSocket invocations. */
  invocationKey?: string;
  /** Plugin-owned host→plugin RPC socket. */
  socketPath: string;
  /** Console-owned plugin→host capability socket. */
  hostSocketPath: string;
  dataDir: string;
  tempDir: string;
  database?: { connectionString: string; schema: string };
  /** Install-wide addressing facts (never secrets): the console's own public URL and the optional pages domain base. */
  site?: { siteUrl?: string; sitesDomain?: string };
}

/**
 * Mint a plugin-signed invocation for background work (pollers, timers). The console verifies the
 * proof with the same derived key it issued in the bootstrap, then re-signs the invocation with the
 * plugin bound as caller before any capability runs — the plugin can only ever impersonate itself.
 */
export function issuePluginInvocation(
  bootstrap: PluginBootstrap,
  input: { workspaceId: string; userId?: string | null; spaceIds?: string[]; deadlineMs?: number },
): PluginInvocation {
  if (!bootstrap.invocationKey) throw new Error("Plugin requires the host invocation verification key");
  const body = {
    invocationId: crypto.randomUUID(),
    caller: { kind: "plugin" as const, pluginId: bootstrap.pluginId },
    targetPluginId: bootstrap.pluginId,
    actor: new WorkspaceActor({
      kind: "automation" as const,
      userId: input.userId ?? null,
      workspaceId: input.workspaceId,
      spaceFilter: input.spaceIds?.length ? SpaceFilter.selected(input.spaceIds) : SpaceFilter.all,
      authzVersion: "v1",
    }),
    delegationId: null,
    capabilities: [],
    deadline: new Date(Date.now() + (input.deadlineMs ?? 60_000)).toISOString(),
    traceId: crypto.randomUUID(),
  };
  return new PluginInvocation({ ...body, proof: signInvocationBody(body, Buffer.from(bootstrap.invocationKey, "base64url")) });
}

/** Bootstrap is read from an owner-only file named by env. Never use argv or logs for secrets. */
export async function readPluginBootstrap(file = process.env[BOOTSTRAP_FILE_ENV]): Promise<PluginBootstrap> {
  if (!file) throw new Error("TWODB_PLUGIN_BOOTSTRAP_FILE is required");
  const raw = fs.readFileSync(file, "utf8");
  const value = JSON.parse(raw) as PluginBootstrap;
  if (value.protocolVersion !== PLUGIN_PROTOCOL_VERSION) throw new Error("unsupported plugin protocol version");
  if (!value.pluginId || !value.token || !value.socketPath || !value.hostSocketPath) throw new Error("invalid plugin bootstrap");
  return value;
}

export class PluginClient extends Effect.Tag("@twodb/plugin-sdk/PluginClient")<PluginClient, PluginClientService>() {}

export interface PluginClientService {
  readonly bootstrap: PluginBootstrap;
  readonly invocation: Effect.Effect<PluginInvocation, never, CurrentInvocation>;
  readonly storage: {
    put(key: string, data: Uint8Array, contentType?: string): Effect.Effect<ObjectMetadata, HostError, CurrentInvocation>;
    get(key: string): Effect.Effect<{ metadata: ObjectMetadata; content: Uint8Array }, HostError, CurrentInvocation>;
    list(prefix?: string): Effect.Effect<ObjectPage, HostError, CurrentInvocation>;
    listPage(prefix?: string, options?: StreamListOptions): Effect.Effect<ObjectPage, HostError, CurrentInvocation>;
    putStream<E>(
      key: string,
      source: Stream.Stream<Uint8Array, E>,
      expectedSize: number,
      contentType?: string,
    ): Effect.Effect<ObjectMetadata, HostError, CurrentInvocation>;
    putStream<E>(key: string, source: Stream.Stream<Uint8Array, E>, options: StreamUploadOptions): Effect.Effect<ObjectMetadata, HostError, CurrentInvocation>;
    getStream(key: string): Effect.Effect<StorageStreamDownload, HostError, CurrentInvocation | Scope.Scope>;
    delete(key: string): Effect.Effect<void, HostError, CurrentInvocation>;
    /** `expiresInSeconds` is clamped by the host (15 s … 1 h); defaults to 300 s. */
    presignPut(key: string, expectedSize: number, contentType?: string, expiresInSeconds?: number): Effect.Effect<PresignedOperation, HostError, CurrentInvocation>;
    presignGet(key: string, expiresInSeconds?: number): Effect.Effect<PresignedOperation, HostError, CurrentInvocation>;
  };
  readonly preferences: {
    get(scope: "workspace" | "user", key: string): Effect.Effect<PreferenceValue | null, HostError, CurrentInvocation>;
    set(
      scope: "workspace" | "user",
      key: string,
      value: unknown,
      expectedRevision?: number | null,
    ): Effect.Effect<PreferenceValue, HostError, CurrentInvocation>;
  };
  notify: (
    input: Omit<NotificationInput, "kind" | "deepLink"> & Partial<Pick<NotificationInput, "kind" | "deepLink">>,
  ) => Effect.Effect<{ id: string }, HostError, CurrentInvocation>;
  readonly spaces: {
    validate(spaceId: string): Effect.Effect<boolean, HostError, CurrentInvocation>;
  };
  bridge(target: string, method: string, payload: unknown): Effect.Effect<unknown, HostError, CurrentInvocation>;
  /** Issue per-Attendee-instance S3-compatible credentials backed by Toolkit's object-storage prefix. */
  readonly recordingStorage: {
    issue(instanceId: string): Effect.Effect<import("@twodb/plugin-protocol").RecordingStorageScope, HostError, CurrentInvocation>;
    revoke(instanceId: string): Effect.Effect<{ revoked: boolean }, HostError, CurrentInvocation>;
  };
  /**
   * Host-managed secure store. Plugin-scoped secrets need no invocation (usable at boot and in background jobs);
   * workspace-scoped secrets belong to the invoking workspace. Requires `secrets.plugin` / `secrets.workspace`.
   */
  readonly secrets: {
    get(name: string): Effect.Effect<string | null, HostError>;
    set(name: string, value: string): Effect.Effect<void, HostError>;
    /** Returns the secret, generating `bytes` random bytes (hex) on first use. Race-safe across restarts. */
    ensure(name: string, bytes?: number): Effect.Effect<string, HostError>;
    delete(name: string): Effect.Effect<boolean, HostError>;
    workspace: {
      get(name: string): Effect.Effect<string | null, HostError, CurrentInvocation>;
      set(name: string, value: string): Effect.Effect<void, HostError, CurrentInvocation>;
      delete(name: string): Effect.Effect<boolean, HostError, CurrentInvocation>;
    };
  };
  /**
   * Envelope encryption with keys that never leave the console (requires `secrets.plugin`). Ciphertext is bound to this
   * plugin and the optional `context`. `current: false` on decrypt means the console has rotated keys since — re-encrypt.
   */
  readonly crypto: {
    encrypt(plaintext: string, context?: string): Effect.Effect<string, HostError>;
    decrypt(ciphertext: string, context?: string): Effect.Effect<{ plaintext: string; current: boolean }, HostError>;
  };
  /** Multicast event bus (requires `events.publish` and the topic in `permissions.publishes`). Delivered to every subscriber's `events.receive`. */
  readonly events: {
    publish(topic: string, payload: unknown): Effect.Effect<{ id: string; subscribers: number }, HostError, CurrentInvocation>;
  };
}

const rpcTransportError = () => new HostError({ code: "host_unavailable", message: "Console capability is unavailable", retryable: true });

function makePluginClient(bootstrap: PluginBootstrap) {
  return Effect.gen(function* () {
    const client = yield* createSocketRpcClient(HostRpcs, bootstrap.hostSocketPath, bootstrap.token);
    const storageClient = createSocketStorageStreamClient({ socketPath: bootstrap.hostSocketPath, token: bootstrap.token });
    yield* Effect.addFinalizer(() => Effect.sync(() => storageClient.close()));
    const call = <A, R>(
      fn: (invocation: PluginInvocation) => Effect.Effect<A, HostError | import("@effect/rpc/RpcClientError").RpcClientError, CurrentInvocation | R>,
    ) =>
      Effect.flatMap(CurrentInvocation, (invocation) =>
        fn(invocation).pipe(Effect.mapError((error) => (error instanceof HostError ? error : rpcTransportError()))),
      );
    const boot = <A>(effect: Effect.Effect<A, HostError | import("@effect/rpc/RpcClientError").RpcClientError>): Effect.Effect<A, HostError> =>
      effect.pipe(Effect.mapError((error) => (error instanceof HostError ? error : rpcTransportError())));
    const listPage: PluginClientService["storage"]["listPage"] = (prefix = "", options = {}) =>
      call((invocation) =>
        Effect.map(client.storage.list({ invocation, prefix, cursor: options.cursor ?? null, limit: options.limit ?? 1000 }), (result) => result.value),
      );
    const putStream = (
      key: string,
      source: Stream.Stream<Uint8Array, any>,
      expectedOrOptions: number | StreamUploadOptions,
      type: string = "application/octet-stream",
    ): Effect.Effect<ObjectMetadata, HostError, CurrentInvocation> => {
      const expectedSize = typeof expectedOrOptions === "number" ? expectedOrOptions : expectedOrOptions.expectedSize;
      const contentType: string = typeof expectedOrOptions === "number" ? type : (expectedOrOptions.contentType ?? "application/octet-stream");
      if (!Number.isSafeInteger(expectedSize) || expectedSize < 0 || expectedSize > DEFAULT_STORAGE_MAX_OBJECT_BYTES)
        return Effect.fail(new HostError({ code: "invalid_size", message: "Invalid stream upload size", retryable: false }));
      return call((invocation) => storageClient.putStream(invocation, key, source, expectedSize, contentType));
    };
    const service: PluginClientService = {
      bootstrap,
      invocation: Effect.flatMap(CurrentInvocation, Effect.succeed),
      storage: {
        put: (key, data, contentType = "application/octet-stream") =>
          call((invocation) =>
            Effect.map(client.storage.put({ invocation, key, contentBase64: Buffer.from(data).toString("base64"), contentType }), (result) => result.value),
          ),
        get: (key) =>
          call((invocation) =>
            Effect.map(client.storage.get({ invocation, key }), (result) => ({
              metadata: result.value.metadata,
              content: Buffer.from(result.value.contentBase64, "base64") as Uint8Array,
            })),
          ),
        list: (prefix = "") =>
          Effect.gen(function* () {
            const objects: ObjectMetadata[] = [];
            let cursor: string | null = null;
            do {
              const page: ObjectPage = yield* listPage(prefix, { cursor, limit: 1000 });
              objects.push(...page.objects);
              cursor = page.nextCursor;
            } while (cursor !== null);
            return new ObjectPage({ objects, nextCursor: null });
          }),
        listPage,
        putStream,
        getStream: (key) => call((invocation) => storageClient.getStream(invocation, key)),
        delete: (key) => call((invocation) => Effect.map(client.storage.delete({ invocation, key }), () => undefined)),
        presignPut: (key, expectedSize, contentType = "application/octet-stream", expiresInSeconds = 300) =>
          call((invocation) =>
            Effect.map(client.storage.presignPut({ invocation, key, expectedSize, contentType, expiresInSeconds }), (result) => result.value),
          ),
        presignGet: (key, expiresInSeconds = 300) =>
          call((invocation) => Effect.map(client.storage.presignGet({ invocation, key, expiresInSeconds }), (result) => result.value)),
      },
      preferences: {
        get: (scope, key) => call((invocation) => Effect.map(client.preferences.get({ invocation, scope, key }), (result) => result.value.preference)),
        set: (scope, key, value, expectedRevision = null) =>
          call((invocation) => Effect.map(client.preferences.set({ invocation, scope, key, value, expectedRevision }), (result) => result.value)),
      },
      notify: (notification) =>
        call((invocation) =>
          Effect.map(
            client.notifications.send({ invocation, notification: new NotificationInput({ kind: "info", deepLink: "", ...notification }) }),
            (result) => result.value,
          ),
        ),
      spaces: {
        validate: (spaceId) => call((invocation) => Effect.map(client.spaces.validate({ invocation, spaceId }), (result) => result.value.valid)),
      },
      bridge: (target, method, payload) =>
        call((invocation) => Effect.map(client.bridge.invoke({ invocation, target, method, payload }), (result) => result.value)),
      recordingStorage: {
        issue: (instanceId) => call((invocation) => Effect.map(client.storage.recordingIssue({ invocation, instanceId }), (r) => r.value)),
        revoke: (instanceId) => call((invocation) => Effect.map(client.storage.recordingRevoke({ invocation, instanceId }), (r) => r.value)),
      },
      secrets: {
        get: (name) => boot(Effect.map(client.secrets.pluginGet({ name }), (r) => r.value.secret)),
        set: (name, value) => boot(Effect.map(client.secrets.pluginSet({ name, value }), () => undefined)),
        ensure: (name, bytes = 32) => boot(Effect.map(client.secrets.pluginEnsure({ name, bytes }), (r) => r.value.secret)),
        delete: (name) => boot(Effect.map(client.secrets.pluginDelete({ name }), (r) => r.value.deleted)),
        workspace: {
          get: (name) => call((invocation) => Effect.map(client.secrets.workspaceGet({ invocation, name }), (r) => r.value.secret)),
          set: (name, value) => call((invocation) => Effect.map(client.secrets.workspaceSet({ invocation, name, value }), () => undefined)),
          delete: (name) => call((invocation) => Effect.map(client.secrets.workspaceDelete({ invocation, name }), (r) => r.value.deleted)),
        },
      },
      crypto: {
        encrypt: (plaintext, context = "") => boot(Effect.map(client.crypto.encrypt({ data: plaintext, context }), (r) => r.value.ciphertext)),
        decrypt: (ciphertext, context = "") => boot(Effect.map(client.crypto.decrypt({ data: ciphertext, context }), (r) => r.value)),
      },
      events: {
        publish: (topic, payload) => call((invocation) => Effect.map(client.events.publish({ invocation, topic, payload }), (r) => r.value)),
      },
    };
    return service;
  });
}

/** Effect RPC client restricted to one authenticated Unix socket. No user bearer token crosses the boundary. */
export function createSocketRpcClient<Rpcs extends import("@effect/rpc/Rpc").Any>(
  group: RpcGroup.RpcGroup<Rpcs>,
  socketPath: string,
  token: string,
): Effect.Effect<RpcClient.RpcClient<Rpcs>, never, Scope.Scope> {
  const agent = new http.Agent({ socketPath, keepAlive: true, maxSockets: 16 } as http.AgentOptions & { socketPath: string });
  const httpClient = HttpClient.make((request, url, signal) =>
    Effect.async<HttpClientResponse.HttpClientResponse, HttpClientError.HttpClientError>((resume) => {
      const headers = new Headers(request.headers);
      headers.set(AuthHeaders.token, token);
      const body = request.body;
      const requestBody = body._tag === "Uint8Array" ? Buffer.from(body.body) : body._tag === "Raw" ? (body.body as string) : undefined;
      const child = http.request(
        {
          socketPath,
          path: url.pathname + url.search,
          method: request.method,
          headers: Object.fromEntries(headers.entries()),
          agent,
          signal,
        },
        (response) =>
          resume(
            Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                new Response(Readable.toWeb(response) as ReadableStream, { status: response.statusCode, headers: response.headers as Record<string, string> }),
              ),
            ),
          ),
      );
      child.once("error", (cause) => resume(Effect.fail(new HttpClientError.RequestError({ request, reason: "Transport", cause }))));
      if (requestBody !== undefined) child.write(requestBody);
      child.end();
    }),
  );
  return RpcClient.make(group, { disableTracing: true }).pipe(
    Effect.tap(() => Effect.addFinalizer(() => Effect.sync(() => agent.destroy()))),
    Effect.provide(RpcClient.layerProtocolHttp({ url: `http://localhost${RPC_PATH}` })),
    Effect.provideService(HttpClient.HttpClient, httpClient),
    Effect.provide(RpcSerialization.layerNdjson),
  );
}

/** Standalone `PluginClient` for background runtimes that need host services (secrets, crypto) before `runPlugin` starts. */
export function pluginClientLayer(bootstrap: PluginBootstrap): Layer.Layer<PluginClient> {
  return Layer.scoped(PluginClient, makePluginClient(bootstrap));
}

export function pluginDatabaseLayer(bootstrap: PluginBootstrap): Layer.Layer<PgClient.PgClient, import("@effect/sql/SqlError").SqlError, never> {
  if (!bootstrap.database) return Layer.empty as Layer.Layer<PgClient.PgClient, never, never>;
  const parsed = new URL(bootstrap.database.connectionString);
  return PgClient.layer({
    host: parsed.hostname,
    port: Number(parsed.port || 5432),
    database: parsed.pathname.replace(/^\//, ""),
    username: decodeURIComponent(parsed.username),
    password: Redacted.make(decodeURIComponent(parsed.password)),
    maxConnections: 5,
    connectTimeout: "5 seconds",
    applicationName: `twodb-plugin-${bootstrap.pluginId}`,
  });
}

export type PluginHandler = (payload: unknown, invocation: PluginInvocation) => Effect.Effect<unknown, HostError, any>;

export interface PluginDefinition<Handlers extends Record<string, PluginHandler>> {
  readonly id: string;
  readonly version: string;
  readonly handlers: Handlers;
}

export interface RunPluginOptions<Handlers extends Record<string, PluginHandler>> {
  readonly definition: PluginDefinition<Handlers>;
  readonly layer?: Layer.Layer<any, any, any>;
  /**
   * Raw HTTP handler for routes declared in `plugin.json` `http.routes` without an `rpc` target. The console gateway has
   * already authenticated the API key and streams the request unbuffered; the handler owns the body and the response
   * (SSE, binary, multipart). `run` executes Effects with the plugin layer and the verified `CurrentInvocation`.
   */
  readonly http?: (
    request: http.IncomingMessage,
    response: http.ServerResponse,
    context: { invocation: PluginInvocation; path: string; query: URLSearchParams; run: <A>(effect: Effect.Effect<A, any, any>) => Promise<A> },
  ) => void | Promise<void>;
  /** Optional explicitly declared WebSocket transport, served only on the private plugin socket. */
  readonly websocket?: {
    readonly handleUpgrade: (request: http.IncomingMessage, socket: import("node:stream").Duplex, head: Buffer) => void;
    readonly close?: () => void | Promise<void>;
  };
  /**
   * Anonymous public HTTP for the plugin that holds the console's catch-all host claim (declared in `plugin.json`
   * `publicHost`). The console forwards every request whose host is not `SITE_URL` here, unauthenticated and streamed,
   * with the original host in `ctx.host`. There is no invocation — a visitor is not a user.
   */
  readonly publicHttp?: (request: http.IncomingMessage, response: http.ServerResponse, context: PublicHttpContext) => void | Promise<void>;
}

function authenticationLayer(expectedToken: string) {
  return Layer.succeed(BootstrapAuth, ({ headers, payload }) =>
    Effect.gen(function* () {
      const token = headers[AuthHeaders.token];
      if (token !== expectedToken) return yield* new HostError({ code: "rpc_authenticated", message: "Invalid plugin token", retryable: false });
      const encoded = (payload as { invocation?: unknown } | undefined)?.invocation;
      return yield* Schema.decodeUnknown(PluginInvocation)(encoded).pipe(
        Effect.mapError(() => new HostError({ code: "rpc_context", message: "Invalid plugin invocation", retryable: false })),
      );
    }),
  );
}

/** Shared Node adapter for Effect RPC over a private Unix-domain socket. */
export async function serveSocketRpc(options: {
  socketPath: string;
  group: RpcGroup.RpcGroup<any>;
  layer: Layer.Layer<any, any, any>;
  maxBodyBytes?: number;
  storageStreams?: SocketStorageStreamHandlers;
  upgrade?: (request: http.IncomingMessage, socket: import("node:stream").Duplex, head: Buffer) => void;
  upgradeToken?: string;
  /** Streaming gateway requests (`POST /http/<plugin path>`); the caller authenticates token + invocation itself. */
  rawHttp?: (request: http.IncomingMessage, response: http.ServerResponse) => void;
  /** Anonymous public requests (`/public/<path>`); the caller authenticates the plugin token itself. */
  publicHttp?: (request: http.IncomingMessage, response: http.ServerResponse) => void;
}): Promise<{ close(): Promise<void> }> {
  const web = RpcServer.toWebHandler(options.group, {
    layer: options.layer as any,
    disableTracing: true,
    disableFatalDefects: true,
  });
  const storageStreams = options.storageStreams;
  return listenSocket({
    socketPath: options.socketPath,
    storageStreams,
    dispose: web.dispose,
    upgrade: options.upgrade,
    upgradeToken: options.upgradeToken,
    handle: (request, response) => {
      if (options.rawHttp && request.url?.startsWith(HTTP_GATEWAY_PREFIX)) return options.rawHttp(request, response);
      if (options.publicHttp && request.url?.startsWith(PUBLIC_GATEWAY_PREFIX)) return options.publicHttp(request, response);
      if (request.url !== RPC_PATH || request.method !== "POST") {
        response.writeHead(404).end();
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      let rejected = false;
      request.on("data", (chunk) => {
        if (rejected) return;
        size += chunk.length;
        if (size > (options.maxBodyBytes ?? 16 * 1024 * 1024)) {
          rejected = true;
          response.writeHead(413).end();
          request.destroy();
          return;
        }
        chunks.push(Buffer.from(chunk));
      });
      request.on("end", () => {
        if (rejected) return;
        web
          .handler(
            new Request(`http://localhost${RPC_PATH}`, {
              method: "POST",
              headers: request.headers as Record<string, string>,
              body: Buffer.concat(chunks),
            }),
          )
          .then((result) => {
            if (response.destroyed) return;
            response.writeHead(result.status, Object.fromEntries(result.headers.entries()));
            if (result.body) Readable.fromWeb(result.body as any).pipe(response);
            else response.end();
          })
          .catch(() => {
            if (!response.destroyed) response.writeHead(500).end();
          });
      });
      request.on("error", () => {
        if (!response.destroyed) response.writeHead(400).end();
      });
    },
  });
}

/** Start one process-isolated plugin. Domain failures are typed; defects never escape as raw causes. */
export async function runPlugin<Handlers extends Record<string, PluginHandler>>(options: RunPluginOptions<Handlers>): Promise<void> {
  const bootstrap = await readPluginBootstrap();
  const clientScope = await Effect.runPromise(Scope.make());
  const client: PluginClientService = await Effect.runPromise(
    makePluginClient(bootstrap).pipe(Effect.provideService(Scope.Scope, clientScope)) as Effect.Effect<PluginClientService, never, never>,
  );
  // The plugin layer may itself require PluginClient / PluginDatabase: provide them, and expose them to handlers too.
  const platform = Layer.mergeAll(pluginDatabaseLayer(bootstrap), Layer.succeed(PluginClient, client));
  const dependencies: Layer.Layer<any, any, any> = Layer.provideMerge(options.layer ?? Layer.empty, platform);
  const runtime = ManagedRuntime.make(dependencies as Layer.Layer<any, never, never>);
  const invoke = (invocation: PluginInvocation, method: string, payload: unknown): Effect.Effect<{ value: unknown }, HostError, any> =>
    Effect.gen(function* () {
      if (Date.parse(invocation.deadline) <= Date.now())
        return yield* new HostError({ code: "deadline_exceeded", message: "Invocation deadline exceeded", retryable: false });
      if (method === "host.health") return { value: { pluginId: bootstrap.pluginId, version: bootstrap.version, status: "ready", message: null } };
      const handler = options.definition.handlers[method];
      if (!handler) return yield* new HostError({ code: "method_not_found", message: `Unknown plugin method: ${method}`, retryable: false });
      // Run through `runPromiseExit` + `Cause.squash` so the typed failure itself (a HostError keeps its code)
      // reaches the host; `runPromise` would reject with Effect's FiberFailure wrapper and lose the code.
      return yield* Effect.tryPromise({
        try: async () => {
          const exit = await runtime.runPromiseExit(
            (handler(payload, invocation) as Effect.Effect<unknown, HostError, never>).pipe(
              Effect.provideService(CurrentInvocation, invocation),
              Effect.mapError((error: any) =>
                error instanceof HostError
                  ? error
                  : new HostError({ code: "plugin_failed", message: error instanceof Error ? error.message : String(error), retryable: true }),
              ),
              Effect.catchAllDefect(
                (defect: unknown) =>
                  new HostError({ code: "plugin_defect", message: defect instanceof Error ? defect.message : String(defect), retryable: true }),
              ),
            ),
          );
          if (Exit.isSuccess(exit)) return exit.value;
          throw Cause.squash(exit.cause);
        },
        catch: (error: any) =>
          error instanceof HostError
            ? error
            : new HostError({
                code: "plugin_failed",
                message:
                  error instanceof Error ? error.message : (error?.cause?.error?.message ?? error?.cause?._tag ?? error?.message ?? JSON.stringify(error)),
                retryable: true,
              }),
      }).pipe(Effect.map((value) => ({ value })));
    });
  const rawHttp = options.http
    ? (request: http.IncomingMessage, response: http.ServerResponse) => {
        const fail = (status: number, code: string) => {
          if (!response.headersSent) response.writeHead(status, { "content-type": "application/json" });
          response.end(JSON.stringify({ error: { code, message: code } }));
        };
        let invocation: PluginInvocation;
        try {
          if (request.headers[AuthHeaders.token] !== bootstrap.token) return fail(401, "unauthorized");
          if (!bootstrap.invocationKey) return fail(500, "invocation_key_unavailable");
          const encoded = request.headers[AuthHeaders.invocation];
          if (typeof encoded !== "string") return fail(401, "missing_invocation");
          invocation = verifyPluginInvocation(JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")), bootstrap.invocationKey, bootstrap.pluginId);
        } catch {
          return fail(401, "invalid_invocation");
        }
        const url = new URL(request.url ?? "/", "http://internal");
        // Reject with the typed failure itself (a HostError keeps its code), not Effect's FiberFailure wrapper.
        const run = async <A>(effect: Effect.Effect<A, any, any>): Promise<A> => {
          const exit = await runtime.runPromiseExit((effect as Effect.Effect<A, any, never>).pipe(Effect.provideService(CurrentInvocation, invocation)));
          if (Exit.isSuccess(exit)) return exit.value;
          throw Cause.squash(exit.cause);
        };
        Promise.resolve(
          options.http!(request, response, { invocation, path: url.pathname.slice(HTTP_GATEWAY_PREFIX.length - 1), query: url.searchParams, run }),
        ).catch(() => fail(500, "http_handler_failed"));
      }
    : undefined;
  const server = await serveSocketRpc({
    rawHttp,
    publicHttp: options.publicHttp
      ? (request: http.IncomingMessage, response: http.ServerResponse) => {
          if (request.headers[AuthHeaders.token] !== bootstrap.token) {
            response.writeHead(401, { "content-type": "text/plain" }).end("unauthorized");
            return;
          }
          const url = new URL(request.url ?? "/", "http://public");
          const host = String(request.headers[PublicHeaders.host] ?? "");
          const proto = String(request.headers[PublicHeaders.proto] ?? "https");
          // No invocation: a public request has no user. The handler answers as the plugin itself.
          const run = async <A>(effect: Effect.Effect<A, any, any>): Promise<A> => {
            const exit = await runtime.runPromiseExit(effect as Effect.Effect<A, any, never>);
            if (Exit.isSuccess(exit)) return exit.value;
            throw Cause.squash(exit.cause);
          };
          const runWith = async <A>(invocation: PluginInvocation, effect: Effect.Effect<A, any, any>): Promise<A> =>
            run((effect as Effect.Effect<A, any, never>).pipe(Effect.provideService(CurrentInvocation, invocation)));
          Promise.resolve(options.publicHttp!(request, response, { host, proto, path: url.pathname, query: url.searchParams, run, runWith })).catch(() => {
            if (!response.headersSent) response.writeHead(500, { "content-type": "text/plain" });
            response.end("internal error");
          });
        }
      : undefined,
    socketPath: bootstrap.socketPath,
    group: PluginRpcs,
    layer: Layer.mergeAll(
      PluginRpcs.toLayer({ "plugin.invoke": ({ invocation, method, payload }) => invoke(invocation, method, payload) }),
      authenticationLayer(bootstrap.token),
      RpcSerialization.layerNdjson,
    ),
    upgrade: options.websocket?.handleUpgrade,
    upgradeToken: options.websocket ? bootstrap.token : undefined,
  });
  let stopping = false;
  const shutdown = () => {
    if (stopping) return;
    stopping = true;
    void server
      .close()
      .then(() => options.websocket?.close?.())
      .then(() => runtime.dispose())
      .then(() => Scope.close(clientScope, Exit.void))
      .finally(() => process.exit(0));
  };
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
  console.log(`[plugin:${bootstrap.pluginId}] ready generation=${bootstrap.generation} protocol=v${PLUGIN_PROTOCOL_VERSION}`);
}

export { CurrentInvocation, HostError } from "@twodb/plugin-protocol";
export { PluginDatabase } from "./database.js";
