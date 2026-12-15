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
  return { instances: out, agents: agents ?? [], tools: tools ?? [], errors };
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
