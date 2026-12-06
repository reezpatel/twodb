/**
 * Browserless connector (generic headless-Chromium host). One instance = one Browserless container managed on one
 * Dispatch runner. Toolkit never talks to the container directly (runners only dial out to Dispatch): every docker /
 * curl call runs ON the runner through Dispatch `/exec`, and the container only listens on 127.0.0.1 there.
 *
 *  - Saving the instance starts the container (idempotent `docker run`, recreated when the config changes) and marks the
 *    instance `running`. Browser state (cookies, logins) lives in ${XDG_CONFIG_HOME:-$HOME/.config}/twodb/browserless/<key>
 *    on the runner host, one Chrome profile per `profile` name, so it survives container recreation.
 *  - `run_script` runs a Puppeteer function inside a persistent profile (POST /function). Site connectors (Reddit, …)
 *    call it through host.invokeInstance. Chrome locks a profile directory, so calls are serialised per profile.
 *  - `login_info` explains how to log in by hand through the Browserless debugger (the only way past captchas / 2FA).
 */
import { createHash, randomBytes } from "node:crypto";
import type { ConnectorTemplate, ConnectorHost, ConnectorRuntime, HealthResult } from "./types.js";

const DEFAULT_IMAGE = "ghcr.io/browserless/chromium";
const DEFAULT_PORT = "3300";
const DEFAULT_CONCURRENT = "3";
/** Browserless kills a session after this long; long enough to log in by hand in the debugger. */
const SESSION_TIMEOUT_MS = 15 * 60_000;
const DEFAULT_SCRIPT_TIMEOUT_MS = 60_000;

export class BrowserlessError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export interface RunnerExecResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

/** Run a shell command on a Dispatch runner. Secrets travel in `env`, never in the command text. */
export async function runnerExec(
  host: ConnectorHost | undefined,
  runner: string,
  command: string,
  env: Record<string, string> = {},
  timeoutMs = 60_000,
): Promise<RunnerExecResult> {
  if (!host) throw new BrowserlessError("platform not connected", 503);
  try {
    const res = (await host.bridge(
      "dispatch",
      "exec.run",
      { runnerId: runner, command, env, timeoutMs: Math.min(timeoutMs, 25_000) },
      { timeoutMs: timeoutMs + 15_000 },
    )) as { exitCode?: unknown; stdout?: unknown; stderr?: unknown };
    return { exitCode: Number(res?.exitCode ?? -1), stdout: String(res?.stdout ?? ""), stderr: String(res?.stderr ?? "") };
  } catch (err) {
    const code = (err as { code?: string } | null)?.code;
    if (code === "runner_offline") throw new BrowserlessError(`runner "${runner}" is offline`, 409);
    if (err instanceof BrowserlessError) throw err;
    throw new BrowserlessError(`dispatch exec failed: ${(err as Error)?.message ?? String(err)}`, 502);
  }
}

// ------------------------------------------------------------------ config ---

interface Resolved {
  runner: string;
  key: string;
  token: string;
  port: string;
  concurrent: string;
  image: string;
  container: string;
  cfgHash: string;
}

function resolve(config: Record<string, string>): Resolved {
  const runner = config.runner?.trim();
  if (!runner) throw new BrowserlessError("select a runner", 400);
  const key = config.instanceKey?.trim();
  const token = config.token?.trim();
  if (!key || !token) throw new BrowserlessError("instance is not initialised — save it once to generate its key and token", 400);
  if (!/^[a-z0-9-]{3,32}$/.test(key)) throw new BrowserlessError("instance key must be 3–32 chars of a-z, 0-9, -", 400);
  const port = config.port?.trim() || DEFAULT_PORT;
  if (!/^\d+$/.test(port) || Number(port) < 1024 || Number(port) > 65535) throw new BrowserlessError("port must be 1024–65535", 400);
  const concurrent = config.concurrent?.trim() || DEFAULT_CONCURRENT;
  if (!/^\d+$/.test(concurrent) || Number(concurrent) < 1 || Number(concurrent) > 20) throw new BrowserlessError("concurrent must be 1–20", 400);
  const image = config.image?.trim() || DEFAULT_IMAGE;
  if (!/^[a-zA-Z0-9][\w./:@-]*$/.test(image)) throw new BrowserlessError("invalid image name", 400);
  const cfgHash = createHash("sha1").update([image, port, concurrent, SESSION_TIMEOUT_MS].join("|")).digest("hex").slice(0, 12);
  return { runner, key, token, port, concurrent, image, container: `twodb-browserless-${key}`, cfgHash };
}

function profileName(value: unknown): string {
  const name = String(value ?? "").trim() || "default";
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,39}$/.test(name)) throw new BrowserlessError("profile must be 1–40 chars of letters, digits, _ or -", 400);
  return name;
}

// ------------------------------------------------------------ shell scripts ---

const PROFILE_ROOT = "${XDG_CONFIG_HOME:-$HOME/.config}/twodb/browserless";

/** Idempotent: make the container exist (with the right config) and be ready to answer. Prints OK or `ERR <reason>`. */
const ENSURE_SCRIPT = `
N="$BL_NAME"; D="${PROFILE_ROOT}/$BL_KEY"
command -v docker >/dev/null 2>&1 || { echo "ERR docker is not installed on this runner (or not on its PATH: $PATH)"; exit 3; }
docker info >/dev/null 2>&1 || { echo "ERR cannot reach the docker daemon as $(id -un): is dockerd running and is this user in the docker group? ($(docker info 2>&1 | tail -n 1 | cut -c1-160))"; exit 3; }
st=$(docker inspect -f '{{.State.Status}}|{{index .Config.Labels "twodb.cfg"}}' "$N" 2>/dev/null || echo "missing|")
state=\${st%%|*}; cfg=\${st#*|}
if [ "$state" != missing ] && [ "$cfg" != "$BL_CFG" ]; then docker rm -f "$N" >/dev/null 2>&1; state=missing; fi
if [ "$state" = missing ]; then
  mkdir -p "$D" && chmod 700 "$D" || { echo "ERR cannot create $D"; exit 4; }
  docker run -d --name "$N" --restart unless-stopped --label "twodb.cfg=$BL_CFG" --user "$(id -u):$(id -g)" \\
    -p "127.0.0.1:$BL_PORT:3000" -v "$D:/profile" -e TOKEN -e CONCURRENT -e TIMEOUT "$BL_IMAGE" >/dev/null 2>/tmp/$N.err \\
    || { echo "ERR docker run failed: $(tail -c 300 /tmp/$N.err | tr '\\n' ' ')"; exit 4; }
elif [ "$state" != running ]; then
  docker start "$N" >/dev/null 2>&1 || { echo "ERR docker start failed"; exit 4; }
fi
for i in $(seq 1 45); do
  curl -fs -o /dev/null "http://127.0.0.1:$BL_PORT/json/version?token=$TOKEN" && { echo OK; exit 0; }
  sleep 1
done
echo "ERR container started but Browserless did not answer on 127.0.0.1:$BL_PORT within 45s"; exit 5
`;

const baseEnv = (r: Resolved): Record<string, string> => ({
  BL_NAME: r.container,
  BL_KEY: r.key,
  BL_CFG: r.cfgHash,
  BL_PORT: r.port,
  BL_IMAGE: r.image,
  TOKEN: r.token,
  CONCURRENT: r.concurrent,
  TIMEOUT: String(SESSION_TIMEOUT_MS),
});

const lastLine = (s: string) => s.trim().split("\n").filter(Boolean).pop() ?? "";

async function ensureRunning(host: ConnectorHost | undefined, r: Resolved): Promise<void> {
  const out = await runnerExec(host, r.runner, ENSURE_SCRIPT, baseEnv(r), 10 * 60_000); // first run pulls the image
  const line = lastLine(out.stdout);
  if (out.exitCode !== 0 || !line.startsWith("OK")) {
    throw new BrowserlessError(
      line.startsWith("ERR ") ? line.slice(4) : `could not start Browserless (exit ${out.exitCode}): ${(out.stderr || out.stdout).slice(-300)}`,
      502,
    );
  }
}

async function containerState(host: ConnectorHost | undefined, r: Resolved): Promise<string> {
  const out = await runnerExec(host, r.runner, `docker inspect -f '{{.State.Status}}' "$BL_NAME" 2>/dev/null || echo missing`, { BL_NAME: r.container });
  return lastLine(out.stdout) || "missing";
}

// ---------------------------------------------------- per-profile serialising ---

const chains = new Map<string, Promise<unknown>>();
/** Chrome refuses two processes on one profile dir, so queue calls per (container, profile). */
function serialise<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = chains.get(key) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  chains.set(key, next);
  void next
    .finally(() => {
      if (chains.get(key) === next) chains.delete(key);
    })
    .catch(() => {});
  return next;
}

// -------------------------------------------------------------- run_script ---

export interface ScriptResult {
  status: number;
  body: unknown;
}

/**
 * POST /function on the runner's Browserless. `code` is an ESM module: `export default async ({ page, context }) => ({ data, type })`.
 * Returns the decoded JSON body; throws BrowserlessError when the script itself failed.
 */
async function runScript(host: ConnectorHost | undefined, r: Resolved, params: Record<string, unknown>): Promise<unknown> {
  const code = String(params.code ?? "");
  if (!code.trim()) throw new BrowserlessError("code is required", 400);
  const profile = profileName(params.profile);
  const timeoutMs = Math.min(Math.max(Number(params.timeoutMs) || DEFAULT_SCRIPT_TIMEOUT_MS, 1_000), SESSION_TIMEOUT_MS);
  let context: unknown = params.context ?? {};
  if (typeof context === "string") {
    try {
      context = context.trim() ? JSON.parse(context) : {};
    } catch {
      throw new BrowserlessError("context must be valid JSON", 400);
    }
  }

  // Reddit & co. flag plain headless Chrome; a stealth, non-headless launch with a real window size passes.
  const launch = {
    stealth: true,
    headless: false,
    args: [`--user-data-dir=/profile/${profile}`, "--window-size=1280,900"],
    ...(typeof params.launch === "object" && params.launch ? (params.launch as object) : {}),
  };
  const body = JSON.stringify({ code, context });

  return serialise(`${r.runner}/${r.container}/${profile}`, async () => {
    await ensureRunning(host, r);
    const cmd = `printf %s "$BL_BODY" | curl -sS -m ${Math.ceil(timeoutMs / 1000) + 10} -X POST -H 'content-type: application/json' --data-binary @- -w '\\n%{http_code}' "http://127.0.0.1:$BL_PORT/function?token=$TOKEN&timeout=${timeoutMs}&launch=$BL_LAUNCH"`;
    const out = await runnerExec(
      host,
      r.runner,
      cmd,
      {
        BL_BODY: body,
        BL_PORT: r.port,
        TOKEN: r.token,
        BL_LAUNCH: encodeURIComponent(JSON.stringify(launch)),
      },
      timeoutMs + 15_000,
    );
    const text = out.stdout;
    const nl = text.lastIndexOf("\n");
    const http = Number(text.slice(nl + 1).trim());
    const payload = text.slice(0, nl);
    if (out.exitCode !== 0 || !http) throw new BrowserlessError(`Browserless request failed: ${(out.stderr || text).slice(-300)}`, 502);
    let parsed: unknown = payload;
    try {
      parsed = payload ? JSON.parse(payload) : null;
    } catch {
      /* non-JSON (e.g. plain error text) */
    }
    if (http === 401 || http === 403) throw new BrowserlessError("Browserless rejected the token", 502);
    if (http === 429) throw new BrowserlessError("Browserless is at capacity, try again shortly", 429);
    if (http >= 400) {
      const msg = typeof parsed === "object" && parsed && "error" in parsed ? String((parsed as { error: unknown }).error) : String(payload).slice(0, 300);
      throw new BrowserlessError(`script failed: ${msg}`, 502);
    }
    return parsed;
  });
}

/** Used by site connectors that want to call a Browserless instance with typed errors preserved. */
export const browserlessScriptParams = (code: string, profile: string, context: unknown, timeoutMs?: number) => ({
  code,
  profile,
  context: JSON.stringify(context ?? {}),
  ...(timeoutMs ? { timeoutMs } : {}),
});

// ------------------------------------------------------- detached sessions ---

const SESSION_DIR = "/tmp/twodb-browserless";

/**
 * Start a script on the runner WITHOUT waiting for it (e.g. a login session that lives for minutes). It is queued
 * behind other calls on the same profile like run_script, then runs under nohup; its result lands in a file on the
 * runner. Returns as soon as the session is up. `sessionId` identifies it for status/cancel.
 */
async function startDetached(
  host: ConnectorHost | undefined,
  r: Resolved,
  params: { code: string; profile: string; context: unknown; ttlMs: number },
): Promise<{ sessionId: string }> {
  const sessionId = randomBytes(6).toString("hex");
  const launch = { stealth: true, headless: false, args: [`--user-data-dir=/profile/${params.profile}`, "--window-size=1280,900"] };
  const body = JSON.stringify({ code: params.code, context: params.context });
  await serialise(`${r.runner}/${r.container}/${params.profile}`, async () => {
    await ensureRunning(host, r);
    // One session per profile: Chrome locks the directory, so refuse instead of queueing behind a login.
    const script = `
mkdir -p "$BL_DIR" && chmod 700 "$BL_DIR"
for f in "$BL_DIR"/*.pid; do [ -e "$f" ] || continue; if kill -0 "$(cat "$f")" 2>/dev/null && grep -q "^$BL_PROFILE$" "\${f%.pid}.profile" 2>/dev/null; then echo "BUSY $(basename "\${f%.pid}")"; exit 0; fi; done
printf %s "$BL_PROFILE" > "$BL_DIR/$BL_SID.profile"
printf %s "$BL_BODY" > "$BL_DIR/$BL_SID.body"
nohup sh -c 'curl -sS -m "$BL_TTL" -X POST -H "content-type: application/json" --data-binary @"$BL_DIR/$BL_SID.body" -w "\n%{http_code}" "http://127.0.0.1:$BL_PORT/function?token=$TOKEN&timeout=$((BL_TTL*1000))&launch=$BL_LAUNCH" > "$BL_DIR/$BL_SID.out" 2>&1; rm -f "$BL_DIR/$BL_SID.pid" "$BL_DIR/$BL_SID.body"' >/dev/null 2>&1 &
echo $! > "$BL_DIR/$BL_SID.pid"
echo STARTED
`;
    const out = await runnerExec(host, r.runner, script, {
      BL_DIR: SESSION_DIR,
      BL_SID: sessionId,
      BL_PROFILE: params.profile,
      BL_BODY: body,
      BL_PORT: r.port,
      TOKEN: r.token,
      BL_TTL: String(Math.ceil(params.ttlMs / 1000)),
      BL_LAUNCH: encodeURIComponent(JSON.stringify(launch)),
    });
    const line = lastLine(out.stdout);
    if (line.startsWith("BUSY"))
      throw new BrowserlessError(`a session is already running on profile "${params.profile}" (${line.slice(5)}) — finish or cancel it first`, 409);
    if (line !== "STARTED") throw new BrowserlessError(`could not start the session: ${(out.stderr || out.stdout).slice(-300)}`, 502);
  });
  return { sessionId };
}

interface SessionInfo {
  running: boolean;
  result: unknown | null;
  pages: Array<{ title: string; url: string }>;
}

/** State of a detached session: still running, or its decoded result once finished. */
async function sessionInfo(host: ConnectorHost | undefined, r: Resolved, sessionId: string): Promise<SessionInfo> {
  if (!/^[0-9a-f]{12}$/.test(sessionId)) throw new BrowserlessError("invalid session id", 400);
  const out = await runnerExec(
    host,
    r.runner,
    `
if [ -e "$BL_DIR/$BL_SID.pid" ] && kill -0 "$(cat "$BL_DIR/$BL_SID.pid")" 2>/dev/null; then echo RUNNING; curl -fs -m 5 "http://127.0.0.1:$BL_PORT/json/list?token=$TOKEN"; else
  if [ -e "$BL_DIR/$BL_SID.out" ]; then echo DONE; cat "$BL_DIR/$BL_SID.out"; else echo UNKNOWN; fi; fi`,
    { BL_DIR: SESSION_DIR, BL_SID: sessionId, BL_PORT: r.port, TOKEN: r.token },
  );
  const text = out.stdout;
  const nl = text.indexOf("\n");
  const head = text.slice(0, nl < 0 ? undefined : nl).trim();
  const rest = nl < 0 ? "" : text.slice(nl + 1);
  if (head === "RUNNING") {
    let pages: SessionInfo["pages"] = [];
    try {
      pages = (JSON.parse(rest) as Array<{ type?: string; title?: string; url?: string }>)
        .filter((p) => p.type === "page")
        .map((p) => ({ title: p.title ?? "", url: p.url ?? "" }));
    } catch {
      /* list not ready */
    }
    return { running: true, result: null, pages };
  }
  if (head === "UNKNOWN") throw new BrowserlessError(`no such session ${sessionId} (already cleaned up or never started)`, 404);
  const cut = rest.lastIndexOf("\n");
  const payload = rest.slice(0, cut < 0 ? undefined : cut);
  let parsed: unknown = payload;
  try {
    parsed = payload ? JSON.parse(payload) : null;
  } catch {
    /* plain text */
  }
  return { running: false, result: parsed, pages: [] };
}

/** End a detached session: kill its browser through Browserless, then the curl wrapper. Idempotent. */
async function cancelDetached(host: ConnectorHost | undefined, r: Resolved, profile: string): Promise<void> {
  // /sessions is pretty-printed JSON. Flatten it, split it into one line per session and take the id of every "browser"
  // session that uses this profile (plain sed/grep: runners are not guaranteed to have python or jq).
  const script = [
    `ids=$(curl -fs -m 10 "http://127.0.0.1:$BL_PORT/sessions?token=$TOKEN" | tr -d '\\n' | sed 's/}, *{ *"id"/}\\n{"id"/g' | grep '"type": *"browser"' | grep "\\"userDataDir\\": *\\"/profile/$BL_PROFILE\\"" | sed -n 's/^[^{]*{ *"id": *"\\([^"]*\\)".*/\\1/p')`,
    `for id in $ids; do curl -fs -m 10 -o /dev/null "http://127.0.0.1:$BL_PORT/kill/$id?token=$TOKEN"; done`,
    `for f in "$BL_DIR"/*.profile; do [ -e "$f" ] || continue; if [ "$(cat "$f")" = "$BL_PROFILE" ]; then b="\${f%.profile}"; [ -e "$b.pid" ] && kill "$(cat "$b.pid")" 2>/dev/null; rm -f "$b.pid" "$b.body"; fi; done`,
    // Killing Chrome leaves Singleton{Lock,Cookie,Socket} behind and the next launch then refuses to start. They are
    // only stale when no Chrome of this container still uses the profile (CONCURRENT>1 may have other profiles running).
    `sleep 1`,
    `if ! docker exec "$BL_NAME" sh -c 'ps -eo args | grep "[u]ser-data-dir=/profile/'"$BL_PROFILE"'"' >/dev/null 2>&1; then P="${PROFILE_ROOT}/$BL_KEY/$BL_PROFILE"; rm -f "$P/Singleton"Lock "$P/Singleton"Cookie "$P/Singleton"Socket; fi`,
    `echo CANCELLED`,
  ].join("\n");
  await runnerExec(host, r.runner, script, {
    BL_DIR: SESSION_DIR,
    BL_PORT: r.port,
    TOKEN: r.token,
    BL_PROFILE: profile,
    BL_NAME: r.container,
    BL_KEY: r.key,
  });
}

// ---------------------------------------------------------------- template ---

export const browserlessTemplate: ConnectorTemplate = {
  id: "browserless",
  name: "Browserless",
  description:
    "Headless Chromium (Browserless) in Docker on a Dispatch runner, with persistent browser profiles. Other connectors (Reddit, …) run scripts in it; you log in once by hand through its debugger.",
  icon: "globe",
  fields: [
    {
      key: "runner",
      label: "Runner",
      type: "select",
      required: true,
      help: "The Dispatch runner that hosts the Docker container. It needs Docker, and the runner user must be allowed to use it.",
      emptyHelp: "No runner is online. Enroll one in Dispatch first.",
    },
    {
      key: "port",
      label: "Port on the runner",
      optional: true,
      placeholder: DEFAULT_PORT,
      help: "Bound to 127.0.0.1 on the runner only. Change it when several Browserless instances share a runner.",
    },
    {
      key: "concurrent",
      label: "Concurrent sessions",
      optional: true,
      placeholder: DEFAULT_CONCURRENT,
      help: "Browser sessions at once. One profile still runs one call at a time. An open debugger session also counts.",
    },
    { key: "image", label: "Docker image", optional: true, placeholder: DEFAULT_IMAGE },
    {
      key: "token",
      label: "Access token",
      secret: true,
      optional: true,
      placeholder: "Generated automatically",
      help: "Protects the Browserless API on the runner. Leave empty to generate one.",
    },
    {
      key: "instanceKey",
      label: "Container key",
      optional: true,
      placeholder: "Generated automatically",
      help: "Names the container (twodb-browserless-<key>) and its profile folder under ~/.config/twodb/browserless/. Do not change it later unless you want a fresh browser.",
    },
  ],
  commands: [
    {
      name: "start",
      description: "Start (or recreate after a config change) the Browserless container on the runner and mark the instance running.",
      params: {},
    },
    { name: "stop", description: "Stop the container. Browser profiles and logins are kept on the runner.", params: {} },
    { name: "restart", description: "Restart the container.", params: {} },
    { name: "status", description: "Container state on the runner plus Browserless version.", params: {} },
    { name: "logs", description: "Tail the container logs.", params: { lines: { type: "number", description: "Lines to return (default 100, max 1000)." } } },
    {
      name: "login_info",
      description:
        "How to log in to a site by hand in a persistent profile via the Browserless debugger. Site connectors (Reddit) have a start_login command that does this for you; this is the manual way.",
      params: { profile: { type: "string", description: 'Profile name (default "default"). Site connectors document the profile they use.' } },
    },
    {
      name: "start_session",
      description:
        "Start a long-lived script (e.g. a login session) in a persistent profile WITHOUT waiting for it. Returns a sessionId, the debugger URL and the SSH tunnel command so you can watch and control the page. Site connectors build their login flow on this.",
      params: {
        code: { type: "string", description: "The module source (same format as run_script).", required: true },
        profile: { type: "string", description: 'Chrome profile name (default "default").' },
        context: { type: "string", description: "JSON object passed to the function as `context`." },
        ttlMinutes: { type: "number", description: "Hard limit for the session, 1–15 (default 15)." },
      },
    },
    {
      name: "session_status",
      description: "Whether a started session is still running (with its open pages) or finished (with its result).",
      params: { sessionId: { type: "string", description: "From start_session.", required: true } },
    },
    {
      name: "cancel_session",
      description: "End the running session on a profile and release its lock. Safe to call when nothing is running.",
      params: { profile: { type: "string", description: 'Profile name (default "default").' } },
    },
    {
      name: "run_script",
      description:
        'Run a Puppeteer function inside a persistent Chrome profile and return its result. code is an ES module: export default async ({ page, context }) => ({ data, type: "application/json" }).',
      params: {
        code: { type: "string", description: "The module source.", required: true },
        profile: { type: "string", description: 'Chrome profile name; cookies persist per profile (default "default").' },
        context: { type: "string", description: "JSON object passed to the function as `context`." },
        timeoutMs: { type: "number", description: "Script time limit in ms (default 60000, max 900000)." },
      },
    },
  ],
  broadcasts: [],

  async prepareConfig(config, host) {
    const next = { ...config };
    if (!next.instanceKey?.trim()) next.instanceKey = randomBytes(4).toString("hex");
    // The API token lives in the host secret store (per instance key), never in the database.
    if (!next.token?.trim() && host) next.token = await host.ensureSecret(`browserless.${next.instanceKey}.token`, 16);
    if (!next.token?.trim()) next.token = randomBytes(16).toString("hex"); // no host (unit tests): local throwaway
    if (!next.port?.trim()) next.port = DEFAULT_PORT;
    if (!next.concurrent?.trim()) next.concurrent = DEFAULT_CONCURRENT;
    return next;
  },

  async fieldOptions(key, host) {
    if (key !== "runner") return [];
    const rows = (await host.bridge("dispatch", "runners.list", {})) as Array<{ name: string; status: string }>;
    if (!Array.isArray(rows)) throw new Error("dispatch runners.list returned no list");
    return rows.filter((r) => r.status === "online").map((r) => ({ value: r.name, label: r.name }));
  },

  /** Saving (or re-checking) makes sure the container is up, then reports `running`. */
  async healthCheck(config, host): Promise<HealthResult> {
    const r = resolve(config);
    if (!host) return { status: "ok" }; // unit tests / no control plane: only validate the config
    await ensureRunning(host, r);
    return { status: "running" };
  },

  async execute(command, params, rt: ConnectorRuntime) {
    const r = resolve(rt.config);
    const host = rt.host;

    if (command === "start" || command === "restart") {
      if (command === "restart") await runnerExec(host, r.runner, `docker restart "$BL_NAME" >/dev/null 2>&1 || true`, { BL_NAME: r.container });
      await ensureRunning(host, r);
      await rt.setStatus("running", null);
      return { state: "running", container: r.container, runner: r.runner };
    }

    if (command === "stop") {
      const out = await runnerExec(
        host,
        r.runner,
        `docker stop "$BL_NAME" >/dev/null 2>&1; docker inspect -f '{{.State.Status}}' "$BL_NAME" 2>/dev/null || echo missing`,
        { BL_NAME: r.container },
      );
      const state = lastLine(out.stdout);
      await rt.setStatus("stopped", null);
      return { state, container: r.container, runner: r.runner };
    }

    if (command === "status") {
      const state = await containerState(host, r);
      let version: unknown = null;
      if (state === "running") {
        const out = await runnerExec(host, r.runner, `curl -fs -m 10 "http://127.0.0.1:$BL_PORT/json/version?token=$TOKEN"`, {
          BL_PORT: r.port,
          TOKEN: r.token,
        });
        try {
          version = (JSON.parse(out.stdout) as { Browser?: string }).Browser ?? null;
        } catch {
          /* not ready */
        }
      }
      await rt.setStatus(state === "running" ? "running" : "stopped", state === "running" ? null : `container is ${state}`);
      return { state, version, container: r.container, runner: r.runner, port: Number(r.port), profileRoot: `~/.config/twodb/browserless/${r.key}` };
    }

    if (command === "logs") {
      const lines = Math.min(Math.max(Math.floor(Number(params.lines) || 100), 1), 1000);
      const out = await runnerExec(host, r.runner, `docker logs --tail ${lines} "$BL_NAME" 2>&1 | sed 's/\\x1b\\[[0-9;]*m//g'`, { BL_NAME: r.container });
      return { logs: out.stdout };
    }

    if (command === "login_info") {
      const profile = profileName(params.profile);
      const launch = { args: [`--user-data-dir=/profile/${profile}`, "--window-size=1280,900"], headless: false, stealth: true };
      const sshHost = r.runner;
      return {
        profile,
        steps: [
          `1. From your computer open an SSH tunnel to the runner host "${sshHost}": ssh -N -L ${r.port}:127.0.0.1:${r.port} <user>@<${sshHost} address>`,
          `2. Open http://localhost:${r.port}/debugger/?token=${r.token} in your browser.`,
          `3. In the debugger set the launch options to ${JSON.stringify(launch)} and run a script that opens the site's login page, e.g. export default async ({ page }) => { await page.goto("https://www.reddit.com/login"); await new Promise(r => setTimeout(r, 600000)); };`,
          '4. Use the live view to sign in, including 2FA and any "prove you are human" check. Do not browse other pages of the site in that profile first.',
          "5. Close the debugger session when you are done (it holds a session slot and the profile lock). Cookies stay in the profile.",
          '6. Back in Toolkit, use "Check health" on the connector that uses this browser; it leaves "action required" once it sees you logged in.',
        ],
        launch,
        debuggerUrl: `http://localhost:${r.port}/debugger/?token=${r.token}`,
        sessionTimeoutMinutes: SESSION_TIMEOUT_MS / 60_000,
      };
    }

    if (command === "start_session") {
      const profile = profileName(params.profile);
      const code = String(params.code ?? "");
      if (!code.trim()) throw new BrowserlessError("code is required", 400);
      let context: unknown = params.context ?? {};
      if (typeof context === "string") {
        try {
          context = context.trim() ? JSON.parse(context) : {};
        } catch {
          throw new BrowserlessError("context must be valid JSON", 400);
        }
      }
      const ttlMinutes = Math.min(Math.max(Math.floor(Number(params.ttlMinutes) || 15), 1), 15);
      const { sessionId } = await startDetached(host, r, { code, profile, context, ttlMs: ttlMinutes * 60_000 });
      return {
        sessionId,
        profile,
        expiresInMinutes: ttlMinutes,
        tunnel: `ssh -N -L ${r.port}:127.0.0.1:${r.port} <user>@<${r.runner} address>`,
        debuggerUrl: `http://localhost:${r.port}/debugger/?token=${r.token}`,
        inspectorHint: `http://localhost:${r.port}/devtools/inspector.html?token=${r.token} lists the open pages of the session; or use chrome://inspect → Configure → localhost:${r.port}.`,
      };
    }

    if (command === "session_status") return sessionInfo(host, r, String(params.sessionId ?? "").trim());

    if (command === "cancel_session") {
      await cancelDetached(host, r, profileName(params.profile));
      return { cancelled: true };
    }

    if (command === "run_script") {
      const result = await runScript(host, r, params);
      return { result };
    }

    throw new BrowserlessError(`unknown Browserless command "${command}"`, 404);
  },
};
