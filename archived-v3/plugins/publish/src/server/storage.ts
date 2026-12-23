import { Effect } from "effect";
import type { PluginInvocation } from "@twodb/plugin-protocol";
import { CurrentInvocation, PluginClient, type HostError } from "@twodb/plugin-sdk/server";

/** Runs an Effect on the plugin runtime with `invocation` as the caller — object storage requires one. */
export type RunWithInvocation = <A>(invocation: PluginInvocation, effect: Effect.Effect<A, any, any>) => Promise<A>;

/**
 * The slice of host object storage the plugin needs, bound to one invocation and therefore one workspace.
 * Handlers read and write with the caller's invocation. The public server has no caller, so it binds a plugin-signed
 * invocation for the site's workspace — a visitor is not a user.
 */
export interface SiteStorage {
  get(key: string): Promise<Uint8Array>;
  put(key: string, data: Uint8Array, contentType: string): Promise<void>;
  delete(key: string): Promise<void>;
}

export function siteStorage(run: RunWithInvocation, invocation: PluginInvocation): SiteStorage {
  const call = <A>(fn: (c: PluginClient["Type"]) => Effect.Effect<A, HostError, CurrentInvocation>) =>
    run(invocation, Effect.flatMap(PluginClient, fn).pipe(Effect.provideService(CurrentInvocation, invocation)));
  return {
    get: (key) => call((c) => c.storage.get(key)).then((r) => r.content),
    put: (key, data, contentType) => call((c) => c.storage.put(key, data, contentType)).then(() => undefined),
    delete: (key) => call((c) => c.storage.delete(key)).then(() => undefined),
  };
}
