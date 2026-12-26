// Written by `twodb types`. Do not edit.
import type { Id } from "./client.ts";

/** Can be called from outside. */
export interface Methods {
  /** Which types of diagrams there are. With `kind`, everything needed to draw one of them. Begin here. */
  "layers.guide": { params: ReadGuide; result: Guide; error: never };
  /** The ids of icons, the best first: `azure queue` finds `azure/storage-queue`. For the field `icon` of parts. */
  "layers.icon.search": { params: SearchIcons; result: string[]; error: never };
  /** Boards of the selected spaces, the newest change first. */
  "layers.board.list": { params: ListBoards; result: BoardInfo[]; error: never };
  /** A new, empty board in the selected spaces. */
  "layers.board.create": { params: CreateBoard; result: BoardInfo; error: never };
  /** Its name, theme, spaces, or whether it is in the archive. */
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
  /** Can be undone. */
  "layers.diagram.delete": { params: DeleteDiagram; result: null; error: never };
  /** What is on a board, or in one diagram, as text for an agent. */
  "layers.describe": { params: Describe; result: string; error: never };
  /** A diagram or the whole board as PNG, so an agent can look at its work. */
  "layers.picture": { params: GetPicture; result: Picture; error: never };
  /** Of the last 30 days, the newest first. */
  "layers.change.list": { params: ListChanges; result: ChangeInfo[]; error: never };
  /** Only the newest one of a diagram that is not undone yet, else `layers.not_next`. */
  "layers.change.undo": { params: UndoChange; result: Swapped[]; error: never };
  /** Brings back one that was undone, in the opposite order. Not any more if the diagram was changed since. */
  "layers.change.redo": { params: RedoChange; result: Swapped[]; error: never };
  /** Wishes of people about a board, a diagram or a part of it, each with its answers. Work through the open ones: change the diagram, then `layers.comment.finish`. */
  "layers.comment.list": { params: ListComments; result: CommentInfo[]; error: never };
  /** A comment, or with `answer_to` an answer. */
  "layers.comment.add": { params: AddComment; result: null; error: never };
  /** Marks a comment as done, or as open again. With `text` it gets an answer first: say what you changed. */
  "layers.comment.finish": { params: FinishComment; result: null; error: never };
  /** Only by who wrote it. Its answers go too. Not with an API key. */
  "layers.comment.delete": { params: DeleteComment; result: null; error: never };
}

/** A comment, or with `answer_to` an answer. */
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

export type Answer = {
  agent: string;
  at: number;
  by: Id<"User">;
  id: Id<"Comment">;
  text: string;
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
  spaces: Id<"Space">[];
  /** `twodb` is light or dark like the app. The others are the ids of `layers.board.get`. */
  theme: string;
};

/** Its name, theme, spaces, or whether it is in the archive. */
export type ChangeBoard = {
  archived?: boolean | null;
  id: Id<"Board">;
  name?: string | null;
  spaces?: Id<"Space">[] | null;
  theme?: string | null;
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

/** A new, empty board in the selected spaces. */
export type CreateBoard = {
  /** If the caller chooses it, sending it again is safe. */
  id?: Id<"Board"> | null;
  name: string;
  /** `twodb` if left out: light or dark like the app. */
  theme?: string | null;
};

/** For good, with all its diagrams. */
export type DeleteBoard = {
  id: Id<"Board">;
};

/** Only by who wrote it. Its answers go too. */
export type DeleteComment = {
  id: Id<"Comment">;
};

/** Can be undone. */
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

/** Everything on a board, for showing it. Agents use `layers.describe`, which is much shorter. */
export type GetBoard = {
  id: Id<"Board">;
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

/** Boards of the selected spaces, the newest change first. */
export type ListBoards = {
  /** Those in the archive instead of the others. */
  archived?: boolean;
  /** Finds names of boards, and titles and all texts of their diagrams. */
  words?: string | null;
};

/** Of the last 30 days, the newest first. */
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

/** News of one board while it is open. Ends with `layers.not_found` if it is deleted. */
export type Live = {
  board: Id<"Board">;
};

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

/** What `layers.live` says. Nothing in it but what to load again. */
export type News = ("StillHere" | "Ready" | "Board" | {
  Diagrams: {
    ids: Id<"Diagram">[];
  };
} | "Comments" | {
  Here: {
    users: Id<"User">[];
  };
} | "LoadAgain");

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

/** Which types of diagrams there are. With `kind`, everything needed to draw one of them. Begin here. */
export type ReadGuide = {
  /** Such as `stacked`, for types that have forms. */
  form?: string | null;
  /** Such as `sequence`. */
  kind?: string | null;
};

/** Brings back one that was undone, in the opposite order. Not any more if the diagram was changed since. */
export type RedoChange = {
  id: Id<"Change">;
  /** Also all others of the same `request`, or nothing. */
  whole?: boolean;
};

/** The ids of icons, the best first: `azure queue` finds `azure/storage-queue`. For the field `icon` of parts. */
export type SearchIcons = {
  /** 20 if left out, at most 100. */
  most?: number | null;
  words: string;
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

/** Only the newest one of a diagram that is not undone yet, else `layers.not_next`. */
export type UndoChange = {
  id: Id<"Change">;
  /** Also all others of the same `request`, or nothing. */
  whole?: boolean;
};
