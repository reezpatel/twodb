import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import * as fs from "node:fs/promises";
import * as net from "node:net";
import * as path from "node:path";
import { cleanupTestWorkDir } from "./test-utils.js";
import { stagePluginForTest } from "./stage-plugin.js";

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

describe("Toodle Effect plugin", { skip: !enabled }, () => {
  it("runs the channels/messages/lists/bots lifecycle, scoping and realtime against the real runtime", { timeout: 180_000 }, async () => {
    const root = path.resolve(import.meta.dirname, "../../..");
    const workDir = await fs.mkdtemp("/tmp/twodb-toodle-test-");
    // Stage under a unique id: installing the real `toodle` id would rotate the live plugin's PostgreSQL password.
    const staged = await stagePluginForTest(root, workDir, "plugins/toodle", "Toodle (integration)");
    const pluginId = staged.pluginId;
    const port = await freePort();
    let child: ChildProcess | undefined;
    let logs = "";
    try {
      child = spawn(path.join(root, "apps/twodb-console/node_modules/.bin/tsx"), [path.join(root, "apps/twodb-console/src/index.ts")], {
        cwd: path.join(root, "apps/twodb-console"),
        env: {
          ...process.env,
          WORK_DIR: workDir,
          AUTH_SECRET: `toodle-test-${crypto.randomUUID()}`,
          DOMAIN: "localhost",
          CONSOLE_URL: `http://localhost:${port}`,
          HOST: "127.0.0.1",
          PORT: String(port),
          PUBLIC_SCHEME: "http",
          TWODB_DEV_AUTH: "true",
          PRE_INSTALL_PLUGIN: staged.source,
          PLUGIN_WATCH_LOCAL: "false",
          POSTGRES_ADMIN_URL: process.env.POSTGRES_ADMIN_URL ?? "postgres://twodb:twodb@localhost:5432/twodb",
        },
        stdio: ["ignore", "pipe", "pipe"],
        detached: true,
      });
      child.stdout?.on("data", (chunk) => {
        logs += chunk;
      });
      child.stderr?.on("data", (chunk) => {
        logs += chunk;
      });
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
      for (let attempt = 0; attempt < 300; attempt++) {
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
      const raw = (method: string, payload: unknown = {}, spaces: string[] = [spaceId]) =>
        request(`/api/plugins/${pluginId}/${method}`, { token, body: { workspaceId, spaceIds: spaces, allSpaces: spaces.length === 0, payload } });
      const invoke = async (method: string, payload: unknown = {}, spaces?: string[]) => {
        const response = await raw(method, payload, spaces);
        assert.equal(response.status, 200, `${method}: ${JSON.stringify(response.body)}\n${logs.slice(-6000)}`);
        assert.ok(
          response.body && typeof response.body === "object" && "value" in response.body,
          `${method}: unexpected envelope ${JSON.stringify(response.body)}`,
        );
        return response.body.value;
      };

      // --- overview seeds the default Messages list + #general on first use ----------------------
      const overview = await invoke("overview.get", {}, []);
      assert.ok(overview.lists.some((l: any) => l.isDefault && l.name === "Messages"));
      const general = overview.channels.find((c: any) => c.kind === "channel" && c.name === "general");
      assert.ok(general, "overview must seed #general");
      assert.ok(general.members.some((m: any) => m.type === "user"));

      // --- channels: create, post, react, pin, read ----------------------------------------------
      const engineering = await invoke("channels.create", { name: "engineering", topic: "Builds & releases" });
      assert.equal(engineering.name, "engineering");
      assert.equal(engineering.kind, "channel");

      const posted = await invoke("messages.post", { channelId: engineering.id, text: "Shipped 🚀" });
      assert.equal(posted.text, "Shipped 🚀");
      assert.equal(posted.authorType, "user");

      const history = await invoke("messages.list", { channelId: engineering.id });
      assert.ok(history.messages.some((m: any) => m.id === posted.id));

      const reactions = await invoke("messages.react", { id: posted.id, emoji: "🎉" });
      assert.equal(reactions.reactions.length, 1);
      assert.equal(reactions.reactions[0].mine, true);

      const pinned = await invoke("messages.pin", { id: posted.id });
      assert.equal(pinned.pinned, true);
      const pins = await invoke("pins.list", { id: engineering.id });
      assert.ok(pins.some((m: any) => m.id === posted.id));

      await invoke("messages.read", { id: engineering.id, messageId: posted.id });
      const afterRead = await invoke("channels.get", { id: engineering.id });
      assert.equal(afterRead.unreadCount, 0);

      const edited = await invoke("messages.edit", { id: posted.id, text: "Shipped 🚀 (edited)" });
      assert.equal(edited.text, "Shipped 🚀 (edited)");
      assert.ok(edited.editedAt);

      // --- drafts + saved -------------------------------------------------------------------------
      await invoke("drafts.save", { channelId: engineering.id, text: "wip…" });
      const draft = await invoke("drafts.get", { channelId: engineering.id });
      assert.equal(draft.text, "wip…");
      const saved = await invoke("messages.save", { id: posted.id });
      assert.equal(saved.saved, true);
      const savedList = await invoke("saved.list");
      assert.ok(savedList.some((m: any) => m.id === posted.id));

      // --- attachments (plugin object storage) -----------------------------------------------------
      const asset = await invoke("assets.upload", {
        channelId: engineering.id,
        filename: "note.txt",
        contentType: "text/plain",
        dataBase64: Buffer.from("hello toodle").toString("base64"),
      });
      assert.equal(asset.filename, "note.txt");
      const fetched = await invoke("assets.get", { id: asset.id });
      assert.equal(Buffer.from(fetched.dataBase64, "base64").toString(), "hello toodle");
      const assets = await invoke("assets.list", { channelId: engineering.id });
      assert.ok(assets.some((a: any) => a.id === asset.id));

      // --- bots: register, post composed blocks, action inbox ---------------------------------------
      const bot = await invoke("bots.create", { name: "deploy-bot", kind: "agent", avatarEmoji: "🤖" });
      const bots = await invoke("bots.list");
      assert.ok(bots.some((b: any) => b.id === bot.id));

      const botMessage = await invoke("bots.postAs", {
        botId: bot.id,
        channelId: engineering.id,
        blocks: [
          { type: "callout", tone: "success", title: "Deploy complete", text: "Release 42 is healthy." },
          { type: "actions", elements: [{ type: "button", actionId: "inspect_release", text: "Inspect", value: "release-42" }] },
        ],
      });
      assert.equal(botMessage.authorType, "bot");
      assert.equal(botMessage.botId, bot.id);
      assert.ok(botMessage.blocks.length === 2);

      const action = await invoke("messages.action", { id: botMessage.id, actionId: "inspect_release" });
      assert.equal(action.actionId, "inspect_release");
      assert.equal(action.value, "release-42");

      // --- conversation lists: space-scoped list ----------------------------------------------------
      const agents = await invoke("lists.create", { name: "Agents", spaceId });
      assert.equal(agents.spaceId, spaceId);
      const scopedOut = await invoke("lists.list", {}, ["foreign-space"]);
      assert.ok(scopedOut.every((l: any) => l.spaceId === null || l.spaceId === "foreign-space"), "foreign Space never sees the Agents list");

      // --- DMs: find-or-create ------------------------------------------------------------------------
      const dm = await invoke("dms.create", { botIds: [bot.id] });
      assert.equal(dm.kind, "dm");
      assert.ok(dm.dmKey);
      const dmAgain = await invoke("dms.create", { botIds: [bot.id] });
      assert.equal(dmAgain.id, dm.id, "DM is find-or-create");

      // --- search --------------------------------------------------------------------------------------
      const results = await invoke("search.messages", { q: "Shipped" });
      assert.ok(results.results.some((r: any) => r.channelId === engineering.id));

      // --- realtime: browser WS gets the message frame --------------------------------------------------
      const wsMessages: any[] = [];
      const ws = new WebSocket(`ws://localhost:${port}/api/plugin-ws/${pluginId}/ws?workspaceId=${workspaceId}&spaceIds=${spaceId}`, { headers: { authorization: `Bearer ${token}` } } as any);
      ws.addEventListener("message", (event) => {
        wsMessages.push(JSON.parse(String(event.data)));
      });
      await new Promise((resolve, reject) => {
        ws.addEventListener("open", resolve);
        ws.addEventListener("error", reject);
      });
      // hello arrives with the session's user id
      for (let attempt = 0; attempt < 100 && !wsMessages.some((m) => m.type === "hello" && m.userId); attempt++) await delay(50);
      if (!wsMessages.some((m) => m.type === "hello" && m.userId)) {
        console.log("=== NO HELLO, ws logs ===");
        console.log(logs.slice(-6000));
        throw new Error(`no hello frame: ${JSON.stringify(wsMessages)}`);
      }
      const realtime = await invoke("messages.post", { channelId: engineering.id, text: "realtime ping" });
      for (let attempt = 0; attempt < 100 && !wsMessages.some((m) => m.type === "message" && m.message?.id === realtime.id); attempt++) await delay(50);
      assert.ok(wsMessages.some((m) => m.type === "message" && m.message?.id === realtime.id), "WS must fan out new messages");
      ws.close();
    } finally {
      if (child && child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
      await cleanupTestWorkDir(workDir);
    }
  });
});

