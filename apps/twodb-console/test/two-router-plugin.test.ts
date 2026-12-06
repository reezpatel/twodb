import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import * as fs from "node:fs/promises";
import * as http from "node:http";
import * as net from "node:net";
import * as path from "node:path";
import WebSocket from "ws";
import { cleanupTestWorkDir } from "./test-utils.js";

const enabled = process.env.TWODB_INTEGRATION === "true";
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function freePort() {
  return new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address() as net.AddressInfo;
      server.close(() => resolve(address.port));
    });
  });
}

/** Minimal OpenAI-compatible upstream: /models, unary + SSE /chat/completions. */
function stubUpstream() {
  const seen: Array<{ url: string; auth: string | undefined; contentType?: string; bytes?: Buffer }> = [];
  const server = http.createServer((req, res) => {
    const entry: (typeof seen)[number] = { url: req.url ?? "", auth: req.headers.authorization, contentType: req.headers["content-type"] };
    seen.push(entry);
    if (req.url === "/v1/audio/transcriptions") {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        entry.bytes = Buffer.concat(chunks);
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ text: "transcribed", bytes: entry.bytes.length }));
      });
      return;
    }
    if (req.url === "/v1/models") return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: [{ id: "stub-model" }] }));
    if (req.url === "/v1/chat/completions") {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const body = JSON.parse(Buffer.concat(chunks).toString());
        if (body.stream) {
          res.writeHead(200, { "content-type": "text/event-stream" });
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "he" } }] })}\n\n`);
          res.write(
            `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ function: { name: "lookup" } }] } }], usage: { prompt_tokens: 7, completion_tokens: 3 } })}\n\n`,
          );
          res.end("data: [DONE]\n\n");
          return;
        }
        res.writeHead(200, { "content-type": "application/json" }).end(
          JSON.stringify({
            choices: [{ message: { role: "assistant", content: "hi", tool_calls: [{ function: { name: "search" } }] } }],
            usage: { prompt_tokens: 5, completion_tokens: 2 },
          }),
        );
      });
      return;
    }
    res.writeHead(404).end();
  });
  return new Promise<{ url: string; seen: typeof seen; close(): void }>((resolve) =>
    server.listen(0, "127.0.0.1", () =>
      resolve({ url: `http://127.0.0.1:${(server.address() as net.AddressInfo).port}/v1`, seen, close: () => server.close() }),
    ),
  );
}

describe("Two Router Effect plugin", { skip: !enabled }, () => {
  it("installs, manages connections, routes completions, and isolates workspaces", { timeout: 120_000 }, async () => {
    const root = path.resolve(import.meta.dirname, "../../..");
    const workDir = await fs.mkdtemp("/tmp/twodb-router-test-");
    // Never install the real `two-router` ID: provisioning rotates that PostgreSQL role's password, which would lock a live
    // console out of its own plugin. Stage the built artifact under a unique short identity (distinct role + schema).
    const pluginId = `it-${crypto.randomUUID().replaceAll("-", "").slice(0, 17)}`;
    const staged = path.join(workDir, "staged-router");
    await fs.mkdir(path.join(staged, "dist"), { recursive: true });
    const manifest = JSON.parse(await fs.readFile(path.join(root, "plugins/two-router/plugin.json"), "utf8"));
    manifest.id = pluginId;
    manifest.name = "Two Router (integration)";
    await fs.writeFile(path.join(staged, "plugin.json"), JSON.stringify(manifest));
    for (const file of ["dist/server.js", "dist/ui.js", "dist/ui.css"]) await fs.copyFile(path.join(root, "plugins/two-router", file), path.join(staged, file));
    await fs.mkdir(path.join(staged, "assets"), { recursive: true });
    await fs.copyFile(path.join(root, "plugins/two-router/assets/icon.svg"), path.join(staged, "assets/icon.svg"));
    assert.ok(path.join(workDir, "console", "bridge", `${pluginId}-g1.sock`).length < 108, "bridge socket path must fit the Unix socket limit");
    const port = await freePort();
    const upstream = await stubUpstream();
    let child: ChildProcess | undefined;
    let logs = "";
    const sockets = new Set<WebSocket>();
    try {
      child = spawn(path.join(root, "apps/twodb-console/node_modules/.bin/tsx"), [path.join(root, "apps/twodb-console/src/index.ts")], {
        cwd: path.join(root, "apps/twodb-console"),
        env: {
          ...process.env,
          WORK_DIR: workDir,
          AUTH_SECRET: `router-test-${crypto.randomUUID()}`,
          DOMAIN: "localhost",
          CONSOLE_URL: `http://localhost:${port}`,
          HOST: "127.0.0.1",
          PORT: String(port),
          PUBLIC_SCHEME: "http",
          TWODB_DEV_AUTH: "true",
          PRE_INSTALL_PLUGIN: staged,
          POSTGRES_ADMIN_URL: process.env.POSTGRES_ADMIN_URL ?? "postgres://twodb:twodb@localhost:5432/twodb",
          S3_ENDPOINT: process.env.S3_ENDPOINT ?? "http://localhost:9000",
          S3_BUCKET: process.env.S3_BUCKET ?? "twodb",
          S3_ACCESS_KEY_ID: process.env.S3_ACCESS_KEY_ID ?? "twodb",
          S3_SECRET_ACCESS_KEY: process.env.S3_SECRET_ACCESS_KEY ?? "twodb-secret",
        },
        stdio: ["ignore", "pipe", "pipe"],
        detached: true,
      });
      child.stdout?.on("data", (chunk) => (logs += chunk));
      child.stderr?.on("data", (chunk) => (logs += chunk));
      const request = async (pathname: string, options: { method?: string; token?: string; body?: unknown } = {}) => {
        const response = await fetch(`http://localhost:${port}${pathname}`, {
          method: options.method ?? (options.body === undefined ? "GET" : "POST"),
          headers: {
            ...(options.body === undefined ? {} : { "content-type": "application/json" }),
            ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
          },
          body: options.body === undefined ? undefined : JSON.stringify(options.body),
        });
        const text = await response.text();
        let body: any = text;
        try {
          body = JSON.parse(text);
        } catch {
          /* text */
        }
        return { status: response.status, body };
      };
      let identity: any;
      for (let attempt = 0; attempt < 200; attempt++) {
        const response = await request("/api/dev/bootstrap", { method: "POST", body: {} }).catch(() => null);
        if (response?.status === 200) {
          identity = response.body;
          break;
        }
        if (child.exitCode !== null) break;
        await delay(100);
      }
      assert.ok(identity?.accessToken, logs.slice(-12_000));
      const token = identity.accessToken as string;
      const workspaceId = identity.workspaceId as string;
      const spaceId = identity.spaceId as string;

      const openApi = await request(`/api/openapi.json`, { token });
      assert.equal(openApi.status, 200, JSON.stringify(openApi.body));
      assert.equal(openApi.body.openapi, "3.1.0");
      assert.equal(openApi.body.servers[0].url, `http://localhost:${port}`);
      assert.ok(openApi.body.paths[`/apps/${pluginId}/v1/chat/completions`].post.responses["200"].content["text/event-stream"]);
      assert.equal(
        openApi.body.paths[`/apps/${pluginId}/v1/audio/transcriptions`].post.requestBody.content["multipart/form-data"].schema.properties.file.format,
        "binary",
      );
      const anonOpenApi = await request(`/api/openapi.json`);
      assert.equal(anonOpenApi.status, 401, JSON.stringify(anonOpenApi.body).slice(0, 300));
      assert.ok(openApi.body["x-twodb-plugins"].some((plugin: any) => plugin.id === pluginId));
      const raw = (method: string, payload: unknown = {}, spaces: string[] = [spaceId]) =>
        request(`/api/plugins/${pluginId}/${method}`, { token, body: { workspaceId, spaceIds: spaces, allSpaces: spaces.length === 0, payload } });
      const invoke = async (method: string, payload: unknown = {}, spaces?: string[]) => {
        const response = await raw(method, payload, spaces);
        assert.equal(response.status, 200, `${method}: ${JSON.stringify(response.body)}\n${logs.slice(-6000)}`);
        return response.body.value;
      };

      // catalog + empty state
      assert.ok((await invoke("providers.list")).length > 10);
      assert.deepEqual(await invoke("connections.list"), []);

      // validation: unknown provider, no Space, foreign Space, bad input
      assert.match((await raw("connections.create", { name: "x", provider: "nope", spaceIds: [spaceId] })).body.message, /Unknown provider/);
      assert.match((await raw("connections.create", { name: "x", provider: "openai-compatible", spaceIds: [] })).body.message, /Space is required/);
      assert.match((await raw("connections.create", { name: "x", provider: "openai-compatible", spaceIds: ["not-a-space"] })).body.message, /Space/);
      assert.match((await raw("connections.create", { provider: "openai-compatible" })).body.message, /Invalid/);

      // create seeds the model cache from the (stub) provider; the key is never returned
      const created = await invoke("connections.create", {
        name: "stub",
        provider: "openai-compatible",
        baseUrl: upstream.url,
        apiKey: "sk-secret",
        spaceIds: [spaceId],
      });
      const [listed] = await invoke("connections.list");
      assert.equal(listed.id, created.id);
      assert.deepEqual(listed.spaceIds, [spaceId]);
      assert.equal(JSON.stringify(listed).includes("sk-secret"), false);
      const duplicate = await raw("connections.create", { name: "stub", provider: "openai-compatible", baseUrl: upstream.url, spaceIds: [spaceId] });
      assert.equal(duplicate.status, 409);
      assert.equal(duplicate.body.error, "name_taken");
      assert.match(duplicate.body.message, /already exists/);
      assert.deepEqual(
        (await invoke("models.list", { id: created.id })).models.map((m: any) => m.modelId),
        ["stub-model"],
      );
      assert.equal(
        upstream.seen.some((r) => r.url === "/v1/models" && r.auth === "Bearer sk-secret"),
        true,
        "credential decrypted for the upstream call",
      );
      assert.equal((await invoke("connections.test", { id: created.id })).via, "models");
      const openai = await invoke("models.openai");
      assert.equal(openai.data[0].id, "stub/stub-model");

      // unary completion: prefix routing, usage + tool rows
      const done = await invoke("completions.create", { model: "stub/stub-model", messages: [{ role: "user", content: "hi" }] });
      assert.equal(done.status, 200);
      assert.equal(JSON.parse(done.body).choices[0].message.content, "hi");

      // streaming over the host-authenticated WebSocket
      const stream = new WebSocket(`ws://localhost:${port}/api/plugin-ws/${pluginId}/completions/stream?workspaceId=${workspaceId}&spaceIds=${spaceId}`, {
        headers: { authorization: `Bearer ${token}` },
      });
      sockets.add(stream);
      const frames: any[] = [];
      stream.on("message", (m) => frames.push(JSON.parse(String(m))));
      await once(stream, "open");
      stream.send(JSON.stringify({ connectionName: "stub", model: "stub-model", stream: true, messages: [{ role: "user", content: "hi" }] }));
      await once(stream, "close");
      assert.ok(
        frames.some((f) => f.type === "chunk" && f.data.includes('"he"')),
        JSON.stringify(frames),
      );
      assert.equal(frames.at(-1).type, "done");

      // analytics reflect both completions (2 calls) and both tool names
      let summary: any;
      for (let attempt = 0; attempt < 40; attempt++) {
        summary = await invoke("analytics.summary", { days: 1 });
        if (summary.rows.reduce((n: number, r: any) => n + r.calls, 0) >= 2) break;
        await delay(50);
      }
      assert.equal(summary.rows[0].calls, 2);
      assert.equal(summary.rows[0].inputTokens, 12);
      assert.deepEqual((await invoke("analytics.tools", {})).tools.map((t: any) => t.name).sort(), ["lookup", "search"]);
      assert.equal((await invoke("usage.connection", { id: created.id })).requests >= 2, true);
      await invoke("tools.log", { tool: "grep", connectionName: "stub", latencyMs: 5 });

      // ---- HTTP gateway: workspace API key + the stock OpenAI SDK ----------------------------------------------------------
      const adminRequest = (pathname: string, options: { method?: string; body?: unknown } = {}) => request(pathname, { ...options, token });
      const made = await adminRequest(`/api/workspaces/${workspaceId}/api-keys`, { body: { name: "sdk", spaceIds: [spaceId], pluginIds: [pluginId] } });
      assert.equal(made.status, 200, JSON.stringify(made.body));
      const apiKey = made.body.key as string;
      assert.match(apiKey, /^twodb_sk_/);
      assert.equal(
        JSON.stringify((await adminRequest(`/api/workspaces/${workspaceId}/api-keys`)).body).includes(apiKey),
        false,
        "listing never returns the secret",
      );
      const gw = `http://localhost:${port}`;

      // no key / bad key / browser session token are all refused; undeclared route is a 404 even with a valid key
      assert.equal((await fetch(`${gw}/v1/models`)).status, 401);
      assert.equal((await fetch(`${gw}/v1/models`, { headers: { authorization: "Bearer twodb_sk_nope" } })).status, 401);
      assert.equal((await fetch(`${gw}/v1/models`, { headers: { authorization: `Bearer ${token}` } })).status, 401, "a console session is not an API key");
      assert.equal((await fetch(`${gw}/v1/secret-admin`, { headers: { authorization: `Bearer ${apiKey}` } })).status, 404);
      assert.equal(
        (await fetch(`${gw}/connections.delete`, { method: "POST", headers: { authorization: `Bearer ${apiKey}` } })).status,
        404,
        "RPC methods are not exposed, only declared routes",
      );

      const { default: OpenAI } = await import("openai");
      const client = new OpenAI({ apiKey, baseURL: `${gw}/v1`, maxRetries: 0 });
      const models = await client.models.list();
      assert.deepEqual(
        models.data.map((m) => m.id),
        ["stub/stub-model"],
      );
      const reply = await client.chat.completions.create({ model: "stub/stub-model", messages: [{ role: "user", content: "hi" }] });
      assert.equal(reply.choices[0]!.message.content, "hi");
      assert.equal(reply.usage?.prompt_tokens, 5);

      // SSE streaming through the gateway, chunk-for-chunk, incl. [DONE] handling by the SDK
      const streamed = await client.chat.completions.create({ model: "stub/stub-model", messages: [{ role: "user", content: "hi" }], stream: true });
      let text = "";
      for await (const chunk of streamed) text += chunk.choices[0]?.delta?.content ?? "";
      assert.equal(text, "he");

      // provider error statuses/bodies reach the SDK as typed errors
      await assert.rejects(client.chat.completions.create({ model: "stub/stub-model", messages: [] as any }), (error: any) => error.status === 400);
      await assert.rejects(
        client.chat.completions.create({ model: "no-such/x", connectionName: "missing", messages: [{ role: "user", content: "x" }] } as any),
        (error: any) => error.status === 404,
      );

      // multipart audio: raw bytes (incl. non-UTF8) reach the provider intact — no base64, no buffering cap of the old RPC
      const audio = Buffer.from(Array.from({ length: 300_000 }, (_, i) => (i * 31 + 7) % 256));
      const form = new FormData();
      form.set("file", new Blob([audio], { type: "audio/wav" }), "clip.wav");
      form.set("model", "whisper-1");
      const transcribed = await fetch(`${gw}/v1/audio/transcriptions?connectionName=stub`, {
        method: "POST",
        headers: { authorization: `Bearer ${apiKey}` },
        body: form,
      });
      assert.equal(transcribed.status, 200, await transcribed.clone().text());
      assert.equal(((await transcribed.json()) as { text: string }).text, "transcribed");
      const audioRequest = upstream.seen.find((r) => r.url === "/v1/audio/transcriptions")!;
      assert.match(audioRequest.contentType ?? "", /^multipart\/form-data; boundary=/);
      assert.ok(audioRequest.bytes!.includes(audio), "binary payload arrived byte-for-byte");
      assert.equal(
        (
          await fetch(`${gw}/v1/audio/transcriptions`, {
            method: "POST",
            headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
            body: "{}",
          })
        ).status,
        400,
      );

      // JSON/RPC routes: query params become the payload
      const usage = (await (await fetch(`${gw}/usage?days=7`, { headers: { authorization: `Bearer ${apiKey}` } })).json()) as { days: number };
      assert.equal(usage.days, 7);
      assert.equal(
        (
          await fetch(`${gw}/tools/invoke`, {
            method: "POST",
            headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
            body: JSON.stringify({ tool: "grep", connectionName: "stub" }),
          })
        ).status,
        200,
      );
      assert.equal(
        (
          await fetch(`${gw}/tools/invoke`, {
            method: "POST",
            headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
            body: "not json",
          })
        ).status,
        400,
      );

      // a key narrowed to another plugin cannot reach this one; revoking is immediate
      const other = await adminRequest(`/api/workspaces/${workspaceId}/api-keys`, { body: { name: "wrong-plugin", pluginIds: ["dispatch-not-installed"] } });
      assert.equal(other.status, 422, "unknown plugin ids are rejected at creation");
      const revoked = await adminRequest(`/api/workspaces/${workspaceId}/api-keys/${made.body.record.id}`, { method: "DELETE" });
      assert.equal(revoked.status, 200);
      assert.equal((await fetch(`${gw}/v1/models`, { headers: { authorization: `Bearer ${apiKey}` } })).status, 401);
      // another workspace's admin cannot manage this workspace's keys
      assert.equal((await adminRequest(`/api/workspaces/not-mine/api-keys`)).status, 403);

      // update merges + renames; quota refresh is unsupported for this provider
      await invoke("connections.update", { id: created.id, name: "renamed", defaultModel: "stub-model" });
      assert.equal((await invoke("connections.list"))[0].name, "renamed");
      assert.match((await raw("quotas.refresh", { id: created.id })).body.message, /not supported/);
      assert.equal((await invoke("quotas.refreshAll")).results[0].status, "skipped");

      // ---- Another plugin calls two-router through the bridge -----------------------------------------------------------------
      // Reuses the compiled bridge-worker fixture under a new identity whose manifest declares a delegation to two-router.
      const callerDir = path.join(workDir, "router-caller");
      await fs.mkdir(callerDir, { recursive: true });
      await fs.copyFile(path.join(import.meta.dirname, "fixtures/bridge-worker-a/server.mjs"), path.join(callerDir, "server.mjs"));
      const manifestFor = (delegations: unknown[]) => ({
        manifestVersion: 1,
        id: "router-caller",
        name: "Router caller",
        version: "1.0.0",
        trust: "internal",
        protocol: { major: 1, entry: "./server.mjs" },
        resources: { database: false, objectStorage: false, filesystem: "private" },
        permissions: { mode: "declared", requests: ["bridge.invoke"], publishes: [], subscribes: [] },
        delegations,
      });
      await fs.writeFile(
        path.join(callerDir, "plugin.json"),
        JSON.stringify(
          manifestFor([
            { target: pluginId, capabilities: ["completions.create", "models.openai", "connections.delete"], workspaces: "selected", onBehalfOfUser: true },
          ]),
        ),
      );
      const installedCaller = await request("/api/admin/plugins/install", { token, body: { source: callerDir, trust: "internal" } });
      assert.equal(installedCaller.status, 200, JSON.stringify(installedCaller.body));
      const viaBridge = (method: string, payload: unknown) => invokePlugin("router-caller", "bridge.call", { target: pluginId, method, payload });
      const invokePlugin = (plugin: string, method: string, payload: unknown) =>
        request(`/api/plugins/${plugin}/${method}`, { token, body: { workspaceId, spaceIds: [spaceId], allSpaces: false, payload } });

      // declared in the caller's manifest but not yet approved by a workspace admin -> refused
      const unapproved = await viaBridge("completions.create", { model: "renamed/stub-model", messages: [{ role: "user", content: "hi" }] });
      assert.match(String(unapproved.body.message ?? unapproved.body.error), /has not approved this delegation/);
      for (const method of ["completions.create", "models.openai"]) {
        const grant = await request("/api/admin/delegations", { token, body: { workspaceId, source: "router-caller", target: pluginId, method } });
        assert.equal(grant.status, 200, JSON.stringify(grant.body));
      }
      const completed = await viaBridge("completions.create", { model: "renamed/stub-model", messages: [{ role: "user", content: "from another plugin" }] });
      assert.equal(completed.status, 200, JSON.stringify(completed.body));
      const bridged = completed.body.value.target;
      assert.equal(bridged.status, 200);
      assert.equal(JSON.parse(bridged.body).choices[0].message.content, "hi");
      const bridgedModels = (await viaBridge("models.openai", {})).body.value.target;
      assert.equal(bridgedModels.data[0].id, "renamed/stub-model");
      // declared in the manifest, but no grant -> a method is only reachable once an admin approves that exact method
      const bridgeDelete = await viaBridge("connections.delete", { id: created.id });
      assert.match(String(bridgeDelete.body.message ?? bridgeDelete.body.error), /has not approved this delegation/);
      // a method the caller never declared is refused before the grant is even consulted
      const bridgeList = await viaBridge("connections.list", {});
      assert.match(String(bridgeList.body.message ?? bridgeList.body.error), /does not declare this target and method/);

      // The host refuses a Space outside the workspace before the plugin runs; a foreign workspace is a 403
      const foreign = await raw("connections.list", {}, ["some-other-space"]);
      assert.match(String(foreign.body?.error), /outside workspace/, `status=${foreign.status} body=${JSON.stringify(foreign.body)}`);
      assert.equal(
        (await request(`/api/plugins/${pluginId}/connections.list`, { token, body: { workspaceId: "not-a-member", spaceIds: [], payload: {} } })).status,
        403,
      );
      // "all Spaces" (empty filter) still sees the workspace's connection
      assert.equal((await invoke("connections.list", {}, [])).length, 1);

      // delete cascades models/quotas but keeps usage history
      await invoke("connections.delete", { id: created.id });
      assert.deepEqual(await invoke("connections.list"), []);
      assert.match((await raw("models.list", { id: created.id })).body.message, /not found/i);

      // secure store: credentials were sealed by the console keyring; rotating keys keeps the plugin working
      const before = await request("/api/admin/keyring", { token });
      assert.equal(before.status, 200);
      const rotated = await request("/api/admin/keyring/rotate", { token, method: "POST", body: {} });
      assert.equal(rotated.status, 200, JSON.stringify(rotated.body));
      assert.equal(rotated.body.version, before.body.currentVersion + 1);
      const second = await invoke("connections.create", {
        name: "after-rotation",
        provider: "openai-compatible",
        baseUrl: upstream.url,
        apiKey: "sk-after",
        spaceIds: [spaceId],
      });
      assert.equal((await invoke("connections.test", { id: second.id })).via, "models", "decrypts under the rotated key");
      await invoke("connections.delete", { id: second.id });

      // Reinstall (Settings): same build again as a NEW generation. Data, secrets and the DB role survive; the plugin keeps working.
      const generationBefore = (await request("/api/admin/plugins/" + pluginId + "/releases", { token })).body.releases.length;
      const reinstalled = await request(`/api/admin/plugins/${pluginId}/reinstall`, { token, method: "POST", body: {} });
      assert.equal(reinstalled.status, 200, JSON.stringify(reinstalled.body));
      assert.equal(reinstalled.body.generation, generationBefore + 1, "identical build still became a new generation");
      const survivor = await invoke("connections.create", {
        name: "post-reinstall",
        provider: "openai-compatible",
        baseUrl: upstream.url,
        apiKey: "sk-re",
        spaceIds: [spaceId],
      });
      assert.equal((await invoke("connections.test", { id: survivor.id })).via, "models", "plugin works after reinstall");
      assert.ok((await invoke("connections.list")).some((c: any) => c.name === "post-reinstall"));
      assert.equal((await request("/api/admin/plugins/does-not-exist/reinstall", { token, method: "POST", body: {} })).status, 404);
      // Upgrade path (what boot-time sync does): a CHANGED build installs as a new generation and its manifest replaces the old one
      const upgraded = JSON.parse(await fs.readFile(path.join(staged, "plugin.json"), "utf8"));
      upgraded.version = "9.9.9";
      upgraded.rpc = upgraded.rpc.slice(0, 3);
      await fs.chmod(path.join(staged, "plugin.json"), 0o600);
      await fs.writeFile(path.join(staged, "plugin.json"), JSON.stringify(upgraded));
      const upgradeResult = await request("/api/admin/plugins/install", { token, body: { source: staged, trust: "internal" } });
      assert.equal(upgradeResult.status, 200, JSON.stringify(upgradeResult.body));
      const details = (await request(`/api/admin/plugins/${pluginId}`, { token })).body.plugin;
      assert.equal(details.version, "9.9.9");
      assert.equal(details.rpc.length, 3, "the Settings page reads the NEW manifest after an upgrade");
      assert.equal(
        (await invoke("connections.list")).some((c: any) => c.name === "post-reinstall"),
        true,
        "data survives the upgrade",
      );
      // a plain install of the identical build is still refused (that is what Reinstall is for)
      const again = await request("/api/admin/plugins/install", { token, body: { source: staged, trust: "internal" } });
      assert.equal(again.status, 422);
      assert.match(String(again.body.error), /already installed/);
      await invoke("connections.delete", { id: survivor.id });

      // unauthenticated stream upgrade is refused; assets are served
      const badSocket = new WebSocket(`ws://localhost:${port}/api/plugin-ws/${pluginId}/completions/stream`);
      sockets.add(badSocket);
      const refused = await new Promise<string>((resolve) => badSocket.once("error", (error) => resolve(error.message)));
      assert.match(refused, /401/);
      const css = await request(`/plugin-assets/${pluginId}/ui.css`, { token });
      assert.equal(css.status, 200);
      assert.match(String(css.body), /two-router-plugin/);
    } catch (error) {
      assert.fail(`${error instanceof Error ? error.stack : String(error)}\n${logs.slice(-16_000)}`);
    } finally {
      upstream.close();
      for (const socket of sockets) {
        socket.on("error", () => undefined);
        if (socket.readyState === WebSocket.CONNECTING) socket.close();
        else socket.terminate();
      }
      if (child && child.exitCode === null && child.signalCode === null) {
        if (child.pid) process.kill(-child.pid, "SIGTERM");
        else child.kill("SIGTERM");
        const force = setTimeout(() => {
          if (child?.pid) process.kill(-child.pid, "SIGKILL");
        }, 7000);
        await once(child, "close");
        clearTimeout(force);
      }
      await cleanupTestWorkDir(workDir);
    }
  });
});
