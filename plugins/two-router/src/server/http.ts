import type * as http from "node:http";
import { Readable } from "node:stream";
import { Effect } from "effect";
import { HostError } from "@twodb/plugin-sdk/server";
import type { PluginInvocation } from "@twodb/plugin-protocol";
import * as D from "./domain.js";
import { RouterRepository } from "./repository.js";
import { decode, recordCompletion, resolveConnection, scopeOf, toCompletionRequest } from "./handlers.js";
import { completeOnce, completeStream } from "./completions.js";
import { joinUrl } from "./providers/url.js";

type Run = <A>(effect: Effect.Effect<A, any, any>) => Promise<A>;
interface Context {
  invocation: PluginInvocation;
  path: string;
  query: URLSearchParams;
  run: Run;
}

const MAX_JSON = 32 * 1024 * 1024; // chat requests may inline images / PDFs as data URLs
const statusFor = (code: string) =>
  code === "no_connection" || code === "not_found"
    ? 404
    : code === "invalid_input"
      ? 400
      : code === "permission_denied"
        ? 403
        : code === "upstream_timeout"
          ? 504
          : 502;

/** OpenAI-style error envelope so stock SDK clients surface a readable message. */
function fail(response: http.ServerResponse, status: number, code: string, message: string) {
  if (response.headersSent) return void response.destroy();
  response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  response.end(JSON.stringify({ error: { message, type: status >= 500 ? "server_error" : "invalid_request_error", code } }));
}
const failWith = (response: http.ServerResponse, error: unknown) => {
  const host = error as Partial<HostError>;
  const code = typeof host.code === "string" ? host.code : "internal_error";
  fail(response, statusFor(code), code, typeof host.message === "string" ? host.message.slice(0, 300) : "Request failed");
};

async function readJson(request: http.IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > MAX_JSON) throw new HostError({ code: "invalid_input", message: "Request body too large", retryable: false });
    chunks.push(chunk as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HostError({ code: "invalid_input", message: "Request body must be JSON", retryable: false });
  }
}

/** `POST /v1/chat/completions`: unary JSON or SSE, upstream bytes passed through (Anthropic-wire translated to OpenAI chunks). */
async function chatCompletions(request: http.IncomingMessage, response: http.ServerResponse, { invocation, run }: Context) {
  const aborted = new AbortController();
  response.once("close", () => {
    if (!response.writableEnded) aborted.abort();
  });
  let body: D.CompletionInput;
  try {
    body = await run(decode(D.CompletionInput, await readJson(request)));
  } catch (error) {
    return failWith(response, error);
  }
  try {
    const { live, model } = await run(resolveConnection(scopeOf(invocation), body));
    const name = model ?? body.model;
    const upstream = toCompletionRequest(body, name);
    const started = Date.now();
    if (!body.stream) {
      const result = await completeOnce(live, upstream);
      await run(recordCompletion(live, name, result.ok ? "ok" : "error", Date.now() - started, result.usage));
      response.writeHead(result.status, { "content-type": result.contentType, "cache-control": "no-store" });
      return void response.end(result.body);
    }
    let open = false;
    const write = (text: string) => {
      if (!open) {
        open = true;
        response.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-transform", connection: "keep-alive" });
      }
      if (!response.destroyed) response.write(text);
    };
    let result: Awaited<ReturnType<typeof completeStream>> | undefined;
    try {
      result = await completeStream(live, upstream, write, aborted.signal);
    } finally {
      await run(
        recordCompletion(
          live,
          name,
          result?.ok ? "ok" : "error",
          Date.now() - started,
          result?.usage ?? { inputTokens: null, outputTokens: null, toolNames: [] },
        ),
      );
    }
    if (result.body !== undefined && !open) {
      response.writeHead(result.status, { "content-type": "application/json", "cache-control": "no-store" });
      return void response.end(result.body);
    }
    if (!open) response.writeHead(result.status);
    response.end();
  } catch (error) {
    if (!aborted.signal.aborted) failWith(response, error);
  }
}

/**
 * `POST /v1/audio/transcriptions`: the multipart body is piped to the provider untouched (boundary and all), so uploads are
 * binary-safe and never buffered in memory. `connectionId` / `connectionName` ride the query string.
 */
async function transcriptions(request: http.IncomingMessage, response: http.ServerResponse, { invocation, query, run }: Context) {
  const contentType = request.headers["content-type"];
  if (!contentType || !/^multipart\/form-data;/i.test(contentType)) return fail(response, 400, "invalid_input", "Expected multipart/form-data");
  try {
    const { live } = await run(
      resolveConnection(scopeOf(invocation), {
        connectionId: query.get("connectionId") ?? undefined,
        connectionName: query.get("connectionName") ?? undefined,
      }),
    );
    const headers: Record<string, string> = { "content-type": contentType };
    if (request.headers["content-length"]) headers["content-length"] = String(request.headers["content-length"]);
    if (live.configParsed.org && live.provider === "openai") headers["openai-organization"] = live.configParsed.org;
    if (live.api_key && live.api_key !== "-") headers.authorization = `Bearer ${live.api_key}`;
    if (live.configParsed.accessToken) headers.authorization = `Bearer ${live.configParsed.accessToken}`;
    const started = Date.now();
    const upstream = await fetch(joinUrl(live.base_url, "/audio/transcriptions"), {
      method: "POST",
      headers,
      body: Readable.toWeb(request) as ReadableStream,
      duplex: "half",
      signal: AbortSignal.timeout(120_000),
    } as RequestInit);
    const text = await upstream.text();
    await run(
      Effect.flatMap(RouterRepository, (repo) =>
        repo.logUsage({
          connectionId: live.id,
          workspaceId: live.workspace_id,
          model: "audio-transcription",
          status: upstream.ok ? "ok" : "error",
          latencyMs: Date.now() - started,
        }),
      ).pipe(Effect.ignore),
    );
    response.writeHead(upstream.status, { "content-type": upstream.headers.get("content-type") ?? "application/json", "cache-control": "no-store" });
    response.end(text);
  } catch (error) {
    failWith(response, error);
  }
}

const routes: Record<string, (request: http.IncomingMessage, response: http.ServerResponse, context: Context) => Promise<void>> = {
  "/v1/chat/completions": chatCompletions,
  "/completions": chatCompletions,
  "/v1/audio/transcriptions": transcriptions,
  "/audio/transcriptions": transcriptions,
};

/** Raw (streaming) routes. The gateway has already authenticated the API key; `plugin.json` declares which paths reach this. */
export function handleHttp(request: http.IncomingMessage, response: http.ServerResponse, context: Context): Promise<void> {
  const route = routes[context.path];
  if (!route) {
    fail(response, 404, "not_found", "No such route");
    return Promise.resolve();
  }
  return route(request, response, context);
}
