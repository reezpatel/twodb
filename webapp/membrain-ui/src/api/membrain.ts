// Written by `twodb types`. Do not edit.
import type { Id } from "./client.ts";

/** Can be called from outside. */
export interface Methods {
  /** For the frame of the app. `zone` is used if the user has set none yet, e.g. `Asia/Kolkata`. */
  "membrain.start": { params: Start; result: Overview; error: never };
  /** What has to be read again. Kept open by the app. */
  "membrain.watch": { params: Watch; piece: News; error: never };
  /** For `@`: people of the workspace, Niris and surfaces. */
  "membrain.references.find": { params: FindReferences; result: Reference[]; error: never };
  /** The conversation: with `after` 0 the newest messages, otherwise what has changed since then. Then what comes. */
  "membrain.nora.open": { params: OpenNora; piece: NoraPiece; error: never };
  /** Those before the number `before`, the newest last. */
  "membrain.nora.messages": { params: OlderMessages; result: OlderPage; error: never };
  /** A message to Nora. If she works, it waits. She works in the spaces that are selected now. */
  "membrain.nora.prompt": { params: Prompt; result: null; error: never };
  /** Answers the questions in a message. Those left out are skipped. The first answer counts. */
  "membrain.nora.answer": { params: Answer; result: null; error: never };
  /** Presses a button of a message. What it does was saved with the message. */
  "membrain.nora.press": { params: Press; result: null; error: never };
  /** Messages that wait stay, but are not begun by themselves. */
  "membrain.nora.stop": { params: Stop; result: null; error: never };
  /** Interrupts Nora, and she begins with what waits. */
  "membrain.nora.send_now": { params: SendNow; result: null; error: never };
  /** Changes a message that still waits, or takes it back if `text` is none. */
  "membrain.nora.change_message": { params: ChangeMessage; result: null; error: never };
  /** The user saw the messages up to this number. */
  "membrain.nora.seen": { params: Seen; result: null; error: never };
  /** Everything that Nora did for a message: thoughts, calls and results. Without a message, what she does now. It ends with that turn. */
  "membrain.nora.steps": { params: OpenSteps; piece: OpenPiece; error: never };
  /** The numbers of the same turn. */
  "membrain.nora.turn": { params: GetTurn; result: TurnInfo; error: never };
  /** Where to send an image before the message that has it. At most 20 MB. */
  "membrain.image.add": { params: AddImage; result: UploadLink; error: never };
  /** It was sent. Now it can be used. */
  "membrain.image.arrived": { params: ImageArrived; result: null; error: never };
  /** An address that works for five minutes. */
  "membrain.image.link": { params: ImageLink; result: string; error: never };
  /** Those that wait and work first, then the last used. */
  "membrain.niri.list": { params: ListNiris; result: NiriPage; error: never };
  /** One Niri with everything it was started with. */
  "membrain.niri.get": { params: GetNiri; result: NiriDetails; error: never };
  /** Everything in the log after `after`, then what comes. At most `most` old ones, the newest. */
  "membrain.niri.open": { params: OpenNiri; piece: OpenPiece; error: never };
  /** A message to it. If it is finished, it goes on with it. */
  "membrain.niri.clarify": { params: Clarify; result: null; error: never };
  /** Answers its question. The first answer counts. */
  "membrain.niri.answer": { params: AnswerNiri; result: null; error: never };
  /** Stops it. A message lets it go on. */
  "membrain.niri.stop": { params: StopNiri; result: null; error: never };
  /** Interrupts it, and it begins with what waits. */
  "membrain.niri.send_now": { params: SendNiriNow; result: null; error: never };
  /** Replaces a message that waits, or removes it if there are no parts. */
  "membrain.niri.change_queue": { params: ChangeNiriQueue; result: null; error: never };
  /** The user saw its log up to this number. */
  "membrain.niri.seen": { params: NiriSeen; result: null; error: never };
  /** Pinned ones first, then the last changed. */
  "membrain.glance.list": { params: ListSurfaces; result: SurfacePage; error: never };
  /** All of one surface, and again after each change. It ends if the surface is deleted. */
  "membrain.glance.open": { params: OpenSurface; piece: SurfacePiece; error: never };
  /** Somebody used a control. What it does was saved with the surface; the values are only for its places. */
  "membrain.glance.act": { params: Act; result: null; error: never };
  /** Only for the list of the user. None leaves it as it is. */
  "membrain.glance.present": { params: Present; result: null; error: never };
  /** Each has a `revision`. Saving an old one gives `membrain.changed`. */
  "membrain.settings.get": { params: GetSettings; result: Settings; error: never };
  /** Settings of Nora, and what new Niris begin with. */
  "membrain.preference.save": { params: SavePreference; result: Preference; error: never };
  /** With revision 0, it is new. */
  "membrain.prompt.save": { params: SavePrompt; result: PromptInfo; error: never };
  /** Nothing happens if it is gone already. */
  "membrain.prompt.delete": { params: DeletePrompt; result: null; error: never };
  /** With revision 0, it is new. */
  "membrain.skill.save": { params: SaveSkill; result: SkillInfo; error: never };
  /** Nothing happens if it is gone already. */
  "membrain.skill.delete": { params: DeleteSkill; result: null; error: never };
  /** With revision 0, it is new. */
  "membrain.template.save": { params: SaveTemplate; result: TemplateInfo; error: never };
  /** Nothing happens if it is gone already. */
  "membrain.template.delete": { params: DeleteTemplate; result: null; error: never };
  /** The machines of the workspace. */
  "membrain.machine.list": { params: ListMachines; result: MachineInfo[]; error: never };
  /** All methods of plugins that agents can use, also those that the user has closed. */
  "membrain.tools.list": { params: ListTools; result: ToolInfo[]; error: never };
  /** Of the last `days` days, at most 90. */
  "membrain.usage.list": { params: ListUsage; result: Usage; error: never };
}

/** Somebody used a control. What it does was saved with the surface; the values are only for its places. */
export type Act = {
  context: unknown;
  /** What a box or a choice was changed to. It stays so if it worked. */
  entered?: (Entered | null);
  /** Made by the app. */
  id: Id<"Pressed">;
  name: string;
  surface: Id<"Surface">;
};

/** Where to send an image before the message that has it. At most 20 MB. */
export type AddImage = {
  id: Id<"Image">;
  kind: string;
  name: string;
  size: number;
};

/** Answers the questions in a message. Those left out are skipped. The first answer counts. */
export type Answer = {
  answers: Answered[];
  message: Id<"Message">;
};

/** Answers its question. The first answer counts. */
export type AnswerNiri = {
  answers: Answered[];
  niri: Id<"Niri">;
  question: string;
};

export type Answered = {
  chosen: string[];
  field: string;
  own: string;
};

export type Button = {
  does: Does;
  /** Why it did not work */
  error: string | null;
  state: PressState;
  text: string;
};

export type CallInfo = {
  at: number;
  error: string | null;
  /** Of a plugin, or `command`. */
  method: string;
  milliseconds: number;
  /** The Niri that made it. None: Nora, or a control that the user pressed. */
  niri: (Reference | null);
};

/** Changes a message that still waits, or takes it back if `text` is none. */
export type ChangeMessage = {
  id: Id<"Message">;
  text?: string | null;
};

/** Replaces a message that waits, or removes it if there are no parts. */
export type ChangeNiriQueue = {
  message: string;
  niri: Id<"Niri">;
  parts: PromptPartInput[];
};

export type ChoiceInfo = {
  name: string;
  value: string;
};

/** A message to it. If it is finished, it goes on with it. */
export type Clarify = {
  /** Made by the app */
  message: string;
  niri: Id<"Niri">;
  parts: PromptPartInput[];
};

/** Nothing happens if it is gone already. */
export type DeletePrompt = {
  id: Id<"SavedPrompt">;
};

/** Nothing happens if it is gone already. */
export type DeleteSkill = {
  id: Id<"Skill">;
};

/** Nothing happens if it is gone already. */
export type DeleteTemplate = {
  id: Id<"Template">;
};

export type Does = ({
  kind: "reply";
  text: string;
} | {
  address: string;
  kind: "open";
} | {
  kind: "open_niri";
  niri: Id<"Niri">;
} | {
  kind: "open_surface";
  surface: Id<"Surface">;
} | {
  input: unknown;
  kind: "call";
  tool: string;
});

export type Effort = "off" | "low" | "medium" | "high" | "max";

/** A value in the data of a surface. */
export type Entered = {
  /** Like `/tickets/0/done` */
  path: string;
  value: unknown;
};

/** For `@`: people of the workspace, Niris and surfaces. */
export type FindReferences = {
  text: string;
};

/** One Niri with everything it was started with. */
export type GetNiri = {
  niri: Id<"Niri">;
};

/** Each has a `revision`. Saving an old one gives `membrain.changed`. */
export type GetSettings = Record<string, never>;

/** The numbers of the same turn. */
export type GetTurn = {
  message?: Id<"Message"> | null;
};

/** It was sent. Now it can be used. */
export type ImageArrived = {
  id: Id<"Image">;
};

export type ImageInfo = {
  id: Id<"Image">;
  name: string;
};

/** An address that works for five minutes. */
export type ImageLink = {
  id: Id<"Image">;
  /** At most 320 pixels wide and high */
  small: boolean;
};

/** The machines of the workspace. */
export type ListMachines = Record<string, never>;

/** Those that wait and work first, then the last used. */
export type ListNiris = {
  most: number;
  /** In the name or the task */
  search: string;
  show: NiriShow;
};

/** Pinned ones first, then the last changed. */
export type ListSurfaces = {
  archived: boolean;
  most: number;
  owner: SurfaceOwner;
  search: string;
};

/** All methods of plugins that agents can use, also those that the user has closed. */
export type ListTools = Record<string, never>;

/** Of the last `days` days, at most 90. */
export type ListUsage = {
  days: number;
};

export type LogEntry = {
  at: number;
  item: LogItem;
  n: number;
};

export type LogItem = ({
  from: Sender;
  parts: PromptPart[];
  type: "user";
} | {
  of: string;
  text: string;
  type: "text";
} | {
  of: string;
  text: string;
  type: "thinking";
} | ({
  type: "tool";
} & ToolCall) | {
  steps: PlanStep[];
  type: "plan";
} | ({
  type: "question";
} & QuestionCard) | {
  answers: Answered[];
  by: string | null;
  question: string;
  type: "answered";
} | {
  call: string | null;
  session: string;
  title: string;
  type: "child";
} | {
  type: "shortened";
} | {
  text: string;
  type: "note";
  warning: boolean;
} | {
  linked: boolean;
  type: "pull_request";
  url: string;
} | {
  status: Status;
  type: "end";
  why: string | null;
} | {
  type: "unknown";
});

export type MachineInfo = {
  /** False: its owner has switched them off. */
  commands: boolean;
  id: Id<"WorkerRow">;
  /** False: somebody else owns it, who can read the commands and what they write. */
  mine: boolean;
  name: string;
  online: boolean;
  owner: string;
  system: string;
};

export type MessageInfo = {
  /** The Niri whose result made Nora write this. */
  after: (Reference | null);
  /** What was answered. None while it is open, empty if it was skipped. */
  answers: Answered[] | null;
  at: number;
  buttons: Button[];
  id: Id<"Message">;
  images: ImageInfo[];
  names: Reference[];
  /** Nora wrote it. Otherwise the user did. */
  nora: boolean;
  /** Their order. */
  number: number;
  question: (QuestionCard | null);
  quote: (Quote | null);
  state: MessageState;
  /** There are steps behind it, see `membrain.nora.steps`. */
  steps: boolean;
  /** Simple Markdown. `<@id>` is one of `names`. */
  text: string;
};

export type MessageState = ("waiting" | "taken" | "removed" | "failed");

export type ModelChoice = {
  /** `<connection>/<model>` */
  id: string;
  name: string;
  thinks: boolean;
};

export type News = ("nora" | "niris" | "surfaces" | "settings" | "all" | "still");

export type NiriDetails = {
  folder: string;
  info: NiriInfo;
  input: number;
  instructions: string;
  /** Where its commands run. */
  machine: string | null;
  output: number;
  spaces: string[];
  surfaces: Reference[];
  /** Empty: all that Nora has. */
  tools: string[];
};

export type NiriInfo = {
  /** What it does now, asks, or why it failed. */
  about: string | null;
  /** Finished, and nothing has happened for 14 days. A message brings it back. */
  archived: boolean;
  created: number;
  id: Id<"Niri">;
  last: number;
  model: string;
  name: string;
  queue: Queued[];
  /** Nora waits for the result. Otherwise it only works. */
  reply: boolean;
  result: string | null;
  seen: number;
  status: Status;
  task: string;
  template: string | null;
  unread: boolean;
  used: number;
};

export type NiriPage = {
  more: boolean;
  niris: NiriInfo[];
};

/** The user saw its log up to this number. */
export type NiriSeen = {
  n: number;
  niri: Id<"Niri">;
};

export type NiriShow = "current" | "archived";

export type NoraPiece = ({
  at: number;
  kind: "messages";
  messages: MessageInfo[];
} | {
  about: string | null;
  kind: "now";
  older: boolean;
  status: Status;
} | {
  kind: "again";
} | {
  kind: "still";
});

/** Those before the number `before`, the newest last. */
export type OlderMessages = {
  before: number;
  most: number;
};

export type OlderPage = {
  messages: MessageInfo[];
  older: boolean;
};

/** Everything in the log after `after`, then what comes. At most `most` old ones, the newest. */
export type OpenNiri = {
  after: number;
  most?: number | null;
  niri: Id<"Niri">;
};

/** The conversation: with `after` 0 the newest messages, otherwise what has changed since then. Then what comes. */
export type OpenNora = {
  after: number;
  most: number;
};

export type OpenPiece = ({
  entries: LogEntry[];
  first: number;
  kind: "log";
} | {
  kind: "ready";
} | {
  kind: "live";
  of: string;
  text: string;
  thinking: boolean;
} | {
  kind: "void";
  of: string[];
});

/** Everything that Nora did for a message: thoughts, calls and results. Without a message, what she does now. It ends with that turn. */
export type OpenSteps = {
  message?: Id<"Message"> | null;
};

/** All of one surface, and again after each change. It ends if the surface is deleted. */
export type OpenSurface = {
  surface: Id<"Surface">;
};

export type Overview = {
  /** Nora cannot work without one. */
  has_model: boolean;
  /** Finished, and not looked at since. */
  niris_unread: number;
  niris_waiting: number;
  niris_working: number;
  nora: Status;
  /** Messages of Nora that the user has not seen. */
  nora_unread: number;
  surfaces: number;
};

export type PlanStep = {
  /** `pending`, `in_progress` or `completed`. */
  state: string;
  text: string;
};

export type Preference = {
  /** Methods, or whole plugins as `tacktick.*`, that the agents must not use. */
  closed_tools: string[];
  /** How many seconds a command may take if the agent says nothing. At most 600. */
  command_seconds: number;
  commands: boolean;
  effort: (Effort | null);
  /** On that machine, made if it is missing. `~/` is the home folder. */
  folder: string;
  /** What Nora always knows, in addition to what is built in. */
  instructions: string;
  /** Empty: that of the user's messages. */
  language: string;
  /** Commands of the agents run there. */
  machine: Id<"WorkerRow"> | null;
  /** `<connection>/<model>`, or empty. */
  model: string;
  notify_done: boolean;
  notify_failed: boolean;
  notify_waiting: boolean;
  revision: number;
  /** Like `Asia/Kolkata`. */
  zone: string;
};

export type PreferenceInput = {
  /** Methods, or whole plugins as `tacktick.*`, that the agents must not use. */
  closed_tools?: string[];
  /** How many seconds a command may take if the agent says nothing. At most 600. */
  command_seconds?: number;
  commands?: boolean;
  effort?: (Effort | null);
  /** On that machine, made if it is missing. `~/` is the home folder. */
  folder?: string;
  /** What Nora always knows, in addition to what is built in. */
  instructions?: string;
  /** Empty: that of the user's messages. */
  language?: string;
  /** Commands of the agents run there. */
  machine?: Id<"WorkerRow"> | null;
  /** `<connection>/<model>`, or empty. */
  model?: string;
  notify_done?: boolean;
  notify_failed?: boolean;
  notify_waiting?: boolean;
  revision?: number;
  /** Like `Asia/Kolkata`. */
  zone?: string;
};

/** Only for the list of the user. None leaves it as it is. */
export type Present = {
  archived?: boolean | null;
  pinned?: boolean | null;
  surface: Id<"Surface">;
};

/** Presses a button of a message. What it does was saved with the message. */
export type Press = {
  /** Its place, from 0 */
  button: number;
  /** Made by the app */
  id: Id<"Pressed">;
  message: Id<"Message">;
};

export type PressInfo = {
  /** It went to whoever made the surface, and not to a plugin. */
  agent: boolean;
  at: number;
  error: string | null;
  id: Id<"Pressed">;
  /** Of the action. */
  name: string;
  state: PressState;
};

export type PressState = ("ready" | "working" | "done" | "failed" | "unknown");

/** A message to Nora. If she works, it waits. She works in the spaces that are selected now. */
export type Prompt = {
  /** Made by the app. Sent twice, it counts once. */
  id: Id<"Message">;
  images: Id<"Image">[];
  quote?: Id<"Message"> | null;
  text: string;
};

/** `/name some words` sends `text`, with `$ARGUMENTS` replaced by the words, and `$1`, `$2`, .. by single ones. */
export type PromptInfo = {
  description: string;
  id: Id<"SavedPrompt">;
  name: string;
  revision: number;
  text: string;
};

export type PromptPart = ({
  text: string;
  type: "text";
} | {
  lines: [number, number] | null;
  path: string;
  type: "file";
} | {
  type: "diff";
} | {
  id: string;
  kind: string;
  name: string;
  type: "upload";
});

export type PromptPartInput = ({
  text: string;
  type: "text";
} | {
  lines?: [number, number] | null;
  path: string;
  type: "file";
} | {
  type: "diff";
} | {
  id: string;
  kind: string;
  name: string;
  type: "upload";
});

export type QuestionCard = {
  fields: QuestionField[];
  question: string;
  text: string;
  /** A page to open instead of fields, e.g. to sign in. */
  url: string | null;
};

export type QuestionField = {
  id: string;
  /** `text`, `number` or `yes_no`. */
  kind: string;
  multiple: boolean;
  options: ChoiceInfo[];
  /** Something else can be written, too. */
  own: boolean;
  required: boolean;
  text: string;
};

export type Queued = {
  id: string;
  parts: PromptPart[];
};

export type Quote = {
  id: Id<"Message">;
  nora: boolean;
  /** The beginning, without Markdown */
  text: string;
};

/** Something that a text can name, as `<@id>`. */
export type Reference = {
  id: string;
  kind: ReferenceKind;
  name: string;
};

export type ReferenceKind = "person" | "niri" | "surface";

/** Settings of Nora, and what new Niris begin with. */
export type SavePreference = {
  preference: PreferenceInput;
};

/** With revision 0, it is new. */
export type SavePrompt = {
  prompt: PromptInfo;
};

/** With revision 0, it is new. */
export type SaveSkill = {
  skill: SkillInfo;
};

/** With revision 0, it is new. */
export type SaveTemplate = {
  template: TemplateInfoInput;
};

/** The user saw the messages up to this number. */
export type Seen = {
  number: number;
};

/** Interrupts it, and it begins with what waits. */
export type SendNiriNow = {
  niri: Id<"Niri">;
};

/** Interrupts Nora, and she begins with what waits. */
export type SendNow = Record<string, never>;

export type Sender = ({
  device: string | null;
  from: "person";
} | {
  from: "poke";
  id: string;
} | {
  from: "parent";
});

export type Settings = {
  models: ModelChoice[];
  preference: Preference;
  prompts: PromptInfo[];
  skills: SkillInfo[];
  templates: TemplateInfo[];
};

export type SkillFile = {
  /** Like `examples/mail.md` */
  path: string;
  text: string;
};

/** Instructions that an agent reads when it needs them. */
export type SkillInfo = {
  /** When to use it. The agents always see this. */
  description: string;
  enabled: boolean;
  files: SkillFile[];
  id: Id<"Skill">;
  name: string;
  revision: number;
  text: string;
};

/** For the frame of the app. `zone` is used if the user has set none yet, e.g. `Asia/Kolkata`. */
export type Start = {
  zone: string;
};

export type Status = ("working" | "sleeping" | "done" | "failed" | "stopped" | "new" | "waiting");

/** Messages that wait stay, but are not begun by themselves. */
export type Stop = Record<string, never>;

/** Stops it. A message lets it go on. */
export type StopNiri = {
  niri: Id<"Niri">;
};

export type SurfaceInfo = {
  archived: boolean;
  changed: number;
  created: number;
  id: Id<"Surface">;
  /** The Niri that made it. None: Nora. */
  niri: (Reference | null);
  pinned: boolean;
  revision: number;
  summary: string;
  title: string;
};

export type SurfaceOwner = ({
  kind: "all";
} | {
  kind: "nora";
} | {
  kind: "niri";
  niri: Id<"Niri">;
});

export type SurfacePage = {
  more: boolean;
  surfaces: SurfaceInfo[];
};

export type SurfacePiece = ({
  /** A2UI components. `root` is the first one. */
  components: unknown;
  data: unknown;
  info: SurfaceInfo;
  kind: "surface";
  /** What was pressed lately. */
  presses: PressInfo[];
} | {
  kind: "still";
});

/** A recipe for Niris. Those that are started keep the one they began with. */
export type TemplateInfo = {
  commands: boolean;
  /** When Nora should use it. */
  description: string;
  effort: (Effort | null);
  enabled: boolean;
  id: Id<"Template">;
  instructions: string;
  minutes: number | null;
  /** Empty: that of Nora. */
  model: string;
  name: string;
  revision: number;
  /** How often its model is asked for one task, at most 100. */
  rounds: number | null;
  /** Only these methods, or whole plugins as `tacktick.*`. Empty: all that Nora has. */
  tools: string[];
};

/** A recipe for Niris. Those that are started keep the one they began with. */
export type TemplateInfoInput = {
  commands: boolean;
  /** When Nora should use it. */
  description: string;
  effort?: (Effort | null);
  enabled: boolean;
  id: Id<"Template">;
  instructions: string;
  minutes?: number | null;
  /** Empty: that of Nora. */
  model: string;
  name: string;
  revision: number;
  /** How often its model is asked for one task, at most 100. */
  rounds?: number | null;
  /** Only these methods, or whole plugins as `tacktick.*`. Empty: all that Nora has. */
  tools: string[];
};

export type TokensUsed = {
  cached: number;
  /** Like `2026-12-27`, in the time zone of the user. */
  day: string;
  input: number;
  model: string;
  /** Otherwise by Niris. */
  nora: boolean;
  output: number;
  requests: number;
};

export type ToolCall = {
  call: string;
  content: ToolContent[];
  files: string[];
  input: unknown;
  /** `read`, `edit`, `delete`, `move`, `search`, `execute`, `think`, `fetch` or `other`. */
  kind: string;
  state: ToolState;
  title: string;
};

export type ToolContent = ({
  text: string;
  type: "text";
} | {
  after: string;
  before: string | null;
  path: string;
  type: "diff";
} | {
  data: string;
  kind: string;
  type: "image";
});

export type ToolInfo = {
  about: string;
  name: string;
  /** It changes nothing */
  reads: boolean;
};

export type ToolState = "pending" | "running" | "done" | "failed";

export type TurnInfo = {
  began: number;
  cached: number;
  calls: number;
  ended: number | null;
  /** Tokens, with those that were cached. */
  input: number;
  model: string;
  output: number;
  /** How often the model was asked. */
  rounds: number;
};

/** Where and how to send a file: a `PUT` to `url` with exactly these headers. */
export type UploadLink = {
  headers: ([string, string])[];
  url: string;
};

export type Usage = {
  /** The last ones, at most 200 */
  calls: CallInfo[];
  tokens: TokensUsed[];
};

/** What has to be read again. Kept open by the app. */
export type Watch = Record<string, never>;
