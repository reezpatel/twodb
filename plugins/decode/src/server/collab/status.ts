import { BUTTON_CANCEL, BUTTON_ROLLBACK } from "./types.js";

/** Blocks of a run's status message (edited in place: working → done / stopped / failed). */
export type StatusState = "working" | "done" | "stopped" | "failed";

export function statusContent(runId: string, state: StatusState, detail?: string): { text: string; blocks: unknown[] } {
  const text =
    state === "working"
      ? detail
        ? `Working… ${detail}`
        : "Working…"
      : state === "done"
        ? "Finished"
        : state === "stopped"
          ? "Stopped"
          : (detail ?? "Something went wrong");
  const tone = state === "working" ? "loading" : state === "done" ? "success" : state === "stopped" ? "warning" : "error";
  const blocks: unknown[] = [{ type: "status", state: tone, text }];
  if (state === "working") {
    blocks.push({ type: "actions", elements: [{ type: "button", actionId: `${BUTTON_CANCEL}${runId}`, text: "Stop", style: { tone: "danger" } }] });
  } else if (state === "stopped" || state === "failed") {
    blocks.push({
      type: "actions",
      elements: [
        { type: "button", actionId: `${BUTTON_ROLLBACK}${runId}`, text: "Roll back messages" },
        { type: "button", actionId: `${BUTTON_ROLLBACK}${runId}:files`, text: "Roll back messages + files" },
      ],
    });
  }
  return { text, blocks };
}
