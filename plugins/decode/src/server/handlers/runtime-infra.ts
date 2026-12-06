import { Effect } from "effect";
import { fail, invalid, tp, rh, requireSession, shellQuote } from "./runtime-util.js";
import { type DispatchClient } from "../clients/dispatch.js";
import type { Handler } from "./util.js";

const EDITOR_PORT = 8443;
// The editor lives on the RUNNER — resolve the target user's home there at exec time ($HOME, else passwd, else /tmp).
const EDITOR_HOME = 'HOME_DIR="$(getent passwd "$(id -un)" 2>/dev/null | cut -d: -f6)"; HOME_DIR="${HOME_DIR:-${HOME:-/tmp}}"';
const EDITOR_BASE = '"$HOME_DIR/.local/share/twodb-editor"';
const EDITOR_BIN_RESOLVE = `${EDITOR_HOME}; ls "$HOME_DIR"/.local/share/twodb-editor/code-server/lib/code-server-*/bin/code-server 2>/dev/null | head -1`;
/** Last install error per session (in-memory; a restart clears it, the next failure repopulates it). */
const editorInstallErrors = new Map<string, string>();

async function editorStatus(dispatch: DispatchClient, session: { id: string; runner: string }): Promise<{ state: string; port?: number; error?: string }> {
  const which = await dispatch.exec(session.runner, `BIN=$(${EDITOR_BIN_RESOLVE}); [ -n "$BIN" ] && [ -x "$BIN" ] && echo yes`, "/", 10_000).catch(() => null);
  if (!which?.stdout?.trim().includes("yes")) {
    const err = editorInstallErrors.get(session.id);
    return err ? { state: "error", error: err } : { state: "not_installed" };
  }
  // code-server / returns 302 → any non-000 response means it is up. Never pair `-w %{http_code}` with `|| echo 000`.
  const listening = await dispatch
    .exec(session.runner, `curl -s -o /dev/null -w '%{http_code}' --max-time 5 http://127.0.0.1:${EDITOR_PORT}/ 2>/dev/null; echo`, "/", 10_000)
    .catch(() => null);
  const code = listening?.stdout?.trim();
  if (code && code !== "000" && !code.startsWith("5")) return { state: "ready", port: EDITOR_PORT };
  return { state: "idle", port: EDITOR_PORT };
}

export const runtimeInfraHandlers: Record<string, Handler> = {
  // ---- code editor (code-server on the session's runner). The UI reaches it through dispatch's proxy-http/proxy-ws (README-B) ----
  "sessions.editor.status.list": rh((ctx) =>
    Effect.gen(function* () {
      const session = yield* requireSession(ctx);
      return { ...(yield* tp(() => editorStatus(ctx.c.dispatch, session))), runner: session.runner, directory: session.directory };
    }),
  ),

  "sessions.editor.install.create": rh((ctx) =>
    Effect.gen(function* () {
      const session = yield* requireSession(ctx);
      editorInstallErrors.delete(session.id);
      // Install atomically: build under a tmp dir and swap it in once complete — an interrupted download must never look "installed".
      const script = [
        "set -e",
        EDITOR_HOME,
        `BASE=${EDITOR_BASE}`,
        'mkdir -p "$BASE"',
        'TMP="$BASE/.install-tmp"',
        'if ! mkdir "$TMP.lock" 2>/dev/null; then echo "install already running"; exit 0; fi',
        'trap "rm -rf "$TMP.lock"" EXIT',
        'rm -rf "$TMP" "$BASE/code-server.new"',
        'mkdir -p "$TMP"',
        'cd "$TMP"',
        "curl -fsSL https://code-server.dev/install.sh | sh -s -- --method standalone --prefix ./code-server 2>&1 | tail -5",
        'mv "$TMP/code-server" "$BASE/code-server.new"',
        'rm -rf "$BASE/code-server.old"',
        'if [ -d "$BASE/code-server" ]; then mv "$BASE/code-server" "$BASE/code-server.old"; fi',
        'mv "$BASE/code-server.new" "$BASE/code-server"',
        'rm -rf "$TMP" "$BASE/code-server.old"',
        "echo installed",
      ].join("\n");
      // Background: outlives this RPC, so it runs under minted background invocations (not the browser's short deadline).
      const bg = ctx.rt.backgroundClients(ctx.workspaceId, session.space_id).dispatch;
      void bg
        .exec(session.runner, script, "/", 600_000)
        .then((r) => {
          if (r.exitCode !== 0 || !/installed|already running/.test(r.stdout))
            editorInstallErrors.set(session.id, (r.stderr || r.stdout || "install failed").slice(0, 500));
        })
        .catch((e) => editorInstallErrors.set(session.id, (e as Error).message.slice(0, 500)));
      return { ok: true, state: "installing" };
    }),
  ),

  "sessions.editor.start.create": rh((ctx) =>
    Effect.gen(function* () {
      const session = yield* requireSession(ctx);
      const status = yield* tp(() => editorStatus(ctx.c.dispatch, session));
      if (status.state === "ready") return { ok: true, port: EDITOR_PORT, runner: session.runner, directory: session.directory };
      const script = `${EDITOR_HOME}; CSBIN=$(ls "$HOME_DIR"/.local/share/twodb-editor/code-server/lib/code-server-*/bin/code-server 2>/dev/null | head -1); export PASSWORD=; "$CSBIN" --bind-addr 127.0.0.1:${EDITOR_PORT} --auth none --user-data-dir ${shellQuote(`${session.directory}/.code-server`)} ${shellQuote(session.directory)} > /tmp/code-server.log 2>&1`;
      yield* tp(() => ctx.c.dispatch.createJob(session.runner, script, session.directory, session.id)).pipe(
        Effect.mapError((e) => fail("editor_start_failed", e.message, true)),
      );
      for (let i = 0; i < 20; i++) {
        yield* Effect.sleep("500 millis");
        const st = yield* tp(() => editorStatus(ctx.c.dispatch, session));
        if (st.state === "ready") return { ok: true, port: EDITOR_PORT, runner: session.runner, directory: session.directory };
      }
      return yield* Effect.fail(fail("editor_start_failed", "code-server did not start", true));
    }),
  ),

  // ---- model / runner proxies ------------------------------------------------------------------------------------------
  "runners.list": rh((ctx) =>
    Effect.map(
      tp(() => ctx.c.dispatch.listRunners()),
      (runners) => runners.filter((r) => r.status === "online"),
    ),
  ),

  "runners.fs.list": rh((ctx) =>
    Effect.gen(function* () {
      const runner = String(ctx.body.runner ?? "");
      if (!runner) return yield* Effect.fail(invalid("runner required"));
      const raw = (typeof ctx.body.path === "string" ? ctx.body.path : "~").trim() || "~";
      const cd = raw === "~" ? `cd "$HOME"` : raw.startsWith("~/") ? `cd "$HOME"/${shellQuote(raw.slice(2))}` : `cd ${shellQuote(raw)}`;
      const res = yield* tp(() => ctx.c.dispatch.exec(runner, `${cd} && pwd && ls -1Ap`, "/", 15_000));
      if (res.exitCode !== 0)
        return yield* Effect.fail(invalid((res.stderr || res.stdout || "cannot open directory").trim().split("\n").pop() ?? "cannot open directory"));
      const [cwd, ...lines] = res.stdout.split("\n");
      const entries = lines
        .filter(Boolean)
        .map((l) => (l.endsWith("/") ? { name: l.slice(0, -1), dir: true } : { name: l.replace(/[@*|=]$/, ""), dir: false }));
      return { path: cwd, entries };
    }),
  ),

  "runners.fs.mkdir.create": rh((ctx) =>
    Effect.gen(function* () {
      const runner = String(ctx.body.runner ?? "");
      const path = typeof ctx.body.path === "string" ? ctx.body.path : "";
      if (!runner) return yield* Effect.fail(invalid("runner required"));
      if (!path.startsWith("/")) return yield* Effect.fail(invalid("absolute path required"));
      const res = yield* tp(() => ctx.c.dispatch.exec(runner, `mkdir -p ${shellQuote(path)} && echo ok`, "/", 15_000));
      if (res.exitCode !== 0) return yield* Effect.fail(invalid((res.stderr || "mkdir failed").trim()));
      return { ok: true, path };
    }),
  ),

  // ---- headless (workflow) runs ------------------------------------------------------------------------------------------
  "headlessRuns.create": rh((ctx) =>
    Effect.gen(function* () {
      const b = ctx.body as {
        agentId?: string;
        spaceId?: string;
        prompt?: string;
        input?: unknown;
        outputSchema?: unknown;
        tools?: unknown;
        metadata?: unknown;
      };
      if (!b.agentId || typeof b.prompt !== "string") return yield* Effect.fail(invalid("agentId, spaceId and prompt are required"));
      const spaceId = b.spaceId ?? ctx.scope.spaceIds[0];
      if (!spaceId) return yield* Effect.fail(invalid("agentId, spaceId and prompt are required"));
      return yield* tp(() =>
        ctx.rt.headless.create({
          workspaceId: ctx.workspaceId,
          spaceId,
          agentId: b.agentId!,
          prompt: b.prompt!,
          input: b.input,
          outputSchema: b.outputSchema,
          tools: Array.isArray(b.tools) ? (b.tools as string[]) : undefined,
          metadata: b.metadata,
        }),
      );
    }),
  ),
  "headlessRuns.get": rh((ctx) =>
    Effect.gen(function* () {
      const run = yield* tp(() => ctx.rt.headless.get(ctx.workspaceId, String(ctx.body.id ?? "")));
      if (!run) return yield* Effect.fail(fail("not_found", "not found"));
      return run;
    }),
  ),
  "headlessRuns.cancel": rh((ctx) =>
    Effect.gen(function* () {
      const ok = yield* tp(() => ctx.rt.headless.cancel(ctx.workspaceId, String(ctx.body.id ?? "")));
      if (!ok) return yield* Effect.fail(fail("not_found", "not found"));
      return { ok: true };
    }),
  ),
};
