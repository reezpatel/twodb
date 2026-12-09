import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as http from "node:http";
import * as net from "node:net";
import * as fs from "node:fs/promises";
import { WebSocketServer, WebSocket } from "ws";
import { connectPluginWebsocket, matchesPluginPath } from "../src/runtime/websocket.js";

describe("plugin WebSocket path policy", () => {
  it("matches exact and segment wildcard declarations", () => {
    assert.equal(matchesPluginPath(["/runner-ws"], "/runner-ws"), true);
    assert.equal(matchesPluginPath(["/runner-ws"], "/runner-ws/extra"), false);
    assert.equal(matchesPluginPath(["/microvms/*/stream"], "/microvms/dev/stream"), true);
    assert.equal(matchesPluginPath(["/microvms/*/stream"], "/microvms/dev/other"), false);
    assert.equal(matchesPluginPath(["/microvms/*/stream"], "/microvms/a/b/stream"), false);
    assert.equal(matchesPluginPath(["/runners/*"], "/runners/divine/term"), true);
  });
});

describe("plugin WebSocket transport", () => {
  it("propagates an abrupt client close to the plugin WebSocket server", async () => {
    const dir = await fs.mkdtemp("/tmp/twodb-proxy-ws-");
    const socketPath = `${dir}/plugin.sock`;
    const upstream = http.createServer();
    const wss = new WebSocketServer({ noServer: true });
    const closed = new Promise<void>((resolve) => wss.once("connection", (socket) => socket.once("close", () => resolve())));
    upstream.on("upgrade", (request, socket, head) => wss.handleUpgrade(request, socket, head, (socket) => wss.emit("connection", socket, request)));
    await new Promise<void>((resolve) => upstream.listen(socketPath, resolve));
    const outer = http.createServer();
    outer.on("upgrade", (request, socket, head) =>
      connectPluginWebsocket({ req: request, socket, head, target: { pluginId: "test", path: "/ws", socketPath, token: "test", public: true } }),
    );
    await new Promise<void>((resolve) => outer.listen(0, "127.0.0.1", resolve));
    const address = outer.address();
    assert.ok(address && typeof address === "object");
    const client = new WebSocket(`ws://127.0.0.1:${address.port}/ws`);
    await new Promise<void>((resolve, reject) => {
      client.once("open", resolve);
      client.once("error", reject);
    });
    client.terminate();
    await assert.doesNotReject(() => Promise.race([closed, new Promise((_, reject) => setTimeout(() => reject(new Error("plugin close timed out")), 2000))]));
    await new Promise<void>((resolve) => wss.close(() => resolve()));
    await new Promise<void>((resolve) => outer.close(() => resolve()));
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
    await fs.rm(dir, { recursive: true, force: true });
  });
});
