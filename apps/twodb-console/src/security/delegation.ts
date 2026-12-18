import { createHash, randomUUID } from "node:crypto";
import { Effect } from "effect";
import { HostError, PluginInvocation, PluginManifest, canUseCapability } from "@twodb/plugin-protocol";
import type { ConsoleDatabase } from "../db/schema.js";
import { defaultPluginIds } from "./default-plugins.js";

export interface DelegationChainEntry {
  source: string;
  target: string;
  method: string;
  invocationId: string;
}

export interface DelegatedPolicy {
  allowed: boolean;
  reason: string;
}

export function delegationHash(invocation: PluginInvocation): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        invocationId: invocation.invocationId,
        traceId: invocation.traceId,
        caller: invocation.caller,
        actor: invocation.actor,
        capabilities: invocation.capabilities,
        target: invocation.targetPluginId,
      }),
    )
    .digest("base64url");
}

/** Match a workspace grant or an explicit first-party delegation. */
export async function authorizeDelegation(
  db: ConsoleDatabase,
  invocation: PluginInvocation,
  source: PluginManifest,
  target: string,
  method: string,
): Promise<PluginManifest> {
  // The console answers a small set of bridge targets itself (it is not a plugin and cannot
  // self-invoke). These are console-owned, read-only, and only reachable by trusted internal
  // plugins that declare the method in their delegations.
  if (target === "console") {
    if (target === source.id) throw new HostError({ code: "bridge_loop", message: "Plugin cannot delegate to itself", retryable: false });
    if (invocation.actor.kind === "system")
      throw new HostError({ code: "delegation_forbidden", message: "System readiness cannot be delegated", retryable: false });
    if (!canUseCapability(source, "bridge.invoke")) throw new HostError({ code: "bridge_forbidden", message: "Caller lacks bridge.invoke", retryable: false });
    if (!source.allowsAllInternal)
      throw new HostError({ code: "delegation_forbidden", message: "Console bridge targets require a trusted internal plugin", retryable: false });
    const declaration = source.delegations.find(
      (item) =>
        item.target === "console" &&
        (item.capabilities.includes("*") ||
          item.capabilities.includes(method) ||
          item.capabilities.includes("bridge:*") ||
          item.capabilities.includes(`bridge:${method}`)),
    );
    if (!declaration)
      throw new HostError({ code: "delegation_not_declared", message: "Source manifest does not declare this console method", retryable: false });
    return source;
  }
  if (!/^[a-z][a-z0-9-]{0,62}$/.test(target) || !/^[a-z][a-zA-Z0-9]*(?:\.[a-zA-Z][a-zA-Z0-9]*)+$/.test(method))
    throw new HostError({ code: "invalid_delegation", message: "Invalid delegation target or method", retryable: false });
  if (target === source.id) throw new HostError({ code: "bridge_loop", message: "Plugin cannot delegate to itself", retryable: false });
  if (invocation.actor.kind === "system")
    throw new HostError({ code: "delegation_forbidden", message: "System readiness cannot be delegated", retryable: false });
  if (!canUseCapability(source, "bridge.invoke")) throw new HostError({ code: "bridge_forbidden", message: "Caller lacks bridge.invoke", retryable: false });
  const targetRow = await db.selectFrom("installed_plugin").selectAll().where("id", "=", target).where("status", "!=", "uninstalled").executeTakeFirst();
  if (!targetRow || targetRow.status !== "active")
    throw new HostError({ code: "bridge_target_unavailable", message: "Target plugin is unavailable", retryable: true });
  const targetManifest = new PluginManifest({ ...JSON.parse(targetRow.manifest_json), trust: targetRow.trust });
  if (!canUseCapability(targetManifest, "bridge.receive"))
    throw new HostError({ code: "bridge_forbidden", message: "Target does not allow bridge.receive", retryable: false });
  const declaration = source.delegations.find(
    (item) =>
      item.target === target &&
      (item.capabilities.includes("*") ||
        item.capabilities.includes(method) ||
        item.capabilities.includes("bridge:*") ||
        item.capabilities.includes(`bridge:${method}`)),
  );
  if (!declaration)
    throw new HostError({ code: "delegation_not_declared", message: "Source manifest does not declare this target and method", retryable: false });
  if (!invocation.actor.userId && declaration.onBehalfOfUser)
    throw new HostError({ code: "delegation_forbidden", message: "Delegation requires an acting user", retryable: false });
  const grant = await db
    .selectFrom("delegated_grant")
    .selectAll()
    .where("workspace_id", "=", invocation.actor.workspaceId)
    .where("source_plugin_id", "=", source.id)
    .where("target_plugin_id", "=", target)
    .where("method", "in", [method, "*"])
    .where("revoked_at", "is", null)
    .executeTakeFirst();
  if (!grant) {
    // Default-installed plugins are curated first-party code and already declare
    // their exact integration surface in their manifests. Do not require a second,
    // per-workspace approval for those connections. A custom plugin must not gain
    // this trust merely by being installed with `internal`, and an explicitly
    // external first-party artifact must not gain it merely by having a known ID.
    const defaults = await defaultPluginIds();
    if (!(source.trust === "internal" && targetRow.trust === "internal" && defaults.has(source.id) && defaults.has(target)))
      throw new HostError({ code: "delegation_not_approved", message: "Workspace administrator has not approved this delegation", retryable: false });
  }
  if (invocation.caller.kind === "plugin" && invocation.caller.pluginId !== source.id)
    throw new HostError({ code: "delegation_forbidden", message: "Delegation caller does not match authenticated source", retryable: false });
  return targetManifest;
}

export async function auditDelegation(
  db: ConsoleDatabase,
  invocation: PluginInvocation,
  source: string,
  target: string,
  method: string,
  outcome: "allowed" | "denied" | "failed",
  detail?: string,
) {
  await db
    .insertInto("audit_event")
    .values({
      id: randomUUID(),
      actor_user_id: invocation.actor.userId,
      plugin_id: source,
      action: `bridge.${outcome}`,
      metadata_json: JSON.stringify({
        invocationId: invocation.invocationId,
        traceId: invocation.traceId,
        target,
        method,
        workspaceId: invocation.actor.workspaceId,
        spaceFilter: invocation.actor.spaceFilter,
        delegationHash: delegationHash(invocation),
        detail: detail?.slice(0, 256),
      }),
      created_at: new Date().toISOString(),
    })
    .execute();
}
