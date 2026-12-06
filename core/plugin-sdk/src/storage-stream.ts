import * as http from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { NodeStream } from "@effect/platform-node";
import { Cause, Effect, Exit, Option, Scope, Stream } from "effect";
import {
  AuthHeaders,
  HostError,
  ObjectMetadata,
  STORAGE_STREAM_PATH,
  StorageStreamHeaders,
  StorageStreamHeadersList,
  storageStreamErrorBody,
  type PluginInvocation,
} from "@twodb/plugin-protocol";

export interface StorageStreamDownload {
  readonly metadata: ObjectMetadata;
  readonly stream: Stream.Stream<Uint8Array, HostError>;
}

export interface SocketStorageDownload {
  readonly metadata: ObjectMetadata;
  readonly body: Readable;
}

export interface SocketStorageStreamHandlers {
  /** Authenticate and authorize before consuming the request body. */
  upload(request: http.IncomingMessage, key: string): Effect.Effect<ObjectMetadata, HostError>;
  download(request: http.IncomingMessage, key: string): Effect.Effect<SocketStorageDownload, HostError>;
}

export const storageStreamTransportError = (message = "Console storage stream is unavailable") =>
  new HostError({ code: "host_unavailable", message, retryable: true });

export function storageStreamErrorStatus(error: HostError): number {
  if (["rpc_authenticated", "invalid_token"].includes(error.code)) return 401;
  if (["rpc_context", "permission_denied", "workspace_forbidden"].includes(error.code)) return 403;
  if (["storage_not_found"].includes(error.code)) return 404;
  if (error.code === "size_mismatch") return 400;
  if (error.code === "invalid_size") return /exceeds expectedSize|received|between/.test(error.message) && /between/.test(error.message) ? 413 : 400;
  if (["invalid_object_key", "invalid_content_type", "invalid_stream_options"].includes(error.code)) return 400;
  return error.retryable ? 503 : 400;
}

export const hostErrorFromUnknown = (error: unknown): HostError | undefined => {
  if (error instanceof HostError) return error;
  if (typeof error !== "object" || error === null) return undefined;
  const candidate = error as any;
  if (typeof candidate.code !== "string" || typeof candidate.message !== "string") return undefined;
  return new HostError({ code: candidate.code, message: candidate.message, retryable: candidate.retryable === true });
};

function writeError(response: http.ServerResponse, error: HostError): void {
  if (response.destroyed || response.writableEnded) return;
  const body = JSON.stringify(storageStreamErrorBody(error));
  response
    .writeHead(storageStreamErrorStatus(error), {
      "content-type": "application/json; charset=utf-8",
      "content-length": Buffer.byteLength(body),
      "cache-control": "no-store",
    })
    .end(body);
}

function metadataHeaders(metadata: ObjectMetadata): Record<string, string> {
  return {
    [StorageStreamHeaders.key]: Buffer.from(metadata.key, "utf8").toString("base64url"),
    [StorageStreamHeaders.contentType]: metadata.contentType,
    [StorageStreamHeaders.etag]: metadata.etag ?? "",
    [StorageStreamHeaders.lastModified]: metadata.lastModified ?? "",
  };
}

/** Dispatch binary routes on the same private server as RPC, without using the RPC body buffer. */
export function createSocketStorageStreamHandler(handlers: SocketStorageStreamHandlers) {
  const active = new Set<AbortController>();
  const handle = (request: http.IncomingMessage, response: http.ServerResponse): void => {
    const controller = new AbortController();
    active.add(controller);
    const abort = () => controller.abort();
    request.once("aborted", abort);
    response.once("close", () => {
      if (!response.writableEnded) abort();
    });
    const url = new URL(request.url ?? "", "http://localhost");
    const key = url.searchParams.get("key") ?? "";
    const upload = request.method === "PUT" ? handlers.upload : undefined;
    const operation: Effect.Effect<
      { readonly kind: "upload"; readonly value: ObjectMetadata } | { readonly kind: "download"; readonly value: SocketStorageDownload },
      HostError
    > = upload
      ? Effect.map(handlers.upload(request, key), (value) => ({ kind: "upload" as const, value }))
      : Effect.map(handlers.download(request, key), (value) => ({ kind: "download" as const, value }));
    Effect.runPromiseExit(operation, { signal: controller.signal })
      .then(async (exit) => {
        if (Exit.isFailure(exit)) {
          const failure = Option.getOrUndefined(Cause.failureOption(exit.cause));
          throw hostErrorFromUnknown(failure) ?? storageStreamTransportError(Cause.pretty(exit.cause));
        }
        const result = exit.value;
        if (result.kind === "upload") {
          if (response.destroyed) return;
          const body = JSON.stringify({ metadata: result.value });
          response
            .writeHead(200, {
              "content-type": "application/json; charset=utf-8",
              "content-length": Buffer.byteLength(body),
              "cache-control": "no-store",
            })
            .end(body);
          return;
        }
        const download = result.value;
        controller.signal.addEventListener("abort", () => download.body.destroy(), { once: true });
        if (response.destroyed) {
          download.body.destroy();
          return;
        }
        response.writeHead(200, {
          ...metadataHeaders(download.metadata),
          "content-type": download.metadata.contentType,
          "content-length": String(download.metadata.size),
          "cache-control": "private, no-store",
          "access-control-expose-headers": StorageStreamHeadersList,
        });
        await pipeline(download.body, response);
      })
      .catch((error) => {
        if (controller.signal.aborted || response.destroyed) return;
        const hostError = hostErrorFromUnknown(error) ?? storageStreamTransportError(error instanceof Error ? error.message : String(error));
        if (response.headersSent) response.destroy(hostError);
        else writeError(response, hostError);
      })
      .finally(() => {
        active.delete(controller);
        request.off("aborted", abort);
      });
  };
  return {
    handle,
    close: () => {
      for (const controller of active) controller.abort();
      active.clear();
    },
  };
}

export function isStorageStreamRequest(request: http.IncomingMessage): boolean {
  const url = new URL(request.url ?? "", "http://localhost");
  return url.pathname === STORAGE_STREAM_PATH;
}

async function responseError(response: http.IncomingMessage): Promise<HostError> {
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for await (const chunk of response) {
      const bytes = Buffer.from(chunk);
      if (size + bytes.length > 64 * 1024) {
        response.destroy();
        break;
      }
      chunks.push(bytes);
      size += bytes.length;
    }
    const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { error?: { code?: unknown; message?: unknown; retryable?: unknown } };
    if (typeof parsed.error?.code === "string" && typeof parsed.error.message === "string") {
      return new HostError({ code: parsed.error.code, message: parsed.error.message, retryable: parsed.error.retryable === true });
    }
  } catch {
    /* fall through to a typed transport error */
  }
  return new HostError({
    code: "storage_http_error",
    message: `Storage stream request failed with HTTP ${response.statusCode ?? 0}`,
    retryable: (response.statusCode ?? 500) >= 500,
  });
}

function requiredHeader(response: http.IncomingMessage, name: string): string {
  const value = response.headers[name];
  if (typeof value !== "string") throw storageStreamTransportError(`Storage response omitted ${name}`);
  return value;
}

function responseMetadata(response: http.IncomingMessage): ObjectMetadata {
  const size = Number(requiredHeader(response, "content-length"));
  if (!Number.isSafeInteger(size) || size < 0) throw storageStreamTransportError("Storage response has an invalid content length");
  const key = Buffer.from(requiredHeader(response, StorageStreamHeaders.key), "base64url").toString("utf8");
  return new ObjectMetadata({
    key,
    size,
    contentType: requiredHeader(response, StorageStreamHeaders.contentType),
    etag: (response.headers[StorageStreamHeaders.etag] as string) || null,
    lastModified: (response.headers[StorageStreamHeaders.lastModified] as string) || null,
  });
}

function encodeInvocation(invocation: PluginInvocation): string {
  return Buffer.from(JSON.stringify(invocation), "utf8").toString("base64url");
}

/** Binary streaming client for one plugin-authenticated Unix socket. */
export function createSocketStorageStreamClient(options: { socketPath: string; token: string; agent?: http.Agent }) {
  const agent =
    options.agent ?? new http.Agent({ socketPath: options.socketPath, keepAlive: true, maxSockets: 16 } as http.AgentOptions & { socketPath: string });
  const headers = (invocation: PluginInvocation) => ({
    [AuthHeaders.token]: options.token,
    [AuthHeaders.invocation]: encodeInvocation(invocation),
  });
  const streamUrl = (key: string) => `${STORAGE_STREAM_PATH}?key=${encodeURIComponent(key)}`;
  return {
    close: () => agent.destroy(),
    putStream: <E>(
      invocation: PluginInvocation,
      key: string,
      source: Stream.Stream<Uint8Array, E>,
      expectedSize: number,
      contentType: string,
    ): Effect.Effect<ObjectMetadata, HostError> =>
      Effect.gen(function* () {
        const body = yield* NodeStream.toReadable(source);
        return yield* Effect.tryPromise({
          try: (signal) =>
            new Promise<ObjectMetadata>((resolve, reject) => {
              const request = http.request(
                {
                  socketPath: options.socketPath,
                  agent,
                  method: "PUT",
                  path: streamUrl(key),
                  signal,
                  headers: { ...headers(invocation), [StorageStreamHeaders.expectedSize]: String(expectedSize), "content-type": contentType },
                },
                (response) => {
                  if ((response.statusCode ?? 500) !== 200) {
                    void responseError(response).then(reject);
                    return;
                  }
                  const chunks: Buffer[] = [];
                  response.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
                  response.once("end", () => {
                    try {
                      const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { metadata: ObjectMetadata };
                      resolve(new ObjectMetadata(parsed.metadata));
                    } catch (error) {
                      reject(error);
                    }
                  });
                  response.once("error", reject);
                },
              );
              request.once("error", reject);
              body.once("error", (error) => request.destroy(error));
              body.pipe(request);
            }),
          catch: (error) => hostErrorFromUnknown(error) ?? storageStreamTransportError(error instanceof Error ? error.message : String(error)),
        });
      }),
    getStream: (invocation: PluginInvocation, key: string): Effect.Effect<StorageStreamDownload, HostError, Scope.Scope> =>
      Effect.gen(function* () {
        const requestBody = yield* Effect.acquireRelease(
          Effect.tryPromise({
            try: (signal) =>
              new Promise<{ request: http.ClientRequest; response: http.IncomingMessage }>((resolve, reject) => {
                const request = http.request(
                  { socketPath: options.socketPath, agent, method: "GET", path: streamUrl(key), signal, headers: headers(invocation) },
                  (response) => resolve({ request, response }),
                );
                request.once("error", reject);
                request.end();
              }),
            catch: (error) => hostErrorFromUnknown(error) ?? storageStreamTransportError(error instanceof Error ? error.message : String(error)),
          }),
          ({ response }) => Effect.sync(() => response.destroy()),
        );
        const response = requestBody.response;
        if ((response.statusCode ?? 500) !== 200) {
          const error = yield* Effect.tryPromise({
            try: () => responseError(response),
            catch: (cause) => hostErrorFromUnknown(cause) ?? storageStreamTransportError(),
          });
          return yield* Effect.fail(error);
        }
        const metadata = yield* Effect.try({
          try: () => responseMetadata(response),
          catch: (error) => (error instanceof HostError ? error : storageStreamTransportError()),
        });
        return {
          metadata,
          stream: NodeStream.fromReadable(
            () => response,
            (error) => hostErrorFromUnknown(error) ?? storageStreamTransportError(error instanceof Error ? error.message : String(error)),
          ),
        };
      }),
  };
}
