import * as http from "node:http";
import { Effect } from "effect";
import { PluginDatabase, type PluginDatabase as Sql } from "@twodb/plugin-sdk/server";
import type { PluginInvocation } from "@twodb/plugin-protocol";
import * as repo from "./repository.js";
import { getEngine } from "./engine.js";
import { HTTP_GATEWAY_PREFIX } from "@twodb/plugin-protocol";

/**
 * Raw HTTP routes declared without an `rpc` target in plugin.json (the `/hooks/<id>` webhook trigger
 * and the `/executions/<id>/stream` SSE). The console gateway has authenticated the workspace API key
 * and pipes the request unbuffered to this plugin's private socket; this handler owns the response.
 *
 * The gateway signs an `automation` invocation from the API key's workspace/Space scope — the
 * webhook itself additionally validates the optional per-trigger Bearer secret.
 */

const json = (v: unknown) => JSON.stringify(v ?? null);
const parse = (v: string | null) => (v ? JSON.parse(v) : null);
const run = <A>(effect: Effect.Effect<A, unknown>) => Effect.runPromise(effect) as Promise<A>;

export function kineticHttp(
  request: http.IncomingMessage,
  response: http.ServerResponse,
  context: { invocation: PluginInvocation; path: string; query: URLSearchParams; run: <A>(effect: Effect.Effect<A, any, any>) => Promise<A> },
): void {
  // The request arrives at the private socket as /http/<path>?… (the gateway prepends HTTP_GATEWAY_PREFIX).
  const raw = new URL(request.url ?? "/", "http://internal");
  const url = new URL(`${raw.pathname.replace(/^\/http(?=\/|$)/, "") || "/"}${raw.search}`, "http://internal");
  const fail = (status: number, code: string, message: string) => {
    if (!response.headersSent) response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify({ error: { code, message } }));
  };

  void (async () => {
    const sql = (await context.run(
      Effect.gen(function* () {
        return yield* PluginDatabase;
      }),
    )) as Sql;

    // --- webhook trigger: POST /hooks/<publicId> ------------------------------------------------
    if (url.pathname.startsWith("/hooks/") && request.method === "POST") {
      const publicId = decodeURIComponent(url.pathname.slice("/hooks/".length));
      const body = await readBody(request).catch(() => null);
      const parsedBody = body ? safeJson(body) : null;
      const matches = await run(repo.engine.webhookTrigger(sql, publicId)).catch(() => []);
      for (const { row: workflow, definition, trigger } of matches) {
        // The gateway strips Authorization (it authenticates the workspace API key), so the per-trigger
        // secret arrives via `x-webhook-secret`; the legacy Bearer form still works for direct callers.
        const configured = trigger.config.secret;
        const headerSecret = request.headers["x-webhook-secret"];
        const presented = Array.isArray(headerSecret) ? headerSecret[0] : headerSecret;
        const bearer = request.headers.authorization;
        const authorized = !configured || presented === configured || bearer === `Bearer ${configured}`;
        if (!authorized) return fail(401, "invalid_webhook_authorization", "invalid webhook authorization");
        const headers = Object.fromEntries(Object.entries(request.headers).filter(([k]) => !["authorization", "cookie"].includes(k)));
        const idempotencyKey = Array.isArray(request.headers["idempotency-key"]) ? request.headers["idempotency-key"][0] : request.headers["idempotency-key"];
        const execution = await getEngine().executor.createExecution(
          workflow,
          definition,
          {
            type: "webhook",
            method: request.method,
            body: parsedBody,
            query: Object.fromEntries(url.searchParams),
            headers,
            receivedAt: new Date().toISOString(),
          },
          parsedBody,
          {
            version: definition.version ?? workflow.published_version!,
            dedupeKey: idempotencyKey ? `webhook:${publicId}:${idempotencyKey}` : undefined,
          },
        );
        response.writeHead(202, { "content-type": "application/json" });
        response.end(JSON.stringify({ executionId: execution.id }));
        return;
      }
      return fail(404, "webhook_not_found", "webhook not found");
    }

    // --- execution SSE stream: GET /executions/<id>/stream ---------------------------------------
    const streamMatch = url.pathname.match(/^\/executions\/([^/]+)\/stream$/);
    if (streamMatch && request.method === "GET") {
      const id = decodeURIComponent(streamMatch[1]!);
      const workspaceId = context.invocation.actor.workspaceId;
      const send = async () => {
        const detail = await getEngine()
          .executor.detail(workspaceId, id)
          .catch(() => null);
        if (detail) response.write(`event: execution\ndata: ${JSON.stringify(detail)}\n\n`);
      };
      response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive", "x-accel-buffering": "no" });
      await send();
      // Polling SSE: the executor persists every transition, so a 1s poll is live enough without a fan-out hub.
      const poll = setInterval(() => void send(), 1000);
      const beat = setInterval(() => {
        try {
          response.write(": ping\n\n");
        } catch {
          /* client gone */
        }
      }, 15000);
      request.on("close", () => {
        clearInterval(poll);
        clearInterval(beat);
      });
      return;
    }

    fail(404, "not_found", "No such route");
  })().catch(() => fail(500, "http_handler_failed", "Kinetic HTTP handler failed"));
}

function readBody(request: http.IncomingMessage, limit = 10 * 1024 * 1024): Promise<Buffer | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        request.destroy();
        resolve(null);
        return;
      }
      chunks.push(chunk);
    });
    request.once("end", () => resolve(Buffer.concat(chunks)));
    request.once("error", reject);
  });
}

function safeJson(body: Buffer): unknown {
  const text = body.toString("utf8");
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return text;
  }
}
