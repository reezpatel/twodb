import { transformWithOxc } from "vite";
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";

void test("native attachment rows are not acknowledged before bytes are durable", async () => {
  const folder = await mkdtemp(join(tmpdir(), "keeper-native-test-"));
  try {
    const source = fileURLToPath(new URL("./native.ts", import.meta.url));
    const compiled = await transformWithOxc(await readFile(source, "utf8"), source, { lang: "ts", jsx: { runtime: "automatic" } });
    const local = (path: string) => pathToFileURL(fileURLToPath(new URL(path, new URL("../../../", import.meta.url)))).href;
    const rewritten = compiled.code
      .replace('from "@twodb/app-kit/lib"', `from ${JSON.stringify(local("webapp/app-kit/src/lib/index.ts"))}`)
      .replace('from "@twodb/app-kit/native/host"', `from ${JSON.stringify(local("webapp/app-kit/src/native/host.ts"))}`)
      .replace('from "@twodb/app-kit/native"', `from ${JSON.stringify(local("webapp/app-kit/src/native/bridge.ts"))}`)
      .replace('from "./areas.ts"', `from ${JSON.stringify(local("apps/keeper/src/areas.ts"))}`);
    const output = join(folder, "native.mjs");
    await writeFile(output, rewritten);
    const { keeperHost } = await import(pathToFileURL(output).href);
    const attachment = { attachment: { id: "a", board_id: "b", pin_id: "p", file: "f", name: "a.txt", kind: "text/plain", size: 5, added_by: "u", created_at: 1, place: "a0" } };
    const sent: { method: string; params: unknown; file: Blob }[] = [];
    const host = keeperHost("home", [], { onSaved() {}, onProblem() {} }, async (_home, method, params, file) => { sent.push({ method, params, file }); });
    await host.call("keeper.pin.attachment.add", attachment);
    const link = { url: `new:${encodeURIComponent(JSON.stringify({ table: "keeper__pin_attachment", key: ["a"], file: "f", size: 5, kind: "text/plain" }))}`, headers: [] };
    const file = new Blob(["hello"], { type: "text/plain" });
    let progress = 0;
    await host.sendFile(link, file, (part: number) => { progress = part; });
    assert.equal(sent.length, 1);
    assert.equal(sent[0]?.method, "keeper.pin.attachment.add");
    assert.deepEqual(sent[0]?.params, attachment);
    assert.equal(await sent[0]?.file.text(), "hello");
    assert.equal(progress, 1);
    await assert.rejects(() => host.sendFile(link, file, () => {}), /no longer being added/);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
