import type { TraceNode } from "@twodb/blocks";

/** Map artisan tool-call metas (persisted or live) to blocks trace nodes. */

export interface ToolCallMeta {
  id: string;
  name: string;
  args: string | Record<string, unknown>;
  output?: string | null;
  ok?: boolean | null;
  startedAt?: number | null;
  completedAt?: number | null;
}

export interface ThinkingMeta {
  text: string;
  durationMs?: number | null;
  /** Client-measured wall-clock (ms epoch): first reasoning delta / first non-reasoning event. */
  startedAt?: number | null;
  endedAt?: number | null;
  id?: string;
}

/** Message-level timing the server persists on an assistant row (see agent-loop.ts `timing`). */
export interface MessageTiming {
  round?: number;
  firstTokenAt?: number | null;
  modelEndedAt?: number | null;
}

/**
 * Real thinking duration in ms, or undefined when unknown (the UI then hides the label — never a constant):
 * 1. the server's `durationMs` when it records one;
 * 2. client-measured start→end (first reasoning delta → first non-reasoning delta / message_done);
 * 3. for saved rows without either: first token → end of the model call, only when the round produced no text
 *    (otherwise that span includes the answer and would overstate it).
 */
export function thinkingDurationMs(t: ThinkingMeta, timing?: MessageTiming & { hasContent?: boolean }, now?: number): number | undefined {
  if (typeof t.durationMs === "number" && Number.isFinite(t.durationMs) && t.durationMs > 0) return t.durationMs;
  if (typeof t.startedAt === "number") {
    const end = typeof t.endedAt === "number" ? t.endedAt : now;
    if (end !== undefined) return Math.max(0, end - t.startedAt);
  }
  if (timing && !timing.hasContent && typeof timing.firstTokenAt === "number" && typeof timing.modelEndedAt === "number") {
    const d = timing.modelEndedAt - timing.firstTokenAt;
    if (d > 0) return d;
  }
  return undefined;
}

function argsOf(a: ToolCallMeta["args"]): Record<string, unknown> {
  if (typeof a === "string") {
    try {
      return JSON.parse(a) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  return a ?? {};
}

function previewOf(args: Record<string, unknown>): string | undefined {
  for (const key of ["command", "path", "pattern", "url", "query", "prompt", "name", "jobId"]) {
    const v = args[key];
    if (typeof v === "string" && v) return v;
  }
  return undefined;
}

export function toolToNode(tool: ToolCallMeta, live = false): TraceNode {
  const args = argsOf(tool.args);
  const failed = tool.ok === false;
  const status: TraceNode["status"] = failed ? "failed" : live && tool.output == null ? "running" : "completed";
  const durationMs = tool.startedAt != null && tool.completedAt != null ? Math.max(0, tool.completedAt - tool.startedAt) : undefined;

  if (tool.name === "exec" || tool.name.startsWith("job_")) {
    return {
      id: tool.id,
      type: "terminal",
      status,
      durationMs,
      command: typeof args.command === "string" ? args.command : typeof args.jobId === "string" ? `${tool.name} ${args.jobId}` : tool.name,
      output: tool.output ?? undefined,
      exitCode: failed ? 1 : 0,
    };
  }
  return {
    id: tool.id,
    type: "tool",
    toolName: tool.name,
    status,
    durationMs,
    args,
    primary: previewOf(args),
    output: tool.output ?? undefined,
  };
}

/** `live` = still streaming (the block ticks its own timer); otherwise the measured duration is shown. */
export function thinkingToNode(thinking: ThinkingMeta, live = false, timing?: MessageTiming & { hasContent?: boolean }, now?: number): TraceNode {
  const ms = thinkingDurationMs(thinking, timing, live ? now : undefined);
  return {
    id: thinking.id ?? "reasoning",
    type: "reasoning",
    sentences: [thinking.text],
    durationSeconds: ms !== undefined ? ms / 1000 : undefined,
    status: live ? "running" : "completed",
  };
}

/** Live tool event (from WS frames) → node. */
export function liveToolToNode(ev: { id: string; name: string; args: Record<string, unknown>; output?: string; ok?: boolean }): TraceNode {
  return toolToNode({ id: ev.id, name: ev.name, args: ev.args, output: ev.output ?? null, ok: ev.ok ?? null }, ev.output === undefined);
}
