/**
 * Chrome host connector. One instance = one Dispatch runner that hosts a real, headed Chromium per TwoDB Space (the runner's
 * `browsers` capability, apps/two-runner/browsers.go). Each Space gets its own profile and Browser MCP daemon, so logins stay
 * per Space and one Space's agents can never reach another Space's browser.
 *
 *  - Saving the instance tells the runner to converge to the chosen Spaces (browser.ensure). The runner installs and starts
 *    browsers in the background; `status` shows progress.
 *  - The runner's MCP catalog becomes typed `<instance>_browser_*` tools. The Space comes from the agent's Spaces
 *    (tools.invoke `spaceIds`): the caller must be in exactly one Space this instance hosts. Toolkit's access lists are
 *    caller-supplied, so this is as strong as the console that calls Toolkit (accepted, see the CRPD risk R-1).
 *  - Calls reach the browser through Dispatch `proxy.http` to the instance's loopback API on the runner.
 *  - A Space lives on at most one runner: saving a Space already hosted by another chrome-host instance is rejected.
 */
import { ActionRequiredError, type ConnectorCommand, type ConnectorTemplate, type ConnectorHost, type ConnectorRuntime, type HealthResult } from "./types.js";
import { mcpParamsOf } from "../mcp-client.js";

export class ChromeHostError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Longest a single browser call may take (page loads, waits). Finite on purpose: 0 would hold a Dispatch request open. */
export const BROWSER_CALL_TIMEOUT_MS = 120_000;
const SPACE_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const MAX_SPACES = 32;

/** Parse the `spaces` field (a JSON array string). Throws on anything that is not a clean list of valid Space ids. */
export function parseSpaces(raw: string | undefined): string[] {
  let list: unknown;
  try {
    list = JSON.parse(raw && raw.trim() ? raw : "[]");
  } catch {
    throw new ChromeHostError("spaces must be a JSON array of Space ids", 400);
  }
  if (!Array.isArray(list)) throw new ChromeHostError("spaces must be a JSON array of Space ids", 400);
  const ids = list.map((v) => String(v).trim());
  for (const id of ids) {
    if (!SPACE_RE.test(id)) throw new ChromeHostError(`"${id}" is not a valid Space id (letters, digits, _ and -, up to 64 characters)`, 400);
  }
  const unique = [...new Set(ids)];
  if (unique.length > MAX_SPACES) throw new ChromeHostError(`at most ${MAX_SPACES} Spaces per runner`, 400);
  return unique;
}

interface RunnerInstance {
  space: string;
  os?: string;
  state: string;
  paired?: boolean;
  error?: string;
  vncPort?: number;
  noVncPort?: number;
  httpPort?: number;
  viewerPass?: string;
}

function resolve(config: Record<string, string>): { runner: string; spaces: string[] } {
  const runner = config.runner?.trim();
  if (!runner) throw new ChromeHostError("select a runner", 400);
  return { runner, spaces: parseSpaces(config.spaces) };
}

async function dispatch(host: ConnectorHost | undefined, method: string, payload: Record<string, unknown>, timeoutMs = 30_000): Promise<unknown> {
  if (!host) throw new ChromeHostError("platform not connected", 503);
  try {
    return await host.bridge("dispatch", method, payload, { timeoutMs });
  } catch (err) {
    const code = (err as { code?: string } | null)?.code;
    const message = (err as Error)?.message ?? String(err);
    if (code === "runner_offline") throw new ChromeHostError(`runner "${String(payload.runnerId ?? payload.name)}" is offline`, 409);
    if (code === "browsers_unavailable") throw new ChromeHostError(message, 424);
    throw new ChromeHostError(`dispatch ${method} failed: ${message}`, 502);
  }
}

function instancesOf(result: unknown): RunnerInstance[] {
  const list = (result as { instances?: unknown } | null)?.instances;
  return Array.isArray(list) ? (list as RunnerInstance[]) : [];
}

/** Tell the runner to converge to `spaces`. The runner answers at once and works in the background. */
async function ensure(host: ConnectorHost | undefined, runner: string, spaces: string[]): Promise<RunnerInstance[]> {
  return instancesOf(await dispatch(host, "browser.ensure", { runnerId: runner, spaces }));
}

/** Another chrome-host instance already hosting one of these Spaces (a Space lives on exactly one runner). */
async function conflictingSpaces(host: ConnectorHost | undefined, ownInstanceId: string, spaces: string[]): Promise<string[]> {
  if (!host || spaces.length === 0) return [];
  const others = await host.listInstancesWithConfig("chrome-host");
  const clash: string[] = [];
  for (const other of others) {
    if (other.id === ownInstanceId) continue;
    let theirs: string[] = [];
    try {
      theirs = parseSpaces(other.config.spaces);
    } catch {
      continue;
    }
    for (const s of spaces) if (theirs.includes(s)) clash.push(`${s} (on "${other.name}")`);
  }
  return clash;
}

/** Summarise the runner's instances as a connector status. */
export function summarise(spaces: string[], instances: RunnerInstance[]): HealthResult {
  if (spaces.length === 0) return { status: "stopped", message: "no Spaces selected" };
  const by = new Map(instances.map((i) => [i.space, i]));
  const bad = spaces.filter((s) => by.get(s)?.state === "error");
  if (bad.length) return { status: "error", message: bad.map((s) => `${s}: ${by.get(s)?.error ?? "error"}`).join("; ") };
  const unpaired = spaces.filter((s) => ["needs_pairing", "pairing_mismatch"].includes(by.get(s)?.state ?? ""));
  if (unpaired.length) return { status: "action_required", message: `pairing needed for ${unpaired.join(", ")}` };
  const starting = spaces.filter((s) => (by.get(s)?.state ?? "starting") !== "running");
  if (starting.length) return { status: "ok", message: `starting ${starting.join(", ")}` };
  return { status: "running" };
}

/** Which of this instance's Spaces a call is for. The caller must be in exactly one of them. */
export function spaceForCaller(callerSpaces: string[] | undefined, hosted: string[]): string {
  if (!callerSpaces || callerSpaces.length === 0)
    throw new ChromeHostError("this tool is Space-scoped: call it as an agent acting in a Space (no Space was given)", 400);
  const inHere = [...new Set(callerSpaces.filter((s) => hosted.includes(s)))];
  if (inHere.length === 0) throw new ChromeHostError("this runner has no browser for the caller's Space", 403);
  if (inHere.length > 1) throw new ChromeHostError(`the caller is in several Spaces hosted here (${inHere.join(", ")}); a browser call must be made from exactly one`, 400);
  return inHere[0]!;
}

interface McpToolSpec {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

async function readyInstance(host: ConnectorHost | undefined, runner: string, space: string): Promise<RunnerInstance> {
  const inst = instancesOf(await dispatch(host, "browser.status", { runnerId: runner, space })).find((i) => i.space === space);
  if (!inst) throw new ChromeHostError("the browser for this Space is not running; save the connector again to start it", 409);
  if (inst.state === "needs_pairing" || inst.state === "pairing_mismatch")
    throw new ActionRequiredError(`the browser for this Space is not paired (${inst.state})${inst.error ? `: ${inst.error}` : ""}`);
  if (inst.state !== "running") throw new ChromeHostError(`the browser for this Space is ${inst.state}${inst.error ? `: ${inst.error}` : ""}`, 409);
  if (!inst.httpPort) throw new ChromeHostError("the browser for this Space is not ready yet", 409);
  return inst;
}

async function browserApi(host: ConnectorHost | undefined, runner: string, inst: RunnerInstance, method: "GET" | "POST", path: "/mcp/tools" | "/mcp/call", body?: unknown): Promise<unknown> {
  const res = (await dispatch(
    host,
    "proxy.http",
    {
      name: runner,
      port: inst.httpPort,
      method,
      path,
      ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, bodyBase64: Buffer.from(JSON.stringify(body)).toString("base64") }),
      timeoutMs: method === "POST" ? BROWSER_CALL_TIMEOUT_MS : 30_000,
    },
    method === "POST" ? BROWSER_CALL_TIMEOUT_MS + 15_000 : 45_000,
  )) as { status?: number; bodyBase64?: string };
  let parsed: { ok?: boolean; text?: string; error?: string; state?: string; tools?: McpToolSpec[] } = {};
  try {
    parsed = JSON.parse(Buffer.from(String(res?.bodyBase64 ?? ""), "base64").toString("utf8"));
  } catch {
    throw new ChromeHostError(`the runner answered with an unreadable response (HTTP ${res?.status ?? "?"})`, 502);
  }
  if (res?.status === 409) throw new ChromeHostError(parsed.error ?? "the browser is not ready", 409);
  if (!res?.status || res.status >= 400) throw new ChromeHostError(parsed.error || "the runner browser API failed", res?.status && res.status >= 500 ? 502 : 400);
  return parsed;
}

function browserCommands(tools: McpToolSpec[]): ConnectorCommand[] {
  return tools
    .filter((tool) => /^browser_[a-z][a-z0-9_]*$/.test(tool.name))
    .map((tool) => ({ name: tool.name, description: tool.description ?? `Browser MCP ${tool.name}.`, params: mcpParamsOf(tool.inputSchema) }));
}

const CONTROL_COMMANDS: ConnectorCommand[] = [
  { name: "status", description: "State of the browsers on this runner (starting, running, needs_pairing, error).", params: {} },
  { name: "restart", description: "Restart this Space's browser.", params: { space: { type: "string", description: "Space id (only needed outside an agent, e.g. from the webapp)" } } },
];

export const chromeHostTemplate: ConnectorTemplate = {
  id: "chrome-host",
  name: "Chrome host",
  description:
    "Hosts a real Chromium per Space on a Dispatch runner (Linux or macOS), driven through Browser MCP. Each Space has its own persistent profile, so agents browse signed in; a Space's agents can only reach their own browser.",
  icon: "globe",
  fields: [
    {
      key: "runner",
      label: "Runner",
      type: "select",
      required: true,
      help: "The Dispatch runner that hosts the browsers. It must be started with --browsers.",
      emptyHelp: "No runner is online. Enroll one in Dispatch first.",
    },
    {
      key: "spaces",
      label: "Spaces",
      type: "multiselect",
      source: "spaces",
      required: true,
      help: "One browser is created per selected Space. A Space can be hosted by only one runner.",
    },
  ],
  commands: CONTROL_COMMANDS,
  broadcasts: [],

  async fieldOptions(key, host) {
    if (key !== "runner") return [];
    const rows = (await host.bridge("dispatch", "runners.list", {})) as Array<{ name: string; status: string; meta?: { capabilities?: string[] } }>;
    if (!Array.isArray(rows)) throw new Error("dispatch runners.list returned no list");
    return rows
      .filter((r) => r.status === "online")
      .map((r) => ({
        value: r.name,
        label: Array.isArray(r.meta?.capabilities) && r.meta!.capabilities!.includes("browsers") ? r.name : `${r.name} (no --browsers)`,
      }));
  },

  async healthCheck(config, host): Promise<HealthResult> {
    const { runner, spaces } = resolve(config);
    if (!host) return { status: "ok" };
    const clash = await conflictingSpaces(host, host.instanceId, spaces);
    if (clash.length) throw new ChromeHostError(`a Space can be hosted by only one runner; already hosted: ${clash.join(", ")}`, 409);
    host?.invalidateCommands?.();
    const instances = await ensure(host, runner, spaces);
    const result = summarise(spaces, instances);
    if (result.status === "action_required") throw new ActionRequiredError(result.message ?? "pairing needed");
    return result;
  },

  async resolveCommands(config, host) {
    const { runner, spaces } = resolve(config);
    if (spaces.length === 0) return CONTROL_COMMANDS;
    const space = spaces.find((candidate) => host.spaceIds?.includes(candidate)) ?? spaces[0]!;
    try {
      const inst = await readyInstance(host, runner, space);
      const result = (await browserApi(host, runner, inst, "GET", "/mcp/tools")) as { tools?: McpToolSpec[] };
      return [...CONTROL_COMMANDS, ...browserCommands(result.tools ?? [])];
    } catch (error) {
      // While a fresh browser is starting, do not erase the last discovered
      // tool list. The host's command cache retains it; a new instance starts
      // with status/restart and acquires MCP tools once the browser is ready.
      if (error instanceof ChromeHostError && error.status === 409) return host.cachedCommands?.() ?? CONTROL_COMMANDS;
      throw error;
    }
  },

  async onDelete(config, host) {
    const { runner } = resolve(config);
    // Converge to nothing: stops every browser this instance started. Profiles are kept (wipe is a separate, explicit action).
    await ensure(host, runner, []);
  },

  async execute(command, params, rt: ConnectorRuntime) {
    const { runner, spaces } = resolve(rt.config);
    const host = rt.host;

    if (command === "status") {
      // Read-only: ensure() would re-assert the desired set, which a status check must not do.
      const instances = instancesOf(await dispatch(host, "browser.list", { runnerId: runner })).filter((i) => spaces.includes(i.space));
      const summary = summarise(spaces, instances);
      await rt.setStatus(summary.status ?? "ok", summary.message ?? null);
      // The webapp (no caller) gets everything it needs to open the viewer. An agent sees only its own Space and no viewer
      // credentials: the VNC password lets a person drive that Space's browser.
      if (rt.caller) {
        const mine = rt.caller.spaceIds.filter((s) => spaces.includes(s));
        return { runner, instances: instances.filter((i) => mine.includes(i.space)).map((i) => publicView(i)) };
      }
      return { runner, instances: instances.map((i) => publicView(i, runner)) };
    }

    // The webapp has no caller Space: it names the Space itself (an operator acting on the connector they configured).
    const requested = String(params.space ?? "").trim();
    const space = rt.caller ? spaceForCaller(rt.caller.spaceIds, spaces) : spaces.includes(requested) ? requested : spaceForCaller(undefined, spaces);

    if (command === "restart") {
      host?.invalidateCommands?.();
      await dispatch(host, "browser.stop", { runnerId: runner, space });
      return { runner, instances: instancesOf(await ensure(host, runner, spaces)).map((i) => publicView(i)) };
    }

    if (command.startsWith("browser_")) {
      const inst = await readyInstance(host, runner, space);
      const result = (await browserApi(host, runner, inst, "POST", "/mcp/call", { name: command, arguments: params })) as { ok?: boolean; text?: string; error?: string };
      if (!result.ok) throw new ChromeHostError(result.error || "the browser call failed", 400);
      return { text: String(result.text ?? "") };
    }

    throw new ChromeHostError(`unknown chrome-host command "${command}"`, 404);
  },
};

/** What leaves Toolkit about an instance: no ports (they are runner-internal). */
function publicView(i: RunnerInstance, viewerRunner?: string) {
  const linux = i.os === "linux";
  return {
    space: i.space,
    os: i.os,
    state: i.state,
    paired: Boolean(i.paired),
    error: i.error ?? null,
    viewer: linux ? "novnc" : "screen-sharing",
    // Linux: the Dispatch proxy-ws target for noVNC. Only given to the webapp, see `status`.
    ...(viewerRunner && linux && i.noVncPort && i.viewerPass ? { novnc: { runner: viewerRunner, port: i.noVncPort, password: i.viewerPass } } : {}),
  };
}

