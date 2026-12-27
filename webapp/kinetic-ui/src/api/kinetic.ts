// Written by `twodb types`. Do not edit.
import type { Id } from "./client.ts";

/** Can be called from outside. */
export interface Methods {
  "kinetic.start": { params: Start; result: Overview; error: never };
  /** Events, actions and kinds of steps, with JSON Schemas for their forms. */
  "kinetic.catalog": { params: Catalog; result: CatalogInfo; error: never };
  /** E.g. boards or mail accounts, for a field of an action. As `action` also `kinetic.models`, `kinetic.machines`, `kinetic.mcp_servers`, `kinetic.skills`, `kinetic.chats` and `kinetic.workflows`. */
  "kinetic.choices": { params: Choices; result: Choice[]; error: never };
  "kinetic.folder.save": { params: SaveFolder; result: FolderInfo; error: never };
  /** What is in it goes one level up. */
  "kinetic.folder.delete": { params: DeleteFolder; result: null; error: never };
  "kinetic.workflow.create": { params: CreateWorkflow; result: WorkflowDetails; error: never };
  "kinetic.workflow.get": { params: GetWorkflow; result: WorkflowDetails; error: never };
  /** `kinetic.changed_meanwhile` if `revision` is not the latest. */
  "kinetic.workflow.save": { params: SaveDraft; result: Saved; error: never };
  /** Name and place. These count at once. */
  "kinetic.workflow.change": { params: ChangeWorkflow; result: WorkflowInfo; error: never };
  "kinetic.workflow.copy": { params: CopyWorkflow; result: WorkflowDetails; error: never };
  /** Not with an API key. */
  "kinetic.workflow.delete": { params: DeleteWorkflow; result: null; error: never };
  "kinetic.workflow.check": { params: CheckDraft; result: Problem[]; error: never };
  /** From now on it runs with the access of the caller. Not with an API key. */
  "kinetic.workflow.publish": { params: Publish; result: WorkflowInfo; error: never };
  /** Off: triggers start nothing. Runs that have begun go on. On again only by whoever it runs as; others publish. Not with an API key. */
  "kinetic.workflow.set_active": { params: SetActive; result: WorkflowInfo; error: never };
  "kinetic.version.list": { params: ListVersions; result: VersionInfo[]; error: never };
  "kinetic.version.get": { params: GetVersion; result: VersionDetails; error: never };
  /** Into the draft. It has to be published again. */
  "kinetic.version.restore": { params: RestoreVersion; result: Saved; error: never };
  /** The old address stops working. Not with an API key. */
  "kinetic.webhook.new_address": { params: NewWebhook; result: string; error: never };
  "kinetic.schedule.next": { params: NextTimes; result: number[]; error: never };
  /** With the pinned data, or what the steps of a run gave. */
  "kinetic.expression.try": { params: TryExpression; result: unknown; error: never };
  /** Without a value, it is removed. */
  "kinetic.pin.save": { params: SavePin; result: null; error: never };
  /** Really does it, with the access of the caller. A run with only this step, which only they see. */
  "kinetic.step.test": { params: TestStep; result: RunInfo; error: never };
  /** What is published runs with the access of whoever published it, a draft with that of the caller. The same id again starts nothing. */
  "kinetic.run.start": { params: StartRun; result: RunInfo; error: never };
  "kinetic.run.list": { params: ListRuns; result: RunInfo[]; error: never };
  "kinetic.run.get": { params: GetRun; result: RunDetails; error: never };
  "kinetic.run.value": { params: GetValue; result: unknown; error: never };
  "kinetic.run.stop": { params: StopRun; result: RunInfo; error: never };
  /** A new run with the same version and input, and the access that the first one had. A draft only by whoever tried it. With `from_failed`, steps that were done are not done again. Not with an API key. */
  "kinetic.run.again": { params: RunAgain; result: RunInfo; error: never };
  /** First how things are, then what changes. */
  "kinetic.run.watch": { params: WatchRuns; piece: News; error: never };
  "kinetic.approval.list": { params: ListApprovals; result: ApprovalInfo[]; error: never };
  /** The first answer counts: `kinetic.answered` for all others. Not with an API key. */
  "kinetic.approval.answer": { params: AnswerApproval; result: ApprovalInfo; error: never };
  "kinetic.credential.list": { params: ListCredentials; result: CredentialInfo[]; error: never };
  /** `secret` is needed for a new one, and if `hosts` or `how` change. Not with an API key. */
  "kinetic.credential.save": { params: SaveCredential; result: CredentialInfo; error: never };
  /** Not with an API key. */
  "kinetic.credential.delete": { params: DeleteCredential; result: null; error: never };
  "kinetic.export": { params: Export; result: Package; error: never };
  /** As drafts. Nothing runs before it is published. */
  "kinetic.import": { params: Import; result: WorkflowInfo[]; error: never };
  "kinetic.template.list": { params: ListTemplates; result: TemplateInfo[]; error: never };
  "kinetic.template.save": { params: SaveTemplate; result: TemplateInfo; error: never };
  "kinetic.template.delete": { params: DeleteTemplate; result: null; error: never };
}

export type ActionInfo = {
  about: string;
  /** Fields with a list to choose from, see `Choices`. */
  choices: string[];
  enabled: boolean;
  gives: unknown;
  input: unknown;
  name: string;
  plugin: string;
  reads_only: boolean;
  /** Done twice, it still happens once. */
  safe: boolean;
  title: string;
};

export type AgentTools = {
  actions: string[];
  /** Commands on this machine, which also reach its files. */
  commands: boolean;
  folder: string;
  machine: Id<"WorkerRow"> | null;
  /** Of the shared list in Decode. Only those with an address. */
  mcp_servers: Id<"McpServerRow">[];
  skills: Id<"SkillRow">[];
};

export type AgentToolsInput = {
  actions: string[];
  /** Commands on this machine, which also reach its files. */
  commands: boolean;
  folder: string;
  machine?: Id<"WorkerRow"> | null;
  /** Of the shared list in Decode. Only those with an address. */
  mcp_servers: Id<"McpServerRow">[];
  skills: Id<"SkillRow">[];
};

/** The first answer counts: `kinetic.answered` for all others. */
export type AnswerApproval = {
  id: Id<"Approval">;
  note: string;
  yes: boolean;
};

export type ApprovalInfo = {
  asked: number;
  at: number | null;
  by: Id<"User"> | null;
  id: Id<"Approval">;
  name: string;
  note: string;
  run: Id<"Run">;
  text: string;
  until: number | null;
  workflow: Id<"Workflow">;
  yes: boolean | null;
};

export type Case = {
  name: string;
  test: string;
};

/** Events, actions and kinds of steps, with JSON Schemas for their forms. */
export type Catalog = Record<string, never>;

export type CatalogInfo = {
  actions: ActionInfo[];
  events: EventInfo[];
};

/** Name and place. These count at once. */
export type ChangeWorkflow = {
  description: string;
  folder?: Id<"Folder"> | null;
  id: Id<"Workflow">;
  name: string;
  space: Id<"Space">;
};

export type CheckDraft = {
  id: Id<"Workflow">;
};

export type Choice = {
  name: string;
  value: unknown;
};

/** E.g. boards or mail accounts, for a field of an action. As `action` also `kinetic.models`, `kinetic.machines`, `kinetic.mcp_servers`, `kinetic.skills`, `kinetic.chats` and `kinetic.workflows`. */
export type Choices = {
  action: string;
  field: string;
  input: unknown;
  search: string;
};

export type CopyWorkflow = {
  id: Id<"Workflow">;
  to: Id<"Workflow">;
};

export type CreateWorkflow = {
  folder?: Id<"Folder"> | null;
  id: Id<"Workflow">;
  name: string;
  template?: Id<"Template"> | null;
};

export type CredentialInfo = {
  at: number;
  by: Id<"User">;
  /** Only these get it, e.g. `api.github.com` */
  hosts: string[];
  how: How;
  id: Id<"Credential">;
  name: string;
  used_by: Id<"Workflow">[];
};

export type DeleteCredential = {
  id: Id<"Credential">;
};

/** What is in it goes one level up. */
export type DeleteFolder = {
  id: Id<"Folder">;
};

export type DeleteTemplate = {
  id: Id<"Template">;
};

export type DeleteWorkflow = {
  id: Id<"Workflow">;
};

export type Does = ({
  kind: "set";
  values: unknown;
} | {
  kind: "if";
  test: string;
} | {
  cases: Case[];
  kind: "switch";
} | {
  at_once: number;
  kind: "for_each";
  list: string;
  /** Of each round */
  result: string | null;
} | {
  how: Merge;
  kind: "merge";
} | {
  action: string;
  input: unknown;
  kind: "action";
} | {
  /** Also other answers than 2xx are fine */
  any_status: boolean;
  body: unknown;
  credential: Id<"Credential"> | null;
  headers: Record<string, string>;
  kind: "http";
  method: string;
  query: Record<string, string>;
  url: string;
} | {
  kind: "wait";
  until: Until;
} | {
  kind: "approval";
  seconds: number | null;
  /** Who gets a notice. Everybody may answer */
  tell: Id<"User">[];
  text: string;
} | {
  code: string;
  input: unknown;
  kind: "code";
  machine: Id<"WorkerRow"> | null;
  secrets: Record<string, Id<"Credential">>;
} | {
  command: string;
  env: Record<string, string>;
  folder: string;
  kind: "command";
  machine: Id<"WorkerRow"> | null;
  secrets: Record<string, Id<"Credential">>;
} | {
  answer: unknown;
  kind: "ask";
  model: string;
  prompt: string;
} | {
  answer: unknown;
  instructions: string;
  kind: "agent";
  model: string;
  prompt: string;
  rounds: number;
  tools: AgentTools;
} | {
  input: unknown;
  kind: "workflow";
  wait: boolean;
  workflow: Id<"Workflow">;
} | {
  kind: "fail";
  text: string;
});

export type DoesInput = ({
  kind: "set";
  values: unknown;
} | {
  kind: "if";
  test: string;
} | {
  cases: Case[];
  kind: "switch";
} | {
  at_once: number;
  kind: "for_each";
  list: string;
  /** Of each round */
  result?: string | null;
} | {
  how: Merge;
  kind: "merge";
} | {
  action: string;
  input: unknown;
  kind: "action";
} | {
  /** Also other answers than 2xx are fine */
  any_status: boolean;
  body?: unknown;
  credential?: Id<"Credential"> | null;
  headers: Record<string, string>;
  kind: "http";
  method: string;
  query: Record<string, string>;
  url: string;
} | {
  kind: "wait";
  until: UntilInput;
} | {
  kind: "approval";
  seconds?: number | null;
  /** Who gets a notice. Everybody may answer */
  tell: Id<"User">[];
  text: string;
} | {
  code: string;
  input: unknown;
  kind: "code";
  machine?: Id<"WorkerRow"> | null;
  secrets: Record<string, Id<"Credential">>;
} | {
  command: string;
  env: Record<string, string>;
  folder: string;
  kind: "command";
  machine?: Id<"WorkerRow"> | null;
  secrets: Record<string, Id<"Credential">>;
} | {
  answer?: unknown;
  kind: "ask";
  model: string;
  prompt: string;
} | {
  answer?: unknown;
  instructions: string;
  kind: "agent";
  model: string;
  prompt: string;
  rounds: number;
  tools: AgentToolsInput;
} | {
  input: unknown;
  kind: "workflow";
  wait: boolean;
  workflow: Id<"Workflow">;
} | {
  kind: "fail";
  text: string;
});

export type EventInfo = {
  about: string;
  enabled: boolean;
  /** Of `trigger` in expressions */
  gives: unknown;
  name: string;
  plugin: string;
  title: string;
};

export type Export = {
  workflows: Id<"Workflow">[];
};

export type FolderInfo = {
  id: Id<"Folder">;
  name: string;
  parent: Id<"Folder"> | null;
  space: Id<"Space">;
};

export type GetRun = {
  id: Id<"Run">;
};

export type GetValue = {
  step: Id<"StepRun">;
  which: Which;
};

export type GetVersion = {
  id: Id<"Version">;
};

export type GetWorkflow = {
  id: Id<"Workflow">;
};

/** Texts in it may contain `{{ .. }}`. */
export type Graph = {
  lines: Line[];
  notes: Note[];
  steps: Step[];
  triggers: Trigger[];
};

/** Texts in it may contain `{{ .. }}`. */
export type GraphInput = {
  lines: LineInput[];
  notes: Note[];
  steps: StepInput[];
  triggers: TriggerInput[];
};

export type How = ({
  kind: "bearer";
} | {
  kind: "basic";
  user: string;
} | {
  kind: "header";
  name: string;
} | {
  kind: "plain";
});

export type IfFailed = ("stop" | "go_on" | "other_way");

export type IfRunFails = {
  chat: Id<"CordChat"> | null;
  push: Id<"User">[];
};

export type IfRunFailsInput = {
  chat?: Id<"CordChat"> | null;
  push: Id<"User">[];
};

/** As drafts. Nothing runs before it is published. */
export type Import = {
  folder?: Id<"Folder"> | null;
  package: PackageInput;
};

/** What happens if the server was off at that time. */
export type Late = "run_once" | "skip";

/** `from` is a trigger or step. `way` is `true`, `false`, the name of a case, `failed`, `rejected` or `late`. */
export type Line = {
  from: string;
  to: string;
  way: string | null;
};

/** `from` is a trigger or step. `way` is `true`, `false`, the name of a case, `failed`, `rejected` or `late`. */
export type LineInput = {
  from: string;
  to: string;
  way?: string | null;
};

export type ListApprovals = {
  before?: Id<"Approval"> | null;
  open: boolean;
};

export type ListCredentials = Record<string, never>;

export type ListRuns = {
  before?: Id<"Run"> | null;
  count: number;
  states: RunState[];
  workflow?: Id<"Workflow"> | null;
};

export type ListTemplates = Record<string, never>;

export type ListVersions = {
  workflow: Id<"Workflow">;
};

export type Merge = ("together" | "first" | "list");

export type Need = {
  name: string;
  step: string | null;
  what: string;
};

export type NeedInput = {
  name: string;
  step?: string | null;
  what: string;
};

/** The old address stops working. */
export type NewWebhook = {
  trigger: string;
  workflow: Id<"Workflow">;
};

export type News = ({
  kind: "run";
  run: RunInfo;
} | {
  kind: "step";
  run: Id<"Run">;
  step: StepInfo;
} | {
  kind: "workflow";
  workflow: WorkflowInfo;
} | {
  kind: "approvals";
} | {
  kind: "missed";
} | {
  kind: "still";
});

export type NextTimes = {
  cron: string;
  zone: string;
};

export type Note = {
  h: number;
  id: string;
  text: string;
  w: number;
  x: number;
  y: number;
};

export type On = ({
  input: unknown;
  kind: "call";
} | {
  cron: string;
  kind: "schedule";
  late: Late;
  zone: string;
} | {
  event: string;
  kind: "event";
  when: string | null;
} | {
  kind: "webhook";
  /** The header with the number of the delivery */
  once_by: string | null;
  signed: (Signed | null);
});

export type OnInput = ({
  input?: unknown;
  kind: "call";
} | {
  cron: string;
  kind: "schedule";
  late: Late;
  zone: string;
} | {
  event: string;
  kind: "event";
  when?: string | null;
} | {
  kind: "webhook";
  /** The header with the number of the delivery */
  once_by?: string | null;
  signed?: (Signed | null);
});

export type Overview = {
  approvals: number;
  folders: FolderInfo[];
  workflows: WorkflowInfo[];
};

/** Without secrets, addresses of webhooks and pinned data. */
export type Package = {
  kinetic: number;
  workflows: Packed[];
};

/** Without secrets, addresses of webhooks and pinned data. */
export type PackageInput = {
  kinetic: number;
  workflows: PackedInput[];
};

export type Packed = {
  description: string;
  graph: Graph;
  id: string;
  name: string;
  /** Names of what has to be chosen again */
  needs: Need[];
  rules: Rules;
};

export type PackedInput = {
  description: string;
  graph: GraphInput;
  id: string;
  name: string;
  /** Names of what has to be chosen again */
  needs: NeedInput[];
  rules: RulesInput;
};

export type Pin = {
  at: number;
  by: Id<"User">;
  step: string;
  value: unknown;
};

export type Problem = {
  field: string | null;
  step: string | null;
  /** Otherwise only a hint */
  stops: boolean;
  text: string;
};

/** From now on it runs with the access of the caller. */
export type Publish = {
  id: Id<"Workflow">;
  note: string;
  revision: number;
};

/** Into the draft. It has to be published again. */
export type RestoreVersion = {
  id: Id<"Version">;
  revision: number;
};

export type Rules = {
  at_once: number;
  if_failed: IfRunFails;
  /** Days. */
  keep: number;
  machine: Id<"WorkerRow"> | null;
  /** In seconds, how long steps wait for a machine that is offline. */
  machine_wait: number;
  /** In seconds. */
  time_limit: number;
  /** Others wait, or are left out. */
  too_many: TooMany;
};

export type RulesInput = {
  at_once?: number;
  if_failed?: IfRunFailsInput;
  /** Days. */
  keep?: number;
  machine?: Id<"WorkerRow"> | null;
  /** In seconds, how long steps wait for a machine that is offline. */
  machine_wait?: number;
  /** In seconds. */
  time_limit?: number;
  /** Others wait, or are left out. */
  too_many?: TooMany;
};

/** A new run with the same version and input, and the access that the first one had. A draft only by whoever tried it. With `from_failed`, steps that were done are not done again. */
export type RunAgain = {
  from_failed: boolean;
  id: Id<"Run">;
  new: Id<"Run">;
};

/** Values are fetched one by one. */
export type RunDetails = {
  graph: Graph;
  info: RunInfo;
  steps: StepInfo[];
};

export type RunInfo = {
  about: string | null;
  again: Id<"Run"> | null;
  /** `call`, `schedule`, `event`, `webhook`, `workflow`, `test` */
  by: string;
  created: number;
  ended: number | null;
  id: Id<"Run">;
  /** The run of another workflow that started it, or the one it repeats. */
  parent: Id<"Run"> | null;
  runs_as: Id<"User">;
  started: number | null;
  started_by: Id<"User"> | null;
  state: RunState;
  /** The step that failed, or what it waits for. */
  step: string | null;
  version: number | null;
  workflow: Id<"Workflow">;
};

export type RunState = "queued" | "running" | "waiting" | "done" | "failed" | "stopped";

/** `secret` is needed for a new one, and if `hosts` or `how` change. */
export type SaveCredential = {
  hosts: string[];
  how: How;
  id: Id<"Credential">;
  name: string;
  secret?: string | null;
};

/** `kinetic.changed_meanwhile` if `revision` is not the latest. */
export type SaveDraft = {
  graph: GraphInput;
  id: Id<"Workflow">;
  revision: number;
  rules: RulesInput;
};

export type SaveFolder = {
  id: Id<"Folder">;
  name: string;
  parent?: Id<"Folder"> | null;
};

/** Without a value, it is removed. */
export type SavePin = {
  step: string;
  value?: unknown;
  workflow: Id<"Workflow">;
};

export type SaveTemplate = {
  description: string;
  from: Id<"Workflow">;
  id: Id<"Template">;
  name: string;
};

export type Saved = {
  problems: Problem[];
  revision: number;
};

/** Off: triggers start nothing. Runs that have begun go on. On again only by whoever it runs as; others publish. */
export type SetActive = {
  active: boolean;
  id: Id<"Workflow">;
};

/** HMAC with SHA-256 over the body, in hex. */
export type Signed = {
  credential: Id<"Credential">;
  header: string;
  prefix: string;
};

export type Start = Record<string, never>;

/** What is published runs with the access of whoever published it, a draft with that of the caller. The same id again starts nothing. */
export type StartRun = {
  /** Instead of what is published. Only the caller sees this run. */
  draft: boolean;
  id: Id<"Run">;
  /** What expressions get as `trigger`. Null: what is pinned for the trigger, or nothing. */
  input: unknown;
  /** As if this trigger had started it. Otherwise the first one for starting by hand. */
  trigger?: string | null;
  workflow: Id<"Workflow">;
};

export type Step = {
  does: Does;
  id: string;
  if_failed: IfFailed;
  /** The `for_each` that it is in. */
  inside: string | null;
  /** For expressions: `steps.<name>`. Letters, digits and `_`. */
  name: string;
  /** In seconds. */
  time_limit: number | null;
  /** How often it is tried again after an error. */
  tries: number;
  x: number;
  y: number;
};

export type StepInfo = {
  about: string | null;
  child: Id<"Run"> | null;
  /** It was taken from the run that this one repeats. */
  copied: boolean;
  ended: number | null;
  error: string | null;
  id: Id<"StepRun">;
  input_size: number;
  /** A job of Dispatch. */
  job: string | null;
  output_size: number;
  /** Rounds of the loops around it, e.g. `3` or `3.0`. */
  round: string;
  /** Of a loop. */
  rounds: number | null;
  started: number | null;
  state: StepState;
  step: string;
  tries: number;
  until: number | null;
  way: string | null;
};

export type StepInput = {
  does: DoesInput;
  id: string;
  if_failed: IfFailed;
  /** The `for_each` that it is in. */
  inside?: string | null;
  /** For expressions: `steps.<name>`. Letters, digits and `_`. */
  name: string;
  /** In seconds. */
  time_limit?: number | null;
  /** How often it is tried again after an error. */
  tries: number;
  x: number;
  y: number;
};

export type StepState = "ready" | "running" | "waiting" | "done" | "failed" | "skipped" | "stopped";

export type StopRun = {
  id: Id<"Run">;
};

export type TemplateInfo = {
  /** None: comes with Kinetic */
  by: Id<"User"> | null;
  description: string;
  id: Id<"Template">;
  name: string;
  needs: Need[];
};

/** Really does it, with the access of the caller. A run with only this step, which only they see. */
export type TestStep = {
  /** Where data comes from that is not pinned */
  from?: Id<"Run"> | null;
  id: Id<"Run">;
  step: string;
  workflow: Id<"Workflow">;
};

export type TooMany = "wait" | "leave_out";

export type Trigger = {
  id: string;
  on: On;
  x: number;
  y: number;
};

export type TriggerInput = {
  id: string;
  on: OnInput;
  x: number;
  y: number;
};

/** With the pinned data, or what the steps of a run gave. */
export type TryExpression = {
  run?: Id<"Run"> | null;
  step: string;
  text: string;
  workflow: Id<"Workflow">;
};

export type Until = ({
  kind: "seconds";
  seconds: string;
} | {
  at: string;
  kind: "time";
} | {
  event: string;
  kind: "event";
  seconds: number;
  when: string | null;
});

export type UntilInput = ({
  kind: "seconds";
  seconds: string;
} | {
  at: string;
  kind: "time";
} | {
  event: string;
  kind: "event";
  seconds: number;
  when?: string | null;
});

export type VersionDetails = {
  graph: Graph;
  info: VersionInfo;
  rules: Rules;
};

export type VersionInfo = {
  at: number;
  by: Id<"User">;
  id: Id<"Version">;
  note: string;
  number: number;
};

/** First how things are, then what changes. */
export type WatchRuns = {
  run?: Id<"Run"> | null;
};

export type Which = ("input" | "output" | "log");

export type WorkflowDetails = {
  graph: Graph;
  info: WorkflowInfo;
  pins: Pin[];
  problems: Problem[];
  revision: number;
  rules: Rules;
  /** By the id of the trigger. Whoever knows it can start the workflow. */
  webhooks: Record<string, string>;
};

export type WorkflowInfo = {
  active: boolean;
  /** The draft is not what is published. */
  changed: boolean;
  description: string;
  edited_at: number;
  edited_by: Id<"User">;
  folder: Id<"Folder"> | null;
  id: Id<"Workflow">;
  last_run: (RunInfo | null);
  name: string;
  next_at: number | null;
  /** Why it was switched off by itself. */
  paused: string | null;
  /** Whose access it uses: whoever published it. */
  runs_as: Id<"User"> | null;
  space: Id<"Space">;
  /** None: never published. */
  version: number | null;
};
