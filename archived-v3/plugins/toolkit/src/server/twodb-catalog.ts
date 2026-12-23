import { Context, Effect, Layer } from "effect";
import { CurrentInvocation, PluginClient } from "@twodb/plugin-sdk/server";
import { deriveTools, type TwoDbTool } from "./twodb-tools.js";

/**
 * The fixed TwoDB tool catalog: every installed plugin's declared `rpc` methods as agent tools,
 * discovered by walking the console's installed-plugin registry through the bridge
 * (`bridge.invoke` on `console`/`registry.installed` — internal trusted callers only). HTTP routes
 * only enrich a method with an OpenAPI param schema; every declared method is callable through the
 * bridge, not just the gateway-exposed ones. Cached 60s — manifests only change on install/upgrade.
 */
export class TwodbCatalog extends Context.Tag("@twodb/toolkit/TwodbCatalog")<TwodbCatalog, TwodbCatalogService>() {}

export interface TwodbCatalogService {
  load(): Effect.Effect<TwoDbTool[], CatalogError, PluginClient | CurrentInvocation>;
}

export class CatalogError {
  readonly _tag = "CatalogError";
  constructor(
    readonly status: number,
    readonly message: string,
  ) {}
}

export interface InstalledPluginInfo {
  id: string;
  name: string;
  status: string;
  manifest: {
    /** Declared RPC methods — the full tool surface. */
    rpc?: Array<{ method: string; description?: string; input?: { properties?: Record<string, unknown>; required?: string[] } | null; example?: unknown }>;
    http?: { routes?: Array<{ method: string; path: string; rpc?: string; description?: string; openapi?: { requestBody?: unknown } }> };
  };
}

export const TwodbCatalogLive = Layer.succeed(TwodbCatalog, (() => {
  let cache: { at: number; tools: TwoDbTool[] } | null = null;
  return {
    load: () =>
      Effect.gen(function* () {
        if (cache && Date.now() - cache.at < 60_000) return cache.tools;
        const client = yield* PluginClient;
        const rows = yield* client.bridge("console", "registry.installed", {}).pipe(
          Effect.mapError((error: any) => new CatalogError(502, `plugin registry unavailable: ${error?.message ?? String(error)}`)),
        );
        const plugins = rows as InstalledPluginInfo[];
        const tools = deriveTools(
          plugins
            .filter((p) => p.status === "active")
            .map((p) => ({ slug: p.id, name: p.name, rpc: p.manifest?.rpc ?? [], routes: p.manifest?.http?.routes ?? [] })),
        );
        cache = { at: Date.now(), tools };
        return tools;
      }),
  } satisfies TwodbCatalogService;
})());

