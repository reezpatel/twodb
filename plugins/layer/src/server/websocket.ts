// Browser board socket: live events out, human edits in. Rides the console's
// authenticated `/api/plugin-ws/layer/...` transport proxy, which forwards
// the verified host invocation (see apps/twodb-console/src/runtime/websocket.ts).
import type * as http from "node:http";
import type { Duplex } from "node:stream";
import { Effect, Schema } from "effect";
import { WebSocketServer, type WebSocket } from "ws";
import { AuthHeaders, verifyPluginInvocation, type PluginInvocation } from "@twodb/plugin-protocol";
import type { ClientMsg, ServerMsg, Op, BatchResult } from "../shared/model.js";
import { LayerRepository, rowToBoard, type RepositoryService } from "./repository.js";
import { LayerHub, type HubService } from "./hub.js";
import { OpSchema } from "./domain.js";
import { decode } from "./errors.js";
import { scopeOf } from "./scope.js";

export interface LayerWebsocket {
  handleUpgrade(request: http.IncomingMessage, socket: Duplex, head: Buffer): void;
  close(): Promise<void>;
}

const REPLAY_LIMIT = 1000;

type Repo = RepositoryService;
type Hub = HubService;

/** JSON-RPC-ish board socket per legacy Layer `GET /boards/:id/ws`. */
export function createLayerWebsocket(
  runtime: import("effect").ManagedRuntime.ManagedRuntime<Repo | Hub, never>,
  invocationKey: string,
  /** This plugin's own id from the bootstrap — the invocation's `targetPluginId` must match it. */
  pluginId: string,
): LayerWebsocket {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 * 1024 });
  const run: Run = <A>(effect: Effect.Effect<A, unknown, any>) => runtime.runPromise(effect as Effect.Effect<A, unknown, never>);
  const closeSocket = (socket: Duplex, status: number, message: string) => {
    if (!socket.destroyed) {
      socket.write(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\n\r\n`);
      socket.destroy();
    }
  };
  return {
    handleUpgrade(request, socket, head) {
      const url = new URL(request.url ?? "/", "http://internal");
      // The console proxy matches `websocketPaths` patterns; we serve the exact path.
      if (!/^\/boards\/[^/]+\/ws$/.test(url.pathname)) return closeSocket(socket, 404, "Not Found");
      wss.handleUpgrade(request, socket, head, (ws) => {
        void boardConnection(ws, url, request, invocationKey, pluginId, run).catch(() => ws.close(1011, "board connection failed"));
      });
    },
    close: async () => {
      for (const client of wss.clients) client.close(1012, "Layer restarting");
      await new Promise<void>((resolve) => wss.close(() => resolve()));
    },
  };
}

const parse = (raw: unknown) => {
  try {
    return JSON.parse(String(raw)) as Record<string, any>;
  } catch {
    return null;
  }
};

const authenticateInvocation = (request: http.IncomingMessage, invocationKey: string, pluginId: string) => {
  try {
    const encoded = request.headers[AuthHeaders.invocation];
    if (typeof encoded !== "string") return null;
    // targetPluginId is checked by verifyPluginInvocation against the plugin's own id
    return verifyPluginInvocation(JSON.parse(encoded), invocationKey, pluginId);
  } catch {
    return null;
  }
};

type Run = <A>(effect: Effect.Effect<A, unknown, any>) => Promise<A>;

async function boardConnection(ws: WebSocket, url: URL, request: http.IncomingMessage, invocationKey: string, pluginId: string, run: Run) {
  const invocation: PluginInvocation | null = authenticateInvocation(request, invocationKey, pluginId);
  if (!invocation) return ws.close(4401, "unauthorized");
  const boardId = decodeURIComponent(url.pathname.split("/")[2]!);
    const repo = await run(Effect.gen(function* () { return yield* LayerRepository; }));
  const hub = await run(Effect.gen(function* () { return yield* LayerHub; }));
  const ctx = scopeOf(invocation);
  const send = (msg: ServerMsg) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  };
  let sub: { actor: string; clientId: string; seq: number; send(msg: ServerMsg): void } | null = null;
  let unsubscribe: (() => void) | null = null;

  const fail = (e: unknown, opId?: string) => {
    const err = e as { code?: string; message?: string; _tag?: string };
    if (typeof err?.code === "string") send({ t: "error", opId, code: err.code, message: err.message ?? err.code });
    else if (e instanceof Error) send({ t: "error", opId, code: "internal_error", message: "internal error" });
    else send({ t: "error", opId, code: "internal_error", message: "internal error" });
  };

  async function hello(msg: Extract<ClientMsg, { t: "hello" }>) {
    const row = await run(repo.getBoardRow(boardId, ctx.workspaceId));
    unsubscribe?.();
    let seq = Number(row.last_seq);
    let replay = msg.since !== undefined && msg.since >= 0;
    if (replay) {
      const events = await run(repo.eventsSince(boardId, msg.since!, REPLAY_LIMIT));
      if (events.length >= REPLAY_LIMIT) replay = false; // too far behind: resync from a snapshot
      else {
        seq = events.length ? events[events.length - 1]!.seq : msg.since!;
        if (events.length) send({ t: "events", events: [...events] });
      }
    }
    if (!replay) {
      const board = rowToBoard(row);
      const items = row.kind === "diagram" ? await run(repo.listItems(boardId)) : [];
      send({
        t: "snapshot",
        seq: board.lastSeq,
        board,
        items: [...items],
        doc: row.kind === "doc" ? { markdown: row.doc_markdown, version: row.doc_version } : null,
      });
    }
    sub = { actor: ctx.actor, clientId: msg.clientId, seq, send };
    unsubscribe = hub.subscribe(boardId, sub);
    void hub.flush(boardId); // anything committed between reading and subscribing
  }

  async function handle(msg: ClientMsg) {
    switch (msg.t) {
      case "ping":
        send({ t: "pong" });
        return;
      case "hello":
        await hello(msg);
        return;
      case "ops": {
        const ops = await Effect.runPromise(decode(Schema.Array(OpSchema), msg.ops)).catch((e) => {
          throw Object.assign(new Error((e as Error).message), { code: "invalid_request" });
        });
        const result: BatchResult = await run(
          repo.applyBatch(boardId, ctx.workspaceId, ctx.actor, { ops: ops as Op[], label: msg.label, clientId: sub?.clientId }),
        );
        send({ t: "ack", opId: msg.opId, result });
        void hub.flush(boardId);
        return;
      }
      case "doc": {
        const r = await run(
          repo.applyDoc({ boardId, workspaceId: ctx.workspaceId, actor: ctx.actor, origin: sub?.clientId ?? null, markdown: msg.markdown, ifVersion: msg.ifVersion }),
        );
        send({ t: "docAck", opId: msg.opId, ...r });
        void hub.flush(boardId);
        return;
      }
    }
  }

  // Messages are handled strictly in order, even though handlers are async.
  let chain: Promise<void> = Promise.resolve();
  ws.on("message", (raw) => {
    const msg = parse(raw);
    if (!msg || typeof msg.t !== "string") return send({ t: "error", code: "bad_json", message: "messages must be JSON" });
    chain = chain
      .then(() => handle(msg as unknown as ClientMsg))
      .catch((e) => fail(e, (msg as { opId?: string }).opId));
  });
  ws.on("close", () => unsubscribe?.());
  ws.on("error", () => unsubscribe?.());
}

