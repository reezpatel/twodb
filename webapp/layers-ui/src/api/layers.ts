// Written by `twodb types`. Do not edit.
import type { Id } from "./client.ts";

/** Can be called from outside. */
export interface Methods {
  /** Which types of diagrams there are and how to work with boards. With `kind`, everything needed to draw one of them: rules, schema and an example. Begin here before drawing. */
  "layers.guide": { params: ReadGuide; result: Guide; error: never };
  /** The ids of icons, the best first: `azure queue` finds `azure/storage-queue`. For the field `icon` of parts. */
  "layers.icon.search": { params: SearchIcons; result: string[]; error: never };
  /** Boards of the selected spaces, the newest change first. */
  "layers.board.list": { params: ListBoards; result: BoardInfo[]; error: never };
  /** Creates a new, empty board for diagrams in the selected spaces. */
  "layers.board.create": { params: CreateBoard; result: BoardInfo; error: never };
  /** Changes a board: its name, theme, spaces, or whether it is in the archive. Fields that are left out stay as they are. */
  "layers.board.change": { params: ChangeBoard; result: BoardInfo; error: never };
  /** For good, with all its diagrams. Not with an API key. */
  "layers.board.delete": { params: DeleteBoard; result: null; error: never };
  /** Everything on a board, for showing it. Agents use `layers.describe`, which is much shorter. */
  "layers.board.get": { params: GetBoard; result: BoardContent; error: never };
  /** News of one board while it is open. Ends with `layers.not_found` if it is deleted. */
  "layers.live": { params: Live; piece: News; error: never };
  /** Draws a diagram, or changes the one with this key. Without positions: everything is placed for you. */
  "layers.diagram.put": { params: PutDiagram; result: PutReply; error: never };
  /** One diagram with its data, and what does not look good. */
  "layers.diagram.get": { params: GetDiagram; result: DiagramData; error: never };
  /** Puts a diagram somewhere else on the board. Only if somebody asks for it. */
  "layers.diagram.move": { params: MoveDiagram; result: null; error: never };
  /** Takes a diagram off a board. Can be undone with `layers.change.undo`. */
  "layers.diagram.delete": { params: DeleteDiagram; result: null; error: never };
  /** What is on a board, or in one diagram, as text for an agent. */
  "layers.describe": { params: Describe; result: string; error: never };
  /** A diagram or the whole board as PNG, so an agent can look at its work. */
  "layers.picture": { params: GetPicture; result: Picture; error: never };
  /** What was changed on a board in the last 30 days and by whom, the newest first. The ids are for undoing. */
  "layers.change.list": { params: ListChanges; result: ChangeInfo[]; error: never };
  /** Undoes a change of a diagram. Only the newest one that is not undone yet, else `layers.not_next`. */
  "layers.change.undo": { params: UndoChange; result: Swapped[]; error: never };
  /** Brings back a change that was undone, in the opposite order. Not possible any more if the diagram was changed since. */
  "layers.change.redo": { params: RedoChange; result: Swapped[]; error: never };
  /** Wishes of people about a board, a diagram or a part of it, each with its answers. Work through the open ones: change the diagram, then `layers.comment.finish`. */
  "layers.comment.list": { params: ListComments; result: CommentInfo[]; error: never };
  /** Adds a comment to a board, a diagram or a part of it, or with `answer_to` an answer to one. */
  "layers.comment.add": { params: AddComment; result: null; error: never };
  /** Marks a comment as done, or as open again. With `text` it gets an answer first: say what you changed. */
  "layers.comment.finish": { params: FinishComment; result: null; error: never };
  /** Only by who wrote it. Its answers go too. Not with an API key. */
  "layers.comment.delete": { params: DeleteComment; result: null; error: never };
  /** A diagram or the whole board as a file. For a picture use `layers.picture`. */
  "layers.export": { params: Export; result: Exported; error: never };
  /** Secret links with which people without an account look at this board. Those that have ended are not in it. Not with an API key. */
  "layers.link.list": { params: ListLinks; result: LinkInfo[]; error: never };
  /** Whoever has the link sees everything on the board now and later, but no comments, changes or names of members. Not with an API key. */
  "layers.link.create": { params: CreateLink; result: NewLink; error: never };
  /** It stops working at once. Not with an API key. */
  "layers.link.remove": { params: RemoveLink; result: null; error: never };
  /** Whether boards of this workspace can be shared with links. Not with an API key. */
  "layers.sharing.get": { params: GetSharing; result: Sharing; error: never };
  /** Without it no link works, also none that is there already. Only for the owner of the workspace. */
  "layers.sharing.change": { params: ChangeSharing; result: Sharing; error: never };
  /** The chat of a board, as it is now. Not with an API key. */
  "layers.chat.get": { params: GetChat; result: ChatInfo; error: never };
  /** Everything in the log after `after`, then what comes. At most `most` old ones, the newest. Not with an API key. */
  "layers.chat.open": { params: OpenChat; piece: OpenPiece; error: never };
  /** Asks the agent. Waits in the queue if it works. `message` is made by the app: sent twice, it counts once. Not with an API key. */
  "layers.chat.prompt": { params: PromptChat; result: ChatInfo; error: never };
  /** The first answer counts. Not with an API key. */
  "layers.chat.answer": { params: AnswerChat; result: null; error: never };
  /** Not with an API key. */
  "layers.chat.stop": { params: StopChat; result: null; error: never };
  /** Interrupts the agent and sends what waits. Not with an API key. */
  "layers.chat.send_now": { params: SendChatNow; result: null; error: never };
  /** Replaces a waiting message, or removes it if there are no parts. Not with an API key. */
  "layers.chat.change_queue": { params: ChangeChatQueue; result: null; error: never };
  /** Forgets the conversation of a board, for everybody. The diagrams stay. Not with an API key. */
  "layers.chat.clear": { params: ClearChat; result: null; error: never };
  /** What the agent is set up with, and what can be chosen. Not with an API key. */
  "layers.agent.get": { params: GetAgent; result: AgentSetup; error: never };
  /** Sets up the agent for the workspace, or with `board` for one board. Not with an API key. */
  "layers.agent.save": { params: SaveAgent; result: null; error: never };
  /** How the caller likes the boards to look, and what there is to choose. Not with an API key. */
  "layers.preference.get": { params: GetPreference; result: Preference; error: never };
  /** Chooses the theme in which the caller sees all boards. Nobody else is changed by it. Not with an API key. */
  "layers.preference.save": { params: SavePreference; result: null; error: never };
}

/** Adds a comment to a board, a diagram or a part of it, or with `answer_to` an answer to one. */
export type AddComment = {
  /** The name of your program. People see it. */
  agent?: string;
  answer_to?: Id<"Comment"> | null;
  board: Id<"Board">;
  /** If the caller chooses it, sending it again is safe. */
  id?: Id<"Comment"> | null;
  /** Of the diagram. None: about the board. */
  key?: string | null;
  /** The key of a part of that diagram. */
  part?: string | null;
  text: string;
};

export type AgentChoice = {
  about: string;
  id: string;
  name: string;
};

/** What is left out is taken from the workspace, and for the workspace it is the usual. */
export type AgentConfig = {
  instructions: string | null;
  /** `<connection>/<model>` of TwoRouter. */
  model: string | null;
  /** Ids of MCP servers of Decode. Usually all with an address that count for this agent. */
  servers: string[] | null;
  /** Ids of skills of Decode. Usually all that count for this agent. */
  skills: string[] | null;
  thinking: (Thinking | null);
  /** Names of the tools for the board. Usually all. */
  tools: string[] | null;
};

/** What is left out is taken from the workspace, and for the workspace it is the usual. */
export type AgentConfigInput = {
  instructions?: string | null;
  /** `<connection>/<model>` of TwoRouter. */
  model?: string | null;
  /** Ids of MCP servers of Decode. Usually all with an address that count for this agent. */
  servers?: string[] | null;
  /** Ids of skills of Decode. Usually all that count for this agent. */
  skills?: string[] | null;
  thinking?: (Thinking | null);
  /** Names of the tools for the board. Usually all. */
  tools?: string[] | null;
};

export type AgentModel = {
  id: string;
  name: string;
  thinks: boolean;
};

export type AgentSetup = {
  /** Of the board that was asked for. */
  board: AgentConfig;
  models: AgentModel[];
  servers: AgentChoice[];
  /** Those that count for this agent. Which ones do is set in Decode. */
  skills: AgentChoice[];
  tools: AgentChoice[];
  workspace: AgentConfig;
};

export type Answer = {
  agent: string;
  at: number;
  by: Id<"User">;
  id: Id<"Comment">;
  text: string;
};

/** The first answer counts. */
export type AnswerChat = {
  answers: Answered[];
  board: Id<"Board">;
  question: string;
};

export type Answered = {
  chosen: string[];
  field: string;
  own: string;
};

export type BoardContent = {
  board: BoardInfo;
  diagrams: DiagramInfo[];
  themes: ThemeInfo[];
};

export type BoardInfo = {
  archived: boolean;
  created_at: number;
  created_by: Id<"User">;
  diagrams: number;
  edited_at: number;
  edited_by: Id<"User">;
  id: Id<"Board">;
  name: string;
  open_comments: number;
  /** Whether people without an account can see it with a link. */
  shared: boolean;
  spaces: Id<"Space">[];
  /** `twodb` is light or dark like the app. The others are the ids of `layers.board.get`. */
  theme: string;
};

/** Changes a board: its name, theme, spaces, or whether it is in the archive. Fields that are left out stay as they are. */
export type ChangeBoard = {
  archived?: boolean | null;
  id: Id<"Board">;
  name?: string | null;
  spaces?: Id<"Space">[] | null;
  theme?: string | null;
};

/** Replaces a waiting message, or removes it if there are no parts. */
export type ChangeChatQueue = {
  board: Id<"Board">;
  message: string;
  parts: PromptPartInput[];
};

export type ChangeInfo = {
  added: number;
  agent: string;
  at: number;
  by: Id<"User">;
  changed: number;
  id: Id<"Change">;
  key: string;
  /** In the words of the agent. May be empty. */
  label: string;
  /** Whether it can be undone now, or brought back if it is undone. Of each diagram only the newest can. */
  next: boolean;
  removed: number;
  /** The same for all changes of one request, which can be undone together. */
  request: string;
  title: string;
  undone: boolean;
  what: ChangeKind;
};

export type ChangeKind = "Created" | "Changed" | "Deleted";

/** Without it no link works, also none that is there already. */
export type ChangeSharing = {
  allowed: boolean;
};

export type ChatInfo = {
  /** What it does now, the question, or why it failed. */
  about: string | null;
  context: (ContextUse | null);
  created: number;
  id: Id<"Chat">;
  /** The last number in the log. */
  last: number;
  /** Messages that wait until the agent is free. */
  queue: Queued[];
  /** The last number that the user saw, on any device. */
  seen: number;
  status: Status;
  title: string;
  used: number;
};

export type ChoiceInfo = {
  /** Of a model: how much it can read, in tokens, if its agent tells it. */
  context: number | null;
  name: string;
  /** Of a model: it can think before it answers. */
  thinks: boolean;
  value: string;
};

/** Forgets the conversation of a board, for everybody. The diagrams stay. */
export type ClearChat = {
  board: Id<"Board">;
};

/** What somebody wants, or says about it. Agents work through those that are not done. */
export type CommentInfo = {
  /** The part as it is now, from `data` of the diagram. None if it is gone, or if it is about more than a part. */
  about: unknown;
  /** The program that wrote it. Empty if it was a person. */
  agent: string;
  answers: Answer[];
  at: number;
  by: Id<"User">;
  done: boolean;
  id: Id<"Comment">;
  /** Of the diagram. None: about the board. */
  key: string | null;
  /** The key of the part of that diagram. */
  part: string | null;
  /** What the part was called when this was written. */
  part_name: string;
  text: string;
};

export type ContextUse = {
  /** In dollars, if the agent tells it. */
  cost: number | null;
  size: number;
  used: number;
};

/** Creates a new, empty board for diagrams in the selected spaces. */
export type CreateBoard = {
  /** If the caller chooses it, sending it again is safe. */
  id?: Id<"Board"> | null;
  name: string;
  /** `twodb` if left out: light or dark like the app. */
  theme?: string | null;
};

/** Whoever has the link sees everything on the board now and later, but no comments, changes or names of members. */
export type CreateLink = {
  board: Id<"Board">;
  /** It ends after so many days, at most 365. Never if left out. */
  days?: number | null;
  /** For whom it is. Only members see it. */
  name?: string;
};

/** For good, with all its diagrams. */
export type DeleteBoard = {
  id: Id<"Board">;
};

/** Only by who wrote it. Its answers go too. */
export type DeleteComment = {
  id: Id<"Comment">;
};

/** Takes a diagram off a board. Can be undone with `layers.change.undo`. */
export type DeleteDiagram = {
  agent?: string;
  board: Id<"Board">;
  key: string;
  label?: string;
  request?: string;
};

/** What is on a board, or in one diagram, as text for an agent. */
export type Describe = {
  board: Id<"Board">;
  key?: string | null;
};

export type DiagramData = {
  data: unknown;
  diagram: DiagramInfo;
  findings: FindingInfo[];
};

/** A diagram as it is shown. Its data are in `layers.diagram.get`. */
export type DiagramInfo = {
  /** The program that changed it last. Empty if it did not say. */
  agent: string;
  edited_at: number;
  edited_by: Id<"User">;
  form: string;
  height: number;
  id: Id<"Diagram">;
  key: string;
  kind: string;
  /** Those that can be seen in it. */
  parts: PartInfo[];
  /** With roles instead of colors, e.g. `var(--layers-ink)`. Every part has its key in `data-part`. */
  svg: string;
  /** Markdown beside it. */
  text: string;
  title: string;
  version: number;
  width: number;
  x: number;
  y: number;
};

/** A diagram or the whole board as a file. For a picture use `layers.picture`. */
export type Export = {
  board: Id<"Board">;
  format: Format;
  key?: string | null;
  /** For `Svg`. That of the board if left out. */
  theme?: string | null;
};

export type Exported = {
  /** Such as `image/svg+xml` */
  kind: string;
  text: string;
};

/** Something that does not look good. */
export type FindingInfo = {
  code: string;
  /** Keys of the parts it is about. */
  parts: string[];
  text: string;
};

/** Marks a comment as done, or as open again. With `text` it gets an answer first: say what you changed. */
export type FinishComment = {
  agent?: string;
  /** `false`: open again. */
  done?: boolean;
  id: Id<"Comment">;
  text?: string;
};

export type Format = ("Svg" | "Json" | "Markdown");

/** What the agent is set up with, and what can be chosen. */
export type GetAgent = {
  board?: Id<"Board"> | null;
};

/** Everything on a board, for showing it. Agents use `layers.describe`, which is much shorter. */
export type GetBoard = {
  id: Id<"Board">;
};

/** The chat of a board, as it is now. */
export type GetChat = {
  board: Id<"Board">;
};

/** One diagram with its data, and what does not look good. */
export type GetDiagram = {
  board: Id<"Board">;
  key: string;
};

/** A diagram or the whole board as PNG, so an agent can look at its work. */
export type GetPicture = {
  board: Id<"Board">;
  key?: string | null;
  /** Of the longer side. 1600 if left out, at most 4096. */
  pixels?: number | null;
  /** That of the board if left out. */
  theme?: string | null;
};

/** How the caller likes the boards to look, and what there is to choose. */
export type GetPreference = Record<string, never>;

/** Whether boards of this workspace can be shared with links. */
export type GetSharing = Record<string, never>;

export type Guide = {
  /** Of the type that was asked for. */
  detail: (TypeGuide | null);
  /** How to work with boards. Empty if a type was asked for. */
  how: string;
  /** All methods for agents and their fields. Empty if a type was asked for. */
  methods: MethodGuide[];
  /** All types, or only the one that was asked for with its forms. */
  types: TypeInfo[];
};

export type LinkInfo = {
  at: number;
  by: Id<"User">;
  id: Id<"Link">;
  name: string;
  /** None: never. */
  until: number | null;
};

/** Boards of the selected spaces, the newest change first. */
export type ListBoards = {
  /** Those in the archive instead of the others. */
  archived?: boolean;
  /** Finds names of boards, and titles and all texts of their diagrams. */
  words?: string | null;
};

/** What was changed on a board in the last 30 days and by whom, the newest first. The ids are for undoing. */
export type ListChanges = {
  board: Id<"Board">;
  /** Only of this diagram. */
  key?: string | null;
};

/** Wishes of people about a board, a diagram or a part of it, each with its answers. Work through the open ones: change the diagram, then `layers.comment.finish`. */
export type ListComments = {
  board: Id<"Board">;
  /** Also those that are done. */
  done?: boolean;
};

/** Secret links with which people without an account look at this board. Those that have ended are not in it. */
export type ListLinks = {
  board: Id<"Board">;
};

/** News of one board while it is open. Ends with `layers.not_found` if it is deleted. */
export type Live = {
  board: Id<"Board">;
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

export type MethodGuide = {
  about: string;
  /** A field with `?` can be left out. */
  fields: string[];
  method: string;
};

/** Puts a diagram somewhere else on the board. Only if somebody asks for it. */
export type MoveDiagram = {
  board: Id<"Board">;
  key: string;
  x: number;
  y: number;
};

export type NewLink = {
  link: LinkInfo;
  /** Only now; the server keeps nothing from which it could be made again. */
  secret: string;
};

/** What `layers.live` says. Nothing in it but what to load again. */
export type News = ("StillHere" | "Ready" | "Board" | {
  Diagrams: {
    ids: Id<"Diagram">[];
  };
} | "Comments" | {
  Here: {
    users: Id<"User">[];
  };
} | "Chat" | "LoadAgain");

/** Everything in the log after `after`, then what comes. At most `most` old ones, the newest. */
export type OpenChat = {
  after?: number;
  board: Id<"Board">;
  most?: number | null;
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

export type PartInfo = {
  key: string;
  name: string;
};

export type Picture = {
  /** base64 */
  data: string;
  /** `image/png` */
  kind: string;
};

export type PlanStep = {
  /** `pending`, `in_progress` or `completed`. */
  state: string;
  text: string;
};

/** What one user chose for themselves. */
export type Preference = {
  /** `twodb` follows light and dark like the app. */
  theme: string;
  themes: ThemeInfo[];
};

/** Asks the agent. Waits in the queue if it works. `message` is made by the app: sent twice, it counts once. */
export type PromptChat = {
  board: Id<"Board">;
  message: string;
  parts: PromptPartInput[];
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

/** Draws a diagram, or changes the one with this key. Without positions: everything is placed for you. */
export type PutDiagram = {
  /** The name of your program, e.g. `Claude Code`. People see it. */
  agent?: string;
  /** For a new one: the key of the diagram to its left. */
  beside?: string | null;
  board: Id<"Board">;
  /** As in the guide of the type. For one that is there only what is different: parts are found by their `key`. */
  data?: unknown;
  /** Your name for it on this board, not shown to people: small letters, digits and `-`, e.g. `checkout-flow`. */
  key: string;
  /** The type, from `layers.guide`. Needed for a new one. */
  kind?: string | null;
  /** What you did, in a few words. People see it in the list of changes. */
  label?: string;
  /** Keys of parts to take away. Arrows from and to them go too. */
  remove?: string[];
  /** `data` is all of it. What is not in it is gone. */
  replace?: boolean;
  /** The same new word for everything that belongs to one request, e.g. `rename-api-7f3`. Then people undo it all at once. */
  request?: string;
  /** Markdown beside the diagram. */
  text?: string | null;
  title?: string | null;
};

export type PutReply = {
  /** Parts that are new, different and gone. */
  added: number;
  /** For `layers.change.undo`. None if nothing is different. */
  change: Id<"Change"> | null;
  changed: number;
  /** Whether it is new on the board. */
  created: boolean;
  /** Checked after every change. Correct these if you can. None: it looks good. */
  findings: FindingInfo[];
  id: Id<"Diagram">;
  removed: number;
  /** Whether the title or the text beside it is different. */
  words_changed: boolean;
};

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

/** Which types of diagrams there are and how to work with boards. With `kind`, everything needed to draw one of them: rules, schema and an example. Begin here before drawing. */
export type ReadGuide = {
  /** Such as `stacked`, for types that have forms. */
  form?: string | null;
  /** Such as `sequence`. */
  kind?: string | null;
};

/** Brings back a change that was undone, in the opposite order. Not possible any more if the diagram was changed since. */
export type RedoChange = {
  id: Id<"Change">;
  /** Also all others of the same `request`, or nothing. */
  whole?: boolean;
};

/** It stops working at once. */
export type RemoveLink = {
  id: Id<"Link">;
};

/** Sets up the agent for the workspace, or with `board` for one board. */
export type SaveAgent = {
  board?: Id<"Board"> | null;
  config: AgentConfigInput;
};

/** Chooses the theme in which the caller sees all boards. Nobody else is changed by it. */
export type SavePreference = {
  theme: string;
};

/** The ids of icons, the best first: `azure queue` finds `azure/storage-queue`. For the field `icon` of parts. */
export type SearchIcons = {
  /** 20 if left out, at most 100. */
  most?: number | null;
  words: string;
};

/** Interrupts the agent and sends what waits. */
export type SendChatNow = {
  board: Id<"Board">;
};

export type Sender = ({
  device: string | null;
  from: "person";
} | {
  from: "poke";
  id: string;
} | {
  from: "parent";
});

export type Sharing = {
  allowed: boolean;
  /** Only the owner of the workspace. */
  can_change: boolean;
};

export type Status = ("working" | "sleeping" | "done" | "failed" | "stopped" | "new" | "waiting");

export type StopChat = {
  board: Id<"Board">;
};

/** What undoing, or bringing back, did. */
export type Swapped = {
  /** Of the diagram. */
  key: string;
  /** Whether the diagram is on the board now. */
  there: boolean;
};

export type ThemeInfo = {
  /** Role and color, e.g. `ink` and `#18181b`. The page sets them as `--layers-ink`. */
  colors: ([string, string])[];
  id: string;
  name: string;
};

export type Thinking = "Off" | "Low" | "Medium" | "High" | "Max";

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

export type ToolState = "pending" | "running" | "done" | "failed";

export type TypeGuide = {
  example: unknown;
  rules: string[];
  /** The JSON schema of `data`. */
  schema: unknown;
};

export type TypeInfo = {
  /** When to use it. */
  about: string;
  /** Another way to draw it: `"form": "stacked"` in the data. Empty for the usual one. */
  form: string;
  kind: string;
  name: string;
};

/** Undoes a change of a diagram. Only the newest one that is not undone yet, else `layers.not_next`. */
export type UndoChange = {
  id: Id<"Change">;
  /** Also all others of the same `request`, or nothing. */
  whole?: boolean;
};
