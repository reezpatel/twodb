import type * as http from "node:http";
import type { Duplex } from "node:stream";
import { Cause, Effect, Exit, type ManagedRuntime } from "effect";
import { CurrentInvocation, type PluginClient } from "@twodb/plugin-sdk/server";
import { WebSocketServer, type WebSocket } from "ws";
import { AuthHeaders, verifyPluginInvocation } from "@twodb/plugin-protocol";
import * as D from "./domain.js";
import { RouterRepository } from "./repository.js";
import { decode, recordCompletion, resolveConnection, scopeOf, toCompletionRequest } from "./handlers.js";
import { completeStream } from "./completions.js";

export const STREAM_PATH = "/completions/stream";
type Runtime = ManagedRuntime.ManagedRuntime<RouterRepository | PluginClient, unknown>;

/**
 * Streaming completions for the browser. The plugin RPC is unary, so streams ride a host-authenticated
 * WebSocket: the console signs an invocation into the upgrade request, the first client frame is a
 * CompletionInput JSON, and the reply is a series of `{type:"chunk",data}` frames ending in `done`/`error`.
 */
export function createRouterWebsocket(runtime: Runtime, invocationKey: string, pluginId: string) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 * 1024 });
  const reject = (socket: Duplex, status: number, message: string) => {
    if (!socket.destroyed) {
      socket.write(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\n\r\n`);
      socket.destroy();
    }
  };
  const send = (ws: WebSocket, frame: Record<string, unknown>) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(frame));

  const serve = async (ws: WebSocket, request: http.IncomingMessage) => {
    let invocation;
    try {
      const encoded = request.headers[AuthHeaders.invocation];
      invocation = verifyPluginInvocation(JSON.parse(String(encoded)), invocationKey, pluginId);
    } catch {
      return ws.close(4401, "unauthorized");
    }
    const controller = new AbortController();
    ws.on("close", () => controller.abort());
    ws.once("message", (raw) => {
      void (async () => {
        try {
          const run = async <A>(effect: Effect.Effect<A, unknown, RouterRepository | PluginClient | CurrentInvocation>): Promise<A> => {
            const exit = await runtime.runPromiseExit(effect.pipe(Effect.provideService(CurrentInvocation, invocation)) as Effect.Effect<A, unknown, never>);
            if (Exit.isSuccess(exit)) return exit.value;
            throw Cause.squash(exit.cause); // keep HostError codes
          };
          const body = await run(decode(D.CompletionInput, JSON.parse(String(raw))));
          const scope = scopeOf(invocation);
          const { live, model } = await run(resolveConnection(scope, body));
          const name = model ?? body.model;
          const started = Date.now();
          let result: Awaited<ReturnType<typeof completeStream>> | undefined;
          try {
            result = await completeStream(live, toCompletionRequest(body, name), (data) => send(ws, { type: "chunk", data }), controller.signal);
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
          if (result.body !== undefined) send(ws, { type: "upstream", status: result.status, body: result.body });
          send(ws, { type: "done", status: result.status });
          ws.close(1000, "done");
        } catch (error) {
          const code = (error as { code?: string })?.code ?? "stream_failed";
          send(ws, { type: "error", code, message: code === "stream_failed" ? "Completion stream failed" : (error as Error).message });
          ws.close(1011, "stream failed");
        }
      })();
    });
  };

  return {
    handleUpgrade(request: http.IncomingMessage, socket: Duplex, head: Buffer) {
      const path = new URL(request.url ?? "/", "http://internal").pathname;
      if (path !== STREAM_PATH) return reject(socket, 404, "Not Found");
      wss.handleUpgrade(request, socket, head, (ws) => void serve(ws, request).catch(() => ws.close(1011, "stream failed")));
    },
    async close() {
      for (const client of wss.clients) client.close(1012, "Two Router restarting");
      await new Promise<void>((resolve) => wss.close(() => resolve()));
    },
  };
}
