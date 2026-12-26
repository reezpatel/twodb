import type { News, Sync, Unsent } from "./bridge.ts";

const count = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;

/** What would be lost, for a sentence. */
export function unsentText({ edits, files }: Unsent): string {
  return [edits ? "changes" : "", files ? count(files, "file", "files") : ""].filter(Boolean).join(" and ");
}

const WHY = {
  access_removed: "Your access was taken away, so its copy was deleted from this device.",
  away_too_long: "The server was not reached for 30 days, so the copy on this device was deleted. Everything that was sent is still on the server.",
};
/** After a workspace has gone without the user doing it. */
export function removedText(n: Extract<News, { is: "removed" }>): string | undefined {
  if (n.why === "signed_out") return undefined;
  const lost = unsentText(n.unsent);
  return WHY[n.why] + (lost ? ` Lost with it, because it was not sent yet: ${lost}.` : "");
}

export interface Note {
  id: "signed_out" | "problem" | "days_left" | "blocked" | "refused" | "files" | "started_again";
  tone: "warning" | "danger" | "info";
  text: string;
  /** What the button says. */
  action?: string;
}
const BLOCKED = {
  app_outdated: "This app is too old for the server. Install the new version; until then some things are not synced.",
  server_outdated: "The server is older than this app, so some things are not synced until it is updated.",
  different: "This app and the server do not fit together, so some things are not synced.",
  paused: "The server has paused the sync of some things. Nothing is lost.",
};
/** What the user should know about the sync, the most important first. Without a network is normal and not in here. */
export function notesOf(s: Sync): Note[] {
  const all: (Note | false)[] = [
    s.signed_out && { id: "signed_out", tone: "danger", text: "Your sign-in has ended, so nothing is synced. What is here stays.", action: "Sign in" },
    s.days_left !== null && { id: "days_left", tone: "danger", text: `The server was not reached for a long time. In ${count(s.days_left, "day", "days")} the copy on this device is deleted, also what was not sent.` },
    s.refused > 0 && { id: "refused", tone: "danger", text: `The server did not accept ${count(s.refused, "change", "changes")}.`, action: "Show" },
    s.files_no_space > 0 && { id: "files", tone: "warning", text: `${count(s.files_no_space, "file waits", "files wait")} because the workspace is full.`, action: "Try again" },
    s.files_no_space === 0 && s.files_failed > 0 && { id: "files", tone: "warning", text: `${count(s.files_failed, "file", "files")} could not be sent.`, action: "Try again" },
    s.blocked !== null && { id: "blocked", tone: "warning", text: BLOCKED[s.blocked] },
    s.problem !== null && { id: "problem", tone: "warning", text: `The last sync did not work: ${s.problem}` },
    s.started_again && { id: "started_again", tone: "info", text: "The copy on this device could not be opened, so everything is downloaded again." },
  ];
  return all.filter((n) => n !== false);
}
/** One line about how current everything is. */
export function syncLine(s: Sync, time: (at: number) => string): string {
  const waits = [s.unsent ? "changes" : "", s.files_waiting ? count(s.files_waiting, "file", "files") : ""].filter(Boolean).join(" and ");
  const now = s.offline ? "Offline." : s.signed_out ? "Signed out." : "";
  const last = s.last === null ? "Not synced yet." : `Synced ${time(s.last)}.`;
  return [now, last, waits ? `Waiting to be sent: ${waits}.` : "Everything was sent."].filter(Boolean).join(" ");
}
