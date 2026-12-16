import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import * as fs from "node:fs/promises";
import * as net from "node:net";
import * as path from "node:path";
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

describe("Keypad (Two Draw) Effect plugin", { skip: !enabled }, () => {
  it("runs the notes + databases lifecycle, scoping and asset uploads against the real runtime", { timeout: 180_000 }, async () => {
    const root = path.resolve(import.meta.dirname, "../../..");
    const workDir = await fs.mkdtemp("/tmp/twodb-keypad-test-");
    // Never install the real `keypad` ID: provisioning rotates that PostgreSQL role's password, which would lock a live
    // console out of its own plugin. Stage the built artifact under a unique short identity (distinct role + schema).
    const pluginId = `it-${crypto.randomUUID().replaceAll("-", "").slice(0, 17)}`;
    const staged = path.join(workDir, "staged-draw");
    await fs.mkdir(path.join(staged, "dist"), { recursive: true });
    const manifest = JSON.parse(await fs.readFile(path.join(root, "plugins/keypad/plugin.json"), "utf8"));
    manifest.id = pluginId;
    manifest.name = "Keypad (integration)";
    await fs.writeFile(path.join(staged, "plugin.json"), JSON.stringify(manifest));
    for (const file of ["dist/server.js", "dist/ui.js", "dist/ui.css"]) await fs.copyFile(path.join(root, "plugins/keypad", file), path.join(staged, file));
    await fs.mkdir(path.join(staged, "assets"), { recursive: true });
    await fs.copyFile(path.join(root, "plugins/keypad/assets/icon.svg"), path.join(staged, "assets/icon.svg"));
    assert.ok(path.join(workDir, "console", "bridge", `${pluginId}-g1.sock`).length < 108, "bridge socket path must fit the Unix socket limit");
    const port = await freePort();
    let child: ChildProcess | undefined;
    let logs = "";
    try {
      child = spawn(path.join(root, "apps/twodb-console/node_modules/.bin/tsx"), [path.join(root, "apps/twodb-console/src/index.ts")], {
        cwd: path.join(root, "apps/twodb-console"),
        env: {
          ...process.env,
          WORK_DIR: workDir,
          AUTH_SECRET: `draw-test-${crypto.randomUUID()}`,
          DOMAIN: "localhost",
          CONSOLE_URL: `http://localhost:${port}`,
          HOST: "127.0.0.1",
          PORT: String(port),
          PUBLIC_SCHEME: "http",
          TWODB_DEV_AUTH: "true",
          PRE_INSTALL_PLUGIN: staged,
          PLUGIN_WATCH_LOCAL: "false",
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
      const request = async (pathname: string, options: { method?: string; token?: string; body?: unknown; headers?: Record<string, string> } = {}) => {
        const response = await fetch(`http://localhost:${port}${pathname}`, {
          method: options.method ?? (options.body === undefined ? "GET" : "POST"),
          headers: {
            ...(options.body === undefined ? {} : { "content-type": "application/json" }),
            ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
            ...(options.headers ?? {}),
          },
          body: options.body === undefined ? undefined : typeof options.body === "string" ? options.body : JSON.stringify(options.body),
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

      // --- empty state: the tree lazily creates the default Notes database (one round trip) -------------
      // `tree.get` returns one tree per Space (Space is a top-level entity); `treeOf` picks the actor's Space.
      const treeOf = async (spaces: string[] = [spaceId], payload: unknown = {}) => {
        const result = await invoke("tree.get", payload, spaces);
        const ids = result.spaces.map((t: any) => t.spaceId);
        assert.ok(ids.includes(spaceId), `tree.get must include the actor's Space (got ${ids.join(",")})`);
        return result.spaces.find((t: any) => t.spaceId === spaceId);
      };
      // Fresh Spaces initialize different Notes databases concurrently. Their dynamic-table foreign keys
      // must not deadlock against database_record writes (previously surfaced as a misleading 502).
      const parallelSpaces = await Promise.all(
        Array.from({ length: 16 }, async (_, index) => {
          const response = await request("/api/spaces", { method: "POST", token, body: { workspaceId, name: `Parallel ${index}` } });
          assert.equal(response.status, 201, JSON.stringify(response.body));
          return response.body.space.id as string;
        }),
      );
      const parallelTrees = await invoke("tree.get", { spaceIds: parallelSpaces }, parallelSpaces);
      const parallelDefaultIds = parallelTrees.spaces.map((t: any) => t.defaultDatabaseId);
      assert.equal(new Set(parallelDefaultIds).size, parallelSpaces.length, "every Space gets its own default database");
      const retriedTrees = await invoke("tree.get", { spaceIds: parallelSpaces }, parallelSpaces);
      assert.deepEqual(
        retriedTrees.spaces.map((t: any) => t.defaultDatabaseId),
        parallelDefaultIds,
        "the initialized default databases remain stable",
      );

      const tree = await treeOf();
      assert.equal(tree.nodes.length, 0);
      assert.match(tree.defaultDatabaseId, /^[0-9a-f-]{36}$/);
      const tree2 = await treeOf();
      assert.equal(tree2.defaultDatabaseId, tree.defaultDatabaseId, "default database is created once per space");

      // --- validation + scoping ------------------------------------------------------------------
      assert.match((await raw("records.get", { id: "not-a-uuid" })).body.error, /invalid_input|not_found/);
      assert.equal((await raw("records.get", { id: crypto.randomUUID() })).status, 404);
      assert.match((await raw("records.createPage", { parentId: "nope" })).body.error, /invalid_input|not_found/);
      assert.equal((await raw("records.get", { id: tree.defaultDatabaseId }, ["foreign-space"])).status, 404, "an unknown Space never reveals records");

      // --- pages: create, patch (title/content/mentions), backlinks, children ----------------------
      const home = await invoke("records.createPage", { title: "Home" });
      assert.equal(home.kind, "page");
      assert.equal(home.databaseId, tree.defaultDatabaseId, "pages live in the default Notes database unless their parent is a database");
      assert.equal(home.parentId, null);
      assert.ok(
        home.fields.some((f: any) => f.id === "title"),
        "system fields are present on pages",
      );
      const draft = await invoke("records.createPage", {
        parentId: home.id,
        title: "Draft",
        content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "hello" }] }] },
      });
      assert.equal(draft.parentId, home.id);
      assert.ok(draft.createdAt && draft.ancestors.length === 1 && draft.ancestors[0].id === home.id);
      const mention = { type: "pageMention", attrs: { id: home.id, title: "Home" } };
      const patched = await raw("records.patch", {
        id: draft.id,
        content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "hello, see " }, mention] }] },
      });
      assert.equal(patched.status, 200, JSON.stringify(patched.body));
      const backlinks = await invoke("records.backlinks", { id: home.id });
      assert.deepEqual(
        backlinks.backlinks.map((b: any) => b.id),
        [draft.id],
        JSON.stringify(backlinks),
      );
      assert.equal(backlinks.backlinks[0].id, draft.id);
      const children = await invoke("records.children", { id: home.id });
      assert.deepEqual(
        children.nodes.map((n: any) => n.id),
        [draft.id],
      );
      const hits = await invoke("search.query", { q: "hello" });
      assert.ok(
        hits.hits.some((h: any) => h.id === draft.id),
        "content is indexed for search",
      );
      // favorites + tree order
      await invoke("records.patch", { id: home.id, isFavorite: true });
      const withFav = await treeOf();
      assert.ok(withFav.favorites.some((n: any) => n.id === home.id));
      // the tree lists roots, favourites and direct children of pages (sidebar expansion), ordered by position
      const byId = new Map<string, any>(withFav.nodes.map((n: any) => [n.id, n]));
      assert.deepEqual([...byId.keys()].sort(), [home.id, draft.id].sort());
      assert.equal(byId.get(home.id)!.childCount, 1);
      assert.equal(byId.get(draft.id)!.parentId, home.id);

      // --- databases: real tables, fields of every kind, views, query, values, relations, formula ------
      const db = await invoke("records.createDatabase", { parentId: home.id, title: "Tracker" });
      assert.equal(db.database.kind, "database");
      assert.equal(db.database.parentId, home.id, "databases live under pages");
      const dbId = db.database.id;
      assert.ok(
        db.fields.some((f: any) => f.name === "Tags" && f.type === "multi_select"),
        "new databases start with a Tags field",
      );
      assert.equal(db.views[0].type, "table");
      const status = await invoke("fields.create", { databaseId: dbId, name: "Status", type: "status" });
      assert.equal(status.options?.length ?? status.config?.options?.length, 3, "status fields start with todo/in progress/done");
      const est = await invoke("fields.create", { databaseId: dbId, name: "Estimate", type: "number", position: 10 });
      assert.match((await raw("fields.create", { databaseId: dbId, type: "date" })).body.error, /invalid_input/, "field name is required");
      const dueField = await invoke("fields.create", { databaseId: dbId, name: "Due", type: "date", position: 11 });
      const formula = await invoke("fields.create", {
        databaseId: dbId,
        name: "Double",
        type: "formula",
        config: { formula: { expression: 'prop("Estimate") * 2' } },
        position: 12,
      });
      assert.equal(formula.valueType, "number");
      const [a, b] = await Promise.all([
        invoke("records.createPage", { parentId: dbId, title: "A", values: { [est.id]: 3 } }),
        invoke("records.createPage", { parentId: dbId, title: "B", values: { [est.id]: 5 } }),
      ]);
      assert.equal(a.databaseId, dbId, "pages created under a database become rows of it");
      const statusId = (status.config.options ?? status.options)[0].id;
      await invoke("records.values.set", { id: b.id, values: { [status.id]: (status.config.options ?? status.options)[2].id, [dueField.id]: "2030-01-10" } });
      const query = await invoke("databases.query", { id: dbId, sorts: [{ fieldId: est.id, direction: "desc" }] });
      assert.deepEqual(
        query.rows.map((r: any) => r.id),
        [b.id, a.id],
      );
      assert.equal(query.rows[0].values[formula.id], 10, "formulas are compiled to SQL and evaluated per row");
      assert.equal(query.rows[1].values[formula.id], 6);
      assert.equal(query.total, 2);
      const filtered = await invoke("databases.query", {
        id: dbId,
        filter: { id: "g", conjunction: "and", conditions: [{ id: "c", fieldId: est.id, operator: "gte", value: 4 }] },
      });
      assert.deepEqual(
        filtered.rows.map((r: any) => r.id),
        [b.id],
      );
      const view = await invoke("views.create", {
        databaseId: dbId,
        name: "Done",
        type: "list",
        config: {
          filter: {
            id: "g",
            conjunction: "and",
            conditions: [{ id: "c", fieldId: status.id, operator: "is", value: (status.config.options ?? status.options)[2].id }],
          },
        },
      });
      const viaView = await invoke("databases.query", { id: dbId, viewId: view.id });
      assert.deepEqual(
        viaView.rows.map((r: any) => r.id),
        [b.id],
      );
      assert.equal((await raw("databases.query", { id: tree.defaultDatabaseId, viewId: view.id })).status, 409, "a view from another database is a mismatch");
      // retype: number → text converts values
      const retyped = await invoke("fields.patch", { id: est.id, type: "text" });
      assert.equal(retyped.type, "text");
      const afterRetype = await invoke("records.get", { id: a.id });
      assert.equal(afterRetype.values[est.id], "3", "values are converted in JS when a field changes type");
      const detail = await invoke("databases.get", { id: dbId });
      assert.equal(detail.database.id, dbId);
      assert.ok(detail.fields.length >= 6 && detail.views.some((v: any) => v.id === view.id));
      // move a page out of the database → properties don't carry across
      await invoke("records.patch", { id: a.id, parentId: null });
      const moved = await invoke("records.get", { id: a.id });
      assert.equal(moved.databaseId, tree.defaultDatabaseId);
      // the destination database's fields are all empty: nothing carries across databases
      assert.ok(
        Object.values(moved.values).every((v) => v === null),
        JSON.stringify(moved.values),
      );
      assert.equal(moved.values[est.id], undefined, "the old database's field is gone");

      // --- relations + two-way sync -------------------------------------------------------------
      const people = await invoke("records.createDatabase", { parentId: home.id, title: "People" });
      const rel = await invoke("fields.create", {
        databaseId: dbId,
        name: "Owner",
        type: "relation",
        config: { relation: { databaseId: people.database.id } },
        twoWay: true,
        reverseName: "Owns",
      });
      const [p1, p2] = await Promise.all([
        invoke("records.createPage", { parentId: people.database.id, title: "Ada" }),
        invoke("records.createPage", { parentId: people.database.id, title: "Grace" }),
      ]);
      await invoke("records.values.set", { id: b.id, values: { [rel.id]: [p1.id, p2.id] } });
      const ownerDetail = await invoke("records.get", { id: b.id });
      assert.deepEqual(Object.keys(ownerDetail.relations).sort(), [p1.id, p2.id].sort(), "related records resolve to refs");
      const reverse = (await invoke("databases.get", { id: people.database.id })).fields.find((f: any) => f.name === "Owns");
      assert.ok(reverse, "two-way relations create the reverse field");
      assert.deepEqual((await invoke("records.get", { id: p1.id })).values[reverse.id], [b.id], "reverse column stays in sync");

      // --- trash: subtree, restore, permanent delete ------------------------------------------------
      await invoke("records.trash", { id: home.id });
      const trashed = await invoke("records.get", { id: draft.id });
      assert.ok(trashed.deletedAt, "trashing takes the whole subtree");
      assert.deepEqual(
        (await treeOf()).nodes.map((n: any) => n.id),
        [a.id],
        "only the page moved out to the root survives",
      );
      const trash = await invoke("trash.list");
      assert.deepEqual(
        trash.items.map((t: any) => t.id),
        [home.id],
      );
      assert.equal((await raw("records.restore", { id: draft.id })).status, 400, "only the root of a trashed batch can be restored");
      await invoke("records.restore", { id: home.id });
      const restored = await invoke("records.get", { id: draft.id });
      assert.equal(restored.deletedAt, null);
      assert.equal(restored.parentId, home.id, "restoring the batch keeps the subtree intact");
      assert.equal((await invoke("trash.list")).items.length, 0);
      // a page whose parent is gone is re-parented to the root when restored on its own
      await invoke("records.trash", { id: home.id });
      const nested = await raw("records.deleteForever", { id: dbId });
      assert.equal(nested.status, 200, JSON.stringify(nested.body));
      await invoke("records.deleteForever", { id: home.id });
      assert.equal((await raw("records.get", { id: dbId })).status, 404, "permanent delete removes nested databases");
      assert.equal((await invoke("trash.list")).items.length, 0);
      assert.equal((await raw("databases.get", { id: people.database.id })).status, 404, "nested databases under the batch root are gone too");
      assert.equal((await raw("records.get", { id: a.id })).status, 200, "pages outside the batch are untouched");
      // permanently deleting a batch root cascades to everything under it, including items trashed separately
      const orphan = await invoke("records.createPage", { parentId: a.id, title: "Orphan" });
      await invoke("records.trash", { id: orphan.id });
      await invoke("records.trash", { id: a.id });
      await invoke("records.deleteForever", { id: a.id });
      assert.equal((await raw("records.get", { id: orphan.id })).status, 404);
      assert.equal((await invoke("trash.list")).items.length, 0);
      assert.equal((await treeOf()).nodes.length, 0);

      // --- assets: presigned PUT to object storage + presigned GET -------------------------------------
      assert.equal((await raw("assets.create", { name: "x.exe", contentType: "application/octet-stream", size: 10 })).body.error, "unsupported_media_type");
      const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
      const asset = await invoke("assets.create", { name: "dot.png", contentType: "image/png", size: png.length });
      assert.match(asset.url, /^http/);
      const put = await fetch(asset.url, { method: "PUT", headers: { "content-type": "image/png" }, body: png });
      assert.equal(put.status, 200, `presigned PUT failed: ${put.status} ${await put.text()}`);
      const got = await invoke("assets.url", { id: asset.id });
      const fetched = await fetch(got.url);
      assert.equal(fetched.status, 200);
      assert.equal(Buffer.from(await fetched.arrayBuffer()).equals(png), true, "the uploaded bytes round-trip through object storage");
      assert.equal((await raw("assets.url", { id: crypto.randomUUID() })).status, 404);

      // --- Space is a top-level entity: every record has one, nothing moves across Spaces -----------------
      const other = await request("/api/spaces", { method: "POST", token, body: { workspaceId, name: "Other" } });
      assert.equal(other.status, 201, JSON.stringify(other.body));
      const otherSpace = other.body.space.id as string;
      const otherTree = await invoke("tree.get", {}, [otherSpace]);
      assert.deepEqual(
        otherTree.spaces.map((t: any) => t.spaceId),
        [otherSpace],
        "a selected actor gets exactly the selected Spaces",
      );
      assert.equal(otherTree.spaces[0].nodes.length, 0, "the other Space starts empty");
      assert.equal((await raw("records.get", { id: draft.id }, [otherSpace])).status, 404, "records are invisible across Spaces");
      assert.equal(
        (await raw("assets.url", { id: asset.id }, [otherSpace])).status,
        200,
        "assets are workspace-scoped (as in Garden), readable from any Space",
      );
      // root creates name their Space; a Space the actor may not act in is refused
      const otherPage = await invoke("records.createPage", { title: "Elsewhere", spaceId: otherSpace }, [otherSpace]);
      assert.equal(otherPage.spaceId, otherSpace, "a root page lands in the Space it names");
      assert.equal(otherPage.databaseId, otherTree.spaces[0].defaultDatabaseId, "its home is that Space's Notes database");
      assert.equal((await raw("records.createPage", { title: "Nope", spaceId: otherSpace })).status, 403, "a Space outside the actor's scope is forbidden");
      assert.equal((await raw("records.createDatabase", { spaceId: otherSpace })).status, 403);
      assert.equal((await raw("records.createPage", { title: "Nope", spaceId: "missing-space" }, [otherSpace])).status, 403);
      // a parent's Space always wins over a conflicting spaceId
      const underOther = await invoke("records.createPage", { parentId: otherPage.id, spaceId, title: "Child" }, [otherSpace]);
      assert.equal(underOther.spaceId, otherSpace);
      // pages and databases never move across Spaces
      const here = await invoke("records.createPage", { title: "Here" });
      assert.equal(here.spaceId, spaceId, "a root page without spaceId lands in the actor's first Space");
      assert.equal(
        (await raw("records.patch", { id: here.id, parentId: otherPage.id }, [spaceId])).status,
        404,
        "a parent in another Space is not found from a scope without it",
      );
      // with both Spaces in scope (or all-Space access) the parent IS visible — and the move is refused for crossing Spaces
      const all = (method: string, payload: unknown = {}) =>
        request(`/api/plugins/${pluginId}/${method}`, { token, body: { workspaceId, allSpaces: true, payload } });
      for (const attempt of [
        () => raw("records.patch", { id: here.id, parentId: otherPage.id }, [spaceId, otherSpace]),
        () => all("records.patch", { id: here.id, parentId: otherPage.id }),
      ]) {
        const crossed = await attempt();
        assert.equal(crossed.status, 400, JSON.stringify(crossed.body));
        assert.equal(crossed.body.error, "cannot_move_across_spaces", "pages cannot be moved into another Space");
      }
      assert.equal((await invoke("records.get", { id: here.id })).parentId, null, "the refused move changed nothing");
      // relations never cross Spaces either
      const otherDb = await invoke("records.createDatabase", { title: "Other tracker", spaceId: otherSpace }, [otherSpace]);
      const thisDb = await invoke("records.createDatabase", { title: "This tracker" });
      const relAcross = await all("fields.create", {
        databaseId: thisDb.database.id,
        name: "Nope",
        type: "relation",
        config: { relation: { databaseId: otherDb.database.id } },
      });
      assert.equal(relAcross.status, 400, JSON.stringify(relAcross.body));
      assert.equal(relAcross.body.error, "relation_across_spaces", "relations stay inside a Space");
      // an all-Space actor sees one tree per Space that holds data, in both Spaces
      const allTrees = await all("tree.get", {});
      assert.equal(allTrees.status, 200, JSON.stringify(allTrees.body));
      const allIds = allTrees.body.value.spaces.map((t: any) => t.spaceId).sort();
      assert.deepEqual(
        allIds.filter((id: string) => id === spaceId || id === otherSpace),
        [spaceId, otherSpace].sort(),
        "all-Space access includes both original Spaces alongside the concurrent-test Spaces",
      );
      assert.equal(allIds.length, parallelSpaces.length + 2, "every initialized Space appears exactly once");
      const otherSection = allTrees.body.value.spaces.find((t: any) => t.spaceId === otherSpace);
      // `nodes` = roots + favourites + direct children of pages (sidebar expansion); roots are the null-parent ones
      assert.deepEqual(
        otherSection.nodes.filter((n: any) => n.parentId === null).map((n: any) => n.id),
        [otherPage.id, otherDb.database.id],
        "each Space's tree holds only its own roots",
      );
      assert.deepEqual(otherSection.nodes.map((n: any) => n.id).sort(), [otherPage.id, underOther.id, otherDb.database.id].sort());
      const thisSection = allTrees.body.value.spaces.find((t: any) => t.spaceId === spaceId);
      assert.deepEqual(
        thisSection.nodes.filter((n: any) => n.parentId === null).map((n: any) => n.id),
        [here.id, thisDb.database.id],
        "the first Space's tree holds only its own roots",
      );
      // an explicit subset is honoured (intersected with what the actor may read)
      const subset = await all("tree.get", { spaceIds: [otherSpace, "unknown-space"] });
      assert.deepEqual(
        subset.body.value.spaces.map((t: any) => t.spaceId),
        [otherSpace],
        "unknown Spaces are dropped from the requested list (host spaces.validate)",
      );
      assert.deepEqual((await all("tree.get", { spaceIds: ["unknown-space"] })).body.value.spaces, [], "nothing valid → no trees");
      // an all-Space actor cannot guess the "first" Space: root records must name one
      const noSpace = await all("records.createPage", { title: "Nowhere" });
      assert.equal(noSpace.status, 400, JSON.stringify(noSpace.body));
      assert.equal(noSpace.body.error, "space_required", "root records need an explicit Space when every Space is in scope");
      assert.equal((await raw("records.createPage", { title: "Nope", spaceId: "unknown-space" })).status, 403);
      // search: per Space, or across every allowed Space with the hit's Space attached
      const hitHere = await invoke("search.query", { q: "Here" });
      assert.ok(
        hitHere.hits.every((h: any) => h.spaceId === spaceId),
        "hits carry their Space",
      );
      const hitAll = (await all("search.query", { q: "Elsewhere" })).body.value.hits;
      assert.deepEqual(
        hitAll.map((h: any) => h.spaceId),
        [otherSpace],
      );
      assert.equal((await raw("search.query", { q: "x", spaceId: otherSpace })).status, 403, "searching a Space outside the scope is forbidden");
      // one trash for every Space in scope (the sidebar's single Trash): items carry their Space
      await invoke("records.trash", { id: otherPage.id }, [otherSpace]);
      assert.deepEqual((await invoke("trash.list")).items, [], "the other Space's trash is not in ours");
      const bothSpaces = (method: string, payload: unknown = {}) =>
        request(`/api/plugins/${pluginId}/${method}`, { token, body: { workspaceId, spaceIds: [spaceId, otherSpace], allSpaces: false, payload } });
      await invoke("records.trash", { id: here.id });
      const combined = (await bothSpaces("trash.list", {})).body.value.items.map((t: any) => [t.id, t.spaceId]).sort();
      assert.deepEqual(
        combined,
        [
          [here.id, spaceId],
          [otherPage.id, otherSpace],
        ].sort(),
        "the shared trash lists every Space in scope and says which Space each item came from",
      );
      const onlyOther = (await bothSpaces("trash.list", { spaceIds: [otherSpace] })).body.value.items.map((t: any) => t.id);
      assert.deepEqual(onlyOther, [otherPage.id], "spaceIds narrows the trash");
      assert.deepEqual(
        (await raw("trash.list", { spaceIds: [otherSpace] })).body.value.items,
        [],
        "a Space outside the actor's scope is dropped from the list, never shown",
      );
      await invoke("trash.empty", { spaceIds: [otherSpace] }, [otherSpace]);
      assert.equal((await raw("records.get", { id: otherPage.id }, [otherSpace])).status, 404);
    } finally {
      if (child && child.exitCode === null) {
        try {
          process.kill(-child.pid!, "SIGTERM");
        } catch {
          child.kill("SIGTERM");
        }
        await delay(500);
      }
      await cleanupTestWorkDir(workDir);
    }
  });
});
