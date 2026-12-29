/** Made-up data in the form of the worker and the hub. */
import type { ModelGroup, PlanTask } from "../../src";
import type { ChangedFile, Entry, Folder, Line, Run, Session, Shared, Worker } from "./types";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const now = Date.now();

const decode = { id: "decode", name: "Decode", version: "2.0.59" };
const claude = { id: "claude", name: "Claude Code", version: "2.1.4" };
export const workers: Worker[] = [
  { id: "divine", name: "divine", system: "Linux", version: "2.0.59", link: "open", commands: true, home: "Reez", seen: now, agents: [decode, claude, { id: "antigravity", name: "Antigravity", problem: "Not signed in. Run `agy` on that machine and sign in." }] },
  { id: "ace", name: "ace", system: "macOS", version: "2.0.59", link: "open", commands: true, home: "Reez", seen: now, agents: [decode, claude] },
  { id: "hub", name: "Server", system: "Linux", version: "2.0.59", link: "open", commands: false, home: "Reez", seen: now, agents: [decode] },
  { id: "atomata", name: "atomata", system: "macOS", version: "2.0.51", link: "lost", commands: true, seen: now - 3 * DAY, agents: [decode] },
];
export const folders: Folder[] = [
  { id: "f1", name: "twodb", path: "~/workspace/twodb", worker: "divine", space: "Work", only: { skills: ["browser-test"], servers: ["postgres"] } },
  { id: "f2", name: "ledger", path: "~/workspace/ledger", worker: "ace", space: "Work" },
  { id: "f3", name: "infra", path: "~/infra", worker: "divine", space: "Home" },
  { id: "f4", name: "notes", path: "~/notes", worker: "hub", space: "Home" },
  { id: "f5", name: "ledger", path: "~/ledger", worker: "atomata", space: "Work" },
];
/** The folders of each machine, as the worker lists them. One that has none is not in here. `~` is the home folder. */
export const disks: Record<string, { home: string; folders: Record<string, string[]> }> = {
  divine: { home: "/home/reez", folders: { "/": ["etc", "home", "mnt", "var"], "/home": ["reez"], "/mnt": ["nvme1"], "~": ["Documents", "Downloads", "infra", "workspace"], "~/infra": ["dotfiles", "nix", "scripts"], "~/workspace": ["ledger", "playground", "twodb", "website"], "~/workspace/twodb": ["apps", "blocks", "crates", "plugins", "webapp"], "~/workspace/website": ["public", "src"] } },
  ace: { home: "/Users/reez", folders: { "/": ["Applications", "Users"], "/Users": ["reez"], "~": ["Desktop", "Documents", "workspace"], "~/workspace": ["ledger", "sketches"], "~/workspace/ledger": ["src", "tests"] } },
  hub: { home: "/projects", folders: { "/": ["projects"], "~": ["notes", "drafts"] } },
};
export const spaces = ["Work", "Home"];

const session = (id: string, title: string, more: Partial<Session>): Session => ({ id, title, agent: "decode", worker: "divine", folder: "twodb", status: "done", used: now - DAY, model: "claude/claude-opus-4-8", ...more });
export const sessions: Session[] = [
  session("sign-in", "Fix the sign-in loop on Android", { tag: "progress", status: "working", about: "Runs the tests of twodb-client", used: now - MINUTE, changed: { added: 42, removed: 11 }, queue: ["Also write a line for the release notes"], effort: "high", context: { used: 84_200, input: 192400, output: 18600, size: 1_000_000, cost: 1.84 } }),
  session("review", "Review the change of the sign-in", { parent: "sign-in", status: "working", about: "Reads client.rs", used: now - MINUTE, context: { used: 18_400, input: 41200, output: 3800, size: 1_000_000, cost: 0.21 } }),
  session("invoices", "Move invoices to the new table", { agent: "claude", worker: "ace", folder: "ledger", status: "waiting", about: "What should happen to invoices without a customer?", used: now - 6 * MINUTE, changed: { added: 118, removed: 64 }, context: { used: 132_000, input: 286000, output: 24900, size: 1_000_000, cost: 2.6 } }),
  session("backups", "Check the backups each night", { folder: "infra", status: "sleeping", about: "Next look at 03:00", used: now - 3 * HOUR, context: { used: 22_100, input: 58700, output: 5200, size: 400_000, cost: 0.12 }, model: "codex/gpt-5.5" }),
  session("dependencies", "Update the dependencies", { tag: "review", status: "done", unseen: true, used: now - 40 * MINUTE, changed: { added: 212, removed: 198 }, context: { used: 61_000, input: 148500, output: 13700, size: 1_000_000, cost: 0.94 } }),
  session("search", "Make the search faster", { tag: "attention", status: "failed", unseen: true, about: "The model could not be reached", used: now - 2 * HOUR, context: { used: 48_000, input: 96300, output: 8900, size: 1_000_000, cost: 0.7 } }),
  session("board", "Show the board on small screens", { status: "working", retrying: true, about: "The model did not answer. It is asked again in 20 seconds", used: now - 2 * MINUTE, changed: { added: 9, removed: 3 }, context: { used: 31_000, input: 74600, output: 6100, size: 1_000_000, cost: 0.4 } }),
  session("icons", "Try other icons in the menu", { tag: "hold", used: now - 5 * HOUR, model: "ollama/qwen3-coder:30b", context: { used: 7_000, input: 18900, output: 2100, size: 256_000, cost: 0 } }),
  session("release", "Write the release notes", { tag: "done", used: now - DAY, context: { used: 12_000, input: 31800, output: 3600, size: 1_000_000, cost: 0.08 } }),
  session("summary", "Summarize the meeting notes", { worker: "hub", folder: "notes", used: now - 2 * DAY, context: { used: 9_000, input: 20400, output: 2700, size: 1_000_000, cost: 0.05 } }),
  session("cleanup", "Clean up the test data", { worker: "atomata", folder: "ledger", status: "stopped", used: now - 3 * DAY }),
  session("new", "New session", { status: "new", used: now }),
  session("old-1", "Rename the tables of Fincal", { archived: true, folder: "ledger", worker: "ace", used: now - 20 * DAY }),
  session("old-2", "First try with the editor", { archived: true, status: "stopped", used: now - 34 * DAY }),
];

export const models: ModelGroup[] = [
  { id: "claude", label: "claude", models: [{ id: "claude/claude-opus-4-8", label: "claude-opus-4-8", context: "1M", thinks: true, efforts: ["low", "medium", "high"] }, { id: "claude/claude-sonnet-4-6", label: "claude-sonnet-4-6", context: "1M", thinks: true, efforts: ["low", "medium", "high"] }, { id: "claude/claude-haiku-4-5", label: "claude-haiku-4-5", context: "200K" }] },
  { id: "codex", label: "codex", models: [{ id: "codex/gpt-5.5", label: "gpt-5.5", context: "400K", thinks: true, efforts: ["low", "medium", "high"] }] },
  { id: "ollama", label: "ollama", models: [{ id: "ollama/qwen3-coder:30b", label: "qwen3-coder:30b", context: "256K" }] },
];

const patch = (from: number, text: string): Line[] => {
  let [before, after] = [from, from];
  return text.split("\n").map((l) => {
    const kind = l[0] === "+" ? "added" : l[0] === "-" ? "removed" : "same";
    return { kind, text: l.slice(1), ...(kind !== "added" && { before: before++ }), ...(kind !== "removed" && { after: after++ }) };
  });
};
const fix = patch(118, `     let token = self.secrets.get(&home)?;
-    if token.is_expired() {
-        return self.sign_in(home).await;
-    }
+    if token.is_expired() {
+        // Only one at a time, or each one would end the session of the other.
+        let _turn = self.turn.lock().await;
+        return self.renew(home).await;
+    }
     Ok(token)`);
export const files: ChangedFile[] = [
  { path: "crates/twodb-client/src/client.rs", state: "changed", added: 21, removed: 9, lines: fix },
  { path: "crates/twodb-client/tests/app/sign_in.rs", state: "new", added: 18, removed: 0, lines: patch(1, "+#[tokio::test]\n+async fn two_at_once() {\n+    let app = App::new().await;\n+    let (a, b) = join!(app.token(), app.token());\n+    assert_eq!(a.unwrap(), b.unwrap());\n+}") },
  { path: "docs/sign-in.md", state: "moved", from: "docs/login.md", added: 3, removed: 2, lines: patch(4, " # Signing in\n-A token is valid for an hour.\n+A token is valid for an hour, then it is renewed by itself.") },
];

const start: Entry[] = [
  { type: "user", text: "On Android the app asks to sign in again every hour. Find out why and fix it. Start at `crates/twodb-client`." },
  { type: "thinking", text: "The token is valid for an hour. If two calls see that it is over, both could start a new sign-in and end each other's session." },
  { type: "plan", done: 0, of: 4 },
  { type: "step", kind: "read", title: "Read 3 files, searched 2 times", state: "done", steps: [{ kind: "read", title: "crates/twodb-client/src/client.rs", output: "pub struct Client {\n    secrets: Secrets,\n    …" }, { kind: "read", title: "crates/twodb-client/src/secrets.rs", output: "pub trait Secrets: Send + Sync {" }, { kind: "search", title: "is_expired", output: "client.rs:119\nclient.rs:204" }] },
  { type: "text", text: "Found it. When the token is over, **every open call starts its own sign-in**. The second one ends the session of the first, so the app falls back to the sign-in page.\n\nI let one of them renew the token while the others wait for it." },
  { type: "step", kind: "edit", title: "crates/twodb-client/src/client.rs", state: "done", diff: { name: "crates/twodb-client/src/client.rs", lines: fix } },
  { type: "step", kind: "execute", title: "cargo test -p twodb-client sign_in", state: "failed", command: "cargo test -p twodb-client sign_in", output: "running 1 test\ntest two_at_once ... FAILED\n\nassertion `left == right` failed\n  left: \"t-2\"\n right: \"t-3\"" },
  { type: "text", text: "The waiting call has to look at the token again after its turn comes. One more line." },
];
/** By the id of the session. */
export const logs: Record<string, Entry[]> = {
  "sign-in": [...start, { type: "plan", done: 2, of: 4 }, { type: "step", kind: "agent", title: "Review the change of the sign-in", state: "running", child: "review" }, { type: "note", text: "Pull request: twodb#412", link: "https://example.com/pull/412" }, { type: "step", kind: "execute", title: "cargo test -p twodb-client", state: "running", command: "cargo test -p twodb-client", output: "running 64 tests\ntest sync::from_the_start ... ok\ntest sync::lost_replies ... ok\ntest sign_in::two_at_once ... ok" }],
  review: [{ type: "user", text: "Review the change in crates/twodb-client/src/client.rs. Look for deadlocks and for tokens that are used after they are over.", from: "From the agent above" }, { type: "step", kind: "read", title: "crates/twodb-client/src/client.rs", state: "running" }],
  invoices: [{ type: "user", text: "Move all invoices to the table `invoice_v2` and keep the numbers." }, { type: "step", kind: "read", title: "Read 6 files", state: "done" }, { type: "text", text: "The new table needs a customer for each invoice. 37 old ones have none." }],
  backups: [{ type: "user", text: "Each night at 3, check that the backup of the day is there and can be read. Tell me only if something is wrong." }, { type: "step", kind: "execute", title: "restic snapshots --latest 1", state: "done", command: "restic snapshots --latest 1", output: "ID        Time                 Host\n5f1c2a9e  2026-12-27 02:00:11  slayer" }, { type: "text", text: "The backup of last night is there. I look again at 03:00." }],
  dependencies: [{ type: "user", text: "Update all dependencies, one commit for each group." }, { type: "step", kind: "execute", title: "Ran 14 commands", state: "done" }, { type: "text", text: "All are up to date, in 5 commits. Two needed changes:\n\n| Package | From | To | Change |\n|---|---|---|---|\n| `axum` | 0.8 | 0.9 | New names of two extractors |\n| `vite` | 8.0 | 8.1 | None in our code |\n\nAll tests pass." }],
  search: [{ type: "user", text: "The search takes 400 ms with 200,000 files. Make it faster." }, { type: "step", kind: "search", title: "Searched 4 times", state: "done" }, { type: "note", tone: "danger", text: "Failed: the model could not be reached. The connection “claude” has to sign in again." }],
  board: [{ type: "user", text: "The board does not fit on a phone. Show one column at a time there." }, { type: "step", kind: "read", title: "Read 4 files", state: "done" }, { type: "note", tone: "warning", text: "The model did not answer. It is asked again." }],
  release: [{ type: "user", text: "Write the release notes for 2.0.59." }, { type: "text", text: "Done, in `docs/releases/2.0.59.md`." }],
  summary: [{ type: "user", text: "Summarize the notes of Monday." }, { type: "text", text: "- The new shell comes first.\n- Decode follows after its look is approved." }],
  cleanup: [{ type: "user", text: "Remove test data that is older than a month." }, { type: "note", text: "Stopped" }],
  "old-1": [{ type: "user", text: "Rename the tables of Fincal." }, { type: "text", text: "Done." }],
  "old-2": [{ type: "user", text: "Try the editor." }, { type: "note", text: "Stopped" }],
};
export const plan: PlanTask[] = [
  { id: "1", content: "Find why the session ends", status: "completed" },
  { id: "2", content: "Let one call renew the token", status: "completed" },
  { id: "3", content: "Run all tests of the client", status: "in_progress" },
  { id: "4", content: "Open a pull request", status: "pending" },
];
export const questions = [
  { id: "missing", text: "What should happen to invoices without a customer?", multiple: false, own: true, options: ["Make one customer “Unknown” for them", "Leave them in the old table", "Stop, I look at them first"] },
  { id: "after", text: "What should be done after moving them?", multiple: true, own: false, options: ["Compare the sums of both tables", "Make the old table read-only", "Delete the old table"] },
];
/** More than fits, with words that have no place to break. */
export const longQuestions = [
  {
    id: "long", multiple: false, own: true,
    text: "The two tables do not agree. 37 invoices have no customer, 12 have a customer who was deleted, and 4 have a sum that differs from the sum of their lines. The first one is in /Users/reez/workspace/ledger/exports/2026/invoices_without_customer_after_the_second_migration.csv. Which rule should I use for all of them?",
    options: [...Array.from({ length: 9 }, (_, i) => `Use the export of ${2017 + i} and leave out what differs, then write a line for each one into the report, so that somebody can look at it later`), "/Users/reez/workspace/ledger/exports/2026/invoices_without_customer_after_the_second_migration.csv"],
  },
];
export const commands = [
  { name: "review", description: "Look for mistakes in the changes", badge: "Saved prompt" },
  { name: "release-notes", description: "Write the notes for a version", badge: "Saved prompt" },
  { name: "compact", description: "Shorten the conversation for the model" },
  { name: "changes", description: "Shows what was changed in the folder", badge: "Decode" },
  { name: "terminal", description: "Opens the terminal", badge: "Decode" },
];
export const found = ["crates/twodb-client/src/client.rs", "crates/twodb-client/src/secrets.rs", "crates/twodb-client/tests/app/sign_in.rs", "docs/sign-in.md"];

export const runs: Run[] = [
  { id: "shell", title: "zsh", terminal: true, state: "running", started: now - 20 * MINUTE, output: "\x1b[32mreez@divine\x1b[0m \x1b[34mtwodb\x1b[0m $ git status -sb\r\n## sign-in...origin/sign-in [ahead 1]\r\n \x1b[31mM\x1b[0m crates/twodb-client/src/client.rs\r\n\x1b[32mreez@divine\x1b[0m \x1b[34mtwodb\x1b[0m $ " },
  { id: "dev", title: "pnpm dev", terminal: false, state: "running", started: now - 50 * MINUTE, output: "  VITE v8.1.2  ready in 412 ms\r\n\r\n  \x1b[32m➜\x1b[0m  Local:   http://localhost:5173/\r\n" },
  { id: "build", title: "cargo build --release", terminal: false, state: "failed", started: now - 2 * HOUR, output: "\x1b[31merror[E0382]\x1b[0m: use of moved value: `home`\r\n" },
];
export const pokes = [
  { id: "p1", text: "Check whether the build of the pull request is green", when: "When `gh pr checks 412` succeeds", done: 3, times: 20, next: now + 4 * MINUTE, paused: false },
  { id: "p2", text: "Look for new comments on the pull request", when: "Every working day at 9:00", done: 1, times: 10, next: now + 9 * HOUR, paused: true },
];
export const checkpoints = [
  { id: "c1", about: "On Android the app asks to sign in again every hour", at: now - 25 * MINUTE },
  { id: "c2", about: "Before the update of the dependencies", at: now - 3 * HOUR, other: true },
  { id: "c3", about: "By hand", at: now - DAY },
];
export const pulls = [{ title: "Client: one call renews the token, the others wait", number: "twodb#412", url: "https://example.com/pull/412", state: "Open", checks: "running" as const, about: "Needs a review · 2 comments" }];
export const requests = [
  { id: "r3", at: now - MINUTE, model: "claude-opus-4-8", input: 84_200, output: 612, ms: 8_400 },
  { id: "r2", at: now - 3 * MINUTE, model: "claude-opus-4-8", input: 81_900, output: 1_240, ms: 14_100 },
  { id: "r1", at: now - 6 * MINUTE, model: "claude-opus-4-8", input: 76_300, output: 380, ms: 6_200 },
];
export const notes = "Ask Maya whether the old phones still need the short token.\n\nRelease only after the review.";

export const instructions = "Write short sentences.\nRun the tests of what you changed before you say that it works.\nNever push to main without asking.";
const shared = (id: string, about: string, text: string, more: Partial<Shared> = {}): Shared => ({ id, name: id, about, text, enabled: true, by: "Reez", at: now - 4 * DAY, ...more });
export const prompts = [shared("review", "Look for mistakes in the changes", "Review @diff. List real mistakes first, with file and line. $ARGUMENTS"), shared("release-notes", "Write the notes for a version", "Write the release notes for $1. Short, for users.", { by: "Maya", at: now - 9 * DAY })];
export const skills = [
  shared("write-migration", "When a table of a plugin changes", "1. Read the schema.\n2. Add a step to `r.migration`.\n3. Test it with old data."),
  shared("browser-test", "When a page has to be checked in a real browser", "Start the page, then use `scripts/look.mjs`.", { by: "Maya" }),
  shared("deploy", "When a version has to go live", "Push a tag, wait for the image, then deploy.", { enabled: false }),
];
export const servers = [
  { ...shared("github", "https://api.githubcopilot.com/mcp", ""), missing: [] as string[], secrets: ["GITHUB_TOKEN"] },
  { ...shared("postgres", "npx -y @modelcontextprotocol/server-postgres", ""), missing: ["DATABASE_URL"], secrets: [] },
];
export const subagents = [shared("reviewer", "Looks for mistakes in a change, and changes nothing", "You review code. Do not change files."), shared("researcher", "Reads much and answers in a few lines", "Search widely, answer briefly.", { by: "Maya" })];
export const memory = [
  { id: "m1", title: "Work directly on main, no branches", of: "Folder twodb", text: "The user wants commits on main, without pull requests.", by: "Decode", at: now - 2 * DAY },
  { id: "m2", title: "Tests need Chromium from Nix", of: "Folder twodb", text: "Set CHROMIUM=/run/current-system/sw/bin/chromium.", by: "Decode", at: now - 6 * DAY },
  { id: "m3", title: "Answer in short sentences", of: "Everybody", text: "Reez prefers short answers.", by: "Reez", at: now - 12 * DAY },
];

/** Of the accounts in TwoRouter, by the first part of the model. One that is not in here has no quota. */
export const quotas: Record<string, { checked: number; problem?: string; windows: { name: string; used: number; resets: number }[] }> = {
  claude: { checked: now - 4 * MINUTE, windows: [{ name: "5 hours", used: 0.42, resets: now + 3 * HOUR }, { name: "Week", used: 0.78, resets: now + 4 * DAY }, { name: "Week, Opus", used: 0.93, resets: now + 4 * DAY }] },
  codex: { checked: now - 2 * DAY, problem: "It could not be checked. Sign in to codex again in TwoRouter.", windows: [] },
};
