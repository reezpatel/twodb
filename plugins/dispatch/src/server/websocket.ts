import type * as http from "node:http";
import type { Duplex } from "node:stream";
import { Context, Effect } from "effect";
import { WebSocketServer, type WebSocket } from "ws";
import { AuthHeaders, verifyPluginInvocation } from "@twodb/plugin-protocol";
import { DispatchRepository, friendlyName, newId, now, type RunnerRow } from "./repository.js";
import { DispatchHub, type RunnerHub, type RunnerSocket } from "./hub.js";

export interface DispatchWebsocket {
  handleUpgrade(request: http.IncomingMessage, socket: Duplex, head: Buffer): void;
  close(): Promise<void>;
}

export function createDispatchWebsocket(
  runtime: import("effect").ManagedRuntime.ManagedRuntime<DispatchRepository | DispatchHub, unknown>,
  invocationKey: string,
): DispatchWebsocket {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 2 * 1024 * 1024 });
  const run = <A>(effect: Effect.Effect<A, unknown, DispatchRepository | DispatchHub>) => runtime.runPromise(effect as Effect.Effect<A, unknown, never>);
  const closeSocket = (socket: Duplex, status: number, message: string) => {
    if (!socket.destroyed) {
      socket.write(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\n\r\n`);
      socket.destroy();
    }
  };
  return {
    handleUpgrade(request, socket, head) {
      const url = new URL(request.url ?? "/", "http://internal");
      const path = url.pathname;
      if (path !== "/runner-ws" && !/^\/runners\/[^/]+\/(term|proxy-ws)$/.test(path)) return closeSocket(socket, 404, "Not Found");
      wss.handleUpgrade(request, socket, head, (ws) => {
        if (path === "/runner-ws")
          void runnerConnection(ws, url, run).catch((error) => {
            console.error(`[dispatch] runner connection: ${error instanceof Error ? error.stack : String(error)}`);
            ws.close(1011, "runner connection failed");
          });
        else void browserConnection(ws, url, path, request, run, invocationKey).catch(() => ws.close(1011, "stream connection failed"));
      });
    },
    close: async () => {
      for (const client of wss.clients) client.close(1012, "Dispatch restarting");
      await new Promise<void>((resolve) => wss.close(() => resolve()));
    },
  };
}

type Run = <A>(effect: Effect.Effect<A, unknown, DispatchRepository | DispatchHub>) => Promise<A>;
const parse = (raw: unknown) => {
  try {
    return JSON.parse(String(raw)) as Record<string, any>;
  } catch {
    return null;
  }
};
const authenticateInvocation = (request: http.IncomingMessage, invocationKey: string) => {
  try {
    const encoded = request.headers[AuthHeaders.invocation];
    if (typeof encoded !== "string") return null;
    // Current Console sends raw JSON; accept base64url from older Console
    // versions so noVNC and terminal upgrades work during a rolling upgrade.
    const text = encoded.trim().startsWith("{") ? encoded : Buffer.from(encoded, "base64url").toString("utf8");
    return verifyPluginInvocation(JSON.parse(text), invocationKey, "dispatch");
  } catch {
    return null;
  }
};

async function runnerConnection(ws: WebSocket, url: URL, run: Run) {
  let closedBeforeReady = false;
  ws.once("close", () => {
    closedBeforeReady = true;
  });
  const early: unknown[] = [];
  const onEarly = (raw: unknown) => early.push(raw);
  ws.on("message", onEarly);
  const repo = await run(DispatchRepository);
  const hub = await run(DispatchHub);
  const key = url.searchParams.get("key");
  const enrollment = url.searchParams.get("enroll");
  let runner: RunnerRow | undefined;
  let runnerKey: string | null = null;
  if (enrollment) {
    const token = await run(repo.enrollmentByKey(enrollment));
    if (!token) return ws.close(4401, "unknown or expired enrollment token");
    const hello = await firstHello(ws, early);
    if (!hello) return ws.close(4400, "expected hello frame");
    let name = typeof hello.name === "string" ? hello.name.trim().slice(0, 80) : "";
    if (name && (await run(repo.runnerByName(token.workspace_id, name)))) name = `${name}-${newId().slice(-4)}`;
    const created = await run(
      repo.createRunner({
        workspaceId: token.workspace_id,
        name: name || friendlyName(),
        meta: validMeta(hello.meta),
      }),
    );
    await run(repo.enrollmentUsed(token.id)).catch(() => undefined);
    runner = created.runner;
    runnerKey = created.key;
  } else if (key) runner = await run(repo.runnerByKey(key));
  if (!runner) return ws.close(4401, "missing or unknown runner key");
  const identity = runner;
  let frames = Promise.resolve();
  const failFrame = (error: unknown) => {
    console.error(`[dispatch] runner frame: ${error instanceof Error ? error.stack : String(error)}`);
    ws.close(1011, "runner frame failed");
  };
  // Preserve frame order while database writes complete; a final done must not
  // race the connection's close handler.
  const onMessage = (raw: unknown) => {
    const frame = parse(raw);
    if (frame) frames = frames.then(() => runnerFrame(ws, identity, frame, runnerKey, repo, hub, run)).catch(failFrame);
  };
  ws.off("message", onEarly);
  ws.on("message", onMessage);
  for (const raw of early) onMessage(raw);
  const ping = setInterval(() => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ type: "ping" }));
  }, 10_000);
  let disconnected = false;
  const disconnect = () => {
    if (disconnected) return;
    disconnected = true;
    clearInterval(ping);
    hub.drop(identity.id, ws);
    hub.failRunner(identity.id);
    // Streamed calls have no pending promise. Give their pollers a durable
    // terminal event instead of leaving the session running indefinitely.
    void frames.then(async () => {
      const failed = await run(repo.failRunnerCalls(identity.id)).catch((error) => {
        console.error(`[dispatch] streamed-call cleanup failed: ${error instanceof Error ? error.stack : String(error)}`);
        return [];
      });
      for (const call of failed) hub.publish(call.id, { type: "error", callId: call.id, error: "Runner disconnected" });
    });
    void run(repo.updateRunner(identity.id, { status: "offline", last_seen_at: now() })).catch(() => undefined);
  };
  ws.once("close", disconnect);
  ws.once("error", disconnect);
}

function firstHello(ws: WebSocket, early: unknown[]): Promise<Record<string, any> | null> {
  const buffered = early.map(parse).find((frame) => frame?.type === "hello");
  if (buffered) return Promise.resolve(buffered);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      ws.off("message", onMessage);
      resolve(null);
    }, 5000);
    const onMessage = (raw: unknown) => {
      const frame = parse(raw);
      if (frame?.type === "hello") {
        clearTimeout(timer);
        ws.off("message", onMessage);
        resolve(frame);
      }
    };
    ws.on("message", onMessage);
  });
}
const validMeta = (value: unknown) => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

const finite = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined);
const text = (value: unknown) => (typeof value === "string" ? value.slice(0, 512) : undefined);

/** Latest host report from the authenticated runner. Kept in metadata; no new storage schema. */
function systemStats(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const source = value as Record<string, any>;
  const cpu = validMeta(source.cpu);
  const memory = validMeta(source.memory);
  const network = validMeta(source.network);
  const cores = finite(cpu.cores);
  const cpuUsed = finite(cpu.usedPercent);
  const totalMemory = finite(memory.totalBytes);
  const usedMemory = finite(memory.usedBytes);
  const disks = Array.isArray(source.disks)
    ? source.disks.slice(0, 64).flatMap((disk: unknown) => {
        const item = validMeta(disk);
        const totalBytes = finite(item.totalBytes);
        if (!totalBytes) return [];
        return [
          {
            name: text(item.name) ?? "Disk",
            mountpoint: text(item.mountpoint),
            totalBytes,
            usedBytes: finite(item.usedBytes) ?? 0,
            usedPercent: finite(item.usedPercent) ?? 0,
          },
        ];
      })
    : [];
  return {
    hostname: text(source.hostname),
    os: text(source.os),
    platform: text(source.platform),
    version: text(source.version),
    cpu: { cores, model: text(cpu.model), usedPercent: cpuUsed },
    memory: { totalBytes: totalMemory, usedBytes: usedMemory, usedPercent: finite(memory.usedPercent) },
    network: { receiveBytesPerSecond: finite(network.receiveBytesPerSecond), transmitBytesPerSecond: finite(network.transmitBytesPerSecond) },
    disks,
    reportedAt: now(),
  };
}

async function runnerFrame(
  ws: WebSocket,
  runner: RunnerRow,
  frame: Record<string, any>,
  runnerKey: string | null,
  repo: Context.Tag.Service<DispatchRepository>,
  hub: RunnerHub,
  run: Run,
) {
  const send = (body: Record<string, unknown>) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(body));
  };
  switch (frame.type) {
    case "hello": {
      if (typeof frame.name === "string" && frame.name.trim() && frame.name !== runner.name) {
        const name = frame.name.trim().slice(0, 80);
        const existing = await run(repo.runnerByName(runner.workspace_id, name)).catch(() => undefined);
        if (existing && existing.id !== runner.id) return ws.close(4409, "runner name already taken");
        await run(repo.updateRunner(runner.id, { name })).catch(() => undefined);
        runner.name = name;
      }
      const live = hub.online(runner.workspace_id, runner.name);
      hub.register({ runnerId: runner.id, workspaceId: runner.workspace_id, name: runner.name, socket: ws, lastSeen: Date.now() });
      if (live && live.socket !== ws) live.socket.close(4000, "reconnected");
      const current = await run(repo.runnerById(runner.workspace_id, runner.id)).catch(() => runner);
      const meta = { ...(current ? validMeta(JSON.parse(current.meta_json)) : {}), ...validMeta(frame.meta) };
      runner.meta_json = JSON.stringify(meta);
      await run(repo.updateRunner(runner.id, { status: "online", last_seen_at: now(), meta_json: runner.meta_json })).catch(() => undefined);
      send({ type: "helloAck", name: runner.name, workspaceId: runner.workspace_id, ...(runnerKey ? { runnerKey } : {}) });
      runnerKey = null;
      return;
    }
    case "pong":
      return;
    case "stats": {
      const stats = systemStats(frame.stats);
      if (!stats) return;
      const meta = { ...validMeta(JSON.parse(runner.meta_json)), system: stats };
      runner.meta_json = JSON.stringify(meta);
      await run(repo.updateRunner(runner.id, { last_seen_at: now(), meta_json: runner.meta_json })).catch(() => undefined);
      return;
    }
    case "result":
    case "proxyWsOpenResult":
      hub.resolve(String(frame.callId), frame as any);
      return;
    case "output": {
      const callId = String(frame.callId);
      const event = { type: frame.done ? "done" : "output", callId, stream: frame.stream, chunk: frame.chunk, exitCode: frame.exitCode ?? null };
      await run(repo.appendCallEvent(runner.workspace_id, runner.id, callId, event)).catch(() => undefined);
      hub.publish(callId, event);
      return;
    }
    case "jobLog": {
      if (!hub.isOnline(runner.id)) return;
      await run(
        repo.appendJobLog(
          runner.workspace_id,
          runner.id,
          String(frame.jobId),
          Number(frame.seq),
          frame.stream === "stderr" ? "stderr" : "stdout",
          String(frame.line ?? ""),
        ),
      ).catch(() => undefined);
      hub.publish(`job:${frame.jobId}`, frame as any);
      return;
    }
    case "jobStatus": {
      if (!hub.isOnline(runner.id) || !["completed", "failed", "terminated", "running"].includes(frame.status)) return;
      await run(
        repo.finishJob(runner.workspace_id, runner.id, String(frame.jobId), frame.status, typeof frame.exitCode === "number" ? frame.exitCode : null),
      ).catch(() => undefined);
      hub.publish(`job:${frame.jobId}`, frame as any);
      return;
    }
    case "termData":
    case "termClosed":
    case "proxyWsData":
    case "proxyWsClose":
    case "proxyHttpResponse":
    case "proxyHttpChunk":
    case "proxyHttpEnd":
      hub.publish(String(frame.callId), frame as any);
      return;
    case "pipelineUpload":
      send({ type: "result", callId: frame.callId, error: "Pipeline uploads require a Toolkit bridge, which is not configured" });
      return;
    default:
      return;
  }
}

async function browserConnection(ws: WebSocket, url: URL, path: string, request: http.IncomingMessage, run: Run, invocationKey: string) {
  const invocation = authenticateInvocation(request, invocationKey);
  if (!invocation || Date.parse(invocation.deadline) <= Date.now()) return ws.close(4401, "unauthorized");
  const workspaceId = invocation.actor.workspaceId;
  const repo = await run(DispatchRepository);
  const hub = await run(DispatchHub);
  const callId = url.searchParams.get("callId") || newId();
  let runner: RunnerSocket | undefined;
  let open: Record<string, unknown>;
  let writeType: string;
  let closeType: string;
  let dataType: string;
  let closedType: string;
  const terminal = path.match(/^\/runners\/([^/]+)\/term$/);
  const proxy = path.match(/^\/runners\/([^/]+)\/proxy-ws$/);
  if (terminal) {
    runner = hub.online(workspaceId, decodeURIComponent(terminal[1]));
    if (!runner) return ws.close(4409, "runner offline");
    open = {
      type: "termOpen",
      command: url.searchParams.get("command") ?? "exec $SHELL",
      cwd: url.searchParams.get("cwd") ?? "",
      cols: Number(url.searchParams.get("cols") ?? 0),
      rows: Number(url.searchParams.get("rows") ?? 0),
    };
    writeType = "termWrite";
    closeType = "termClose";
    dataType = "termData";
    closedType = "termClosed";
  } else if (proxy) {
    runner = hub.online(workspaceId, decodeURIComponent(proxy[1]));
    const port = Number(url.searchParams.get("port") ?? 0);
    if (!runner || !port) return ws.close(4409, "runner offline");
    open = { type: "proxyWsOpen", port, path: url.searchParams.get("path") ?? "/", headers: {} };
    writeType = "proxyWsWrite";
    closeType = "proxyWsClose";
    dataType = "proxyWsData";
    closedType = "proxyWsClose";
  } else return ws.close(4404, "not found");
  // Frames the browser sends right after `open` (the workbench handshake, terminal input) arrive while we wait for the
  // runner's ack: queue them in order instead of dropping them.
  const pending: string[] = [];
  let forward: ((text: string) => void) | undefined;
  let closedEarly = false;
  ws.on("message", (raw) => {
    const text = String(raw);
    if (forward) forward(text);
    else pending.push(text);
  });
  ws.once("close", () => {
    closedEarly = true;
  });
  const ack = await hub.send(runner, { ...open, callId } as any, { timeoutMs: 15_000 }).catch(() => null);
  if (!ack || ack.error) return ws.close(1011, String(ack?.error ?? "stream failed"));
  if (closedEarly) return void hub.send(runner, { type: closeType, callId }, { reply: false });
  const unsubscribe = hub.subscribe(callId, (frame) => {
    if (frame.type === dataType && ws.readyState === ws.OPEN) ws.send(String(frame.data ?? frame.dataBase64 ?? ""));
    else if (frame.type === closedType) ws.close();
  });
  forward = (text) => {
    if (terminal && text.startsWith("{")) {
      const message = parse(text);
      if (message?.type === "termResize") {
        void hub.send(runner!, { type: "termResize", callId, cols: message.cols, rows: message.rows }, { reply: false });
        return;
      }
    }
    void hub.send(runner!, { type: writeType, callId, ...(writeType === "proxyWsWrite" ? { dataBase64: text } : { data: text }) }, { reply: false });
  };
  for (const text of pending.splice(0)) forward(text);
  ws.once("close", () => {
    unsubscribe();
    void hub.send(runner!, { type: closeType, callId }, { reply: false });
  });
}
