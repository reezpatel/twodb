// Written by `twodb types`. Do not edit.
import type { Id } from "./client.ts";

/** Can be called from outside. */
export interface Methods {
  /** What the agents of the workspace share: the instruction, prompts, skills, MCP servers and sub-agents. Also the workers (machines) with their folders. Without files of skills and without memory. */
  "decode.start": { params: Start; result: Overview; error: never };
  /** Creates or changes one. Who changed it and when is filled in by the server. Not with an API key. */
  "decode.shared.save": { params: SaveShared; result: null; error: never };
  /** Deletes a shared prompt, skill, MCP server or sub-agent for the whole workspace. Not with an API key. */
  "decode.shared.delete": { params: DeleteShared; result: null; error: never };
  /** The files of a skill, with what is in them, but without `SKILL.md` itself: its text is in `decode.start`. */
  "decode.skill.files": { params: SkillFiles; result: SkillFileRow[]; error: never };
  /** Creates a file of a skill, or replaces the one with this path. Not with an API key. */
  "decode.skill.save_file": { params: SaveSkillFile; result: null; error: never };
  /** Deletes one file of a skill. Not with an API key. */
  "decode.skill.delete_file": { params: DeleteSkillFile; result: null; error: never };
  /** Sets a secret of an MCP server. Without a value it is deleted. It cannot be read again here, only by workers. Not with an API key. */
  "decode.mcp_server.set_secret": { params: SetSecret; result: null; error: never };
  /** The secrets of an MCP server. Only for workers, to start the server. */
  "decode.mcp_server.secrets": { params: ServerSecrets; result: Record<string, string>; error: never };
  /** Saves the user's own setting whether they are away. Not with an API key. */
  "decode.preference.save": { params: SavePreference; result: PreferenceRow; error: never };
  /** What the user has for one agent, and what of the shared things it gets. Not with an API key. */
  "decode.own.list": { params: ListOwn; result: OwnList; error: never };
  /** Fails with `decode.changed` if it was changed elsewhere meanwhile. Not with an API key. */
  "decode.own.save": { params: SaveOwn; result: null; error: never };
  /** Nothing happens if it is gone already. Not with an API key. */
  "decode.own.delete": { params: DeleteOwn; result: null; error: never };
  /** Without a value, it is deleted. Nobody can read it again. Not with an API key. */
  "decode.own.set_secret": { params: SetOwnSecret; result: null; error: never };
  /** Whether the agent of this user gets something shared. Not with an API key. */
  "decode.own.use_shared": { params: UseShared; result: null; error: never };
  /** Titles of memories, the last changed first. The text comes from `decode.memory.read`. If `of` is empty, it gives all of the workspace, but not those of sessions. */
  "decode.memory.list": { params: ListMemories; result: MemoryInfo[]; error: never };
  /** The text of one memory. Large and small letters in the title make no difference. */
  "decode.memory.read": { params: ReadMemory; result: string; error: never };
  /** Creates a memory, or replaces the one with this title. All members and their agents can read it, unless it is of a session. */
  "decode.memory.save": { params: SaveMemory; result: null; error: never };
  /** Deletes a memory. Cannot be undone. */
  "decode.memory.delete": { params: DeleteMemory; result: null; error: never };
  /** Only for a worker, with its own key: when it has signed in, when it starts, and every few minutes. One key is one worker: after signing in again, `decode.worker_taken` means that it needs a new id. */
  "decode.worker.register": { params: RegisterWorker; result: WorkerRow; error: never };
  /** Only for a worker, with its own key: a notification for its owner in browsers, also when Decode is closed there. It passes the push services of the browsers, encrypted, and says nothing of the chat but its name. */
  "decode.worker.notify": { params: NotifyOwner; result: null; error: never };
  /** Gives a worker of the user another name in the list. Not with an API key. */
  "decode.worker.rename": { params: RenameWorker; result: null; error: never };
  /** Takes a worker of the user off the list, with its folders. Nothing is deleted on the machine, but no app can connect any more. Not with an API key. */
  "decode.worker.remove": { params: RemoveWorker; result: null; error: never };
  /** Changes whose memory the agents in this folder use: that of all folders with this name. The folder on the machine keeps its name. Not with an API key. */
  "decode.folder.rename": { params: RenameFolder; result: null; error: never };
  /** Changes how the apps show a folder of the user, and nothing else. Without a title they show its name. Not with an API key. */
  "decode.folder.set_title": { params: SetFolderTitle; result: null; error: never };
  /** Moves a folder with its sessions to another space. Not with an API key. */
  "decode.folder.move": { params: MoveFolder; result: null; error: never };
  /** Takes a folder off the list. Nothing is deleted on the machine. Not with an API key. */
  "decode.folder.remove": { params: RemoveFolder; result: null; error: never };
  /** Shows a worker who somebody is, so that an app never gives it its own key. Only for the owner of the worker, for one use within a minute. Not with an API key. */
  "decode.ticket.create": { params: CreateTicket; result: Ticket; error: never };
  /** Tells a worker who made this ticket. Only for the worker it was made for, with its own key. */
  "decode.ticket.check": { params: CheckTicket; result: Id<"User">; error: never };
}

/** Available offline. */
export interface Tables {
  "decode.instruction": InstructionRow;
  "decode.prompt": PromptRow;
  "decode.skill": SkillRow;
  "decode.skill_file": SkillFileRow;
  "decode.mcp_server": McpServerRow;
  "decode.subagent": SubagentRow;
  "decode.agent": AgentRow;
  "decode.memory": MemoryRow;
  "decode.session_memory": SessionMemoryRow;
  "decode.worker": WorkerRow;
  "decode.folder": FolderRow;
  "decode.preference": PreferenceRow;
}

/** An agent of another plugin, so that skills and servers can be only for it. The plugin says which ones there are. */
export type AgentRow = {
  /** [`AgentRow::id_of`] */
  id: Id<"AgentRow">;
  /** As in [`Scope::Agent`]: `kinetic/<workflow>`. Begins with the id of the plugin. */
  name: string;
  /** For people. */
  title: string;
};

/** Tells a worker who made this ticket. Only for the worker it was made for, with its own key. */
export type CheckTicket = {
  ticket: string;
};

/** Shows a worker who somebody is, so that an app never gives it its own key. Only for the owner of the worker, for one use within a minute. */
export type CreateTicket = {
  worker: Id<"WorkerRow">;
};

/** Deletes a memory. Cannot be undone. */
export type DeleteMemory = {
  of: MemoryOf;
  title: string;
};

/** Nothing happens if it is gone already. */
export type DeleteOwn = {
  id: Id<"Own">;
};

/** Deletes a shared prompt, skill, MCP server or sub-agent for the whole workspace. */
export type DeleteShared = {
  item: SharedId;
};

/** Deletes one file of a skill. */
export type DeleteSkillFile = {
  path: string;
  skill: Id<"SkillRow">;
};

export type FolderInfo = {
  folder: FolderRow;
  space: Id<"Space">;
};

/** A folder in which there are sessions. In exactly one space, and its sessions follow it. */
export type FolderRow = {
  added_at: number;
  /** [`FolderRow::id_of`] */
  id: Id<"FolderRow">;
  /** Also decides whose memory it uses: `folder/<name>`. */
  name: string;
  path: string;
  /** Only how the apps show it. Without one, the name. */
  title: string | null;
  user_id: Id<"User">;
  worker_id: Id<"WorkerRow">;
};

/** Added to every session. There is only one, with the id of [`InstructionRow::the_id`]. */
export type InstructionRow = {
  edited_at: number;
  edited_by: Id<"User">;
  id: Id<"InstructionRow">;
  text: string;
};

/** Titles of memories, the last changed first. The text comes from `decode.memory.read`. If `of` is empty, it gives all of the workspace, but not those of sessions. */
export type ListMemories = {
  of: MemoryOf[];
};

/** What the user has for one agent, and what of the shared things it gets. */
export type ListOwn = {
  /** The id of its plugin */
  agent: string;
};

/** Has a command or an address. `${NAME}` in the arguments, variables, headers and the address stands for a secret. */
export type McpServerRow = {
  address: string | null;
  arguments: string[];
  command: string | null;
  /** Also when a secret got another value. */
  edited_at: number;
  edited_by: Id<"User">;
  enabled: boolean;
  headers: Record<string, string>;
  id: Id<"McpServerRow">;
  name: string;
  scopes: Scope[] | null;
  /** Names of those that have a value. The server changes this. */
  secrets: string[];
  variables: Record<string, string>;
};

/** Has a command or an address. `${NAME}` in the arguments, variables, headers and the address stands for a secret. */
export type McpServerRowInput = {
  address?: string | null;
  arguments: string[];
  command?: string | null;
  /** Also when a secret got another value. */
  edited_at: number;
  edited_by: Id<"User">;
  enabled: boolean;
  headers: Record<string, string>;
  id: Id<"McpServerRow">;
  name: string;
  scopes: Scope[] | null;
  /** Names of those that have a value. The server changes this. */
  secrets: string[];
  variables: Record<string, string>;
};

export type MemoryInfo = {
  edited_at: number;
  edited_by: Id<"User">;
  of: MemoryOf;
  title: string;
};

/** Whose memory it is. */
export type MemoryOf = ({
  level: "global";
} | {
  level: "principal";
  name: string;
} | {
  id: string;
  level: "session";
});

/** What agents remember. All members and their agents read it. */
export type MemoryRow = {
  edited_at: number;
  edited_by: Id<"User">;
  /** [`MemoryRow::id_of`], so the same title on two machines is the same row. */
  id: Id<"MemoryRow">;
  /** Empty for everybody, otherwise whose it is: `folder/twodb` for a project, `agent/ask-fincal` for the agent of a plugin. */
  principal: string;
  text: string;
  title: string;
};

/** Moves a folder with its sessions to another space. */
export type MoveFolder = {
  id: Id<"FolderRow">;
  space: Id<"Space">;
};

export type Notice = ("done" | "failed" | "waiting");

/** Only for a worker, with its own key: a notification for its owner in browsers, also when Decode is closed there. It passes the push services of the browsers, encrypted, and says nothing of the chat but its name. */
export type NotifyOwner = {
  session: string;
  title: string;
  what: Notice;
};

export type Overview = {
  /** Of other plugins. */
  agents: AgentRow[];
  folders: FolderInfo[];
  instruction: (InstructionRow | null);
  mcp_servers: McpServerRow[];
  preference: PreferenceRow;
  prompts: PromptRow[];
  skills: SkillRow[];
  subagents: SubagentRow[];
  workers: WorkerRow[];
};

export type OwnFile = {
  /** Like `examples/mail.md` */
  path: string;
  text: string;
};

export type OwnItem = ({
  Skill: {
    skill: OwnSkill;
  };
} | {
  Server: {
    server: OwnServer;
  };
});

export type OwnList = {
  servers: OwnServer[];
  /** For all, or for a space. It gets those of all spaces. */
  shared: SharedItem[];
  skills: OwnSkill[];
};

/** Only with an address, as such an agent runs on the server. */
export type OwnServer = {
  address: string;
  enabled: boolean;
  /** `${NAME}` stands for a secret. */
  headers: Record<string, string>;
  id: Id<"Own">;
  name: string;
  revision: number;
  /** Names of those that have a value. The server changes this. */
  secrets: string[];
};

/** With revision 0, it is new. */
export type OwnSkill = {
  /** When to use it. The agent always sees this. */
  description: string;
  enabled: boolean;
  files: OwnFile[];
  id: Id<"Own">;
  name: string;
  revision: number;
  text: string;
};

export type PreferenceRow = {
  /** No question waits: the first option is taken. */
  away: boolean;
  /** [`PreferenceRow::id_of`] */
  id: Id<"PreferenceRow">;
  user_id: Id<"User">;
};

/** Written as `/name`. */
export type PromptRow = {
  description: string;
  edited_at: number;
  edited_by: Id<"User">;
  id: Id<"PromptRow">;
  name: string;
  /** `$ARGUMENTS` is what was typed after the name. */
  text: string;
};

/** The text of one memory. Large and small letters in the title make no difference. */
export type ReadMemory = {
  of: MemoryOf;
  title: string;
};

/** Only for a worker, with its own key: when it has signed in, when it starts, and every few minutes. One key is one worker: after signing in again, `decode.worker_taken` means that it needs a new id. */
export type RegisterWorker = {
  address?: string | null;
  commands: boolean;
  fingerprint?: string | null;
  id: Id<"WorkerRow">;
  /** Counts only the first time. */
  name: string;
  system: string;
  version: string;
};

/** Takes a folder off the list. Nothing is deleted on the machine. */
export type RemoveFolder = {
  id: Id<"FolderRow">;
};

/** Takes a worker of the user off the list, with its folders. Nothing is deleted on the machine, but no app can connect any more. */
export type RemoveWorker = {
  id: Id<"WorkerRow">;
};

/** Changes whose memory the agents in this folder use: that of all folders with this name. The folder on the machine keeps its name. */
export type RenameFolder = {
  id: Id<"FolderRow">;
  name: string;
};

/** Gives a worker of the user another name in the list. */
export type RenameWorker = {
  id: Id<"WorkerRow">;
  name: string;
};

/** Creates a memory, or replaces the one with this title. All members and their agents can read it, unless it is of a session. */
export type SaveMemory = {
  of: MemoryOf;
  text: string;
  title: string;
  /** The old title, to rename one. It must exist, and gets the title from above */
  was?: string | null;
};

/** Fails with `decode.changed` if it was changed elsewhere meanwhile. */
export type SaveOwn = {
  agent: string;
  item: OwnItem;
};

/** Saves the user's own setting whether they are away. */
export type SavePreference = {
  away: boolean;
};

/** Creates or changes one. Who changed it and when is filled in by the server. */
export type SaveShared = {
  item: Shared;
};

/** Creates a file of a skill, or replaces the one with this path. */
export type SaveSkillFile = {
  file: SkillFileRow;
};

/** For whom a skill, an MCP server or a sub-agent is. A list with several counts for each of them, and without a list it is for all. If all that a list names is gone, it counts nowhere: it never becomes one for all by itself. */
export type Scope = ({
  id: Id<"Space">;
  kind: "space";
} | {
  id: Id<"FolderRow">;
  kind: "folder";
} | {
  kind: "agent";
  name: string;
} | {
  id: Id<"SubagentRow">;
  kind: "subagent";
});

/** The secrets of an MCP server. Only for workers, to start the server. */
export type ServerSecrets = {
  server: Id<"McpServerRow">;
};

/** Only for one session. */
export type SessionMemoryRow = {
  edited_at: number;
  /** [`SessionMemoryRow::id_of`] */
  id: Id<"SessionMemoryRow">;
  session: string;
  text: string;
  title: string;
  user_id: Id<"User">;
};

/** Changes how the apps show a folder of the user, and nothing else. Without a title they show its name. */
export type SetFolderTitle = {
  id: Id<"FolderRow">;
  title?: string | null;
};

/** Without a value, it is deleted. Nobody can read it again. */
export type SetOwnSecret = {
  name: string;
  server: Id<"Own">;
  value?: string | null;
};

/** Sets a secret of an MCP server. Without a value it is deleted. It cannot be read again here, only by workers. */
export type SetSecret = {
  name: string;
  server: Id<"McpServerRow">;
  value?: string | null;
};

export type Shared = ({
  Instruction: {
    row: InstructionRow;
  };
} | {
  Prompt: {
    row: PromptRow;
  };
} | {
  Skill: {
    row: SkillRow;
  };
} | {
  McpServer: {
    row: McpServerRowInput;
  };
} | {
  Subagent: {
    row: SubagentRowInput;
  };
});

export type SharedId = ({
  Prompt: {
    id: Id<"PromptRow">;
  };
} | {
  Skill: {
    id: Id<"SkillRow">;
  };
} | {
  McpServer: {
    id: Id<"McpServerRow">;
  };
} | {
  Subagent: {
    id: Id<"SubagentRow">;
  };
});

export type SharedItem = {
  about: string;
  id: string;
  name: string;
  /** The user did not switch it off for this agent. */
  on: boolean;
  skill: boolean;
  /** Without one, it is for all. */
  spaces: Id<"Space">[];
};

/** A file beside `SKILL.md`. */
export type SkillFileRow = {
  base64: boolean;
  /** Text, or base64. */
  data: string;
  executable: boolean;
  /** Such as `scripts/check.py`. */
  path: string;
  skill_id: Id<"SkillRow">;
};

/** The files of a skill, with what is in them, but without `SKILL.md` itself: its text is in `decode.start`. */
export type SkillFiles = {
  skill: Id<"SkillRow">;
};

export type SkillRow = {
  /** When to use it. The model sees this in every session. */
  description: string;
  edited_at: number;
  edited_by: Id<"User">;
  enabled: boolean;
  /** Claude Code and Antigravity get it too. Only for all or for spaces. */
  for_others: boolean;
  id: Id<"SkillRow">;
  /** Small letters, digits and `-`. */
  name: string;
  scopes: Scope[] | null;
  /** What follows in `SKILL.md` after the name and description. */
  text: string;
};

/** What the agents of the workspace share: the instruction, prompts, skills, MCP servers and sub-agents. Also the workers (machines) with their folders. Without files of skills and without memory. */
export type Start = Record<string, never>;

/** An agent that another one can start. */
export type SubagentRow = {
  /** When to use it. */
  description: string;
  edited_at: number;
  edited_by: Id<"User">;
  enabled: boolean;
  id: Id<"SubagentRow">;
  instructions: string;
  mcp_servers: Id<"McpServerRow">[] | null;
  /** Without one, that of the agent which starts it. */
  model: string | null;
  /** Small letters, digits and `-`. */
  name: string;
  /** Which agents can start it. Never a sub-agent. */
  scopes: Scope[] | null;
  /** In place of those of the agent that starts it. Without a list, it has the same as that one. What is only for this sub-agent comes on top in both cases. */
  skills: Id<"SkillRow">[] | null;
  /** Without a list, all tools. */
  tools: string[] | null;
};

/** An agent that another one can start. */
export type SubagentRowInput = {
  /** When to use it. */
  description: string;
  edited_at: number;
  edited_by: Id<"User">;
  enabled: boolean;
  id: Id<"SubagentRow">;
  instructions: string;
  mcp_servers: Id<"McpServerRow">[] | null;
  /** Without one, that of the agent which starts it. */
  model?: string | null;
  /** Small letters, digits and `-`. */
  name: string;
  /** Which agents can start it. Never a sub-agent. */
  scopes: Scope[] | null;
  /** In place of those of the agent that starts it. Without a list, it has the same as that one. What is only for this sub-agent comes on top in both cases. */
  skills: Id<"SkillRow">[] | null;
  /** Without a list, all tools. */
  tools: string[] | null;
};

export type Ticket = {
  expires: number;
  ticket: string;
};

/** Whether the agent of this user gets something shared. */
export type UseShared = {
  agent: string;
  /** Of a [`SharedItem`] */
  id: string;
  on: boolean;
};

/** A machine with a worker. Belongs to one user. */
export type WorkerRow = {
  added_at: number;
  /** Where apps reach it in the private network, such as `100.69.1.2:4700`. Without one, only from the machine itself. */
  address: string | null;
  /** `false`: nothing can start a program there. */
  commands: boolean;
  /** SHA-256 of its certificate, in hex. An app must refuse any other one. */
  fingerprint: string | null;
  id: Id<"WorkerRow">;
  /** The key it signs in with. Another one cannot change this row. */
  key: string;
  name: string;
  seen_at: number;
  /** linux, macos */
  system: string;
  user_id: Id<"User">;
  version: string;
};
