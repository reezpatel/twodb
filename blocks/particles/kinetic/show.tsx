import { Bot, Braces, CalendarClock, CircleCheckBig, CircleX, Clock, Code, GitFork, Globe, Hand, Mail, Merge, MessageCircle, Plug, Repeat, Sparkles, Split, SquareTerminal, Ticket, Webhook, Workflow as Flow, Zap } from "lucide-react";
import type { ReactNode } from "react";
import { BrandIcon, Chip, type FlowLine, type FlowNode, type ModelGroup, type StepCardState, type StepListItem, type StepWay } from "../../src";
import { actions, events } from "./mock";
import type { Did, Does, Graph, Kind, On, Problem, RunState, Step, Trigger, Workflow } from "./types";

interface Look {
  label: string;
  about: string;
  icon: ReactNode;
  group: string;
  start: Does;
}
/** All kinds of steps. Actions of TwoDB have a list of their own. */
export const KINDS: Record<Kind, Look> = {
  action: { label: "Action", about: "Do something in TwoDB", icon: <Plug />, group: "TwoDB", start: { kind: "action", action: "", input: {} } },
  http: { label: "Request", about: "Ask another service over HTTP", icon: <Globe />, group: "Work", start: { kind: "http", method: "GET", url: "", credential: "", query: {}, headers: {}, body: null } },
  code: { label: "Code", about: "JavaScript on one of your machines", icon: <Code />, group: "Work", start: { kind: "code", code: "return { ok: true };\n", input: {}, secrets: {}, machine: "" } },
  command: { label: "Command", about: "A command on one of your machines", icon: <SquareTerminal />, group: "Work", start: { kind: "command", command: "", env: {}, secrets: {}, folder: "", machine: "" } },
  ask: { label: "Ask a model", about: "One question, one answer", icon: <Sparkles />, group: "AI", start: { kind: "ask", model: "", prompt: "", answer: [] } },
  agent: { label: "Agent", about: "A model that uses tools until its task is done", icon: <Bot />, group: "AI", start: { kind: "agent", model: "", prompt: "", instructions: "", actions: [], servers: [], skills: [], commands: false, answer: [], rounds: 50 } },
  if: { label: "If", about: "Two ways: true or false", icon: <Split />, group: "Order", start: { kind: "if", test: "" } },
  switch: { label: "Switch", about: "One of several ways", icon: <GitFork />, group: "Order", start: { kind: "switch", cases: [{ name: "first", test: "" }] } },
  for_each: { label: "For each", about: "Do something with each entry of a list", icon: <Repeat />, group: "Order", start: { kind: "for_each", list: "", at_once: 1, result: "" } },
  merge: { label: "Merge", about: "Bring several ways together", icon: <Merge />, group: "Order", start: { kind: "merge", how: "together" } },
  wait: { label: "Wait", about: "For some time, or until something happens", icon: <Clock />, group: "Order", start: { kind: "wait", until: "seconds", value: "60", event: "" } },
  approval: { label: "Approval", about: "Ask people before it goes on", icon: <CircleCheckBig />, group: "Order", start: { kind: "approval", text: "", tell: [], ends: false } },
  workflow: { label: "Start a workflow", about: "Another one, with an input", icon: <Flow />, group: "Order", start: { kind: "workflow", workflow: "", input: {}, wait: true } },
  set: { label: "Set values", about: "Put values together for later steps", icon: <Braces />, group: "Order", start: { kind: "set", values: {} } },
  fail: { label: "Fail", about: "End the run with an error", icon: <CircleX />, group: "Order", start: { kind: "fail", text: "" } },
};
export const TRIGGERS: Record<On["kind"], { label: string; about: string; icon: ReactNode; start: On }> = {
  call: { label: "By hand", about: "Somebody presses Run, or another workflow starts it", icon: <Hand />, start: { kind: "call", input: [] } },
  schedule: { label: "Schedule", about: "At fixed times", icon: <CalendarClock />, start: { kind: "schedule", every: "day", time: "09:00", days: [1, 2, 3, 4, 5], cron: "0 9 * * *", says: "Every day, 09:00" } },
  event: { label: "Event", about: "When something happens in TwoDB", icon: <Zap />, start: { kind: "event", event: "", when: "" } },
  webhook: { label: "Webhook", about: "When another service calls an address", icon: <Webhook />, start: { kind: "webhook", signed: false } },
};
const PLUGINS: Record<string, { label: string; icon: ReactNode }> = {
  tacktick: { label: "Tacktick", icon: <Ticket /> },
  engage: { label: "Engage", icon: <Mail /> },
  cord: { label: "Cord", icon: <MessageCircle /> },
  kinetic: { label: "Kinetic", icon: <Flow /> },
};
/** The app that an action or an event belongs to. */
export const pluginOf = (id: string) => PLUGINS[id.split(".")[0]!] ?? { label: "TwoDB", icon: <Plug /> };

export const iconOf = (s: Step) => (s.does.kind === "action" && s.does.action ? pluginOf(s.does.action).icon : KINDS[s.does.kind].icon);
export const nameOfTrigger = (t: Trigger) => (t.on.kind === "event" ? (events.find((e) => t.on.kind === "event" && e.id === t.on.event)?.title ?? "Event") : TRIGGERS[t.on.kind].label);
const subtitleOfTrigger = (t: Trigger) => (t.on.kind === "schedule" ? t.on.says : { event: "Event", webhook: "Another service calls", call: "Start" }[t.on.kind]);
export function subtitleOf({ does: d }: Step): string {
  if (d.kind === "action") return actions.find((a) => a.id === d.action)?.title ?? "Action";
  if (d.kind === "http" && d.url) return `${d.method} ${d.url.replace(/^https?:\/\//, "")}`;
  if ((d.kind === "ask" || d.kind === "agent") && d.model) return `${KINDS[d.kind].label}, ${d.model.split("/").pop()}`;
  if (d.kind === "command" && d.command) return d.command.split("\n").pop()!;
  return KINDS[d.kind].label;
}
function waysOf({ does: d, if_failed }: Step): StepWay[] {
  const own: StepWay[] =
    d.kind === "if" ? [{ id: "true" }, { id: "false" }]
    : d.kind === "switch" ? [...d.cases.map((c) => ({ id: c.name })), { id: "otherwise" }]
    : d.kind === "approval" ? [{ id: null, label: "approved" }, { id: "rejected" }, ...(d.ends ? [{ id: "late", label: "no answer" }] : [])]
    : d.kind === "wait" && d.until === "event" ? [{ id: null, label: "it happened" }, { id: "late", label: "no answer" }]
    : d.kind === "fail" ? []
    : [{ id: null, ...(if_failed === "other_way" ? { label: "then" } : {}) }];
  return if_failed === "other_way" ? [...own, { id: "failed", label: "if it failed" }] : own;
}

/** The graph for the canvas. With `did`, how a run went. */
export function nodesOf(g: Graph, more: { problems?: Problem[]; pinned?: string[]; did?: Did[] } = {}): FlowNode[] {
  const worst: StepCardState[] = ["failed", "running", "waiting", "stopped", "ready", "done", "skipped"];
  const shared = (id: string) => {
    const problem = more.problems?.find((p) => p.step === id);
    const all = more.did?.filter((d) => d.step === id) ?? [];
    return { problem: problem && { text: problem.text, stops: problem.stops }, pinned: more.pinned?.includes(id) || undefined, state: worst.find((w) => all.some((d) => d.state === w)), rounds: all[0]?.rounds ?? (all.length > 1 ? all.length : undefined) };
  };
  return [
    ...g.triggers.map((t): FlowNode => ({ id: t.id, kind: "trigger", x: t.x, y: t.y, card: { title: nameOfTrigger(t), subtitle: subtitleOfTrigger(t), icon: t.on.kind === "event" && t.on.event ? pluginOf(t.on.event).icon : TRIGGERS[t.on.kind].icon, ...shared(t.id) } })),
    ...g.steps.map((s): FlowNode => ({ id: s.id, kind: s.does.kind === "for_each" ? "loop" : "step", x: s.x, y: s.y, inside: s.inside, card: { title: s.name, subtitle: subtitleOf(s), icon: iconOf(s), ways: waysOf(s), ...shared(s.id) } })),
    ...g.notes.map((n): FlowNode => ({ kind: "note", ...n })),
  ];
}
export const linesOf = (g: Graph, did?: Did[]): FlowLine[] =>
  g.lines.map((l) => {
    if (!did) return l;
    const from = did.filter((d) => d.step === l.from);
    const taken = from.some((d) => (d.state === "done" || (d.state === "failed" && l.way === "failed")) && (d.way ?? null) === (l.way ?? null));
    return { ...l, state: taken ? "taken" : from.length && from.every((d) => ["done", "failed", "skipped", "stopped"].includes(d.state)) ? "skipped" : "idle" };
  });
/** The same steps as a list, for a run or for the draft. */
export function itemsOf(g: Graph, did?: Did[], problems: Problem[] = []): StepListItem[] {
  const about = (id: string) => {
    const [step, trigger] = [g.steps.find((s) => s.id === id), g.triggers.find((t) => t.id === id)];
    if (step) return { name: step.name, subtitle: subtitleOf(step), icon: iconOf(step), inside: step.inside };
    return { name: trigger ? nameOfTrigger(trigger) : "Start", icon: trigger ? TRIGGERS[trigger.on.kind].icon : undefined };
  };
  if (did) return did.map((d) => ({ ...about(d.step), id: d.id, step: d.step, state: d.state, round: d.round ?? "", rounds: d.rounds, started: d.started, ended: d.ended, error: d.error, about: d.about }));
  return [...g.triggers, ...g.steps].map(({ id }) => ({ ...about(id), id, problem: problems.find((p) => p.step === id) }));
}

const RUN_STATES: Record<RunState, { label: string; tone: "neutral" | "info" | "success" | "warning" | "danger" }> = {
  queued: { label: "In line", tone: "neutral" },
  running: { label: "Running", tone: "info" },
  waiting: { label: "Waiting", tone: "warning" },
  done: { label: "Done", tone: "success" },
  failed: { label: "Failed", tone: "danger" },
  stopped: { label: "Stopped", tone: "neutral" },
};
export const runStates = Object.entries(RUN_STATES).map(([value, s]) => ({ value, label: s.label }));
export const RunChip = ({ state }: { state: RunState }) => (
  <Chip readOnly dot size="sm" tone={RUN_STATES[state].tone}>
    {RUN_STATES[state].label}
  </Chip>
);
const IS = { on: ["On", "success"], off: ["Off", "neutral"], draft: ["Draft", "neutral"], paused: ["Switched off", "warning"] } as const;
export const WorkflowChip = ({ is }: { is: Workflow["is"] }) => (
  <Chip readOnly dot size="sm" tone={IS[is][1]}>
    {IS[is][0]}
  </Chip>
);

export const models: ModelGroup[] = [
  { id: "claude", label: "claude", icon: <BrandIcon brand="claude" colored />, models: [{ id: "claude/claude-opus-5", label: "claude-opus-5", context: "1M", thinks: true, efforts: ["low", "medium", "high"] }, { id: "claude/claude-sonnet-5", label: "claude-sonnet-5", context: "1M", thinks: true, efforts: ["low", "medium", "high"] }] },
  { id: "ollama", label: "ollama", models: [{ id: "ollama/qwen3-coder:30b", label: "qwen3-coder:30b", context: "256K" }] },
];

