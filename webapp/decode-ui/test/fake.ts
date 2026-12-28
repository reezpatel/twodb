import type { AgentInfo, LogItem, OptionInfo, SessionInfo, SessionQuota, ToolCall } from "@twodb/agent-chat/api";
import { HostError } from "@twodb/app-kit/lib";
import type { Overview } from "../src/api/decode.ts";
import type { DecodeHost, HubHost, Line, WorkerPlace } from "../src/host.ts";

const now = Date.now();
const person = { from: "person", device: "Mac" } as const;
type Params = Record<string, any>;
const choice = (value: string, name: string) => ({ value, name, context: null, thinks: false });
const problem = (code: string, message: string, data?: unknown) => Object.assign(new Error(message), { code, data });

/** A worker inside of the page. It does what the real one does, as far as the screens can see it. */
export class FakeWorker {
  sessions = new Map<string, SessionInfo>();
  logs = new Map<string, LogItem[]>();
  notes = new Map<string, { text: string; version: number }>();
  pokes: Params[] = [];
  asked: { method: string; params: Params }[] = [];
  up = true;
  /** From before tags and quotas. */
  old = false;
  readonly place: WorkerPlace;
  private lines = new Set<{ say: (o: object) => void; cut: () => void; watch?: number; open: Map<number, string> }>();
  private runs = new Map<string, any>();

  constructor(place: WorkerPlace) {
    this.place = place;
  }
  add(over: Partial<SessionInfo> & { id: string }, ...log: LogItem[]) {
    const options: OptionInfo[] = [{ id: "model", name: "Model", category: "model", value: "a", choices: [{ value: "a", name: "claude/Opus", context: 1_000_000, thinks: true }, { value: "b", name: "ollama/GPT-OSS", context: 131_000, thinks: false }] }];
    this.sessions.set(over.id, { parent: null, agent: "decode", folder: "/home/me/twodb", title: "", status: "new", about: null, until: null, retrying: false, tag: null, created: now, used: now, last: log.length, seen: 0, archived: false, queue: [], options, context: { used: 48_200, size: 200_000, cost: 0.42 }, pokes: 0, next_poke: null, jobs: 0, ...over });
    this.logs.set(over.id, log);
    this.say(over.id);
  }
  change(id: string, more: Partial<SessionInfo>) {
    this.sessions.set(id, { ...this.sessions.get(id)!, ...more });
    this.say(id);
  }
  log(id: string, ...items: LogItem[]) {
    const log = this.logs.get(id)!;
    for (const item of items) {
      log.push(item);
      const n = log.length;
      this.pieces(id, { kind: "log", first: n, entries: [{ n, at: Date.now(), item }] });
    }
    this.change(id, { last: log.length, used: Date.now() });
  }
  live(id: string, of: string, text: string, thinking = false) {
    this.pieces(id, { kind: "live", of, text, thinking });
  }
  cut() {
    for (const l of [...this.lines]) l.cut();
  }
  private pieces(id: string, piece: object) {
    for (const l of this.lines) for (const [n, s] of l.open) if (s === id) l.say({ method: "kernel.piece", params: { id: n, piece } });
  }
  private say(id: string) {
    const session = this.sessions.get(id);
    for (const l of this.lines) if (l.watch) l.say({ method: "kernel.piece", params: { id: l.watch, piece: session ? { kind: "changed", session } : { kind: "deleted", id } } });
  }

  connect(): Line {
    if (!this.up) throw new HostError("offline", "It cannot be reached.");
    let message = (_: string) => {};
    let close = () => {};
    let over = false;
    const l = { say: (o: object) => void queueMicrotask(() => over || message(JSON.stringify({ jsonrpc: "2.0", ...o }))), cut: () => (over || ((over = true), this.lines.delete(l), close()), undefined), watch: undefined as number | undefined, open: new Map<number, string>() };
    this.lines.add(l);
    return {
      close: l.cut,
      onMessage: (f) => void (message = f),
      onClose: (f) => void (close = f),
      send: (text) => {
        const { id, method, params } = JSON.parse(text) as { id: number; method: string; params: Params };
        if (method === "kernel.cancel") return void l.open.delete(params["id"]);
        this.asked.push({ method, params });
        if (method === "worker.session.watch") {
          l.watch = id;
          return l.say({ method: "kernel.piece", params: { id, piece: { kind: "all", sessions: [...this.sessions.values()].filter((s) => !s.archived) } } });
        }
        if (method === "worker.session.open") {
          const log = this.logs.get(params["session"]);
          if (!log) return l.say({ id, error: { code: -32000, message: "Gone.", data: { code: "worker.session_missing" } } });
          const from = Math.max(params["after"], params["most"] ? log.length - params["most"] : 0);
          if (log.length > from) l.say({ method: "kernel.piece", params: { id, piece: { kind: "log", first: from + 1, entries: log.slice(from).map((item, i) => ({ n: from + i + 1, at: now, item })) } } });
          l.open.set(id, params["session"]);
          return l.say({ method: "kernel.piece", params: { id, piece: { kind: "ready" } } });
        }
        if (method === "worker.run.watch") {
          const data = btoa("\x1b[32m$\x1b[0m cargo test\r\nrunning 12 tests\r\n");
          l.say({ method: "kernel.piece", params: { id, piece: { kind: "output", at: 0, data } } });
          this.runs.set("say " + params["run"], (t: string) => l.say({ method: "kernel.piece", params: { id, piece: { kind: "output", at: 1000, data: btoa(t) } } }));
          return;
        }
        void Promise.resolve()
          .then(() => this.answer(method, params))
          .then(
            (result) => l.say({ id, result: result ?? null }),
            (e) => l.say({ id, error: { code: -32000, message: e.message, data: { code: e.code ?? "internal", data: e.data } } }),
          );
      },
    };
  }

  quota: SessionQuota | null = {
    account: "claude", model: "a", checked: now - 120_000, problem: null,
    limits: [{ name: "5 hours", unit: "percent", used: 34, limit: 100, left: 66, resets: now + 7_200_000 }, { name: "Week", unit: "percent", used: 82, limit: 100, left: 18, resets: now + 3 * 86_400_000 }, { name: "Opus, week", unit: "percent", used: 96, limit: 100, left: 4, resets: now + 3 * 86_400_000 }],
  };
  folders = [{ path: "/home/me/twodb", name: "twodb", git: true, missing: false }, { path: "/home/me/infra", name: "infra", git: true, missing: false }];
  /** What is still to be told of installing the editor. */
  editor: Params[] = [];
  private answer(method: string, p: Params): unknown {
    const s = p["session"] ? this.sessions.get(p["session"]) : undefined;
    switch (method.slice("worker.".length)) {
      case "info":
        return { id: this.place.id, name: this.place.name, system: "linux", version: "0.1.0", commands: this.place.commands, home: "/home/me" };
      case "agent.list":
        return [{ id: "decode", name: "Decode", ready: true, version: "0.1.0", problem: null }, { id: "claude", name: "Claude Code", ready: false, version: null, problem: "Install Node 22 or newer." }] satisfies AgentInfo[];
      case "folder.list":
        return this.folders;
      case "folder.browse":
      {
        const path = (p["path"] ?? "~").replace(/^~/, "/home/me");
        if (path.includes("missing")) throw problem("worker.path_wrong", `${path}: There is no such folder.`);
        return { path, parent: "/home", folders: path === "/home/me" ? ["infra", "notes", "twodb"] : [] };
      }
      case "folder.add":
        {
        const added = { path: p["path"], name: p["path"].split("/").at(-1), git: false, missing: false };
        this.folders.push(added);
        return added;
      }
      case "editor.prepare":
        // Each time it is asked, it is a step further.
        return this.editor.shift() ?? { ready: true, got: 0, size: 0 };
      case "session.create":
        this.add({ id: "s" + (this.sessions.size + 1), agent: p["agent"], folder: p["folder"] });
        for (const [option, value] of p["options"] ?? []) this.answer("worker.session.set_option", { session: "s" + this.sessions.size, option, value });
        return [...this.sessions.values()].at(-1);
      case "session.list":
        return [...this.sessions.values()].filter((s) => p["archived"] || !s.archived);
      case "session.prompt":
        if (s!.status === "working") this.change(s!.id, { queue: [...s!.queue, { id: p["id"], parts: p["parts"] }] });
        else {
          this.change(s!.id, { status: "working", about: "Thinks", title: s!.title || p["parts"].map((x: Params) => x["text"] ?? "").join("").slice(0, 40) });
          this.log(s!.id, { type: "user", parts: p["parts"], from: person });
        }
        return this.sessions.get(s!.id);
      case "session.change_queue":
        return this.change(s!.id, { queue: p["parts"].length ? s!.queue.map((q) => (q.id === p["id"] ? { ...q, parts: p["parts"] } : q)) : s!.queue.filter((q) => q.id !== p["id"]) });
      case "session.cancel":
        this.change(s!.id, { status: "stopped", about: null });
        return this.log(s!.id, { type: "end", status: "stopped", why: null });
      case "session.answer":
        this.log(s!.id, { type: "answered", question: p["question"], answers: p["answers"], by: "Mac" });
        return this.change(s!.id, { status: "working", about: "Goes on" });
      case "session.seen":
        return this.change(s!.id, { seen: Math.max(s!.seen, p["n"]) });
      case "session.set_tag":
        return this.change(s!.id, { tag: p["tag"] });
      case "session.quota":
        if (this.old) throw problem("method_not_found", "There is no method worker.session.quota.");
        return this.quota;
      case "session.rename":
        return this.change(s!.id, { title: p["title"] });
      case "session.archive":
        return this.change(s!.id, { archived: p["archived"] });
      case "session.delete":
        this.sessions.delete(p["session"]);
        this.logs.delete(p["session"]);
        return this.say(p["session"]);
      case "session.set_option":
        this.change(s!.id, { options: s!.options.map((o) => (o.id === p["option"] ? { ...o, value: p["value"] } : o)) });
        return this.sessions.get(s!.id);
      case "session.notes":
        return this.notes.get(s!.id) ?? { text: "", version: 0 };
      case "session.write_notes": {
        const old = this.notes.get(s!.id) ?? { text: "", version: 0 };
        if (old.version !== p["version"]) throw problem("worker.notes_changed", "These notes were changed.");
        this.notes.set(s!.id, { text: p["text"], version: old.version + 1 });
        return this.notes.get(s!.id);
      }
      case "session.pokes":
        return this.pokes;
      case "session.poke":
        this.pokes.push({ id: String(this.pokes.length + 1), prompt: p["prompt"], when: "in 30 minutes", times: p["times"], done: 0, paused: false, next: now + 1_800_000 });
        return this.pokes;
      case "session.change_poke":
        this.pokes = p["change"] === "delete" ? this.pokes.filter((x) => x["id"] !== p["id"]) : this.pokes.map((x) => (x["id"] === p["id"] ? { ...x, paused: p["change"] === "pause" } : x));
        return this.pokes;
      case "session.inspect":
        return p["request"] ? [{ request: { model: "opus", messages: [{ role: "user", content: "Hello" }] }, reply: "Hi" }] : [{ id: "r1", at: now, model: "opus", tokens: 4120 }];
      case "compose.commands":
        return [{ name: "compact", description: "Shortens the conversation", hint: null, prompt: false }, { name: "review", description: "Looks at the changes", hint: "what to look at", prompt: false }, { name: "tidy", description: "My prompt for cleaning up", hint: null, prompt: true }];
      case "compose.find": {
        const all = ["src/main.rs", "src/lib.rs", "src/", "docs/my notes.md", "README.md"];
        return { cut: false, files: all.filter((f) => f.toLowerCase().includes(p["text"].toLowerCase())).map((path) => ({ path, matched: [...path].flatMap((_, i) => (i >= path.toLowerCase().indexOf(p["text"].toLowerCase()) && i < path.toLowerCase().indexOf(p["text"].toLowerCase()) + p["text"].length ? [i] : [])), ignored: false, outside: false })) };
      }
      case "files.upload":
        return "upload-1";
      case "git.changes":
        return { branch: "main", ahead: 2, behind: 0, cut: false, files: [{ path: "src/main.rs", state: "changed", from: null, added: 2, removed: 1 }, { path: "docs/my notes.md", state: "new", from: null, added: 14, removed: 0 }] };
      case "git.file":
        return { before: "fn main() {\n    println!(\"hi\");\n}\n", after: "fn main() {\n    let name = \"you\";\n    println!(\"hi {name}\");\n}\n", text: true, cut: false };
      case "git.commit":
        return "0123456789abcdef";
      case "git.pull_requests":
        return [{ url: "https://github.com/a/b/pull/7", title: "Repair the sum", state: "open", checks: "passed", review: "required", comments: 2, can_merge: true, problem: null }];
      case "checkpoint.list":
        return [{ id: "c1", at: now - 60_000, session: "talk", about: "Before “Why does the sum fail?”" }];
      case "checkpoint.preview":
        return { files: [{ path: "src/main.rs", state: "changed", from: null, added: 1, removed: 2 }], sessions: ["busy"] };
      case "run.list":
        return [...this.runs.entries()].filter(([k]) => !k.startsWith("say ")).map(([, r]) => r);
      case "run.open_terminal":
      case "run.start_job": {
        const id = `run${this.runs.size + 1}`;
        const r = { id, terminal: method.endsWith("terminal"), session: p["session"], folder: p["folder"], title: p["command"] ?? "Terminal", command: p["command"] ?? "bash", started: now, state: { state: "running" } };
        this.runs.set(id, r);
        return r;
      }
      case "run.write":
        return this.runs.get("say " + p["run"])?.(p["text"]);
      case "hub.state":
        return { home: null, code: null, problem: null };
      case "hub.sign_in":
        return { code: "ABCD-EFGH", expires: now + 600_000 };
      default:
        return null;
    }
  }
}

const tool = (call: string, kind: string, title: string, more: Partial<ToolCall> = {}): LogItem => ({ type: "tool", call, kind, title, state: "done", files: [], input: {}, content: [], ...more }) as unknown as LogItem;
export function example(w: FakeWorker) {
  w.add(
    { id: "talk", title: "Repair the sum", status: "done", about: null, used: now - 5_000, seen: 0 },
    { type: "user", from: person, parts: [{ type: "text", text: "Why does the sum fail? Look at " }, { type: "file", path: "src/main.rs", lines: [1, 3] }] },
    { type: "thinking", of: "m0", text: "The loop may begin at the wrong place." },
    tool("t1", "read", "Reads src/main.rs"),
    tool("t2", "search", "Searches for `total`"),
    tool("t3", "read", "Reads src/lib.rs"),
    { type: "text", of: "m1", text: "The loop begins at **1**, so the first item is left out.\n\n```rust\nfor i in 1..items.len() {}\n```\n\n- first\n- second\n\n<img src=x onerror=alert(1)>" },
    tool("t4", "edit", "Changes src/main.rs", { content: [{ type: "diff", path: "src/main.rs", before: "let mut sum = 0;\nfor i in 1..n {\n", after: "let mut sum = 0;\nfor i in 0..n {\n" }] }),
    tool("t5", "execute", "Runs `cargo test`", { input: { command: "cargo test --all" }, content: [{ type: "text", text: "\u001b[32mok\u001b[0m. 12 passed" }] }),
    tool("t6", "execute", "Runs `false`", { state: "failed", input: { command: "false" }, content: [{ type: "text", text: "Ended with 1" }] }),
    { type: "child", session: "child", title: "Look for more of these", call: null },
    { type: "shortened" },
    { type: "note", text: "The model was asked again, as its answer broke off.", warning: true },
    { type: "pull_request", url: "https://github.com/a/b/pull/7", linked: true },
    { type: "text", of: "m2", text: "It is repaired, and all tests pass." },
    { type: "end", status: "done", why: null },
  );
  w.add({ id: "child", parent: "talk", title: "Look for more of these", status: "done" }, { type: "user", from: { from: "parent" }, parts: [{ type: "text", text: "Look for more loops like this." }] }, { type: "text", of: "c1", text: "There are none." });
  w.add(
    { id: "asks", title: "Choose a database", status: "waiting", about: "Which database?" },
    { type: "user", from: person, parts: [{ type: "text", text: "Add storage" }] },
    { type: "question", question: "q1", text: "", url: null, fields: [{ id: "question_0", text: "Which database?", options: [choice("SQLite", "SQLite"), choice("Postgres", "Postgres")], multiple: false, own: true, kind: "text", required: false }, { id: "question_1", text: "What else is needed?", options: [choice("Backup", "Backup"), choice("Search", "Search")], multiple: true, own: false, kind: "text", required: false }] },
  );
  w.add({ id: "busy", title: "Build the worker", status: "working", about: "Runs `cargo build`", folder: "/home/me/infra" }, { type: "user", from: person, parts: [{ type: "text", text: "Build it" }] }, { type: "plan", steps: [{ text: "Read the plan", state: "completed" }, { text: "Write the parts", state: "in_progress" }, { text: "Test them", state: "pending" }] }, tool("b1", "execute", "Runs `cargo build`", { state: "running", input: { command: "cargo build" } }));
  w.add({ id: "sleeps", title: "Wait for the build", status: "sleeping", about: "Until the build is over", until: now + 600_000 }, { type: "user", from: person, parts: [{ type: "text", text: "Wait" }] });
  w.add({ id: "retries", title: "Move the board", status: "working", about: "Asks the model again", retrying: true, until: now + 60_000 }, { type: "user", from: person, parts: [{ type: "text", text: "Move it" }] });
  w.add({ id: "broken", title: "A long and very long title that does not fit into the list at the side of the window", status: "failed", about: "The model cannot be reached", seen: 9 }, { type: "user", from: person, parts: [{ type: "text", text: "Go" }] }, { type: "end", status: "failed", why: "The model cannot be reached" });
  w.add({ id: "old", title: "From long ago", status: "done", archived: true, seen: 9 }, { type: "user", from: person, parts: [{ type: "text", text: "Old" }] });
}

/** The shared settings, inside of the page. */
export function fakeHub(): HubHost & { all: Overview } {
  const by = { edited_at: now, edited_by: "u1" as never };
  const all = {
    folders: [{ space: "sp1", folder: { id: "f1", name: "twodb", path: "/home/me/twodb", worker_id: "w1", user_id: "u1", added_at: now, title: null } }, { space: "sp1", folder: { id: "f2", name: "infra", path: "/home/me/infra", worker_id: "w1", user_id: "u1", added_at: now, title: null } }],
    instruction: { id: "i1", text: "Write plain English.", ...by },
    agents: [{ id: "k1", name: "kinetic/1", title: "Sort the mail" }],
    mcp_servers: [{ id: "m1", name: "context7", address: "https://mcp.context7.com/mcp", command: null, arguments: [], variables: {}, headers: { Authorization: "Bearer ${TOKEN}" }, secrets: [], enabled: true, scopes: null, ...by }],
    preference: { id: "p", user_id: "u1", away: false },
    prompts: [{ id: "p1", name: "tidy", description: "Cleans up", text: "Tidy $ARGUMENTS", ...by }],
    skills: [{ id: "s1", name: "release", description: "When a version is released", text: "1. Test\n2. Tag", enabled: true, scopes: null, for_others: false, ...by }, { id: "s2", name: "deploy", description: "With Komodo", text: "x", enabled: true, scopes: [{ kind: "space", id: "sp1" }, { kind: "folder", id: "f1" }, { kind: "folder", id: "of-bob" }], for_others: false, ...by }],
    subagents: [{ id: "a1", name: "reviewer", description: "Looks at changes", instructions: "Be strict.", model: null, tools: null, enabled: false, scopes: null, skills: null, mcp_servers: null, ...by }],
    workers: [{ id: "w1", name: "divine", address: "100.1.1.1:4700", commands: true, fingerprint: null, key: "k", seen_at: now, system: "linux", user_id: "u1", version: "0.1.0", added_at: now }, { id: "w9", name: "phone box", address: null, commands: true, fingerprint: null, key: "k", seen_at: now, system: "macos", user_id: "u1", version: "0.1.0", added_at: now }],
  } as unknown as Overview & Record<string, any>;
  const memory: Record<string, any>[] = [{ title: "How to deploy", of: { level: "global" }, text: "With Komodo.", ...by }, { title: "Rules of the repository", of: { level: "principal", name: "folder/twodb" }, text: "Push to main.", ...by }];
  const own = {
    skills: [{ id: "o1", revision: 1, name: "travel", description: "For trips", text: "Trains first.", files: [{ path: "examples/one.md", text: "Hi" }], enabled: true }],
    servers: [] as { id: string; secrets: string[] }[],
    shared: [{ id: "s1", skill: true, name: "release", about: "When a version is released", spaces: [], on: true }, { id: "s2", skill: true, name: "deploy", about: "With Komodo", spaces: ["sp1", "sp2"], on: false }, { id: "m1", skill: false, name: "context7", about: "https://mcp.context7.com/mcp", spaces: [], on: true }],
  };
  const lists: Record<string, string> = { Prompt: "prompts", Skill: "skills", McpServer: "mcp_servers", Subagent: "subagents" };
  const answer = (method: string, p: any): unknown => {
    if (method === "kernel.members") return [{ user: "u1", name: "Reez", disabled: false, is_owner: true, joined: now }];
    if (method === "decode.start") return structuredClone(all);
    if (method === "decode.shared.save") {
      const [kind, { row }] = Object.entries(p.item)[0] as [string, { row: any }];
      const next = { ...row, edited_at: Date.now(), edited_by: "u1" };
      if (kind === "Instruction") return void (all.instruction = next);
      const list = all[lists[kind]!] as any[];
      const at = list.findIndex((x) => x.id === row.id);
      if (list.some((x) => x.name === row.name && x.id !== row.id)) throw new HostError("decode.name_taken", "There is already one with this name.");
      return void (at < 0 ? list.push(next) : (list[at] = next));
    }
    if (method === "decode.shared.delete") {
      const [kind, { id }] = Object.entries(p.item)[0] as [string, { id: string }];
      return void ((all as any)[lists[kind]!] = (all[lists[kind]!] as any[]).filter((x) => x.id !== id));
    }
    if (method === "decode.mcp_server.set_secret") {
      const s = all.mcp_servers.find((x) => x.id === p.server)!;
      return void (s.secrets = p.value === null ? s.secrets.filter((n) => n !== p.name) : [...new Set([...s.secrets, p.name])]);
    }
    if (method === "decode.own.list") return structuredClone(own);
    if (method === "decode.own.save") {
      const it = p.item.Skill?.skill ?? p.item.Server.server;
      const list = (p.item.Skill ? own.skills : own.servers) as any[];
      const at = list.findIndex((x) => x.id === it.id);
      const next = { ...it, revision: it.revision + 1 };
      return void (at < 0 ? list.push(next) : (list[at] = next));
    }
    if (method === "decode.own.set_secret") return void own.servers.find((s) => s.id === p.server)!.secrets.push(p.name);
    if (method === "decode.own.use_shared") return void (own.shared.find((s) => s.id === p.id)!.on = p.on);
    if (method === "decode.preference.save") return (all.preference = { ...all.preference, away: p.away });
    if (method === "decode.folder.set_title" || method === "decode.folder.rename" || method === "decode.folder.move") {
      const f = all.folders.find((f) => f.folder.id === p.id)! as any;
      if (method.endsWith("move")) return void (f.space = p.space);
      return void (method.endsWith("rename") ? (f.folder.name = p.name) : (f.folder.title = p.title));
    }
    if (method === "decode.memory.list") return memory.map(({ text, ...m }) => m);
    if (method === "decode.memory.read") return memory.find((m) => m["title"] === p.title)?.["text"];
    if (method === "decode.memory.save") return void memory.push({ ...p, ...by });
    if (method === "decode.skill.files") return [{ skill_id: "s1", path: "scripts/check.py", data: "print(1)", base64: false, executable: true }];
    return null;
  };
  return {
    all,
    call: async (method: string, params: unknown) => {
      await new Promise((r) => setTimeout(r, 20));
      return answer(method, params) as never;
    },
    onChange: () => () => {},
    canWorkOffline: false,
  } as unknown as HubHost & { all: Overview };
}
export function fakeHost(workers: FakeWorker[]): DecodeHost & { told: string[]; pages: string[] } {
  const told: string[] = [];
  const pages: string[] = [];
  return {
    hub: fakeHub(),
    own: workers.slice(1).map((w) => w.place),
    reaches: (w) => w.id === workers[0]?.place.id,
    connect: async (id) => workers.find((w) => w.place.id === id)!.connect(),
    openPage: (a) => void pages.push(a),
    // Another origin than the page, as it has to be.
    openEditor: async (worker, folder) => {
      if (!workers.find((w) => w.place.id === worker)!.up) throw new HostError("offline", "It cannot be reached.");
      return `data:text/html,<h1>Editor</h1><p>${encodeURIComponent(folder)}</p>`;
    },
    notify: (title, text) => void told.push(`${title}: ${text}`),
    badge: (n) => void (document.title = n ? `(${n}) Decode` : "Decode"),
    device: "Test",
    told,
    pages,
  };
}
