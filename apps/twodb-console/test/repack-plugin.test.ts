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

describe("Repack Effect plugin", { skip: !enabled }, () => {
  it("runs the places/items/labels/scan/csv lifecycle against the real runtime", { timeout: 180_000 }, async () => {
    const root = path.resolve(import.meta.dirname, "../../..");
    const workDir = await fs.mkdtemp("/tmp/twodb-repack-test-");
    // Stage under a unique id: installing the real `twodoo` id would rotate the live plugin's PostgreSQL password.
    const staged = await stagePluginForTest(root, workDir, "plugins/repack", "Repack (integration)");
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
          AUTH_SECRET: `repack-test-${crypto.randomUUID()}`,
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

      const inv = (method: string, payload: unknown = {}) => invoke(method, payload);

      // --- places: nested tree, cycle protection --------------------------------------------------
      const garage = await inv("places.create", { name: "Garage", kind: "room" });
      const shelf = await inv("places.create", { name: "Shelf 1", kind: "shelf", parentId: garage.id });
      const box = await inv("places.create", { name: "Box A", parentId: shelf.id, autoCode: true });
      assert.match(box.code, /^[0-9A-Z]{6}$/);
      assert.equal(box.path.length, 3);
      const cycle = await raw("places.update", { id: garage.id, parentId: box.id });
      assert.equal(cycle.status, 400);
      assert.equal(cycle.body.error, "cycle");

      // --- items: create, label uniqueness, adjust, move, search ------------------------------------
      const item = await inv("items.create", {
        name: "10k resistor",
        category: "electronics",
        quantity: 5,
        minQuantity: 10,
        locationId: box.id,
        tags: ["smd", "smd", "r"],
        autoCode: true,
      });
      assert.equal(item.low, true);
      assert.deepEqual(item.tags, ["smd", "r"]);
      assert.equal(item.locationPath.at(-1).name, "Box A");
      const dup = await raw("items.create", { name: "dup", code: item.code });
      assert.equal(dup.status, 400);
      assert.equal(dup.body.error, "code_in_use");
      const adjusted = await inv("items.adjust", { id: item.id, delta: 20 });
      assert.equal(adjusted.quantity, 25);
      assert.equal(adjusted.low, false);
      const found = await inv("items.list", { q: "resistor smd" });
      assert.equal(found.items.length, 1);
      const byLoc = await inv("items.list", { locationId: garage.id });
      assert.equal(byLoc.items.length, 1, "recursive location filter");
      const moved = await inv("items.move", { itemIds: [item.id], locationId: null });
      assert.equal(moved.moved, 1);
      const detail = await inv("items.get", { id: item.id });
      assert.ok(["created", "quantity", "moved"].every((a) => detail.activity.some((e: any) => e.action === a)));

      // --- resolve: our label, foreign barcode, free code -------------------------------------------
      const byLabel = await inv("resolve.code", { code: item.code.toLowerCase() });
      assert.equal(byLabel.matches[0].item.id, item.id);
      await inv("items.update", { id: item.id, barcodes: ["5901234123457"] });
      const byBarcode = await inv("resolve.code", { code: "5901234123457" });
      assert.equal(byBarcode.matches[0].via, "barcode");
      const generated = await inv("codes.generate", { count: 20, note: "test" });
      assert.equal(new Set(generated.codes.map((c: any) => c.code)).size, 20);
      const free = await inv("resolve.code", { code: generated.codes[0].code });
      assert.equal(free.matches[0].type, "free_code");
      const batches = await inv("codes.batches");
      assert.equal(batches.batches[0].count, 20);
      assert.ok(batches.pool.free >= 20);

      // --- images + csv round-trip ------------------------------------------------------------------
      const png = Buffer.from("89504e470d0a1a0a", "hex").toString("base64");
      const image = await inv("images.upload", { mime: "image/png", data: png });
      assert.equal((await inv("images.get", { id: image.id })).data, png);
      const exported = await inv("csv.export");
      assert.match(exported.csv, /10k resistor/);
      const preview = await inv("csv.import", { csv: "Name,Quantity,Location\nScrewdriver,2,Garage > Shelf 1 > Box B", dryRun: true });
      assert.equal(preview.created, 1);
      const imported = await inv("csv.import", { csv: "Name,Quantity,Location\nScrewdriver,2,Garage > Shelf 1 > Box B" });
      assert.equal(imported.created, 1);
      const screwdriver = (await inv("items.list", { q: "screwdriver" })).items[0];
      assert.equal(screwdriver.locationPath.map((c: any) => c.name).join(">"), "Garage>Shelf 1>Box B");

      // --- delete place re-homes contents -----------------------------------------------------------
      const notEmpty = await raw("places.delete", { id: shelf.id });
      assert.equal(notEmpty.body.error, "location_not_empty");
      await inv("places.delete", { id: shelf.id, contents: "parent" });
      assert.equal((await inv("places.get", { id: garage.id })).children.length, 2);
      await inv("items.delete", { id: item.id });
      assert.equal((await raw("items.get", { id: item.id })).body.error, "item_not_found");

      // --- workspace scoping is intrinsic (no space filter) -----------------------------------------
      assert.equal((await inv("stats.get")).totals.items, 1);
    } finally {
      if (child && child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
      await cleanupTestWorkDir(workDir);
    }
  });
});
