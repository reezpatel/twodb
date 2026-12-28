// Written by `twodb types`. Do not edit.
import type { Id } from "./client.ts";

/** Can be called from outside. */
export interface Methods {
  /** The first message of a connection, unless the header `Authorization` had the key. Until then nothing else is answered. */
  "worker.sign_in": { params: SignIn; result: SignedIn; error: never };
  /** About this worker. */
  "worker.info": { params: Record<string, never>; result: WorkerInfo; error: never };
  /** The agents this worker knows, whether they are installed or not. */
  "worker.agent.list": { params: Record<string, never>; result: AgentInfo[]; error: never };
  /** Looks again whether it is installed and signed in. */
  "worker.agent.check": { params: CheckAgent; result: AgentInfo; error: never };
  /** The list for `/`. Before the first message it is the one that this agent had last in this folder. */
  "worker.compose.commands": { params: Commands; result: CommandInfo[]; error: never };
  /** Files and folders for `@`. */
  "worker.compose.find": { params: Find; result: Found; error: never };
  /** Without archived ones, the last used first. */
  "worker.session.list": { params: ListSessions; result: SessionInfo[]; error: never };
  /** First all sessions, then each that changes. */
  "worker.session.watch": { params: Record<string, never>; piece: SessionNews; error: never };
  "worker.session.create": { params: CreateSession; result: SessionInfo; error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
  /** Everything in the log after `after`, then what comes. */
  "worker.session.open": { params: OpenSession; piece: OpenPiece; error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
  /** Waits in the queue if the agent works. `id` is made by the app: sent twice, it counts once. */
  "worker.session.prompt": { params: Prompt; result: SessionInfo; error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
  /** Interrupts the agent and sends what waits. */
  "worker.session.send_now": { params: SendNow; result: null; error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
  /** Replaces a waiting message, or removes it if there are no parts. */
  "worker.session.change_queue": { params: ChangeQueue; result: null; error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
  /** Stops the agent, its sub-agents and its pokes. Waiting messages stay, but are not sent by themselves. */
  "worker.session.cancel": { params: Cancel; result: null; error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
  /** The first answer counts; later ones get `worker.question_over`. Fields left out are skipped. */
  "worker.session.answer": { params: AnswerQuestion; result: null; error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
  /** Ends a sleep at once. */
  "worker.session.wake": { params: WakeUp; result: null; error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
  "worker.session.set_option": { params: SetOption; result: SessionInfo; error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
  /** The user saw the log up to this number. */
  "worker.session.seen": { params: Seen; result: null; error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
  "worker.session.rename": { params: Rename; result: null; error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
  /** Without `tag`, it has none any more. Sub-agents have none. */
  "worker.session.set_tag": { params: SetTag; result: null; error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
  /** Ends its pokes and jobs. It can be opened again. */
  "worker.session.archive": { params: Archive; result: null; error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
  /** With its log, notes, jobs and sub-agents, also at the agent if it can do that. */
  "worker.session.delete": { params: DeleteSession; result: null; error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
  /** Private notes of the user. The agent never gets them. */
  "worker.session.notes": { params: ReadNotes; result: Notes; error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
  /** `version` is the one that was changed. If there is a newer one: `worker.notes_changed`. */
  "worker.session.write_notes": { params: WriteNotes; result: Notes; error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
  "worker.session.pokes": { params: ListPokes; result: PokeInfo[]; error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
  "worker.session.poke": { params: AddPoke; result: PokeInfo[]; error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
  "worker.session.change_poke": { params: ChangePoke; result: PokeInfo[]; error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
  /** What was sent to the model, only for our own agent. Without `request`: the list, without their content. */
  "worker.session.inspect": { params: Inspect; result: unknown[]; error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
  /** What is left on the account that the model of this session uses. `None`: the agent or the provider does not tell it. Only Decode's own agent does, with a model of TwoRouter. Of a sub-agent: that of the session which started it. */
  "worker.session.quota": { params: ReadQuota; result: (SessionQuota | null); error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
  /** The newest first. */
  "worker.checkpoint.list": { params: ListCheckpoints; result: CheckpointInfo[]; error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
  "worker.checkpoint.add": { params: AddCheckpoint; result: CheckpointInfo; error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
  /** What going back would change. */
  "worker.checkpoint.preview": { params: PreviewCheckpoint; result: CheckpointPreview; error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
  /** Saves the state of now first. Refused while an agent works in the folder. */
  "worker.checkpoint.restore": { params: RestoreCheckpoint; result: CheckpointInfo; error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
  /** Folders in which sessions can be started, the last used first. */
  "worker.folder.list": { params: Record<string, never>; result: FolderInfo[]; error: never };
  "worker.folder.add": { params: AddFolder; result: FolderInfo; error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
  /** The folders in a folder, to choose one. Without `path` those of the home folder. */
  "worker.folder.browse": { params: BrowseFolders; result: Browsed; error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
  /** A file of the folder, for showing it. */
  "worker.files.read": { params: ReadFile; result: FileText; error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
  /** For a prompt. At most 20 MB. Unused ones are deleted after a day. */
  "worker.files.upload": { params: UploadFile; result: string; error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
  /** What differs from the last commit, with files that git does not know yet. */
  "worker.git.changes": { params: Changes; result: ChangeList; error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
  /** Both sides of a changed file. */
  "worker.git.file": { params: FileChange; result: BothSides; error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
  /** Commits exactly these files, whatever else is staged. */
  "worker.git.commit": { params: Commit; result: string; error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
  /** Never with force. */
  "worker.git.push": { params: Push; result: null; error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
  /** Those of a session, with their state if `gh` is installed and signed in. */
  "worker.git.pull_requests": { params: PullRequests; result: PullRequestInfo[]; error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
  "worker.git.link_pull_request": { params: LinkPullRequest; result: null; error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
  "worker.run.list": { params: ListRuns; result: RunInfo[]; error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
  "worker.run.start_job": { params: StartJob; result: RunInfo; error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
  "worker.run.open_terminal": { params: OpenTerminal; result: RunInfo; error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
  /** The output after this place, then what comes. Ends after `Over`. */
  "worker.run.watch": { params: WatchRun; piece: RunPiece; error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
  /** Text for its input. */
  "worker.run.write": { params: WriteRun; result: null; error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
  "worker.run.resize": { params: ResizeTerminal; result: null; error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
  /** First kindly, then with force after a few seconds. */
  "worker.run.stop": { params: StopRun; result: null; error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
  /** With its output. Stops it first. */
  "worker.run.remove": { params: RemoveRun; result: null; error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
  /** Before [`OpenEditor`]: whether the editor is on this machine. If not, the worker begins to get it. Ask again until it is ready. */
  "worker.editor.prepare": { params: PrepareEditor; result: EditorReady; error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
  /** Starts code-server if it does not run yet, and waits for it if it has to be installed. It is then at `/editor/` of this worker, for whoever shows this key with `Authorization: Bearer`. The key counts until the worker ends, and as long as the app that asked may be here. */
  "worker.editor.open": { params: OpenEditor; result: EditorInfo; error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
  "worker.hub.state": { params: Record<string, never>; result: HubState; error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
  /** Starts to sign in. The code is allowed in the settings of TwoDB, and then `worker.hub.state` has a home. */
  "worker.hub.sign_in": { params: SignInHub; result: HubCode; error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
  /** Shared settings and memory go from this machine. Sessions stay. */
  "worker.hub.sign_out": { params: Record<string, never>; result: null; error: { code: "worker.session_missing" } | { code: "worker.agent_not_ready"; data: { agent: string; why: string } } | { code: "worker.agent_failed"; data: { why: string } } | { code: "worker.not_offered" } | { code: "worker.question_over" } | { code: "worker.notes_changed"; data: { version: number } } | { code: "worker.commands_off" } | { code: "worker.path_wrong"; data: { path: string; why: string } } | { code: "worker.no_repository" } | { code: "worker.git_failed"; data: { why: string } } | { code: "worker.folder_busy"; data: { sessions: string[] } } | { code: "worker.missing"; data: { what: string } } | { code: "worker.wrong"; data: { why: string } } };
}

export type AddCheckpoint = {
  about: string;
  folder: string;
};

export type AddFolder = {
  /** Usually the last part of the path. */
  name?: string | null;
  path: string;
};

export type AddPoke = {
  prompt: string;
  session: string;
  times: number;
  when: PokeWhen;
};

export type AgentInfo = {
  /** `decode`, `claude`, `antigravity`, or the name from the settings. */
  id: string;
  name: string;
  /** What is missing, with what to do about it. */
  problem: string | null;
  ready: boolean;
  version: string | null;
};

/** The first answer counts; later ones get `worker.question_over`. Fields left out are skipped. */
export type AnswerQuestion = {
  answers: Answered[];
  question: string;
  session: string;
};

export type Answered = {
  chosen: string[];
  field: string;
  own: string;
};

/** Ends its pokes and jobs. It can be opened again. */
export type Archive = {
  archived: boolean;
  session: string;
};

export type BothSides = {
  after: string | null;
  /** `None`: it did not exist, or is not text, or is too long. */
  before: string | null;
  cut: boolean;
  text: boolean;
};

/** The folders in a folder, to choose one. Without `path` those of the home folder. */
export type BrowseFolders = {
  path?: string | null;
};

export type Browsed = {
  folders: string[];
  parent: string | null;
  path: string;
};

/** Stops the agent, its sub-agents and its pokes. Waiting messages stay, but are not sent by themselves. */
export type Cancel = {
  session: string;
};

export type ChangeList = {
  /** How many commits are only here, and only at the other side. `None` if the branch has no other side. */
  ahead: number | null;
  behind: number | null;
  /** `None` if no branch is checked out. */
  branch: string | null;
  /** There are more. */
  cut: boolean;
  files: ChangedFile[];
};

export type ChangePoke = {
  change: PokeChange;
  id: string;
  session: string;
};

/** Replaces a waiting message, or removes it if there are no parts. */
export type ChangeQueue = {
  id: string;
  parts: PromptPartInput[];
  session: string;
};

export type ChangeState = "new" | "changed" | "deleted" | "moved" | "conflict";

export type ChangedFile = {
  /** Lines. `None` for files that are not text. */
  added: number | null;
  /** Its name before, if it was moved. */
  from: string | null;
  path: string;
  removed: number | null;
  state: ChangeState;
};

/** What differs from the last commit, with files that git does not know yet. */
export type Changes = {
  folder: string;
};

/** Looks again whether it is installed and signed in. */
export type CheckAgent = {
  agent: string;
};

export type CheckpointInfo = {
  /** Before which message it was made, or why. */
  about: string;
  at: number;
  id: string;
  /** Too large to be saved. Going back does not touch them. */
  left_out: string[];
  session: string | null;
};

export type CheckpointPreview = {
  files: ChangedFile[];
  /** Worked in this folder since then, so their changes would be undone too. */
  sessions: string[];
};

export type ChoiceInfo = {
  /** Of a model: how much it can read, in tokens, if its agent tells it. */
  context: number | null;
  name: string;
  /** Of a model: it can think before it answers. */
  thinks: boolean;
  value: string;
};

export type CommandInfo = {
  description: string;
  /** What to write after it. */
  hint: string | null;
  /** Without the `/`. */
  name: string;
  /** A saved prompt that the worker puts in, not a command of the agent. */
  prompt: boolean;
};

/** The list for `/`. Before the first message it is the one that this agent had last in this folder. */
export type Commands = {
  agent: string;
  folder: string;
  session?: string | null;
};

/** Commits exactly these files, whatever else is staged. */
export type Commit = {
  files: string[];
  folder: string;
  message: string;
};

export type ContextUse = {
  /** In dollars, if the agent tells it. */
  cost: number | null;
  size: number;
  used: number;
};

export type CreateSession = {
  agent: string;
  folder: string;
  /** Chosen before the first message: id of the option and value. */
  options?: ([string, string])[];
  /** Of the folder, if it is new in the list of TwoDB. Without one it comes into the first. It decides which skills, servers and sub-agents count. */
  space?: Id<"Space"> | null;
};

/** With its log, notes, jobs and sub-agents, also at the agent if it can do that. */
export type DeleteSession = {
  session: string;
};

export type EditorInfo = {
  key: string;
  /** What comes after the address: `?folder=..`. */
  query: string;
};

export type EditorReady = {
  /** How many bytes are here, and how many there are. If these are the same, it is being unpacked. */
  got: number;
  ready: boolean;
  size: number;
};

/** Both sides of a changed file. */
export type FileChange = {
  folder: string;
  path: string;
};

export type FileText = {
  /** It is too long, this is only its start. */
  cut: boolean;
  size: number;
  /** `None` if it is not text. */
  text: string | null;
};

/** Files and folders for `@`. */
export type Find = {
  folder: string;
  /** Files that this session used come first. */
  session?: string | null;
  /** What was typed after the `@`. If empty: files used last, and changed ones. */
  text: string;
};

export type FolderInfo = {
  /** It has a repository of git. */
  git: boolean;
  /** It is not there any more. */
  missing: boolean;
  name: string;
  path: string;
};

export type Found = {
  /** The folder is too large, so not all of it was looked at. */
  cut: boolean;
  files: FoundFile[];
};

export type FoundFile = {
  /** Git ignores it. */
  ignored: boolean;
  /** Which letters of `path` fit, counted in characters from 0. */
  matched: number[];
  outside: boolean;
  /** From the folder of the session, or a full one if it is outside. A folder ends with `/`. */
  path: string;
};

export type HubCode = {
  /** To be typed into an app or website of TwoDB that is signed in. */
  code: string;
  expires: number;
};

export type HubHome = {
  problem: string | null;
  /** What of the shared settings does not work here, e.g. an MCP server without its secrets. */
  problems: string[];
  server: string;
  spaces: HubSpace[];
  /** Everything was up to date at this time. */
  synced: number | null;
  user: Id<"User">;
  user_name: string;
  /** Its id in the list of workers. */
  worker: string;
  workspace: Id<"Workspace">;
  workspace_name: string;
};

export type HubSpace = {
  id: Id<"Space">;
  name: string;
};

export type HubState = {
  /** A sign-in that waits for the user. */
  code: (HubCode | null);
  /** `None` if it is not signed in. */
  home: (HubHome | null);
  /** Why the last sign-in did not work, or why the worker is not signed in any more. */
  problem: string | null;
};

/** About this worker. */
export type Info = null;

/** What was sent to the model, only for our own agent. Without `request`: the list, without their content. */
export type Inspect = {
  request?: string | null;
  session: string;
};

export type LinkPullRequest = {
  /** `false` removes it from the session. */
  linked: boolean;
  session: string;
  url: string;
};

/** The agents this worker knows, whether they are installed or not. */
export type ListAgents = null;

/** The newest first. */
export type ListCheckpoints = {
  folder: string;
};

/** Folders in which sessions can be started, the last used first. */
export type ListFolders = null;

export type ListPokes = {
  session: string;
};

export type ListRuns = {
  /** Only those of this session. */
  session?: string | null;
};

/** Without archived ones, the last used first. */
export type ListSessions = {
  archived?: boolean;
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

export type Notes = {
  text: string;
  /** Counts the changes. */
  version: number;
};

/** Starts code-server if it does not run yet, and waits for it if it has to be installed. It is then at `/editor/` of this worker, for whoever shows this key with `Authorization: Bearer`. The key counts until the worker ends, and as long as the app that asked may be here. */
export type OpenEditor = {
  folder: string;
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

/** Everything in the log after `after`, then what comes. */
export type OpenSession = {
  /** The last number that the app has, 0 for none. */
  after?: number;
  /** At most so many old ones, the newest. */
  most?: number | null;
  session: string;
};

export type OpenTerminal = {
  columns: number;
  folder: string;
  rows: number;
  session?: string | null;
};

/** Something to choose for a session, e.g. the model. */
export type OptionInfo = {
  /** `model`, `thinking`, `mode` or another one. */
  category: string | null;
  choices: ChoiceInfo[];
  id: string;
  name: string;
  value: string;
};

export type PlanStep = {
  /** `pending`, `in_progress` or `completed`. */
  state: string;
  text: string;
};

export type PokeChange = "now" | "pause" | "resume" | "delete";

export type PokeInfo = {
  done: number;
  id: string;
  next: number | null;
  paused: boolean;
  prompt: string;
  times: number;
  /** For people, e.g. "every day at 9:00". */
  when: string;
};

export type PokeWhen = ({
  kind: "now";
} | {
  kind: "after";
  ms: number;
} | {
  cron: string;
  kind: "cron";
  zone: string;
} | {
  job: string;
  kind: "job";
} | {
  command: string;
  every: number;
  kind: "command";
});

/** Before [`OpenEditor`]: whether the editor is on this machine. If not, the worker begins to get it. Ask again until it is ready. */
export type PrepareEditor = Record<string, never>;

/** What going back would change. */
export type PreviewCheckpoint = {
  folder: string;
  id: string;
};

/** Waits in the queue if the agent works. `id` is made by the app: sent twice, it counts once. */
export type Prompt = {
  id: string;
  parts: PromptPartInput[];
  session: string;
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

export type PullRequestInfo = {
  can_merge: boolean | null;
  /** `passed`, `failed` or `running`. */
  checks: string | null;
  comments: number | null;
  /** Why there is no state. */
  problem: string | null;
  /** `approved`, `changes_requested` or `required`. */
  review: string | null;
  /** `open`, `draft`, `merged` or `closed`. */
  state: string | null;
  title: string | null;
  url: string;
};

/** Those of a session, with their state if `gh` is installed and signed in. */
export type PullRequests = {
  session: string;
};

/** Never with force. */
export type Push = {
  folder: string;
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

export type QuotaLimit = {
  left: number | null;
  limit: number | null;
  /** `5 hours`, `Week`, `Balance`, .. */
  name: string;
  /** When it starts again. */
  resets: number | null;
  /** `percent`, `tokens`, `credits` or `usd`. */
  unit: string;
  used: number | null;
};

/** A file of the folder, for showing it. */
export type ReadFile = {
  folder: string;
  path: string;
};

export type ReadHub = null;

/** Private notes of the user. The agent never gets them. */
export type ReadNotes = {
  session: string;
};

/** What is left on the account that the model of this session uses. `None`: the agent or the provider does not tell it. Only Decode's own agent does, with a model of TwoRouter. Of a sub-agent: that of the session which started it. */
export type ReadQuota = {
  session: string;
};

/** With its output. Stops it first. */
export type RemoveRun = {
  run: string;
};

export type Rename = {
  session: string;
  title: string;
};

export type ResizeTerminal = {
  columns: number;
  rows: number;
  run: string;
};

/** Saves the state of now first. Refused while an agent works in the folder. */
export type RestoreCheckpoint = {
  folder: string;
  id: string;
};

export type RunInfo = {
  command: string;
  folder: string;
  id: string;
  session: string | null;
  started: number;
  state: RunState;
  terminal: boolean;
  title: string;
};

export type RunPiece = ({
  at: number;
  data: string;
  kind: "output";
} | {
  columns: number;
  kind: "size";
  rows: number;
} | {
  kind: "over";
  state: RunState;
});

export type RunState = ({
  state: "running";
} | {
  at: number;
  code: number | null;
  state: "ended";
} | {
  state: "lost";
});

/** The user saw the log up to this number. */
export type Seen = {
  n: number;
  session: string;
};

/** Interrupts the agent and sends what waits. */
export type SendNow = {
  session: string;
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

export type SessionInfo = {
  /** What it does now, the question, or why it failed. */
  about: string | null;
  agent: string;
  archived: boolean;
  context: (ContextUse | null);
  created: number;
  folder: string;
  id: string;
  jobs: number;
  /** The last number in the log. */
  last: number;
  next_poke: number | null;
  options: OptionInfo[];
  /** Of a sub-agent: the session that started it. */
  parent: string | null;
  pokes: number;
  /** Messages that wait until the agent is free. */
  queue: Queued[];
  /** The model did not answer, or broke off, and is asked again. Missing from older workers. */
  retrying: boolean;
  /** The last number that the user saw, on any device. */
  seen: number;
  status: Status;
  /** Given by the user, to keep order. Missing from older workers, which cannot keep one. */
  tag: (Tag | null);
  title: string;
  /** When it goes on by itself: the end of a sleep, or of the pause before the model is asked again. */
  until: number | null;
  used: number;
};

export type SessionNews = ({
  kind: "all";
  sessions: SessionInfo[];
} | {
  kind: "changed";
  session: SessionInfo;
} | {
  id: string;
  kind: "deleted";
});

export type SessionQuota = {
  /** The name of the connection in TwoRouter. */
  account: string;
  /** When the provider said so. */
  checked: number | null;
  /** Empty without a `problem`: it has no quota. */
  limits: QuotaLimit[];
  model: string;
  /** Why there are no newer numbers. */
  problem: string | null;
};

export type SetOption = {
  option: string;
  session: string;
  value: string;
};

/** Without `tag`, it has none any more. Sub-agents have none. */
export type SetTag = {
  session: string;
  tag?: (Tag | null);
};

/** The first message of a connection, unless the header `Authorization` had the key. Until then nothing else is answered. */
export type SignIn = {
  /** The name of the device, to show who wrote or answered something. */
  device?: string | null;
  /** With a ticket: gives a key for the next time. */
  keep?: boolean;
  /** On the same machine, that of the worker (`twodb-worker key`). From elsewhere, the one from the last [`SignedIn`]: alone it only counts while the worker cannot reach the hub, or for a few minutes after the last ticket. */
  key?: string | null;
  /** From elsewhere: from `decode.ticket.create`, with which the hub tells the worker who this is. An open connection has to send another one every few minutes, as the device may have been removed meanwhile. */
  ticket?: string | null;
};

/** Starts to sign in. The code is allowed in the settings of TwoDB, and then `worker.hub.state` has a home. */
export type SignInHub = {
  /** Such as `app.twodb.io`. */
  server: string;
};

/** Shared settings and memory go from this machine. Sessions stay. */
export type SignOutHub = null;

export type SignedIn = {
  /** Only for this device and this worker, if it was asked for and the old one does not count any more. It lasts 30 days after the last ticket. */
  key: string | null;
  worker: WorkerInfo;
};

export type StartJob = {
  command: string;
  folder: string;
  session?: string | null;
  title?: string | null;
};

export type Status = ("working" | "sleeping" | "done" | "failed" | "stopped" | "new" | "waiting");

/** First kindly, then with force after a few seconds. */
export type StopRun = {
  run: string;
};

/** It says nothing about what the agent does. */
export type Tag = "progress" | "review" | "hold" | "done" | "attention";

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

/** For a prompt. At most 20 MB. Unused ones are deleted after a day. */
export type UploadFile = {
  /** Base64. */
  data: string;
  /** Such as `image/png`. */
  kind: string;
  name: string;
};

/** Ends a sleep at once. */
export type WakeUp = {
  session: string;
};

/** The output after this place, then what comes. Ends after `Over`. */
export type WatchRun = {
  /** How many bytes of its output the app has. */
  after?: number;
  run: string;
};

/** First all sessions, then each that changes. */
export type WatchSessions = null;

export type WorkerInfo = {
  /** `false`: nothing on it can start a program. Terminals, jobs, commits and other agents are not there. */
  commands: boolean;
  home: string;
  /** Stays the same as long as its data exists. */
  id: string;
  name: string;
  /** `linux` or `macos`. */
  system: string;
  version: string;
};

/** `version` is the one that was changed. If there is a newer one: `worker.notes_changed`. */
export type WriteNotes = {
  session: string;
  text: string;
  version: number;
};

/** Text for its input. */
export type WriteRun = {
  /** Closes its input. Not for terminals. */
  end?: boolean;
  run: string;
  text: string;
};
