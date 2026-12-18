import assert from "node:assert/strict";
import * as fs from "node:fs";
import { test } from "node:test";
import { Schema } from "effect";
import { PluginManifest } from "@twodb/plugin-protocol";

const manifest = JSON.parse(fs.readFileSync(new URL("../../plugin.json", import.meta.url), "utf8"));
const source = fs.readFileSync(new URL("./handlers.ts", import.meta.url), "utf8");
// Handler names are the quoted keys of the exported `handlers` object.
const handlerNames = [...source.slice(source.indexOf("export const handlers")).matchAll(/^ {2}"([a-zA-Z]+\.[a-zA-Z.]+)": /gm)].map((m) => m[1]!);

test("manifest is valid and every handler is documented in plugin.json `rpc` (and vice versa)", () => {
  Schema.decodeUnknownSync(PluginManifest)(manifest);
  const documented = manifest.rpc.map((r: { method: string }) => r.method);
  assert.ok(handlerNames.length > 20, "handler discovery found the handlers");
  assert.deepEqual([...documented].sort(), [...handlerNames].sort());
  assert.equal(new Set(documented).size, documented.length, "no duplicates");
  // bridge delegation only accepts `namespace.method` names
  for (const method of documented) assert.match(method, /^[a-z][a-zA-Z0-9]*(?:\.[a-zA-Z][a-zA-Z0-9]*)+$/);
});

test("HTTP routes that map to an rpc point at a real handler", () => {
  for (const route of manifest.http.routes) if (route.rpc) assert.ok(handlerNames.includes(route.rpc), `${route.method} ${route.path} -> ${route.rpc}`);
});
