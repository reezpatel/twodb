import { StateDot } from "@twodb/blocks";
import type { JobInfo } from "../api/dispatch.ts";

export function words(j: JobInfo): string {
  const s = j.state;
  if (s.state === "ended") return s.code === 0 ? "Done" : s.code === null ? "Ended by a signal" : `Failed with ${s.code}`;
  if (s.state === "refused") return `Not started: ${s.why}`;
  if (j.stopping && s.state === "running") return "Stopping";
  return { waiting: "Waiting for the machine", running: "Running", stopped: "Stopped", expired: "The machine did not come in time", lost: "Nobody knows how it ended" }[s.state];
}
export const isOver = (j: JobInfo) => j.state.state !== "waiting" && j.state.state !== "running";
export function JobDot({ job }: { job: JobInfo }) {
  const s = job.state;
  const state = s.state === "running" ? "working" : s.state === "waiting" ? "waiting" : s.state === "stopped" ? "stopped" : s.state === "ended" && s.code === 0 ? "seen" : "failed";
  return <StateDot state={state} label={words(job)} />;
}
export const size = (bytes: number) => (bytes < 1e6 ? `${Math.ceil(bytes / 1e3)} KB` : bytes < 1e9 ? `${(bytes / 1e6).toFixed(1)} MB` : `${(bytes / 1e9).toFixed(0)} GB`);
export const percent = (part: number, all: number) => (all ? `${Math.round((part / all) * 100)}%` : "0%");

const LETTERS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
/** A new id, as the server makes them: the time and 80 random bits. */
export function newId(): string {
  let time = "";
  for (let t = Date.now(), i = 0; i < 10; i++, t = Math.floor(t / 32)) time = LETTERS[t % 32] + time;
  return time + Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => LETTERS[b % 32]).join("");
}
