import type { FlowLine, FlowNode, StepCardState, StepWay } from "@twodb/blocks";
import { Bot, Braces, CalendarClock, CircleCheckBig, CircleX, Clock, Code, GitFork, Globe, Hand, ListPlus, Mail, Merge, MessageCircle, Plug, Repeat, Sparkles, Split, SquareTerminal, Ticket, Webhook, Workflow, Zap } from "lucide-react";
import type { ReactNode } from "react";
import type { CatalogInfo, Does, Graph, On, Problem, Step, Trigger } from "../api/kinetic.ts";
import { saysCron } from "../lib/cron.ts";
import { NO_ID } from "../lib/ids.ts";
import { waysOf, type Kind } from "../lib/graph.ts";

interface Look {
  label: string;
  about: string;
  icon: ReactNode;
  group: string;
  start: () => Does;
}
const none = {} as never;
/** All kinds of steps. An action has its own list. */
export const KINDS: Record<Kind, Look> = {
  action: { label: "Action", about: "Do something in TwoDB", icon: <Plug />, group: "TwoDB", start: () => ({ kind: "action", action: "", input: none }) },
  http: { label: "Request", about: "Ask another service over HTTP", icon: <Globe />, group: "Work", start: () => ({ kind: "http", method: "GET", url: "", headers: {}, query: {}, body: null, credential: null, any_status: false }) },
  code: { label: "Code", about: "JavaScript on one of your machines", icon: <Code />, group: "Work", start: () => ({ kind: "code", code: "return { ok: true };\n", input: none, secrets: {}, machine: null }) },
  command: { label: "Command", about: "A command on one of your machines", icon: <SquareTerminal />, group: "Work", start: () => ({ kind: "command", command: "", folder: "", env: {}, secrets: {}, machine: null }) },
  ask: { label: "Ask a model", about: "One question, one answer", icon: <Sparkles />, group: "AI", start: () => ({ kind: "ask", model: "", prompt: "", answer: null }) },
  agent: { label: "Agent", about: "A model that uses tools until its task is done", icon: <Bot />, group: "AI", start: () => ({ kind: "agent", model: "", instructions: "", prompt: "", answer: null, tools: { actions: [], mcp_servers: [], skills: [], commands: false, machine: null, folder: "" }, rounds: 50 }) },
  if: { label: "If", about: "Two ways: true or false", icon: <Split />, group: "Order", start: () => ({ kind: "if", test: "" }) },
  switch: { label: "Switch", about: "One of several ways", icon: <GitFork />, group: "Order", start: () => ({ kind: "switch", cases: [{ name: "first", test: "" }] }) },
  for_each: { label: "For each", about: "Do something with each entry of a list", icon: <Repeat />, group: "Order", start: () => ({ kind: "for_each", list: "", at_once: 1, result: null }) },
  merge: { label: "Merge", about: "Bring several ways together", icon: <Merge />, group: "Order", start: () => ({ kind: "merge", how: "together" }) },
  wait: { label: "Wait", about: "For some time, or until something happens", icon: <Clock />, group: "Order", start: () => ({ kind: "wait", until: { kind: "seconds", seconds: "60" } }) },
  approval: { label: "Approval", about: "Ask people before it goes on", icon: <CircleCheckBig />, group: "Order", start: () => ({ kind: "approval", text: "", tell: [], seconds: null }) },
  workflow: { label: "Start a workflow", about: "Another one, with an input", icon: <Workflow />, group: "Order", start: () => ({ kind: "workflow", workflow: NO_ID, input: none, wait: true }) },
  set: { label: "Set values", about: "Put values together for later steps", icon: <Braces />, group: "Order", start: () => ({ kind: "set", values: none }) },
  fail: { label: "Fail", about: "End the run with an error", icon: <CircleX />, group: "Order", start: () => ({ kind: "fail", text: "" }) },
};
export const PLUGINS: Record<string, { label: string; icon: ReactNode }> = {
  tacktick: { label: "Tacktick", icon: <Ticket /> },
  engage: { label: "Engage", icon: <Mail /> },
  cord: { label: "Cord", icon: <MessageCircle /> },
  tworouter: { label: "TwoRouter", icon: <Sparkles /> },
  kinetic: { label: "Kinetic", icon: <Workflow /> },
};
export const TRIGGERS: Record<On["kind"], { label: string; about: string; icon: ReactNode; start: () => On }> = {
  call: { label: "By hand", about: "Somebody presses Run, or another workflow starts it", icon: <Hand />, start: () => ({ kind: "call", input: null }) },
  schedule: { label: "Schedule", about: "At fixed times", icon: <CalendarClock />, start: () => ({ kind: "schedule", cron: "0 9 * * *", zone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", late: "run_once" }) },
  event: { label: "Event", about: "When something happens in TwoDB", icon: <Zap />, start: () => ({ kind: "event", event: "", when: null }) },
  webhook: { label: "Webhook", about: "When another service calls an address", icon: <Webhook />, start: () => ({ kind: "webhook", signed: null, once_by: null }) },
};
export const NewStepIcon = ListPlus;

export function nameOfTrigger(t: Trigger, c: CatalogInfo): string {
  const event = t.on.kind === "event" ? t.on.event : undefined;
  return event ? (c.events.find((e) => e.name === event)?.title ?? event) : TRIGGERS[t.on.kind].label;
}
export function iconOf(s: Step): ReactNode {
  const plugin = s.does.kind === "action" ? s.does.action.split(".")[0]! : "";
  return PLUGINS[plugin]?.icon ?? KINDS[s.does.kind].icon;
}
/** What it does, in a few words. */
export function subtitleOf(s: Step, c: CatalogInfo): string {
  const d = s.does;
  const short = (t: string) => t.trim().split("\n")[0]!.slice(0, 80);
  switch (d.kind) {
    case "action":
      return c.actions.find((a) => a.name === d.action)?.title ?? (d.action || "Action");
    case "http":
      return d.url ? `${d.method} ${short(d.url.replace(/^https?:\/\//, ""))}` : "Request";
    case "if":
      return short(d.test) || "If";
    case "for_each":
      return short(d.list) ? `For each of ${short(d.list)}` : "For each";
    case "ask":
    case "agent":
      return d.model ? `${KINDS[d.kind].label}, ${d.model.split("/").pop()}` : KINDS[d.kind].label;
    case "command":
      return short(d.command) || "Command";
    default:
      return KINDS[d.kind].label;
  }
}
const subtitleOfTrigger = (t: Trigger) => (t.on.kind === "schedule" ? saysCron(t.on.cron) : t.on.kind === "event" ? "Event" : t.on.kind === "webhook" ? "Another service calls" : "Start");
const WAYS: Record<string, string> = { otherwise: "otherwise", failed: "if it failed", rejected: "rejected", late: "no answer" };
function namedWays(s: Step): StepWay[] {
  const usual = s.does.kind === "approval" ? "approved" : s.does.kind === "wait" ? "it happened" : "then";
  const own = waysOf(s);
  // The name of a case is always its own.
  return own.map((id) => (id === null ? { id, label: own.length > 1 ? usual : undefined } : { id, label: s.does.kind === "switch" && s.does.cases.some((c) => c.name === id) ? id : (WAYS[id] ?? id) }));
}

/** Of the app where it happens. */
export const iconOfTrigger = (t: Trigger) => (t.on.kind === "event" && PLUGINS[t.on.event.split(".")[0]!]?.icon) || TRIGGERS[t.on.kind].icon;

export interface StepLook {
  state?: StepCardState;
  rounds?: number;
}
/** The graph for the canvas. */
export function nodesOf(g: Graph, c: CatalogInfo, more: { problems?: Problem[]; pins?: ReadonlySet<string>; states?: ReadonlyMap<string, StepLook> } = {}): FlowNode[] {
  const problem = (id: string) => {
    const all = more.problems?.filter((p) => p.step === id) ?? [];
    const first = all.find((p) => p.stops) ?? all[0];
    return first && { text: first.text, stops: first.stops };
  };
  const shared = (id: string) => ({ problem: problem(id), pinned: more.pins?.has(id) || undefined, ...more.states?.get(id) });
  return [
    ...g.triggers.map((t): FlowNode => ({ id: t.id, kind: "trigger", x: t.x, y: t.y, card: { title: nameOfTrigger(t, c), subtitle: subtitleOfTrigger(t), icon: iconOfTrigger(t), ...shared(t.id) } })),
    ...g.steps.map((s): FlowNode => ({ id: s.id, kind: s.does.kind === "for_each" ? "loop" : "step", x: s.x, y: s.y, inside: s.inside ?? undefined, card: { title: s.name, subtitle: subtitleOf(s, c), icon: iconOf(s), ways: namedWays(s), ...shared(s.id) } })),
    ...g.notes.map((n): FlowNode => ({ id: n.id, kind: "note", x: n.x, y: n.y, width: n.w, height: n.h, text: n.text })),
  ];
}
export const linesOf = (g: Graph): FlowLine[] => g.lines.map((l) => ({ from: l.from, way: l.way ?? null, to: l.to }));
