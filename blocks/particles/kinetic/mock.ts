// Made-up data. The names of actions, events and steps are those of `plugins/kinetic`.
import type { ExpressionSuggestion, JsonSchema } from "../../src";
import type { Approval, Credential, Did, Folder, Graph, Problem, Project, Run, Workflow } from "./types";

const SECOND = 1000;
const now = Date.now();

export const me = "Asha Rao";
export const people = ["Asha Rao", "Ben Mehta", "Chris Weber"];
export const spaces = ["Customers", "Engineering", "Everybody"];
export const projects: Project[] = [
  { id: "support", name: "Customer support", space: "Customers" },
  { id: "platform", name: "Platform", space: "Engineering" },
  { id: "office", name: "Office", space: "Everybody" },
  { id: "hiring", name: "Hiring", space: "Everybody" },
];
export const folders: Folder[] = [
  { id: "phone", project: "support", name: "Phone" },
  { id: "templates", project: "support", name: "Answers" },
  { id: "releases", project: "platform", name: "Releases" },
  { id: "integrations", project: "platform", name: "Integrations" },
  { id: "github", project: "platform", parent: "integrations", name: "GitHub" },
];

export const workflows: Workflow[] = [
  { id: "support-mail", project: "support", name: "Mails become tickets", description: "Sorts mail to support, makes tickets and drafts answers", is: "on", version: 7, changed: true, runsAs: "Asha Rao", last: { state: "waiting", when: "4 min ago" } },
  { id: "release-check", project: "platform", folder: "releases", name: "Nightly release check", description: "Builds new releases and hands them to the rollout", is: "on", version: 12, runsAs: "Ben Mehta", last: { state: "failed", when: "02:00" }, next: "Tomorrow, 02:00" },
  { id: "due-today", project: "office", name: "What is due today", description: "A message in Cord with the tickets of the day", is: "on", version: 3, runsAs: "Asha Rao", last: { state: "done", when: "09:00" }, next: "Tomorrow, 09:00" },
  { id: "weekly", project: "office", name: "Weekly numbers", description: "Collects the figures of the week for the team", is: "draft" },
  { id: "sms", project: "support", folder: "phone", name: "Missed call to SMS", description: "Answers a missed call with a short message", is: "off", version: 2, runsAs: "Chris Weber", last: { state: "done", when: "12 Dec" } },
  { id: "rollout", project: "platform", folder: "releases", name: "Rollout", description: "Started by other workflows", is: "on", version: 5, runsAs: "Ben Mehta", last: { state: "done", when: "Yesterday" } },
  { id: "issues", project: "platform", folder: "github", name: "GitHub issues to Tacktick", description: "One ticket for each new issue", is: "paused", why: "Switched off after 20 failures in a row", version: 4, runsAs: "Ben Mehta", last: { state: "failed", when: "28 Dec" } },
];

export const actions: { id: string; title: string; about: string; schema: JsonSchema; choices?: string[] }[] = [
  {
    id: "tacktick.ticket.create", title: "Create a ticket", about: "A new ticket on a board", choices: ["board", "assignee"],
    schema: { type: "object", required: ["board", "title"], properties: { board: { type: "string", title: "Board" }, title: { type: "string", title: "Title" }, text: { type: "string", title: "Text", description: "Markdown works" }, priority: { enum: ["high", "normal", "low"], title: "Priority" }, assignee: { type: "string", title: "Assignee" } } },
  },
  { id: "tacktick.ticket.change", title: "Change a ticket", about: "Its title, status or another field", schema: { type: "object", required: ["ticket"], properties: { ticket: { type: "string", title: "Ticket" }, title: { type: "string", title: "Title" } } } },
  { id: "tacktick.ticket.list", title: "Find tickets", about: "By board, status and time", schema: { type: "object", properties: { text: { type: "string", title: "Text" } } } },
  { id: "tacktick.ticket.comment", title: "Comment on a ticket", about: "Writes a comment", schema: { type: "object", required: ["ticket", "text"], properties: { ticket: { type: "string", title: "Ticket" }, text: { type: "string", title: "Text" } } } },
  {
    id: "engage.mail.send", title: "Send a mail", about: "From an account of whoever publishes the workflow", choices: ["account"],
    schema: { type: "object", required: ["account", "to", "subject", "text"], properties: { account: { type: "string", title: "Account" }, to: { type: "string", title: "To" }, subject: { type: "string", title: "Subject" }, text: { type: "string", title: "Text" }, reply_to: { type: "string", title: "Answer to" } } },
  },
  { id: "engage.mail.find", title: "Find mail", about: "Conversations, the newest first", schema: { type: "object", properties: { text: { type: "string", title: "Text" } } } },
  { id: "engage.event.save", title: "Create an appointment", about: "In one of your calendars", schema: { type: "object", properties: { title: { type: "string", title: "Title" } } } },
  { id: "cord.post", title: "Write in a chat", about: "As whoever publishes the workflow", choices: ["chat"], schema: { type: "object", required: ["chat", "text"], properties: { chat: { type: "string", title: "Chat" }, text: { type: "string", title: "Text" } } } },
];
export const events = [
  { id: "engage.mail.received", title: "Mail received", about: "In an account of whoever publishes the workflow" },
  { id: "engage.sms.received", title: "SMS received", about: "On a phone of whoever publishes the workflow" },
  { id: "tacktick.ticket.created", title: "Ticket created", about: "On any board of the space" },
  { id: "tacktick.ticket.changed", title: "Ticket changed", about: "Its title, status, assignee or another field" },
  { id: "tacktick.ticket.closed", title: "Ticket closed", about: "Done or cancelled" },
  { id: "cord.message.sent", title: "Message sent", about: "In a chat of whoever publishes the workflow" },
  { id: "kinetic.run.ended", title: "Run ended", about: "Of another workflow in this space" },
];
/** What the pickers of the settings offer. */
export const choices: Record<string, string[]> = {
  board: ["Support", "Product", "Website"],
  assignee: people,
  account: ["support@unpatch.io", "asha@unpatch.io"],
  chat: ["Support", "Releases", "Everybody"],
  machine: ["divine", "trinity", "ace"],
  servers: ["github", "linear", "sentry"],
  skills: ["support-voice", "plain-words", "release-notes"],
  workflow: ["Rollout", "What is due today", "Missed call to SMS"],
};
export const templates = [
  { value: "none", label: "Nothing", about: "An empty canvas" },
  { value: "mail", label: "Mails become tickets", about: "Asks a model whether a mail needs work, and makes a ticket" },
  { value: "due", label: "What is due today", about: "A message each morning with the tickets of the day" },
];

const support: Graph = {
  triggers: [{ id: "mail", x: 0, y: 100, on: { kind: "event", event: "engage.mail.received", when: "{{ trigger.message.to == 'support@unpatch.io' }}" } }],
  steps: [
    { id: "sort", name: "sort", x: 320, y: 100, tries: 2, does: { kind: "ask", model: "claude/claude-sonnet-5", prompt: "What is this mail about?\n\nSubject: {{ trigger.message.subject }}\n\n{{ trigger.message.text }}", answer: [{ name: "kind", kind: "enum", options: ["bug", "question", "other"], about: "What they want", needed: true }, { name: "summary", kind: "string", about: "In one sentence", needed: true }] } },
    { id: "kind", name: "kind", x: 640, y: 100, does: { kind: "switch", cases: [{ name: "bug", test: "{{ steps.sort.kind == 'bug' }}" }, { name: "question", test: "{{ steps.sort.kind == 'question' }}" }] } },
    { id: "ticket", name: "ticket", x: 960, y: 0, does: { kind: "action", action: "tacktick.ticket.create", input: { board: "Support", title: "{{ steps.sort.summary }}", text: "From {{ trigger.message.from }}", priority: "high" } } },
    { id: "tell", name: "tell", x: 1280, y: 0, if_failed: "go_on", does: { kind: "action", action: "cord.post", input: { chat: "Support", text: "New bug: {{ steps.ticket.url }}" } } },
    { id: "draft", name: "draft_answer", x: 960, y: 180, does: { kind: "agent", model: "claude/claude-opus-5", prompt: "Write an answer to this mail:\n\n{{ trigger.message.text }}", instructions: "Look for similar tickets first. Be short and friendly, and never promise a date.", actions: ["tacktick.ticket.list", "engage.mail.find"], servers: ["github"], skills: ["support-voice"], commands: false, answer: [{ name: "text", kind: "string", about: "The answer, as Markdown", needed: true }], rounds: 30 } },
    { id: "check", name: "check", x: 1280, y: 180, does: { kind: "approval", text: "Send this answer to **{{ trigger.message.from }}**?\n\n{{ steps.draft_answer.text }}", tell: ["Asha Rao", "Ben Mehta"], ends: true } },
    { id: "send", name: "send", x: 1600, y: 180, does: { kind: "action", action: "engage.mail.send", input: { account: "support@unpatch.io", to: "{{ trigger.message.from }}", subject: "Re: {{ trigger.message.subject }}", text: "{{ steps.draft_answer.text }}" } } },
  ],
  lines: [
    { from: "mail", to: "sort" },
    { from: "sort", to: "kind" },
    { from: "kind", way: "bug", to: "ticket" },
    { from: "kind", way: "question", to: "draft" },
    { from: "ticket", to: "tell" },
    { from: "draft", to: "check" },
    { from: "check", to: "send" },
  ],
  notes: [{ id: "note", x: 320, y: 220, width: 240, height: 100, text: "Anything that is neither a bug nor a question stays in the inbox." }],
};
const release: Graph = {
  triggers: [
    { id: "night", x: 0, y: 0, on: { kind: "schedule", every: "week", time: "02:00", days: [1, 2, 3, 4, 5], cron: "0 2 * * 1-5", says: "Mon to Fri, 02:00" } },
    { id: "hook", x: 0, y: 100, on: { kind: "webhook", signed: true } },
    { id: "hand", x: 0, y: 200, on: { kind: "call", input: [{ name: "tag", kind: "string", about: "Only this release", needed: false }, { name: "deploy", kind: "boolean", about: "Roll it out too", needed: true }] } },
  ],
  steps: [
    { id: "releases", name: "releases", x: 320, y: 100, tries: 3, does: { kind: "http", method: "GET", url: "https://api.github.com/repos/unpatch/twodb/releases", credential: "GitHub", query: { per_page: "10" }, headers: { Accept: "application/vnd.github+json" }, body: null } },
    { id: "any_new", name: "any_new", x: 640, y: 100, does: { kind: "if", test: "{{ steps.releases.body | length > 0 }}" } },
    { id: "each", name: "each_release", x: 960, y: 0, if_failed: "other_way", does: { kind: "for_each", list: "{{ steps.releases.body }}", at_once: 2, result: "{{ steps.summary.line }}" } },
    { id: "build", name: "build", x: 980, y: 110, inside: "each", does: { kind: "command", command: 'git fetch --tags\ngit checkout "$TAG"\njust build', env: { TAG: "{{ entry.tag_name }}" }, secrets: { REGISTRY_TOKEN: "Registry" }, folder: "~/builds/twodb", machine: "divine" } },
    { id: "summary", name: "summary", x: 1300, y: 110, inside: "each", does: { kind: "code", code: "const size = input.output.match(/(\\d+) MB/)?.[1];\nreturn { line: `${input.tag}: ${size ?? \"?\"} MB` };\n", input: { tag: "{{ entry.tag_name }}", output: "{{ steps.build.output }}" }, secrets: {}, machine: "" } },
    { id: "report", name: "report", x: 1660, y: 0, does: { kind: "set", values: { title: "Release check", lines: "{{ steps.each_release }}" } } },
    { id: "deploy", name: "deploy", x: 1980, y: 0, does: { kind: "workflow", workflow: "Rollout", input: { lines: "{{ steps.report.lines }}" }, wait: true } },
    { id: "give_up", name: "give_up", x: 1660, y: 130, does: { kind: "fail", text: "A release could not be built: {{ steps.each_release.error }}" } },
    { id: "quiet", name: "wait_for_one", x: 960, y: 300, does: { kind: "wait", until: "event", value: "", event: "tacktick.ticket.closed" } },
    { id: "gather", name: "gather", x: 2300, y: 100, does: { kind: "merge", how: "together" } },
  ],
  lines: [
    { from: "night", to: "releases" },
    { from: "hook", to: "releases" },
    { from: "hand", to: "releases" },
    { from: "releases", to: "any_new" },
    { from: "any_new", way: "true", to: "each" },
    { from: "any_new", way: "false", to: "quiet" },
    { from: "build", to: "summary" },
    { from: "each", to: "report" },
    { from: "each", way: "failed", to: "give_up" },
    { from: "report", to: "deploy" },
    { from: "deploy", to: "gather" },
    { from: "quiet", to: "gather" },
  ],
  notes: [],
};
const due: Graph = {
  triggers: [{ id: "morning", x: 0, y: 0, on: { kind: "schedule", every: "week", time: "09:00", days: [1, 2, 3, 4, 5], cron: "0 9 * * 1-5", says: "Mon to Fri, 09:00" } }],
  steps: [
    { id: "find", name: "find", x: 320, y: 0, does: { kind: "action", action: "tacktick.ticket.list", input: { text: "due:today" } } },
    { id: "any", name: "any", x: 640, y: 0, does: { kind: "if", test: "{{ steps.find.tickets | length > 0 }}" } },
    { id: "post", name: "post", x: 960, y: 0, does: { kind: "action", action: "cord.post", input: { chat: "Everybody", text: "{{ steps.find.tickets | length }} tickets are due today." } } },
  ],
  lines: [{ from: "morning", to: "find" }, { from: "find", to: "any" }, { from: "any", way: "true", to: "post" }],
  notes: [],
};
const empty: Graph = { triggers: [], steps: [], lines: [], notes: [] };
export const graphOf = (workflow: string, state?: string | null): Graph => (state === "empty" || workflow === "weekly" ? empty : workflow === "release-check" ? release : workflow === "support-mail" ? support : due);

/** Only with `?state=problems`. */
export const problems: Problem[] = [
  { step: "sort", field: "prompt", text: "“{{ trigger.message.txt }}” does not exist. Do you mean text?", stops: true },
  { step: "ticket", field: "input.board", text: "Choose a board.", stops: true },
  { step: "send", text: "If the server stops in the middle of it, the mail could be sent twice.", stops: false },
];
export const suggestions: ExpressionSuggestion[] = [
  { path: "trigger.message.subject", kind: "text", sample: "Export fails with a blank page" },
  { path: "trigger.message.from", kind: "text", sample: "mira@northwind.example" },
  { path: "trigger.message.text", kind: "text", sample: "Hello, since yesterday the export…" },
  { path: "steps.sort.kind", kind: "text", sample: "question" },
  { path: "steps.sort.summary", kind: "text", sample: "Asks how to export all boards" },
  { path: "steps.releases.body", kind: "list", sample: "3 entries" },
];
export const previews: Record<string, string> = {
  prompt: "What is this mail about? Subject: Export of all boards…",
  "input.title": "Asks how to export all boards",
  "input.text": "From mira@northwind.example",
  "cases.0": "false",
  "cases.1": "true",
  test: "true",
  list: "3 entries",
  when: "true",
};

export const runs: Run[] = [
  { id: "r-wait", workflow: "support-mail", state: "waiting", by: "By an event", when: "4 min ago", version: 7, about: "Waits for an approval" },
  { id: "r-run", workflow: "release-check", state: "running", by: "By Ben Mehta", when: "Just now", version: 12 },
  { id: "r-line", workflow: "release-check", state: "queued", by: "By a webhook", when: "Just now", version: 12 },
  { id: "r-done", workflow: "support-mail", state: "done", by: "By an event", when: "26 min ago", took: 9400, version: 7 },
  { id: "r-due", workflow: "due-today", state: "done", by: "By schedule", when: "09:00", took: 1240, version: 3 },
  { id: "r-fail", workflow: "release-check", state: "failed", by: "By schedule", when: "02:00", took: 312_000, version: 12, about: "build: the command ended with code 101" },
  { id: "r-stop", workflow: "support-mail", state: "stopped", by: "Test", when: "Yesterday", took: 21_000, about: "Stopped by Asha Rao" },
  ...["28 Dec, 18:20", "28 Dec, 18:05", "28 Dec, 17:50"].map((when, i): Run => ({ id: `r-issue-${i}`, workflow: "issues", state: "failed", by: "By schedule", when, took: 1100 + i * 40, version: 4, about: "The chat does not exist any more" })),
  ...Array.from({ length: 27 }, (_, i): Run => {
    const w = (["support-mail", "due-today", "rollout", "sms"] as const)[i % 4]!;
    return { id: `r-${i}`, workflow: w, state: i % 9 === 5 ? "failed" : "done", by: w === "due-today" ? "By schedule" : w === "rollout" ? "By another workflow" : "By an event", when: `${29 - Math.floor(i / 3)} Dec`, took: 900 + ((i * 7919) % 60_000), version: 2 + (i % 4), about: i % 9 === 5 ? "The service did not answer in time" : undefined };
  }),
];

const mail = { message: { from: "mira@northwind.example", to: "support@unpatch.io", subject: "Export of all boards", text: "Hello,\n\nis there a way to export all boards at once?\n\nMira" } };
/** The steps of a run, each some seconds after the one before. */
const chain = (start: number, all: (Omit<Did, "id"> & { id?: string; took?: number })[]): Did[] => {
  let at = start;
  return all.map(({ took, ...d }): Did => {
    const begun = d.state === "skipped" || d.state === "ready" ? undefined : at;
    if (took) at += took;
    return { id: d.id ?? d.step, ...d, started: begun, ended: begun !== undefined && took ? begun + took : undefined };
  });
};
const answer = "Hello Mira,\n\nyes: open **Boards**, press **⋯** and choose **Export all**. You get one file for each board.\n\nBest regards";
const answered = [
  { step: "mail", state: "done", took: 20, output: mail },
  { step: "sort", state: "done", took: 1800, tries: 2, input: { model: "claude/claude-sonnet-5", prompt: "What is this mail about?…" }, output: { kind: "question", summary: "Asks how to export all boards" } },
  { step: "kind", state: "done", took: 4, way: "question", output: { way: "question" } },
  { step: "ticket", state: "skipped" },
  { step: "tell", state: "skipped" },
  { step: "draft", state: "done", took: 7200, input: { prompt: "Write an answer to this mail…" }, output: { text: answer } },
] satisfies Parameters<typeof chain>[1];
const built = (round: number, tag: string): Parameters<typeof chain>[1] => [
  { id: `build-${round}`, step: "build", round: String(round), state: "done", took: 84 * SECOND, output: { code: 0, output: `Finished ${tag}, 48 MB` } },
  { id: `summary-${round}`, step: "summary", round: String(round), state: "done", took: 320, output: { line: `${tag}: 48 MB` } },
];
const begun: Parameters<typeof chain>[1] = [
  { step: "night", state: "done", took: 5, output: { at: "2026-12-30T02:00:00+05:30" } },
  { step: "releases", state: "done", took: 640, input: { method: "GET", url: "https://api.github.com/repos/unpatch/twodb/releases" }, output: { status: 200, body: [{ tag_name: "v2.0.78" }, { tag_name: "v2.0.77" }, { tag_name: "v2.0.76" }] } },
  { step: "any_new", state: "done", took: 3, way: "true", output: true },
];
const later = (states: Did["state"], ids: string[]) => ids.map((step) => ({ step, state: states }));
export const didOf = (run: Run): Did[] => {
  if (run.state === "queued") return [];
  if (run.workflow === "release-check") {
    const failed = run.state === "failed";
    const all = chain(now - (failed ? 8 * 3600 : 128) * SECOND, [
      ...begun,
      ...built(0, "v2.0.78"),
      failed
        ? { id: "build-1", step: "build", round: "1", state: "failed", took: 61 * SECOND, tries: 2, error: "The command ended with code 101.\nerror: could not compile `twodb-client`", input: { command: "just build", TAG: "v2.0.77" }, output: { code: 101, output: "error[E0433]: failed to resolve: use of undeclared crate" } }
        : { id: "build-1", step: "build", round: "1", state: "running", about: "On divine" },
      failed ? { id: "summary-1", step: "summary", round: "1", state: "skipped" } : { id: "summary-1", step: "summary", round: "1", state: "ready" },
      ...later(failed ? "skipped" : "ready", ["quiet", "report", "deploy", "gather", "give_up"]).map((s) => (s.step === "quiet" ? { ...s, state: "skipped" as const } : failed && s.step === "give_up" ? { ...s, state: "failed" as const, took: 2, error: "A release could not be built." } : s)),
    ]);
    const loop: Did = { id: "each", step: "each", state: failed ? "failed" : "running", rounds: 3, started: all[3]!.started, ended: failed ? all.find((d) => d.id === "build-1")!.ended : undefined, ...(failed ? { error: "Round 2 failed.", way: "failed" } : {}) };
    return [...all.slice(0, 3), loop, ...all.slice(3)];
  }
  const { state } = run;
  if (run.workflow !== "support-mail")
    return chain(now - 3600 * SECOND, [
      { step: "morning", state: "done", took: 4, output: { at: "2026-12-31T09:00:00+05:30" } },
      { step: "find", state: "done", took: 180, output: { tickets: [{ number: "T-184", title: "Export all boards at once" }] } },
      { step: "any", state: "done", took: 3, way: "true", output: true },
      state === "failed" ? { step: "post", state, took: 900, error: run.about } : { step: "post", state: "done", took: 210, output: { id: "msg_20c1" } },
    ]);
  if (state === "failed") return chain(now - 3600 * SECOND, [...answered.slice(0, 5), { step: "draft", state, took: 30 * SECOND, tries: 3, error: run.about }, ...later("skipped", ["check", "send"])]);
  const rest: Parameters<typeof chain>[1] =
    state === "waiting" ? [{ step: "check", state, about: "Waits for an approval" }, { step: "send", state: "ready" }]
    : state === "stopped" ? [{ step: "check", state, took: 12 * SECOND }, { step: "send", state: "skipped" }]
    : [{ step: "check", state: "done", took: 180 * SECOND, output: { approved: true, by: "Ben Mehta", note: "" } }, { step: "send", state: "done", took: 410, output: { id: "msg_81f2", sent: true } }];
  return chain(now - (state === "waiting" ? 260 : 1600) * SECOND, [...answered, ...rest]);
};
/** What the agent did, as the log of its step. */
export const agentLog = {
  task: `Write an answer to this mail:\n\n${mail.message.text}`,
  thoughts: "I should look whether somebody asked this before, then answer in the voice of support.",
  calls: [
    { name: "Tacktick: Find tickets", given: { text: "export all boards" }, result: "2 tickets: T-184 Export all boards at once (done), T-90 Export is slow (open)" },
    { name: "github: search code", given: { query: "exportAll repo:unpatch/twodb" }, result: "webapp/layers-ui/src/ExportAll.tsx" },
  ],
  read: 18_420,
  wrote: 612,
};

export const approvals: Approval[] = [
  { id: "a1", name: "Mails become tickets", run: "r-wait", asked: "4 min ago", until: "tomorrow, 10:12", text: `Send this answer to **mira@northwind.example**?\n\n${answer.split("\n").map((l) => `> ${l}`).join("\n")}` },
  { id: "a2", name: "Rollout", run: "r-run", asked: "1 h ago", text: "Roll out **v2.0.78** to app.twodb.io?\n\n- 3 plugins changed\n- All tests passed" },
];
export const answers: Approval[] = [
  { id: "a3", name: "Mails become tickets", run: "r-done", asked: "", text: "Send this answer to tom@fabrikam.example?", answer: { yes: true, by: "Ben Mehta", at: "26 min ago" } },
  { id: "a4", name: "Rollout", run: "r-2", asked: "", text: "Roll out v2.0.76 to app.twodb.io?", answer: { yes: false, by: "Asha Rao", at: "Yesterday", note: "Wait for the fix of the export." } },
  { id: "a5", name: "Mails become tickets", run: "r-4", asked: "", text: "Send this answer to li@contoso.example?", answer: { yes: null, at: "28 Dec" } },
];

export const credentials: Credential[] = [
  { id: "github", name: "GitHub", kind: "bearer", hosts: ["api.github.com"], usedBy: ["Nightly release check", "GitHub issues to Tacktick"], by: "Ben Mehta", when: "4 Dec" },
  { id: "registry", name: "Registry", kind: "plain", hosts: [], usedBy: ["Nightly release check"], by: "Ben Mehta", when: "4 Dec" },
  { id: "shop", name: "Shop API", kind: "header", hosts: ["shop.example.com"], usedBy: [], by: "Asha Rao", when: "19 Nov" },
  { id: "status", name: "Status page", kind: "basic", hosts: ["status.unpatch.io"], usedBy: ["Rollout"], by: "Chris Weber", when: "2 Nov" },
];
export const kindsOfCredential = {
  bearer: { label: "Bearer token", about: "Sent as Authorization: Bearer …. Most services want this." },
  basic: { label: "User and password", about: "Sent as Authorization: Basic …." },
  header: { label: "Own header", about: "Such as X-Api-Key." },
  plain: { label: "Plain", about: "For signatures of webhooks, code and commands." },
};
export const versions = [
  { number: 7, by: "Asha Rao", at: "Today, 08:14", note: "Asks before an answer is sent" },
  { number: 6, by: "Ben Mehta", at: "22 Dec, 17:40", note: "Messages in Cord" },
  { number: 5, by: "Asha Rao", at: "18 Dec, 11:02", note: "" },
  { number: 4, by: "Asha Rao", at: "9 Dec, 09:30", note: "First one with a model" },
];

