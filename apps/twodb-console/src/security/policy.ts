import { Effect } from "effect";
import { PluginManifest, decodePluginManifest, HostError, canUseCapability } from "@twodb/plugin-protocol";

export const manifestFromUnknown = (input: unknown) =>
  decodePluginManifest(input).pipe(Effect.mapError((error) => new Error(`Invalid plugin manifest: ${String(error)}`)));

/** Synchronous guard used before starting the Effect operation; denial is converted into typed HostError at the RPC boundary. */
export function assertCapability(manifest: PluginManifest, capability: string): void {
  if (!canUseCapability(manifest, capability)) throw new HostError({ code: "permission_denied", message: `Plugin lacks ${capability}`, retryable: false });
}

export function requireCapability(manifest: PluginManifest, capability: string): Effect.Effect<void, HostError> {
  if (canUseCapability(manifest, capability)) return Effect.succeed(undefined) as Effect.Effect<void, HostError>;
  return Effect.fail(new HostError({ code: "permission_denied", message: `Plugin lacks ${capability}`, retryable: false }));
}
