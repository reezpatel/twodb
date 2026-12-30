// Written by `twodb types`. Do not edit.
import type { Id } from "./client.ts";

/** Can be called from outside. */
export interface Methods {
  /** The projects of the selected spaces with their folders and workflows (automations), with their last run and the next time by schedule, and how many approvals are open. */
  "kinetic.start": { params: Start; result: Overview; error: never };
  /** What workflows can use: all events that can start one, and all actions of the plugins, with JSON Schemas of what they take and give. It is long. */
  "kinetic.catalog": { params: Catalog; result: CatalogInfo; error: never };
  /** The values a field of an action can have, with their names, e.g. boards or mail accounts. As `action` also `kinetic.models`, `kinetic.machines`, `kinetic.mcp_servers`, `kinetic.skills`, `kinetic.chats` and `kinetic.workflows`: then `field` does not matter. */
  "kinetic.choices": { params: Choices; result: Choice[]; error: never };
  /** Creates a project for workflows, or changes its name and space. The caller chooses the id of a new one. In another space, all its workflows are there too, with their runs. */
  "kinetic.project.save": { params: SaveProject; result: ProjectInfo; error: never };
  /** Deletes a project with all its folders and workflows, and stops those that are running. Cannot be undone. Not with an API key. */
  "kinetic.project.delete": { params: DeleteProject; result: null; error: never };
  /** Creates a folder for workflows, or changes its name and place. It stays in its project. The caller chooses the id of a new one. */
  "kinetic.folder.save": { params: SaveFolder; result: FolderInfo; error: never };
  /** Deletes a folder. The folders and workflows in it go one level up. */
  "kinetic.folder.delete": { params: DeleteFolder; result: null; error: never };
  /** Creates a workflow, empty or from a template. It does nothing yet: change its draft with `kinetic.workflow.save`, then a person has to publish it. */
  "kinetic.workflow.create": { params: CreateWorkflow; result: WorkflowDetails; error: never };
  /** One workflow with its draft (triggers, steps, lines and rules), what is wrong with it, and the addresses of its webhooks. Needed before changing it. */
  "kinetic.workflow.get": { params: GetWorkflow; result: WorkflowDetails; error: never };
  /** Replaces the draft of a workflow and tells what is wrong with it. What is published stays as it is until a person publishes the draft. `kinetic.changed_meanwhile` if somebody else changed it since. */
  "kinetic.workflow.save": { params: SaveDraft; result: Saved; error: never };
  /** Changes name, description, project and folder of a workflow, at once. Send all of them; without a folder it goes to the top of the project. It is in the space of its project. */
  "kinetic.workflow.change": { params: ChangeWorkflow; result: WorkflowInfo; error: never };
  /** Copies the draft of a workflow into a new one beside it, which is not published. */
  "kinetic.workflow.copy": { params: CopyWorkflow; result: WorkflowDetails; error: never };
  /** Deletes a workflow with its versions and runs, and stops those that are running. Cannot be undone. Not with an API key. */
  "kinetic.workflow.delete": { params: DeleteWorkflow; result: null; error: never };
  /** What is wrong with the draft of a workflow. Those with `stops` have to be corrected before it can be published. */
  "kinetic.workflow.check": { params: CheckDraft; result: Problem[]; error: never };
  /** From now on it runs with the access of the caller. Not with an API key. */
  "kinetic.workflow.publish": { params: Publish; result: WorkflowInfo; error: never };
  /** Off: triggers start nothing. Runs that have begun go on. On again only by whoever it runs as; others publish. Not with an API key. */
  "kinetic.workflow.set_active": { params: SetActive; result: WorkflowInfo; error: never };
  /** The published versions of a workflow, the newest first. */
  "kinetic.version.list": { params: ListVersions; result: VersionInfo[]; error: never };
  /** One published version of a workflow with its triggers, steps and rules. */
  "kinetic.version.get": { params: GetVersion; result: VersionDetails; error: never };
  /** Puts an older version of a workflow into the draft and replaces what is there. A person has to publish it again. */
  "kinetic.version.restore": { params: RestoreVersion; result: Saved; error: never };
  /** The old address stops working. Not with an API key. */
  "kinetic.webhook.new_address": { params: NewWebhook; result: string; error: never };
  /** The next 5 times of a schedule, in milliseconds since 1970. Good for checking a cron line before using it. */
  "kinetic.schedule.next": { params: NextTimes; result: number[]; error: never };
  /** What an expression in a step of the draft gives, with the pinned data or what the steps of a run gave. Saves nothing. */
  "kinetic.expression.try": { params: TryExpression; result: unknown; error: never };
  /** Keeps an example of what a step or trigger gives, for tests of the draft. Without a value, it is removed. Published workflows do not use it. */
  "kinetic.pin.save": { params: SavePin; result: null; error: never };
  /** Really does one step of the draft, with the access of the user. It is a run with only this step, which only they see. The result comes with `kinetic.run.get`. */
  "kinetic.step.test": { params: TestStep; result: RunInfo; error: never };
  /** Starts a workflow and gives back at once; ask with `kinetic.run.get` how it goes. What is published runs with the access of whoever published it, a draft with that of the user. */
  "kinetic.run.start": { params: StartRun; result: RunInfo; error: never };
  /** Lists runs of one workflow, or of all in the selected spaces, the newest first. */
  "kinetic.run.list": { params: ListRuns; result: RunInfo[]; error: never };
  /** The same as `kinetic.run.list` by the number of the page, with how many runs there are in all. */
  "kinetic.run.page": { params: PageOfRuns; result: RunPage; error: never };
  /** One run with the state of each step, and what failed. What a step got and gave comes from `kinetic.run.value`. */
  "kinetic.run.get": { params: GetRun; result: RunDetails; error: never };
  /** What one step of a run got, gave, or what its agent did. */
  "kinetic.run.value": { params: GetValue; result: unknown; error: never };
  /** Stops a run. What its steps have done already stays. */
  "kinetic.run.stop": { params: StopRun; result: RunInfo; error: never };
  /** A new run with the same version and input, and the access that the first one had. A draft only by whoever tried it. With `from_failed`, steps that were done are not done again. Not with an API key. */
  "kinetic.run.again": { params: RunAgain; result: RunInfo; error: never };
  /** First how things are, then what changes. */
  "kinetic.run.watch": { params: WatchRuns; piece: News; error: never };
  /** Questions of workflows that wait for a yes or no, or that were answered, the newest first, at most 100. Only a person can answer them. */
  "kinetic.approval.list": { params: ListApprovals; result: ApprovalInfo[]; error: never };
  /** The first answer counts: `kinetic.answered` for all others. Not with an API key. */
  "kinetic.approval.answer": { params: AnswerApproval; result: ApprovalInfo; error: never };
  /** The names of the keys for other services that workflows can use, and where they may be sent. Never gives the secrets. */
  "kinetic.credential.list": { params: ListCredentials; result: CredentialInfo[]; error: never };
  /** `secret` is needed for a new one, and if `hosts` or `how` change. Not with an API key. */
  "kinetic.credential.save": { params: SaveCredential; result: CredentialInfo; error: never };
  /** Deletes a key with its secret. Steps of workflows that use it fail from then on. Cannot be undone. Not with an API key. */
  "kinetic.credential.delete": { params: DeleteCredential; result: null; error: never };
  /** The drafts of up to 50 workflows as JSON, for `kinetic.import` elsewhere. Without secrets, addresses of webhooks and pinned data. */
  "kinetic.export": { params: Export; result: Package; error: never };
  /** Creates workflows from what `kinetic.export` gave, as drafts. Nothing runs before a person publishes them. */
  "kinetic.import": { params: Import; result: WorkflowInfo[]; error: never };
  /** Lists templates for new workflows: those of the workspace and those that come with Kinetic. */
  "kinetic.template.list": { params: ListTemplates; result: TemplateInfo[]; error: never };
  /** Saves the draft of a workflow as a template for the whole workspace, or replaces a template. */
  "kinetic.template.save": { params: SaveTemplate; result: TemplateInfo; error: never };
  /** Deletes a template of the workspace. Workflows made from it stay. Cannot be undone. */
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

/** What workflows can use: all events that can start one, and all actions of the plugins, with JSON Schemas of what they take and give. It is long. */
export type Catalog = Record<string, never>;

export type CatalogInfo = {
  actions: ActionInfo[];
  events: EventInfo[];
};

/** Changes name, description, project and folder of a workflow, at once. Send all of them; without a folder it goes to the top of the project. It is in the space of its project. */
export type ChangeWorkflow = {
  description: string;
  folder?: Id<"Folder"> | null;
  id: Id<"Workflow">;
  name: string;
  project: Id<"Project">;
};

/** What is wrong with the draft of a workflow. Those with `stops` have to be corrected before it can be published. */
export type CheckDraft = {
  id: Id<"Workflow">;
};

export type Choice = {
  name: string;
  value: unknown;
};

/** The values a field of an action can have, with their names, e.g. boards or mail accounts. As `action` also `kinetic.models`, `kinetic.machines`, `kinetic.mcp_servers`, `kinetic.skills`, `kinetic.chats` and `kinetic.workflows`: then `field` does not matter. */
export type Choices = {
  /** A name from `kinetic.catalog`. */
  action: string;
  /** One of the `choices` of the action in the catalog. */
  field: string;
  /** What is filled in already, as some lists depend on it. */
  input: unknown;
  /** Only those with this in their name. Empty: all. */
  search: string;
};

/** Copies the draft of a workflow into a new one beside it, which is not published. */
export type CopyWorkflow = {
  id: Id<"Workflow">;
  /** The id of the new one. The caller chooses it. */
  to: Id<"Workflow">;
};

/** Creates a workflow, empty or from a template. It does nothing yet: change its draft with `kinetic.workflow.save`, then a person has to publish it. */
export type CreateWorkflow = {
  /** One of the project. */
  folder?: Id<"Folder"> | null;
  /** The caller chooses it, so sending it again is safe. */
  id: Id<"Workflow">;
  name: string;
  /** From `kinetic.start`. */
  project: Id<"Project">;
  /** From `kinetic.template.list`. */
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

/** Deletes a key with its secret. Steps of workflows that use it fail from then on. Cannot be undone. */
export type DeleteCredential = {
  id: Id<"Credential">;
};

/** Deletes a folder. The folders and workflows in it go one level up. */
export type DeleteFolder = {
  id: Id<"Folder">;
};

/** Deletes a project with all its folders and workflows, and stops those that are running. Cannot be undone. */
export type DeleteProject = {
  id: Id<"Project">;
};

/** Deletes a template of the workspace. Workflows made from it stay. Cannot be undone. */
export type DeleteTemplate = {
  id: Id<"Template">;
};

/** Deletes a workflow with its versions and runs, and stops those that are running. Cannot be undone. */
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

/** The drafts of up to 50 workflows as JSON, for `kinetic.import` elsewhere. Without secrets, addresses of webhooks and pinned data. */
export type Export = {
  workflows: Id<"Workflow">[];
};

export type FolderInfo = {
  id: Id<"Folder">;
  name: string;
  parent: Id<"Folder"> | null;
  project: Id<"Project">;
};

/** One run with the state of each step, and what failed. What a step got and gave comes from `kinetic.run.value`. */
export type GetRun = {
  id: Id<"Run">;
};

/** What one step of a run got, gave, or what its agent did. */
export type GetValue = {
  /** `id` of the step in `kinetic.run.get`, not the one of the workflow. */
  step: Id<"StepRun">;
  which: Which;
};

/** One published version of a workflow with its triggers, steps and rules. */
export type GetVersion = {
  id: Id<"Version">;
};

/** One workflow with its draft (triggers, steps, lines and rules), what is wrong with it, and the addresses of its webhooks. Needed before changing it. */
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

/** Creates workflows from what `kinetic.export` gave, as drafts. Nothing runs before a person publishes them. */
export type Import = {
  folder?: Id<"Folder"> | null;
  package: PackageInput;
  project: Id<"Project">;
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

/** Questions of workflows that wait for a yes or no, or that were answered, the newest first, at most 100. Only a person can answer them. */
export type ListApprovals = {
  /** The last one of the page before. */
  before?: Id<"Approval"> | null;
  /** Only those without an answer. */
  open: boolean;
};

/** The names of the keys for other services that workflows can use, and where they may be sent. Never gives the secrets. */
export type ListCredentials = Record<string, never>;

/** Lists runs of one workflow, or of all in the selected spaces, the newest first. */
export type ListRuns = {
  /** The last run of the page before. */
  before?: Id<"Run"> | null;
  /** 1 to 100. */
  count: number;
  /** Empty: all. */
  states: RunState[];
  workflow?: Id<"Workflow"> | null;
};

/** Lists templates for new workflows: those of the workspace and those that come with Kinetic. */
export type ListTemplates = Record<string, never>;

/** The published versions of a workflow, the newest first. */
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

/** The next 5 times of a schedule, in milliseconds since 1970. Good for checking a cron line before using it. */
export type NextTimes = {
  /** Such as `0 9 * * 1`. */
  cron: string;
  /** Such as `Europe/Berlin`. */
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
  projects: ProjectInfo[];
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

/** The same as `kinetic.run.list` by the number of the page, with how many runs there are in all. */
export type PageOfRuns = {
  /** On each page, 1 to 100. */
  count: number;
  /** The first one is 1. */
  page: number;
  /** Empty: all. */
  states: RunState[];
  workflow?: Id<"Workflow"> | null;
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

/** Its workflows are in this space. */
export type ProjectInfo = {
  id: Id<"Project">;
  name: string;
  space: Id<"Space">;
};

/** From now on it runs with the access of the caller. */
export type Publish = {
  id: Id<"Workflow">;
  note: string;
  revision: number;
};

/** Puts an older version of a workflow into the draft and replaces what is there. A person has to publish it again. */
export type RestoreVersion = {
  id: Id<"Version">;
  /** That of the draft, from `kinetic.workflow.get`. */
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

export type RunPage = {
  runs: RunInfo[];
  total: number;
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

/** Replaces the draft of a workflow and tells what is wrong with it. What is published stays as it is until a person publishes the draft. `kinetic.changed_meanwhile` if somebody else changed it since. */
export type SaveDraft = {
  /** All of it, also what stays. */
  graph: GraphInput;
  id: Id<"Workflow">;
  /** The one that `kinetic.workflow.get` gave. */
  revision: number;
  rules: RulesInput;
};

/** Creates a folder for workflows, or changes its name and place. It stays in its project. The caller chooses the id of a new one. */
export type SaveFolder = {
  id: Id<"Folder">;
  name: string;
  parent?: Id<"Folder"> | null;
  project: Id<"Project">;
};

/** Keeps an example of what a step or trigger gives, for tests of the draft. Without a value, it is removed. Published workflows do not use it. */
export type SavePin = {
  /** The id of the step or trigger. */
  step: string;
  value?: unknown;
  workflow: Id<"Workflow">;
};

/** Creates a project for workflows, or changes its name and space. The caller chooses the id of a new one. In another space, all its workflows are there too, with their runs. */
export type SaveProject = {
  id: Id<"Project">;
  name: string;
  space: Id<"Space">;
};

/** Saves the draft of a workflow as a template for the whole workspace, or replaces a template. */
export type SaveTemplate = {
  description: string;
  from: Id<"Workflow">;
  /** The caller chooses it. One that exists is replaced. */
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

/** The projects of the selected spaces with their folders and workflows (automations), with their last run and the next time by schedule, and how many approvals are open. */
export type Start = Record<string, never>;

/** Starts a workflow and gives back at once; ask with `kinetic.run.get` how it goes. What is published runs with the access of whoever published it, a draft with that of the user. */
export type StartRun = {
  /** Instead of what is published. Only the caller sees this run. */
  draft: boolean;
  /** The caller chooses it. The same one again starts nothing. */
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

/** Stops a run. What its steps have done already stays. */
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

/** Really does one step of the draft, with the access of the user. It is a run with only this step, which only they see. The result comes with `kinetic.run.get`. */
export type TestStep = {
  /** Where data comes from that is not pinned */
  from?: Id<"Run"> | null;
  /** Of the new run. The caller chooses it; the same one again does nothing. */
  id: Id<"Run">;
  /** The id of the step. */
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

/** What an expression in a step of the draft gives, with the pinned data or what the steps of a run gave. Saves nothing. */
export type TryExpression = {
  /** Where data comes from that is not pinned. */
  run?: Id<"Run"> | null;
  /** Its id, or that of a trigger. */
  step: string;
  /** As in a field of the step, with `{{ .. }}`. */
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
  project: Id<"Project">;
  /** Whose access it uses: whoever published it. */
  runs_as: Id<"User"> | null;
  /** That of the project. */
  space: Id<"Space">;
  /** None: never published. */
  version: number | null;
};
