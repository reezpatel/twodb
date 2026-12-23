import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { PluginManifest } from "@twodb/plugin-protocol";
import { Schema } from "effect";
import { generateCombinedOpenApi, generatePluginOpenApi } from "../src/gateway/openapi.js";

describe("on-demand plugin OpenAPI", () => {
  it("documents RPC-to-REST and raw streaming routes from the installed manifest", async () => {
    const source = JSON.parse(await fs.readFile(path.resolve("../../plugins/two-router/plugin.json"), "utf8"));
    const manifest = Schema.decodeUnknownSync(PluginManifest)(source);
    const spec = generatePluginOpenApi(manifest, "https://console.example/apps/two-router");
    assert.equal(spec.openapi, "3.1.0");
    assert.equal(spec.servers[0].url, "https://console.example/apps/two-router");
    const completion = spec.paths["/v1/chat/completions"].post;
    assert.equal(completion.operationId, "createChatCompletion");
    assert.ok(completion.requestBody.content["application/json"].schema.properties.messages);
    assert.ok(completion.responses["200"].content["text/event-stream"]);
    assert.match(completion.description, /raw HTTP proxy/);
    const models = spec.paths["/v1/models"].get;
    assert.equal(models.operationId, "listModels");
    assert.match(models.description, /models\.openai/);
    const audio = spec.paths["/v1/audio/transcriptions"].post;
    assert.equal(audio.requestBody.content["multipart/form-data"].schema.properties.file.format, "binary");
    assert.equal(spec.paths["/tools/invoke"].post.operationId, "recordToolInvocation");
    assert.equal(spec.paths["/tools/invoke"].post["x-twodb-rpc-method"], "tools.log");
    assert.equal(spec.paths["/tools/invoke"].post.responses["200"].content["application/json"].schema.properties.ok.const, true);
    assert.equal(spec.paths["/usage"].get.parameters[0].name, "days");
    assert.equal(spec.paths["/usage"].get.parameters[0].schema.maximum, 90);
    assert.equal(spec.paths["/usage"].get.responses["200"].content["application/json"].schema.properties.rows.type, "array");
    assert.equal(spec.components.securitySchemes.WorkspaceApiKey.scheme, "bearer");
    const ids = Object.values(spec.paths).flatMap((item: any) => Object.values(item).map((operation: any) => operation.operationId));
    assert.equal(new Set(ids).size, ids.length, "operation IDs are unique, including aliases");
  });

  it("supports legacy manifests and documents wildcard path parameters", () => {
    const manifest = Schema.decodeUnknownSync(PluginManifest)({
      manifestVersion: 1,
      id: "generic",
      name: "Generic",
      version: "1.0.0",
      trust: "internal",
      protocol: { major: 1, entry: "./server.js" },
      resources: { database: false, objectStorage: false, filesystem: "none" },
      permissions: { mode: "declared", requests: [], publishes: [], subscribes: [] },
      delegations: [],
      http: {
        routes: [
          { method: "GET", path: "/items/*", rpc: "items.get", description: "Fetch an item" },
          { method: "GET", path: "/files/*", description: "Read files" },
          { method: "GET", path: "/users/*/profile", rpc: "users.get", description: "Fetch a profile" },
        ],
      },
    });
    const spec = generatePluginOpenApi(manifest, "/apps/generic");
    assert.equal(spec.paths["/items/{wildcardPath}"].get.parameters[0].name, "wildcardPath");
    assert.equal(spec.paths["/files/{wildcardPath}"].get.parameters[0].name, "wildcardPath");
    assert.equal(spec.paths["/users/{wildcard1}/profile"].get.parameters[0].name, "wildcard1");
    assert.equal(spec.paths["/items/{wildcardPath}"].get.parameters[1].name, "query");
  });

  it("combines all installed plugin surfaces into one portable document", () => {
    const make = (id: string, name: string, routePath: string, operationId?: string) =>
      Schema.decodeUnknownSync(PluginManifest)({
        manifestVersion: 1,
        id,
        name,
        version: "1.0.0",
        trust: "internal",
        protocol: { major: 1, entry: "./server.js" },
        resources: { database: false, objectStorage: false, filesystem: "none" },
        permissions: { mode: "declared", requests: [], publishes: [], subscribes: [] },
        delegations: [],
        http: { routes: [{ method: "GET", path: routePath, description: `${name} endpoint`, ...(operationId ? { openapi: { operationId } } : {}) }] },
      });
    const spec = generateCombinedOpenApi([make("second", "Second", "/status"), make("first", "First", "/health")], "https://console.example");
    assert.deepEqual(Object.keys(spec.paths), ["/apps/first/health", "/apps/second/status"]);
    assert.equal(spec.servers[0].url, "https://console.example");
    assert.deepEqual(
      spec["x-twodb-plugins"].map((plugin: any) => plugin.id),
      ["first", "second"],
    );
    assert.equal(spec.paths["/apps/first/health"].get["x-twodb-plugin-id"], "first");
    assert.deepEqual(spec.paths["/apps/second/status"].get.tags, ["Second"]);
    assert.throws(
      () => generateCombinedOpenApi([make("one", "Same", "/one", "duplicate"), make("two", "Same", "/two", "duplicate")], ""),
      /Duplicate OpenAPI operationId across plugins/,
    );
  });

  it("includes Dispatch RPC-to-REST mappings in the combined document", async () => {
    const dispatch = Schema.decodeUnknownSync(PluginManifest)(JSON.parse(await fs.readFile(path.resolve("../../plugins/dispatch/plugin.json"), "utf8")));
    const router = Schema.decodeUnknownSync(PluginManifest)(JSON.parse(await fs.readFile(path.resolve("../../plugins/two-router/plugin.json"), "utf8")));
    const spec = generateCombinedOpenApi([router, dispatch], "https://console.example");
    assert.equal(spec["x-twodb-plugins"].length, 2);
    assert.equal(
      Object.entries(spec.paths)
        .filter(([route]) => route.startsWith("/apps/dispatch/"))
        .reduce((count, [, operations]) => count + Object.keys(operations as object).length, 0),
      17,
    );
    const runners = spec.paths["/apps/dispatch/runners"];
    assert.equal(runners.get["x-twodb-rpc-method"], "runners.list");
    assert.equal(runners.post["x-twodb-rpc-method"], "runners.create");
    assert.equal(runners.post.requestBody.content["application/json"].schema.properties.name.type, "string");
    assert.equal(runners.get.responses["200"].content["application/json"].schema.type, "array");
    assert.equal(spec.paths["/apps/dispatch/jobs/logs"].get.parameters[0].name, "id");
    assert.equal(spec.paths["/apps/dispatch/exec"].post.requestBody.content["application/json"].schema.required.includes("command"), true);
    assert.equal(spec.paths["/apps/two-router/v1/models"].get.operationId, "listModels");
  });
});
