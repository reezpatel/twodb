import type { HttpRoute, PluginManifest } from "@twodb/plugin-protocol";

export type OpenApiDocument = Record<string, any>;

const genericError = {
  description: "Gateway or plugin error",
  content: {
    "application/json": {
      schema: {
        type: "object",
        required: ["error"],
        properties: {
          error: {
            type: "object",
            required: ["code", "message"],
            properties: { code: { type: "string" }, message: { type: "string" } },
          },
        },
      },
    },
  },
};

function pathPattern(path: string): { path: string; parameters: any[] } {
  if (path.length > 2 && path.endsWith("/*")) {
    const base = path.slice(0, -2);
    return {
      path: `${base}/{wildcardPath}`,
      parameters: [
        {
          name: "wildcardPath",
          in: "path",
          required: true,
          description: "Remaining path matched by the manifest's trailing wildcard.",
          schema: { type: "string" },
        },
      ],
    };
  }
  let count = 0;
  const parameters: any[] = [];
  const converted = path
    .split("/")
    .map((part) => {
      if (part !== "*") return part;
      const name = `wildcard${++count}`;
      parameters.push({ name, in: "path", required: true, description: `Value for wildcard segment ${count}.`, schema: { type: "string" } });
      return `{${name}}`;
    })
    .join("/");
  return { path: converted, parameters };
}

function defaultRequest(route: HttpRoute, manifest: PluginManifest): Record<string, unknown> | undefined {
  if (["GET", "DELETE"].includes(route.method)) return undefined;
  const rpc = route.rpc;
  const example = rpc ? manifest.rpc.find((method) => method.method === rpc)?.example : undefined;
  return {
    required: true,
    content: {
      "application/json": {
        schema: { type: "object", description: rpc ? `Payload forwarded to the ${rpc} plugin RPC.` : "Request body forwarded to the plugin." },
        ...(example === undefined ? {} : { example }),
      },
    },
  };
}

/** Generates a fresh document from installed metadata. Optional `http.routes[].openapi`
 * fragments describe, but never alter, the runtime's existing gateway behavior. */
export function generatePluginOpenApi(manifest: PluginManifest, serverUrl: string, pathPrefix = ""): OpenApiDocument {
  const paths: Record<string, Record<string, unknown>> = {};
  const operationIds = new Set<string>();
  for (const route of manifest.http?.routes ?? []) {
    const converted = pathPattern(route.path);
    const extension = (route.openapi ?? {}) as NonNullable<HttpRoute["openapi"]>;
    const operationId = extension.operationId ?? `${manifest.id}_${route.method.toLowerCase()}_${route.path.replace(/[^A-Za-z0-9]+/g, "_")}`;
    if (operationIds.has(operationId)) throw new Error(`Duplicate OpenAPI operationId: ${operationId}`);
    operationIds.add(operationId);
    const parameters = [...converted.parameters, ...((extension.parameters ?? []) as any[])];
    if (route.rpc && (route.method === "GET" || route.method === "DELETE") && !parameters.some((parameter) => parameter.in === "query")) {
      parameters.push({
        name: "query",
        in: "query",
        required: false,
        style: "deepObject",
        explode: true,
        description: `Query fields are forwarded to the ${route.rpc} plugin RPC.`,
        schema: { type: "object", additionalProperties: true },
      });
    }
    const responses: Record<string, unknown> = {
      "200": {
        description: "Successful plugin response",
        content: { "application/json": { schema: {} } },
      },
      "400": genericError,
      "401": { description: "Missing or invalid workspace API key" },
      "403": { description: "The key, workspace, Space, or plugin scope is not allowed" },
      "404": genericError,
      "413": genericError,
      "502": genericError,
      "503": genericError,
      ...(extension.responses ?? {}),
    };
    const operation: Record<string, unknown> = {
      operationId,
      summary: extension.summary ?? route.description,
      description: [
        extension.description ?? route.description,
        `Transport: ${route.rpc ? `JSON/query → \`${route.rpc}\` plugin RPC → JSON` : "raw HTTP proxy to the plugin's private socket (supports streaming and binary bodies)"}.`,
        route.maxBodyBytes ? `Maximum request body: ${route.maxBodyBytes} bytes.` : "",
      ]
        .filter(Boolean)
        .join("\n\n"),
      tags: [...new Set([manifest.name, ...(extension.tags ?? [])])],
      security: extension.security ?? [{ WorkspaceApiKey: [] }],
      responses,
      "x-twodb-plugin-id": manifest.id,
    };
    if (parameters.length) operation.parameters = parameters;
    const requestBody = extension.requestBody ?? defaultRequest(route, manifest);
    if (requestBody) operation.requestBody = requestBody;
    if (route.rpc) operation["x-twodb-rpc-method"] = route.rpc;
    paths[`${pathPrefix}${converted.path}`] ??= {};
    paths[`${pathPrefix}${converted.path}`][route.method.toLowerCase()] = operation;
  }
  return {
    openapi: "3.1.0",
    info: {
      title: `${manifest.name} HTTP API`,
      version: manifest.version,
      description: `${manifest.description || `HTTP surface for ${manifest.name}.`}\n\nGenerated on demand from the installed TwoDB plugin manifest. Use a workspace API key; it may be restricted by workspace, Space, and plugin.`,
    },
    servers: [{ url: serverUrl.replace(/\/+$/, ""), description: "TwoDB plugin HTTP gateway" }],
    tags: [{ name: manifest.name, description: `${manifest.name} (${manifest.id})` }],
    security: [{ WorkspaceApiKey: [] }],
    paths,
    components: {
      securitySchemes: {
        WorkspaceApiKey: { type: "http", scheme: "bearer", bearerFormat: "twodb_sk", description: "Workspace API key: `Authorization: Bearer twodb_sk_…`" },
        ApiKeyHeader: { type: "apiKey", in: "header", name: "x-api-key", description: "Alternative workspace API-key header." },
      },
    },
    "x-twodb-plugin": { id: manifest.id, version: manifest.version, generatedAt: new Date().toISOString() },
  };
}

/** One canonical, portable document for every installed plugin HTTP surface.
 * Paths include the real `/apps/<plugin-id>` gateway prefix, so exported specs
 * can be used directly by OpenAPI clients without rewriting server URLs. */
export function generateCombinedOpenApi(manifests: PluginManifest[], serverUrl: string): OpenApiDocument {
  const enabled = manifests.filter((manifest) => manifest.http?.routes.length);
  const paths: Record<string, unknown> = {};
  const operationIds = new Set<string>();
  const plugins: Array<{ id: string; name: string; version: string }> = [];
  for (const manifest of [...enabled].sort((a, b) => a.name.localeCompare(b.name))) {
    const prefix = `/apps/${manifest.id}`;
    const document = generatePluginOpenApi(manifest, serverUrl, prefix);
    for (const [routePath, item] of Object.entries(document.paths)) {
      if (paths[routePath]) throw new Error(`Duplicate OpenAPI path: ${routePath}`);
      for (const operation of Object.values(item as Record<string, unknown>)) {
        const id = (operation as any).operationId;
        if (operationIds.has(id)) throw new Error(`Duplicate OpenAPI operationId across plugins: ${id}`);
        operationIds.add(id);
      }
      paths[routePath] = item;
    }
    plugins.push({ id: manifest.id, name: manifest.name, version: manifest.version });
  }
  return {
    openapi: "3.1.0",
    info: {
      title: "TwoDB Plugin HTTP API",
      version: new Date().toISOString(),
      description:
        "Combined HTTP surface of all installed TwoDB plugins, generated on demand from installed manifests. Routes under `/apps/<plugin-id>` are authenticated with a workspace API key, which may be scoped to workspaces, Spaces, and plugins. RPC-backed operations include `x-twodb-rpc-method`; raw routes include streaming or binary request/response contracts where declared.",
    },
    servers: [{ url: serverUrl.replace(/\/+$/, ""), description: "TwoDB Console" }],
    tags: plugins.map((plugin) => ({ name: plugin.name, description: `${plugin.name} · ${plugin.id} · v${plugin.version}` })),
    security: [{ WorkspaceApiKey: [] }],
    paths,
    components: {
      securitySchemes: {
        WorkspaceApiKey: { type: "http", scheme: "bearer", bearerFormat: "twodb_sk", description: "Workspace API key: `Authorization: Bearer twodb_sk_…`" },
        ApiKeyHeader: { type: "apiKey", in: "header", name: "x-api-key", description: "Alternative workspace API-key header." },
      },
    },
    "x-twodb-plugins": plugins,
  };
}
