import type * as http from "node:http";
import { Effect } from "effect";
import { BroadcastHub } from "./hub.js";

/**
 * Raw HTTP routes declared without an `rpc` target in plugin.json. The console gateway has
 * authenticated the API key and pipes the request unbuffered to the plugin's private socket —
 * this handler owns the response (SSE stays open).
 */
export function toolkitHttp(
  request: http.IncomingMessage,
  response: http.ServerResponse,
  run: <A>(effect: Effect.Effect<A, any, any>) => Promise<A>,
): void {
  // The request arrives at the private socket as /http/<path>?… (the gateway prepends HTTP_GATEWAY_PREFIX).
  const raw = new URL(request.url ?? "/", "http://internal");
  const url = new URL(`${raw.pathname.replace(/^\/http(?=\/|$)/, "") || "/"}${raw.search}`, "http://internal");
  const fail = (status: number, code: string, message: string) => {
    if (!response.headersSent) response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify({ error: { code, message } }));
  };

  if (url.pathname === "/healthz") {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ ok: true, app: "toolkit" }));
    return;
  }

  if (url.pathname === "/events/stream" && request.method === "GET") {
    const instanceId = url.searchParams.get("instanceId") ?? undefined;
    const event = url.searchParams.get("event") ?? undefined;
    void run(
      Effect.gen(function* () {
        const hub = yield* BroadcastHub;
        response.writeHead(200, {
          "content-type": "text/event-stream",
          "cache-control": "no-cache",
          connection: "keep-alive",
          "x-accel-buffering": "no",
        });
        response.write(`retry: 5000\n\n`);
        const unsubscribe = hub.subscribe((msg) => {
          if (instanceId && msg.payload.instanceId !== instanceId) return;
          if (event && msg.event !== event) return;
          try {
            response.write(`data: ${JSON.stringify({ ...msg.payload, event: msg.event })}\n\n`);
          } catch {
            /* client gone */
          }
        });
        const keepAlive = setInterval(() => {
          try {
            response.write(`: ping\n\n`);
          } catch {
            /* client gone */
          }
        }, 20_000);
        request.on("close", () => {
          unsubscribe();
          clearInterval(keepAlive);
        });
      }),
    ).catch(() => fail(500, "stream_failed", "Event stream failed"));
    return;
  }

  fail(404, "not_found", "No such route");
}

