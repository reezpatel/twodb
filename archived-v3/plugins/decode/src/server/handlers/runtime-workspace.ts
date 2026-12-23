import { Effect } from "effect";
import { fail, invalid, notFound, conflict, tp, rh, requireSession, shellQuote, type RuntimeCtx } from "./runtime-util.js";
import { checkpointOut } from "../domain/serializers.js";
import { newId } from "../repository.js";
import { snapshotDirectory } from "../runtime/checkpoints.js";
import type { SessionRow } from "../domain/rows.js";
import type { Handler } from "./util.js";

const dispatchFailure = (e: { message: string }) => fail("runner_unavailable", e.message, true);

/** A job row as the UI sees it. */
const jobOut = (j: {
  id: string;
  runnerId: string;
  resourceId: string | null;
  command: string;
  status: string;
  exitCode: number | null;
  startedAt?: string;
  endedAt?: string | null;
}) => ({
  id: j.id,
  runnerId: j.runnerId,
  command: j.command,
  status: j.status,
  exitCode: j.exitCode,
  startedAt: j.startedAt ?? null,
  endedAt: j.endedAt ?? null,
});

/**
 * Load a job and prove it belongs to this session (dispatch stamps `resourceId` = session id on
 * job_start). Anything else — another session's job, or a job dispatch no longer knows — is a 404.
 */
const ownedJob = (ctx: RuntimeCtx, session: SessionRow) =>
  Effect.gen(function* () {
    const jobId = typeof ctx.body.jobId === "string" ? ctx.body.jobId : "";
    if (!jobId) return yield* Effect.fail(invalid("jobId required"));
    const job = yield* tp(() => ctx.c.dispatch.getJob(jobId)).pipe(
      Effect.catchAll((e) => Effect.fail(e.code === "runner_unavailable" ? e : notFound("job not found"))),
    );
    if (job.resourceId !== session.id) return yield* Effect.fail(notFound("job not found"));
    return job;
  });

/** Git / files / console / jobs / children / checkpoints / PR handlers — all run commands on the session's runner via dispatch. */
export const runtimeWorkspaceHandlers: Record<string, Handler> = {
  "sessions.checkpoints.create": rh((ctx) =>
    Effect.gen(function* () {
      const session = yield* requireSession(ctx);
      const label = typeof ctx.body.label === "string" ? ctx.body.label.trim().slice(0, 200) || null : null;
      const snap = yield* tp(() => snapshotDirectory(ctx.c.dispatch, session.runner, session.directory));
      if ("error" in snap) {
        if (snap.error === "runner_offline") return yield* Effect.fail(fail("runner_offline", "runner_offline", true));
        if (snap.error === "not_git") return yield* Effect.fail(conflict("not_a_git_repo"));
        return yield* Effect.fail(fail("checkpoint_failed", `checkpoint_failed${snap.detail ? `: ${snap.detail}` : ""}`));
      }
      const row = yield* ctx.repo.addCheckpoint({
        workspaceId: ctx.workspaceId,
        sessionId: session.id,
        runner: session.runner,
        directory: session.directory,
        label,
        ref: snap.ref,
        commitSha: snap.sha,
      });
      return checkpointOut(row);
    }),
  ),

  "checkpoints.restore.create": rh((ctx) =>
    Effect.gen(function* () {
      const cp = yield* ctx.repo.getCheckpoint(ctx.workspaceId, String(ctx.body.id ?? ""));
      if (!cp) return yield* Effect.fail(notFound());
      const res = yield* tp(() => ctx.c.dispatch.exec(cp.runner, `git restore --source=${cp.ref} --staged --worktree .`, cp.directory, 25_000));
      if (res.exitCode !== 0) return yield* Effect.fail(fail("restore_failed", `restore_failed: ${res.stderr.slice(0, 300)}`));
      return { ok: true };
    }),
  ),

  "checkpoints.delete": rh((ctx) =>
    Effect.gen(function* () {
      const id = String(ctx.body.id ?? "");
      const cp = yield* ctx.repo.getCheckpoint(ctx.workspaceId, id);
      if (!cp) return yield* Effect.fail(notFound());
      yield* tp(() => ctx.c.dispatch.exec(cp.runner, `git update-ref -d ${cp.ref}`, cp.directory, 15_000)).pipe(Effect.ignore);
      return { ok: yield* ctx.repo.deleteCheckpoint(ctx.workspaceId, id) };
    }),
  ),

  "sessions.pr.get": rh((ctx) =>
    Effect.gen(function* () {
      const session = yield* requireSession(ctx);
      const url = (typeof ctx.body.url === "string" && ctx.body.url) || (yield* ctx.repo.listSessionPrs(ctx.workspaceId, session.id))[0]?.url || null;
      if (!url) return { pr: null };
      const m = url.match(/^https?:\/\/([\w.-]+)\/([^/]+)\/([^/]+)\/pull\/(\d+)/);
      if (!m) return { pr: null, error: "not a pull request URL" };
      const [, host, owner, repoName, num] = m;
      const fields =
        "number,title,url,state,isDraft,mergeStateStatus,reviewDecision,additions,deletions,changedFiles,statusCheckRollup,reviews,comments,autoMergeRequest";
      // reviewThreads is NOT a `gh pr view --json` field — open/resolved comment counts come from a GraphQL follow-up after @@threads.
      const gql =
        "query($owner:String!,$repo:String!,$number:Int!){repository(owner:$owner,name:$repo){pullRequest(number:$number){reviewThreads(first:100){nodes{isResolved}}}}}";
      const script = [
        `gh pr view ${JSON.stringify(url)} --json ${fields} 2>&1 || { echo "@@gh_failed"; exit 13; }`,
        "echo @@threads",
        `GH_HOST=${JSON.stringify(host)} gh api graphql -F owner=${JSON.stringify(owner)} -F repo=${JSON.stringify(repoName)} -F number=${num} -f query=${JSON.stringify(gql)} 2>/dev/null || true`,
      ].join("\n");
      const res = yield* tp(() => ctx.c.dispatch.exec(session.runner, script, session.directory, 25_000)).pipe(Effect.mapError(dispatchFailure));
      if (res.exitCode !== 0) return { pr: null, error: (res.stdout || res.stderr || "gh failed").replace("@@gh_failed", "").trim().slice(0, 300) };
      const sep = res.stdout.indexOf("\n@@threads");
      const viewJson = sep >= 0 ? res.stdout.slice(0, sep) : res.stdout;
      const threadsJson = sep >= 0 ? res.stdout.slice(sep + "\n@@threads".length).trim() : "";
      try {
        const raw = JSON.parse(viewJson) as {
          number: number;
          title: string;
          url: string;
          state: string;
          isDraft: boolean;
          mergeStateStatus?: string;
          reviewDecision?: string;
          additions?: number;
          deletions?: number;
          changedFiles?: number;
          statusCheckRollup?: Array<{ name?: string; context?: string; status?: string; state?: string; conclusion?: string }>;
          comments?: unknown[];
          autoMergeRequest?: unknown;
        };
        let openThreads = 0;
        let resolvedThreads = 0;
        try {
          const g = JSON.parse(threadsJson) as { data?: { repository?: { pullRequest?: { reviewThreads?: { nodes?: Array<{ isResolved?: boolean }> } } } } };
          const nodes = g.data?.repository?.pullRequest?.reviewThreads?.nodes ?? [];
          resolvedThreads = nodes.filter((t) => t.isResolved).length;
          openThreads = nodes.length - resolvedThreads;
        } catch {
          /* gh api unavailable — counts stay 0 */
        }
        const checks = (raw.statusCheckRollup ?? []).map((c) => ({
          name: c.name ?? c.context ?? "check",
          status: (c.status ?? "").toUpperCase(),
          conclusion: (c.conclusion ?? c.state ?? "").toUpperCase(),
        }));
        return {
          pr: {
            number: raw.number,
            title: raw.title,
            url: raw.url,
            state: raw.state,
            draft: raw.isDraft,
            mergeState: raw.mergeStateStatus ?? "UNKNOWN",
            reviewDecision: raw.reviewDecision ?? "NONE",
            autoMerge: Boolean(raw.autoMergeRequest),
            additions: raw.additions ?? 0,
            deletions: raw.deletions ?? 0,
            changedFiles: raw.changedFiles ?? 0,
            checks,
            openComments: openThreads + (raw.comments?.length ?? 0),
            resolvedComments: resolvedThreads,
          },
        };
      } catch {
        return { pr: null, error: "could not parse gh output" };
      }
    }),
  ),

  "sessions.git.get": rh((ctx) =>
    Effect.gen(function* () {
      const session = yield* requireSession(ctx);
      const script = [
        "git rev-parse --abbrev-ref HEAD 2>/dev/null || exit 14",
        'echo "@@ab $(git rev-list --left-right --count @{upstream}...HEAD 2>/dev/null || echo none)"',
        'echo "@@numstat"',
        "git -c core.quotepath=false diff HEAD --numstat 2>/dev/null",
        'echo "@@status"',
        "git -c core.quotepath=false status --porcelain 2>/dev/null",
      ].join("\n");
      const res = yield* tp(() => ctx.c.dispatch.exec(session.runner, script, session.directory, 20_000)).pipe(Effect.mapError(dispatchFailure));
      if (res.exitCode === 14) return { git: false };
      if (res.exitCode !== 0) return { git: false, error: res.stderr.slice(0, 200) };
      const lines = res.stdout.split("\n");
      const branch = lines[0]?.trim() ?? "";
      const abLine = lines.find((l) => l.startsWith("@@ab ")) ?? "@@ab none";
      const [behindS, aheadS] = abLine.slice(5).trim().split(/\s+/);
      const hasUpstream = abLine.slice(5).trim() !== "none";
      const iNum = lines.indexOf("@@numstat");
      const iStat = lines.indexOf("@@status");
      const counts = new Map<string, { additions: number | null; deletions: number | null }>();
      for (const l of lines.slice(iNum + 1, iStat)) {
        const [add, del, ...rest] = l.split("\t");
        if (!rest.length) continue;
        counts.set(rest.join("\t"), { additions: add === "-" ? null : Number(add), deletions: del === "-" ? null : Number(del) });
      }
      const files = lines
        .slice(iStat + 1)
        .filter(Boolean)
        .slice(0, 200)
        .map((line) => {
          const status = line.slice(0, 2).trim();
          const path = line
            .slice(3)
            .trim()
            .replace(/^.* -> /, "");
          const c = counts.get(path);
          return { path, status, additions: c?.additions ?? null, deletions: c?.deletions ?? null };
        });
      return {
        git: true,
        branch,
        ahead: hasUpstream ? Number(aheadS) || 0 : null,
        behind: hasUpstream ? Number(behindS) || 0 : null,
        additions: files.reduce((n, f) => n + (f.additions ?? 0), 0),
        deletions: files.reduce((n, f) => n + (f.deletions ?? 0), 0),
        files,
      };
    }),
  ),

  "sessions.diff.list": rh((ctx) =>
    Effect.gen(function* () {
      const session = yield* requireSession(ctx);
      const path = typeof ctx.body.path === "string" ? ctx.body.path : "";
      if (!path) return yield* Effect.fail(invalid("path required"));
      const safe = path.replace(/'/g, "'\\''");
      const script = [
        "git rev-parse --git-dir >/dev/null 2>&1 || exit 14",
        `if git ls-files --error-unmatch '${safe}' >/dev/null 2>&1; then`,
        `  git -c core.quotepath=false diff HEAD -- '${safe}'`,
        "else",
        `  git diff --no-index -- /dev/null '${safe}' || true`,
        "fi",
      ].join("\n");
      const res = yield* tp(() => ctx.c.dispatch.exec(session.runner, script, session.directory, 20_000)).pipe(Effect.mapError(dispatchFailure));
      if (res.exitCode === 14) return yield* Effect.fail(conflict("not_a_git_repo"));
      if (res.exitCode !== 0) return yield* Effect.fail(fail("git_failed", `git_failed: ${res.stderr.slice(0, 300)}`));
      return { path, diff: res.stdout };
    }),
  ),

  "sessions.git.commit.create": rh((ctx) =>
    Effect.gen(function* () {
      const session = yield* requireSession(ctx);
      const message = typeof ctx.body.message === "string" ? ctx.body.message.trim() : "";
      if (!message) return yield* Effect.fail(invalid("message required"));
      const safe = message.replace(/'/g, "'\\''");
      const script = [
        "git rev-parse --git-dir >/dev/null 2>&1 || exit 14",
        "git add -A",
        "git diff --cached --quiet && exit 15",
        `git -c user.name=decode -c user.email=decode@twodb.local commit -q -m '${safe}' || exit 16`,
        "git rev-parse HEAD",
      ].join("\n");
      const res = yield* tp(() => ctx.c.dispatch.exec(session.runner, script, session.directory, 25_000)).pipe(Effect.mapError(dispatchFailure));
      if (res.exitCode === 14) return yield* Effect.fail(conflict("not_a_git_repo"));
      if (res.exitCode === 15) return yield* Effect.fail(conflict("nothing_to_commit"));
      if (res.exitCode !== 0) return yield* Effect.fail(fail("commit_failed", `commit_failed: ${res.stderr.slice(0, 300)}`));
      return { ok: true, sha: res.stdout.trim() };
    }),
  ),

  "sessions.jobs.list": rh((ctx) =>
    Effect.gen(function* () {
      const session = yield* requireSession(ctx);
      const jobs = yield* tp(() => ctx.c.dispatch.listJobs(session.runner, session.id)).pipe(Effect.mapError(dispatchFailure));
      return jobs.map((j) => ({ id: j.id, command: j.command, status: j.status, exitCode: j.exitCode, startedAt: j.startedAt, endedAt: j.endedAt }));
    }),
  ),

  /** One job of this session: the full command, status and timing (the sidebar only keeps a preview). */
  "sessions.jobs.get": rh((ctx) =>
    Effect.gen(function* () {
      const session = yield* requireSession(ctx);
      const job = yield* ownedJob(ctx, session);
      return { job: jobOut(job) };
    }),
  ),

  /** Buffered job output; `afterSeq` follows a running job incrementally. */
  "sessions.jobs.logs": rh((ctx) =>
    Effect.gen(function* () {
      const session = yield* requireSession(ctx);
      const job = yield* ownedJob(ctx, session);
      const afterSeq = Number.isFinite(ctx.body.afterSeq) ? Math.max(0, Number(ctx.body.afterSeq)) : 0;
      const res = yield* tp(() => ctx.c.dispatch.jobLogs(job.id, afterSeq)).pipe(Effect.mapError(dispatchFailure));
      return { lines: res.lines };
    }),
  ),

  /** SIGTERM a running job of this session. */
  "sessions.jobs.terminate": rh((ctx) =>
    Effect.gen(function* () {
      const session = yield* requireSession(ctx);
      const job = yield* ownedJob(ctx, session);
      if (job.status !== "running") return { ok: false as const, job: jobOut(job), error: "job is not running" };
      yield* tp(() => ctx.c.dispatch.terminateJob(job.id)).pipe(Effect.mapError(dispatchFailure));
      return { ok: true as const, job: jobOut({ ...job, status: "terminated" as const, endedAt: new Date().toISOString() }) };
    }),
  ),

  /**
   * Start the same command again as a NEW job (a clone — the original keeps its logs), stamped with
   * this session's id so the agent's job tools can see it too.
   */
  "sessions.jobs.resend": rh((ctx) =>
    Effect.gen(function* () {
      const session = yield* requireSession(ctx);
      const job = yield* ownedJob(ctx, session);
      const command = typeof ctx.body.command === "string" && ctx.body.command.trim() ? ctx.body.command : job.command;
      const created = yield* tp(() => ctx.c.dispatch.createJob(session.runner, command, session.directory, session.id)).pipe(Effect.mapError(dispatchFailure));
      return { job: jobOut(created) };
    }),
  ),

  "sessions.children.list": rh((ctx) =>
    Effect.gen(function* () {
      const id = String(ctx.body.id ?? "");
      const rows = yield* ctx.repo.listSessionsAll(ctx.workspaceId, id);
      return rows.map((r) => ({
        id: r.id,
        title: r.title,
        running: ctx.rt.runner.snapshot(r.id).running,
        adhoc: r.adhoc_prompt !== null,
        updatedAt: r.updated_at,
      }));
    }),
  ),

  "sessions.files.list": rh((ctx) =>
    Effect.gen(function* () {
      const session = yield* requireSession(ctx);
      const res = yield* tp(() =>
        ctx.c.dispatch.exec(
          session.runner,
          "if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then git ls-files --cached --others --exclude-standard | sed 's|^|./|' | head -5000; else find . -maxdepth 6 -type f -not -path '*/node_modules*' -not -path '*/.git/*' | head -5000; fi",
          session.directory,
          15_000,
        ),
      ).pipe(Effect.mapError(dispatchFailure));
      const files = res.stdout
        .split("\n")
        .filter((l) => l.startsWith("./"))
        .map((l) => l.slice(2))
        .sort();
      return { files };
    }),
  ),

  /** Read any absolute path on an online runner (uploads under the shared scratch dir). */
  "files.read": rh((ctx) =>
    Effect.gen(function* () {
      const path = typeof ctx.body.path === "string" ? ctx.body.path : "";
      if (!path || path.includes("..")) return yield* Effect.fail(invalid("invalid path"));
      const runners = yield* tp(() => ctx.c.dispatch.listRunners()).pipe(Effect.mapError(dispatchFailure));
      const online = runners.find((r) => r.status === "online");
      if (!online) return yield* Effect.fail(fail("runner_offline", "no online runner", true));
      const res = yield* tp(() => ctx.c.dispatch.exec(online.name, `cat ${shellQuote(path)}`, "/", 15_000)).pipe(Effect.mapError(dispatchFailure));
      if (res.exitCode !== 0) return yield* Effect.fail(notFound(res.stderr.slice(0, 200) || "not found"));
      return { path, content: res.stdout };
    }),
  ),

  "sessions.files.get": rh((ctx) =>
    Effect.gen(function* () {
      const session = yield* requireSession(ctx);
      const path = typeof ctx.body.path === "string" ? ctx.body.path : "";
      if (!path) return yield* Effect.fail(invalid("path required"));
      const res = yield* tp(() => ctx.c.dispatch.exec(session.runner, `cat ${shellQuote(path)}`, session.directory, 15_000)).pipe(
        Effect.mapError(dispatchFailure),
      );
      if (res.exitCode !== 0) return yield* Effect.fail(notFound(res.stderr.slice(0, 200) || "not found"));
      return { path, content: res.stdout };
    }),
  ),

  "sessions.files.set": rh((ctx) =>
    Effect.gen(function* () {
      const session = yield* requireSession(ctx);
      const path = typeof ctx.body.path === "string" ? ctx.body.path : "";
      if (!path) return yield* Effect.fail(invalid("path required"));
      const content = typeof ctx.body.content === "string" ? ctx.body.content : "";
      const marker = `__DECODE_EOF_${newId().slice(-8)}__`;
      const script = `mkdir -p $(dirname ${shellQuote(path)}) && cat > ${shellQuote(path)} <<'${marker}'\n${content}\n${marker}\necho saved`;
      const res = yield* tp(() => ctx.c.dispatch.exec(session.runner, script, session.directory, 15_000)).pipe(Effect.mapError(dispatchFailure));
      if (res.exitCode !== 0) return yield* Effect.fail(fail("write_failed", res.stderr.slice(0, 200) || "write failed"));
      return { ok: true };
    }),
  ),

  "sessions.console.create": rh((ctx) =>
    Effect.gen(function* () {
      const session = yield* requireSession(ctx);
      const command = typeof ctx.body.command === "string" ? ctx.body.command : "";
      if (!command) return yield* Effect.fail(invalid("command required"));
      const res = yield* tp(() => ctx.c.dispatch.exec(session.runner, command, session.directory, 120_000)).pipe(Effect.mapError(dispatchFailure));
      return { stdout: res.stdout, stderr: res.stderr, exitCode: res.exitCode };
    }),
  ),
};
