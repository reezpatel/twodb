import { createHmac, timingSafeEqual } from "node:crypto";
import { Schema } from "effect";
import { randomId } from "../crypto.js";
import { PluginInvocation, SpaceFilter, WorkspaceActor, invocationSigningKey, signInvocationBody } from "@twodb/plugin-protocol";
import type { ConsoleDatabase } from "../db/schema.js";

/** Signs canonical host-issued actor context. Plugins forward it; only the console can mint it. */
export class InvocationSigner {
  private readonly key: Buffer;
  constructor(
    private readonly db: ConsoleDatabase,
    secret: string,
  ) {
    this.key = invocationSigningKey(secret);
  }

  issue(input: Omit<PluginInvocation, "proof"> | PluginInvocation): PluginInvocation {
    const { proof: _proof, ...body } = input as PluginInvocation;
    return new PluginInvocation({ ...body, proof: this.sign(body) });
  }

  verify(value: unknown, pluginId: string): PluginInvocation {
    const decoded = Schema.decodeUnknownSync(PluginInvocation)(value);
    const { proof, ...body } = decoded;
    const expected = this.sign(body);
    if (proof.length !== expected.length || !timingSafeEqual(Buffer.from(proof), Buffer.from(expected))) throw new Error("invalid invocation proof");
    // A delegated call (A → B) is signed with caller A and target B. When B makes its own host/bridge call while serving it,
    // it forwards that same invocation: accept it from its signed target. The host then re-binds the caller to B.
    if (decoded.caller.kind === "plugin" && decoded.caller.pluginId !== pluginId && decoded.targetPluginId !== pluginId) throw new Error("invocation caller is invalid");
    if (decoded.targetPluginId && decoded.targetPluginId !== pluginId && pluginId !== "host") throw new Error("invocation target is invalid");
    if (Date.parse(decoded.deadline) <= Date.now()) throw new Error("invocation deadline is invalid");
    return decoded;
  }

  private sign(input: unknown): string {
    return signInvocationBody(input, this.key);
  }
}

export async function validateMembership(db: ConsoleDatabase, invocation: PluginInvocation): Promise<void> {
  const { actor } = invocation;
  if (actor.kind === "system") return;
  if (actor.kind === "automation") {
    // API-key actors have no user: the workspace must exist (the key was bound to it by the host when minted).
    const workspace = await db.selectFrom("workspace").select("id").where("id", "=", actor.workspaceId).executeTakeFirst();
    if (!workspace) throw new Error("workspace does not exist");
  } else {
    if (!actor.userId) throw new Error("userId is required for a user invocation");
    const member = await db
      .selectFrom("workspace_member")
      .select("role")
      .where("workspace_id", "=", actor.workspaceId)
      .where("user_id", "=", actor.userId)
      .executeTakeFirst();
    if (!member) throw new Error("user is not a member of workspace");
  }
  if (actor.spaceFilter.kind === "selected" && actor.spaceFilter.ids.length) {
    const ids = [...new Set(actor.spaceFilter.ids)];
    const spaces = await db.selectFrom("space").select("id").where("workspace_id", "=", actor.workspaceId).where("id", "in", ids).execute();
    if (spaces.length !== ids.length) throw new Error("space selection is outside workspace");
  }
}

/** Per-invocation budget unless the caller says otherwise. Media-moving handlers need more than 30 s. */
export const DEFAULT_DEADLINE_MS = 120_000;

export function requestContext(input: {
  workspaceId: string;
  userId?: string | null;
  kind?: "user" | "automation" | "system";
  spaceIds?: string[];
  callerPluginId?: string | null;
  targetPluginId?: string | null;
  /** Invocation budget; defaults to DEFAULT_DEADLINE_MS. The registry additionally caps by its configured timeout. */
  deadlineMs?: number;
}) {
  return {
    invocationId: randomId(),
    caller: { kind: input.callerPluginId ? ("plugin" as const) : ("host" as const), pluginId: input.callerPluginId ?? null },
    targetPluginId: input.targetPluginId ?? null,
    actor: new WorkspaceActor({
      kind: input.kind ?? "user",
      userId: input.userId ?? null,
      workspaceId: input.workspaceId,
      spaceFilter: input.spaceIds?.length ? SpaceFilter.selected(input.spaceIds) : SpaceFilter.all,
      authzVersion: "v1",
    }),
    delegationId: null,
    capabilities: [],
    deadline: new Date(Date.now() + (input.deadlineMs ?? DEFAULT_DEADLINE_MS)).toISOString(),
    traceId: randomId(),
  };
}
