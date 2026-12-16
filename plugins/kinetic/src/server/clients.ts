import { Effect, ManagedRuntime } from "effect";
import { CurrentInvocation, PluginClient, pluginClientLayer, type PluginBootstrap } from "@twodb/plugin-sdk/server";
import type { PluginInvocation } from "@twodb/plugin-protocol";
import { HostError } from "@twodb/plugin-protocol";
import type { AgentInfo, ConnectorCommandSpec, ConnectorInstanceInfo, EditorMetadata, NodeResult, ToolInfo } from "./domain.js";

/** Bridge call as a typed Effect (kinetic's delegations: toolkit, decode, dispatch). */
const bridge = (target: string, method: string, payload: unknown) => Effect.flatMap(PluginClient, (client) => client.bridge(target, method, payload));

/** Host-capability runtime (`PluginClient`) shared by every bridged call; started once from main.ts. */
let hostRuntime: ManagedRuntime.ManagedRuntime<PluginClient, never> | null = null;

export function initHostClient(bootstrap: PluginBootstrap): void {
  hostRuntime ??= ManagedRuntime.make(pluginClientLayer(bootstrap));
}

export function disposeHostClient(): Promise<void> {
  const runtime = hostRuntime;
  hostRuntime = null;
  return runtime ? runtime.dispose() : Promise.resolve();
}

/** Run a bridged effect under a specific invocation (background engine work and handlers alike). */
export function bridgedWith<A>(target: string, method: string, payload: unknown, invocation: PluginInvocation): Promise<A> {
  if (!hostRuntime) return Promise.reject(new Error("Kinetic host client not initialised"));
  return hostRuntime.runPromise(bridge(target, method, payload).pipe(Effect.provideService(CurrentInvocation, invocation))) as Promise<A>;
}

const asMessage = (error: unknown) => {
  if (error instanceof HostError) return error.message;
  if (error instanceof Error) return error.message;
  return String(error);
};

// --- script node: dispatch runner exec (microvms were dropped from the dispatch plugin) ---

export interface ExecResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface RunnerInfo {
  id: string;
  name: string;
  status: "online" | "offline";
}

/** Dispatch runners (the script node picks the first online one). */
export async function listRunners(invocation: PluginInvocation): Promise<RunnerInfo[]> {
  const rows = await bridgedWith<RunnerInfo[]>("dispatch", "runners.list", {}, invocation).catch(() => [] as RunnerInfo[]);
  return Array.isArray(rows) ? rows : [];
}

/** Node script runtime: one isolated `node -e` invocation on a workspace runner, payload passed base64-encoded. */
export async function runScriptOnRunner(
  invocation: PluginInvocation,
  runner: string,
  code: string,
  payload: { input: unknown; trigger: unknown; context: { executionId: string; nodeId: string } },
  timeoutMs: number,
): Promise<ExecResult> {
  const script =
    "const fs=require('fs');" +
    'const p=JSON.parse(Buffer.from(process.argv[1],"base64").toString());' +
    'const code=Buffer.from(process.argv[2],"base64").toString();' +
    'Promise.resolve().then(async()=>{const fn=new Function("input","trigger","context",code+"\\nreturn typeof main===\\"function\\"?main(input,{trigger,context}):input;");' +
    "return await fn(p.input,p.trigger,p.context)}).then(v=>process.stdout.write(JSON.stringify({output:v===undefined?null:v}))).catch(e=>{console.error(e.stack||e);process.exit(1)})";
  const command = `node -e ${shellQuote(script)} ${shellQuote(Buffer.from(JSON.stringify(payload)).toString("base64"))} ${shellQuote(Buffer.from(code).toString("base64"))}`;
  return bridgedWith<ExecResult>("dispatch", "exec.run", { runnerId: runner, command, timeoutMs: Math.min(timeoutMs, 25_000) }, invocation).catch((error) => {
    throw new Error(`Dispatch exec answered: ${asMessage(error)}`);
  });
}
function shellQuote(s: string): string {
  return `'${s.replace(/'/g, "'\\''")}'`;
}

// --- agent node: decode headless runs ---

export interface HeadlessRun {
  id: string;
  status: string;
  sessionId?: string;
  output?: unknown;
  error?: { message?: string };
  usage?: { inputTokens: number; outputTokens: number; cachedTokens: number; calls: number; costUsd: number };
}

export function startHeadlessRun(
  invocation: PluginInvocation,
  input: {
    agentId: string;
    spaceId: string;
    prompt: string;
    input: unknown;
    outputSchema?: unknown;
    tools?: string[];
    metadata?: Record<string, unknown>;
  },
): Promise<HeadlessRun> {
  return bridgedWith<HeadlessRun>("decode", "headlessRuns.create", { ...input, type: "kinetic" }, invocation).catch((error) => {
    throw new Error(`Decode answered: ${asMessage(error)}`);
  });
}

export function getHeadlessRun(invocation: PluginInvocation, runId: string): Promise<HeadlessRun> {
  return bridgedWith<HeadlessRun>("decode", "headlessRuns.get", { id: runId }, invocation).catch((error) => {
    throw new Error(`Decode answered: ${asMessage(error)}`);
  });
}

export function cancelHeadlessRun(invocation: PluginInvocation, runId: string): Promise<void> {
  return bridgedWith<{ ok: boolean }>("decode", "headlessRuns.cancel", { id: runId }, invocation)
    .catch(() => undefined)
    .then(() => undefined);
}

// --- connector node: toolkit tools.invoke ---

export function invokeConnectorTool(
  invocation: PluginInvocation,
  instanceId: string,
  command: string,
  params: Record<string, unknown>,
  timeoutMs: number,
): Promise<unknown> {
  return bridgedWith<{ output: unknown }>("toolkit", "tools.invoke", { toolId: `${instanceId}.${command}`, params }, invocation)
    .catch((error) => {
      throw new Error(`Toolkit answered: ${asMessage(error)}`);
    })
    .then((result) => result?.output);
}

// --- editor metadata ---

interface ToolkitInstance {
  id: string;
  templateId: string;
  name: string;
  enabled: boolean;
}

interface ToolkitTool {
  id: string;
  instanceId: string;
  name: string;
  description: string;
  params?: Record<string, unknown>;
}

interface DecodeAgent {
  id: string;
  name: string;
  type: string;
  description: string | null;
  model?: string | null;
  runner?: string | null;
  directory?: string | null;
  tools?: string[];
}

interface DecodeTool {
  name: string;
  description: string;
}

/** Bridge-based editor metadata (replaces the legacy /editor-metadata gateway fan-out). */
export async function editorMetadata(invocation: PluginInvocation, spaceId: string | null): Promise<EditorMetadata> {
  const errors: string[] = [];
  const spaceArgs = spaceId ? { spaceIds: [spaceId] } : {};
  const [instances, connectorTools, agents, tools] = await Promise.all([
    bridgedWith<ToolkitInstance[]>("toolkit", "instances.list", {}, invocation).catch((error) => {
      errors.push(`toolkit: ${asMessage(error)}`);
      return [] as ToolkitInstance[];
    }),
    // `instances.list` carries no commands; `tools.list` is the catalogue (id = `<instanceId>.<command>`).
    bridgedWith<ToolkitTool[]>("toolkit", "tools.list", {}, invocation).catch((error) => {
      errors.push(`toolkit tools: ${asMessage(error)}`);
      return [] as ToolkitTool[];
    }),
    bridgedWith<DecodeAgent[]>("decode", "agents.list", { ...(spaceId ? { spaceId } : {}) }, invocation).catch((error) => {
      errors.push(`decode: ${asMessage(error)}`);
      return [] as DecodeAgent[];
    }),
    bridgedWith<DecodeTool[]>("decode", "tools.list", {}, invocation).catch((error) => {
      errors.push(`decode tools: ${asMessage(error)}`);
      return [] as DecodeTool[];
    }),
  ]);
  const out: ConnectorInstanceInfo[] = (instances ?? []).map((instance) => ({
    id: instance.id,
    templateId: instance.templateId,
    name: instance.name,
    enabled: instance.enabled,
    commands: (connectorTools ?? [])
      .filter((tool) => tool.instanceId === instance.id)
      .map((tool) => ({
        name: tool.id.startsWith(`${instance.id}.`) ? tool.id.slice(instance.id.length + 1) : tool.name,
        description: tool.description,
        params: (tool.params ?? {}) as Record<string, { type: string; description?: string; required?: boolean; options?: string[] }>,
      })),
  }));
  // Automation agents first (they're built for workflows), then the rest by name; the shared chat agent is never a workflow step.
  const rank = (a: DecodeAgent) => (a.type === AUTOMATION_TYPE ? 0 : 1);
  const sorted = [...(agents ?? [])].filter((a) => a.type !== "llm_chat").sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  return { instances: out, agents: sorted, tools: tools ?? [], errors };
}

// --- connector-event trigger: toolkit queues ---

export interface QueueItem {
  id: string;
  event?: string;
  payload: unknown;
  createdAt?: string;
  leaseToken: string;
}

const queuePath = (instanceId: string, name: string) => ({ instanceId, name });

export async function ensureQueue(invocation: PluginInvocation, instanceId: string, name: string): Promise<void> {
  await bridgedWith("toolkit", "queues.create", queuePath(instanceId, name), invocation).catch(() => undefined);
}

export async function claimQueueItems(invocation: PluginInvocation, instanceId: string, name: string, leaseMs = 60_000): Promise<QueueItem[]> {
  const out: QueueItem[] = [];
  for (let count = 0; count < 10; count++) {
    const claimed = await bridgedWith<{ item: QueueItem | null }>("toolkit", "queues.claim", { ...queuePath(instanceId, name), leaseMs }, invocation).catch(
      (error) => {
        throw new Error(`Queue claim: ${asMessage(error)}`);
      },
    );
    if (!claimed?.item) break;
    out.push(claimed.item);
  }
  return out;
}

export async function ackQueueItem(invocation: PluginInvocation, instanceId: string, name: string, item: QueueItem): Promise<void> {
  const result = await bridgedWith<unknown>(
    "toolkit",
    "queues.ack",
    { ...queuePath(instanceId, name), itemId: item.id, leaseToken: item.leaseToken },
    invocation,
  ).catch((error) => {
    throw new Error(`Queue ack: ${asMessage(error)}`);
  });
  if (result === null || result === undefined) throw new Error("Queue ack failed");
}

export async function nackQueueItem(invocation: PluginInvocation, instanceId: string, name: string, item: QueueItem): Promise<void> {
  await bridgedWith("toolkit", "queues.nack", { ...queuePath(instanceId, name), itemId: item.id, leaseToken: item.leaseToken }, invocation).catch(
    () => undefined,
  );
}

export type { NodeResult };

// --- automation agents: decode agent CRUD + toolkit access, proxied for the in-editor agent dialog ---

export const AUTOMATION_TYPE = "automation";

const decodeCall = <A>(method: string, payload: unknown, invocation: PluginInvocation) =>
  bridgedWith<A>("decode", method, payload, invocation).catch((error) => {
    throw new Error(`Decode answered: ${asMessage(error)}`);
  });
const toolkitCall = <A>(method: string, payload: unknown, invocation: PluginInvocation) =>
  bridgedWith<A>("toolkit", method, payload, invocation).catch((error) => {
    throw new Error(`Toolkit answered: ${asMessage(error)}`);
  });

export const decodeAgents = {
  get: (inv: PluginInvocation, id: string) => decodeCall<DecodeAgentFull>("agents.get", { id }, inv),
  create: (inv: PluginInvocation, input: { name: string; description?: string; spaceIds?: string[] }) =>
    decodeCall<DecodeAgentFull>("agents.create", { ...input, type: AUTOMATION_TYPE, tools: [] }, inv),
  update: (inv: PluginInvocation, id: string, patch: Record<string, unknown>) => decodeCall<DecodeAgentFull>("agents.update", { id, ...patch }, inv),
  models: (inv: PluginInvocation) => decodeCall<unknown[]>("models.list", {}, inv),
  tools: (inv: PluginInvocation) => decodeCall<unknown[]>("tools.list", {}, inv),
  runners: (inv: PluginInvocation) => decodeCall<unknown[]>("runners.list", {}, inv),
  fsList: (inv: PluginInvocation, runner: string, path: string) => decodeCall<unknown>("runners.fs.list", { runner, path }, inv),
  fsMkdir: (inv: PluginInvocation, runner: string, path: string) => decodeCall<unknown>("runners.fs.mkdir.create", { runner, path }, inv),
};

export interface DecodeAgentFull extends DecodeAgent {
  instruction?: string;
  spaceId: string;
  spaceIds: string[];
  compactPercent?: number | null;
  compactTokens?: number | null;
}

export interface AgentAccess {
  connectors: Array<{ id: string; name: string; templateId: string; enabled: boolean; allowed: boolean; commands: Array<{ name: string; description: string }> }>;
  twodb: { catalog: unknown[]; enabled: string[] };
  errors: string[];
}

/**
 * What an agent may use in Toolkit. Connector access is stored per instance as `agentIds` (empty = every agent), so
 * `allowed` is "list is empty or contains the agent". TwoDB tools are an explicit per-agent allow-list.
 */
export async function agentAccess(inv: PluginInvocation, agentId: string): Promise<AgentAccess> {
  const errors: string[] = [];
  const [instances, tools, catalog, access] = await Promise.all([
    toolkitCall<Array<ToolkitInstance & { agentIds?: string[] }>>("instances.list", {}, inv).catch((e) => (errors.push(String(e.message)), [])),
    toolkitCall<ToolkitTool[]>("tools.list", {}, inv).catch((e) => (errors.push(String(e.message)), [] as ToolkitTool[])),
    toolkitCall<unknown[]>("twodb.tools", {}, inv).catch((e) => (errors.push(String(e.message)), [])),
    toolkitCall<{ tools: string[] }>("twodb.access.get", { scopeType: "agent", scopeId: agentId }, inv).catch((e) => (errors.push(String(e.message)), { tools: [] })),
  ]);
  return {
    connectors: instances.map((i) => ({
      id: i.id,
      name: i.name,
      templateId: i.templateId,
      enabled: i.enabled,
      allowed: !i.agentIds?.length || i.agentIds.includes(agentId),
      commands: tools.filter((t) => t.instanceId === i.id).map((t) => ({ name: t.id.slice(i.id.length + 1), description: t.description })),
    })),
    twodb: { catalog, enabled: access.tools },
    errors,
  };
}

/** Apply connector toggles + the TwoDB allow-list for one agent. Returns the refreshed access. */
export async function setAgentAccess(
  inv: PluginInvocation,
  agentId: string,
  input: { connectors?: Record<string, boolean>; twodbTools?: readonly string[] },
): Promise<AgentAccess> {
  if (input.connectors && Object.keys(input.connectors).length) {
    const instances = await toolkitCall<Array<{ id: string; agentIds?: string[] }>>("instances.list", {}, inv);
    // Switching an "everyone" instance off for one agent means listing everyone else explicitly.
    let everyone: string[] | null = null;
    for (const [instanceId, allow] of Object.entries(input.connectors)) {
      const instance = instances.find((i) => i.id === instanceId);
      if (!instance) continue;
      const current = instance.agentIds ?? [];
      let next: string[];
      if (allow) next = current.length === 0 || current.includes(agentId) ? current : [...current, agentId];
      else if (current.length === 0) {
        everyone ??= (await decodeCall<Array<{ id: string }>>("agents.list", {}, inv)).map((a) => a.id);
        next = everyone.filter((id) => id !== agentId);
      } else next = current.filter((id) => id !== agentId);
      if (JSON.stringify(next) !== JSON.stringify(current)) await toolkitCall("instances.update", { id: instanceId, agentIds: next }, inv);
    }
  }
  if (input.twodbTools) await toolkitCall("twodb.access.set", { scopeType: "agent", scopeId: agentId, tools: [...input.twodbTools] }, inv);
  return agentAccess(inv, agentId);
}
