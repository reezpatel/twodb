import { useCallback, useEffect, useState } from "react";
import type { SessionDetail } from "../../../lib/decode-client.js";
import { useWorkspaceWs } from "../../../lib/workspace-ws.js";
import { rpc } from "../../../lib/decode-client.js";

/** Right-sidebar data: git status, subagents, checkpoints (plan comes from the chat hook). */

export interface GitInfo {
  git: boolean;
  branch?: string;
  ahead?: number | null;
  behind?: number | null;
  additions?: number;
  deletions?: number;
  files?: Array<{ path: string; status: string; additions: number | null; deletions: number | null }>;
}

export interface ChildSession {
  id: string;
  title: string;
  running: boolean;
  adhoc: boolean;
  updatedAt: string;
}

export interface JobRow {
  id: string;
  command: string;
  status: string;
  exitCode: number | null;
  startedAt: string;
  endedAt: string | null;
}

export interface Checkpoint {
  id: string;
  sessionId: string;
  label: string | null;
  commitSha: string;
  trigger: string;
  createdAt: string;
}

export function useSessionSide(sessionId: string) {
  const { onFrame } = useWorkspaceWs();
  const [git, setGit] = useState<GitInfo | null>(null);
  const [children, setChildren] = useState<ChildSession[]>([]);
  const [checkpoints, setCheckpoints] = useState<Checkpoint[]>([]);
  const [plan, setPlan] = useState<Array<{ description: string; status: string }> | null>(null);
  const [model, setModel] = useState<string | null>(null);
  const [jobs, setJobs] = useState<JobRow[]>([]);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const [g, c, cp, detail] = await Promise.all([
        rpc<GitInfo>("sessions.git.get", { id: sessionId }).catch(() => null),
        rpc<ChildSession[]>("sessions.children.list", { id: sessionId }).catch(() => []),
        rpc<Checkpoint[]>("sessions.checkpoints.list", { id: sessionId }).catch(() => []),
        rpc("sessions.get", { id: sessionId }).catch(() => null),
      ]);
      setGit(g);
      setChildren(c);
      setCheckpoints(cp);
      const d = detail as { plan?: Array<{ description: string; status: string }> | null; model?: string } | null;
      setPlan(d?.plan ?? null);
      setModel(d?.model ?? null);
    } catch {
      // offline
    }
  }, [sessionId]);

  const pollJobs = useCallback(() => {
    rpc<JobRow[]>("sessions.jobs.list", { id: sessionId })
      .then(setJobs)
      .catch(() => {});
  }, [sessionId]);

  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), 15_000);
    pollJobs();
    const tJobs = setInterval(pollJobs, 6_000);
    return () => {
      clearInterval(t);
      clearInterval(tJobs);
    };
  }, [refresh, sessionId, pollJobs]);

  // Live updates: apply the plan (and other session frames) the moment the agent
  // emits them — the 15s poll alone leaves the sidebar stale mid-run.
  useEffect(() => {
    const off = onFrame((frame) => {
      if (frame.sessionId !== sessionId) return;
      if (frame.type === "plan") {
        setPlan((frame.plan as Array<{ description: string; status: string }> | null) ?? null);
      } else if (frame.type === "canvas") {
        window.dispatchEvent(new CustomEvent("artisan:canvas-updated", { detail: { sessionId } }));
      } else if (frame.type === "session_renamed" || frame.type === "compaction_done" || frame.type === "done") {
        void refresh();
      }
    });
    return off;
  }, [onFrame, sessionId, refresh]);

  const commit = useCallback(
    async (message: string): Promise<string | null> => {
      setBusy(true);
      try {
        try {
          await rpc("sessions.git.commit.create", { id: sessionId, message });
        } catch (e) {
          const msg = (e as Error).message ?? "";
          return /nothing_to_commit|nothing to commit/.test(msg)
            ? "nothing to commit"
            : /not_a_git_repo|not a git repo/.test(msg)
              ? "not a git repo"
              : "commit failed";
        }
        await refresh();
        return null;
      } finally {
        setBusy(false);
      }
    },
    [sessionId, refresh],
  );

  const createCheckpoint = useCallback(
    async (label: string) => {
      setBusy(true);
      try {
        await rpc("sessions.checkpoints.create", { id: sessionId, ...(label ? { label } : {}) });
        await refresh();
      } finally {
        setBusy(false);
      }
    },
    [sessionId, refresh],
  );

  const restoreCheckpoint = useCallback(async (id: string) => {
    setBusy(true);
    try {
      await rpc("checkpoints.restore.create", { id });
    } finally {
      setBusy(false);
    }
  }, []);

  const deleteCheckpoint = useCallback(
    async (id: string) => {
      await rpc("checkpoints.delete", { id });
      await refresh();
    },
    [refresh],
  );

  return { git, children, checkpoints, plan, model, jobs, busy, refresh, pollJobs, commit, createCheckpoint, restoreCheckpoint, deleteCheckpoint };
}

/** Load/save session files (editor tab). */
export function useSessionFiles(sessionId: string) {
  const [files, setFiles] = useState<string[]>([]);
  const [openPath, setOpenPath] = useState<string | null>(null);
  const [content, setContent] = useState("");
  const [dirty, setDirty] = useState(false);

  const list = useCallback(async () => {
    try {
      setFiles((await rpc<{ files: string[] }>("sessions.files.list", { id: sessionId })).files);
    } catch {
      // offline
    }
  }, [sessionId]);

  useEffect(() => {
    setFiles([]);
    setOpenPath(null);
    void list();
  }, [list]);

  const open = useCallback(
    async (path: string) => {
      const body = await rpc<{ content: string }>("sessions.files.get", { id: sessionId, path }).catch(() => null);
      if (!body) return;
      setOpenPath(path);
      setContent(body.content);
      setDirty(false);
    },
    [sessionId],
  );

  const save = useCallback(async () => {
    if (!openPath) return;
    await rpc("sessions.files.set", { id: sessionId, path: openPath, content });
    setDirty(false);
  }, [sessionId, openPath, content]);

  return {
    files,
    openPath,
    content,
    dirty,
    setContent: (c: string) => {
      setContent(c);
      setDirty(true);
    },
    open,
    save,
    reload: list,
  };
}

/** One-shot console (terminal tab): history of command/output pairs. */
export function useSessionConsole(sessionId: string) {
  const [history, setHistory] = useState<Array<{ command: string; stdout: string; stderr: string; exitCode: number | null }>>([]);
  const [busy, setBusy] = useState(false);

  const run = useCallback(
    async (command: string) => {
      setBusy(true);
      try {
        const body = await rpc<{ stdout?: string; stderr?: string; exitCode?: number | null }>("sessions.console.create", { id: sessionId, command }).catch(
          (e: Error) => ({ stderr: e.message, exitCode: 1 }) as { stdout?: string; stderr?: string; exitCode?: number | null },
        );
        setHistory((prev) => [...prev, { command, stdout: body.stdout ?? "", stderr: body.stderr ?? "", exitCode: body.exitCode ?? null }]);
      } finally {
        setBusy(false);
      }
    },
    [sessionId],
  );

  return { history, busy, run };
}

export type { SessionDetail };
