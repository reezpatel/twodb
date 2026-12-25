// Written by `twodb types`. Do not edit.
import type { Id } from "./client.ts";

/** Can be called from outside. */
export interface Methods {
  /** Who I am, and where. */
  "kernel.me": { params: Me; result: MeInfo; error: never };
  "kernel.members": { params: Members; result: Member[]; error: never };
  /** The owner adds somebody who has an account. */
  "kernel.member.add": { params: AddMember; result: Id<"User">; error: never };
  /** The owner removes somebody, or a member leaves. */
  "kernel.member.remove": { params: RemoveMember; result: null; error: never };
  "kernel.plugins": { params: Plugins; result: PluginInfo[]; error: never };
  "kernel.spaces": { params: Spaces; result: Space[]; error: never };
  /** For the owner, like all changes to spaces. */
  "kernel.space.create": { params: CreateSpace; result: Id<"Space">; error: never };
  "kernel.space.rename": { params: RenameSpace; result: null; error: never };
  /** What deleting it would delete, to show it first. */
  "kernel.space.delete_preview": { params: PreviewDeleteSpace; result: LostRows[]; error: never };
  "kernel.space.delete": { params: DeleteSpace; result: null; error: never };
  "kernel.workspace.rename": { params: RenameWorkspace; result: null; error: never };
  /** Makes another member the owner. */
  "kernel.workspace.hand_over": { params: HandOver; result: null; error: never };
  "kernel.invite.create": { params: CreateInvite; result: NewInvite; error: never };
  "kernel.invites": { params: Invites; result: Invite[]; error: never };
  "kernel.invite.withdraw": { params: WithdrawInvite; result: null; error: never };
  /** For a script. */
  "kernel.api_key.create": { params: CreateApiKey; result: NewApiKey; error: never };
  "kernel.api_keys": { params: ApiKeys; result: ApiKey[]; error: never };
  "kernel.api_key.revoke": { params: RevokeApiKey; result: null; error: never };
  /** Where to send a file of a synced table. First save the row with the new file id. */
  "kernel.file.upload_link": { params: FileUploadLink; result: UploadLink; error: never };
  /** After sending it. `file.not_uploaded` if it has not arrived. */
  "kernel.file.finish": { params: FileFinish; result: null; error: never };
  /** Works for 5 minutes. */
  "kernel.file.download_link": { params: FileDownloadLink; result: string; error: never };
  /** The name of the device that shows this code. Ask the user before allowing it. */
  "kernel.pairing.preview": { params: PreviewPairing; result: string; error: never };
  "kernel.pairing.approve": { params: ApprovePairing; result: null; error: never };
  /** What a website gives the browser to get an address for notifications, as `applicationServerKey`. */
  "kernel.push.key": { params: PushKey; result: string; error: never };
  /** Notifications of this plugin come to this browser, also when the website is closed. Again each time it is opened, because addresses change. */
  "kernel.push.add": { params: AddPush; result: null; error: never };
  "kernel.push.remove": { params: RemovePush; result: null; error: never };
  /** Ends the key that is used for this call. */
  "kernel.sign_out": { params: SignOut; result: null; error: never };
  "kernel.account": { params: Account; result: AccountInfo; error: never };
  "kernel.account.rename": { params: RenameAccount; result: null; error: never };
  /** Eight new ones. Earlier ones stop working. */
  "kernel.account.new_recovery_codes": { params: NewRecoveryCodes; result: string[]; error: never };
  "kernel.account.remove_login": { params: RemoveLogin; result: null; error: never };
  /** Ends all keys of a device. */
  "kernel.account.revoke_device": { params: RevokeDevice; result: null; error: never };
  "kernel.account.set_default_workspace": { params: SetDefaultWorkspace; result: null; error: never };
  "kernel.account.create_workspace": { params: CreateWorkspace; result: Id<"Workspace">; error: never };
  /** With all its data. For the owner, and for super admins. */
  "kernel.account.delete_workspace": { params: DeleteWorkspace; result: null; error: never };
  "kernel.account.end_session": { params: EndSession; result: null; error: never };
  "kernel.admin.users": { params: Users; result: User[]; error: never };
  "kernel.admin.set_super_admin": { params: SetSuperAdmin; result: null; error: never };
  "kernel.admin.set_user_disabled": { params: SetUserDisabled; result: null; error: never };
  "kernel.admin.workspaces": { params: Workspaces; result: WorkspaceSummary[]; error: never };
  /** Only while the owner is disabled. */
  "kernel.admin.replace_owner": { params: ReplaceOwner; result: null; error: never };
  /** For all files of the workspace together. Null for the limit of the server. */
  "kernel.admin.set_file_limit": { params: SetFileLimit; result: null; error: never };
  "kernel.admin.set_plugin": { params: SetPlugin; result: null; error: never };
  /** Jobs that were given up. */
  "kernel.admin.failed_jobs": { params: FailedJobs; result: FailedJob[]; error: never };
  "kernel.admin.retry_job": { params: RetryJob; result: null; error: never };
  "kernel.admin.drop_job": { params: DropJob; result: null; error: never };
  /** What was done, the newest first. */
  "kernel.admin.log": { params: Log; result: LogEntry[]; error: never };
}

export type Account = Record<string, never>;

export type AccountInfo = {
  devices: Device[];
  logins: Login[];
  recovery_codes: number;
  user: User;
  workspaces: Home[];
};

/** The owner adds somebody who has an account. */
export type AddMember = {
  /** The email address or the id. */
  who: string;
};

/** Notifications of this plugin come to this browser, also when the website is closed. Again each time it is opened, because addresses change. */
export type AddPush = {
  /** `endpoint` of the browser's `PushSubscription`. */
  address: string;
  plugin: string;
  /** Its key `p256dh`. */
  public: string;
  /** Its key `auth`. */
  secret: string;
};

export type ApiKey = {
  created: number;
  expires: number | null;
  id: Id<"ApiKey">;
  name: string;
  /** Correct to 5 minutes. */
  used: number | null;
};

export type ApiKeys = Record<string, never>;

export type ApprovePairing = {
  code: string;
};

/** For a script. */
export type CreateApiKey = {
  /** Without it, the key does not end by itself. */
  days?: number | null;
  name: string;
};

export type CreateInvite = {
  /** 7 if left out, at most 30. */
  days?: number | null;
};

/** For the owner, like all changes to spaces. */
export type CreateSpace = {
  name: string;
};

export type CreateWorkspace = {
  name: string;
};

export type DeleteSpace = {
  space: Id<"Space">;
};

/** With all its data. For the owner, and for super admins. */
export type DeleteWorkspace = {
  workspace: Id<"Workspace">;
};

export type Device = {
  id: Id<"Device">;
  name: string;
  used: number | null;
  workspaces: Id<"Workspace">[];
};

export type DropJob = {
  job: number;
  workspace: Id<"Workspace">;
};

export type EndSession = Record<string, never>;

export type FailedJob = {
  ended: number;
  error: string;
  id: number;
  name: string;
  plugin: string;
  tries: number;
};

/** Jobs that were given up. */
export type FailedJobs = {
  workspace: Id<"Workspace">;
};

/** Works for 5 minutes. */
export type FileDownloadLink = {
  file: Id<"File">;
  /** For a smaller version of an image. */
  image?: (ImageVersion | null);
  key: string[];
  /** What it is called when saved. */
  name: string;
  table: string;
};

/** After sending it. `file.not_uploaded` if it has not arrived. */
export type FileFinish = {
  file: Id<"File">;
  key: string[];
  table: string;
};

/** Where to send a file of a synced table. First save the row with the new file id. */
export type FileUploadLink = {
  file: Id<"File">;
  /** The id of the row; several texts if it has several columns. */
  key: string[];
  /** E.g. `image/png`. */
  kind: string;
  /** In bytes, exactly. */
  size: number;
  /** The full name, e.g. `example__item`. */
  table: string;
};

/** Makes another member the owner. */
export type HandOver = {
  user: Id<"User">;
};

export type Home = {
  id: Id<"Workspace">;
  is_default: boolean;
  is_owner: boolean;
  name: string;
};

export type ImageVersion = ("small" | "large");

export type Invite = {
  by: Id<"User">;
  expires: number;
  id: Id<"Invite">;
};

export type Invites = Record<string, never>;

/** What was done, the newest first. */
export type Log = Record<string, never>;

export type LogEntry = {
  about: string;
  at: number;
  /** Nobody for admin commands. */
  by: Id<"User"> | null;
  what: string;
};

export type Login = {
  created: number;
  email: string | null;
  /** `passkey`, or the address of the provider. */
  provider: string;
  subject: string;
};

export type LostRows = {
  plugin: string;
  rows: number;
  table: string;
};

/** Who I am, and where. */
export type Me = Record<string, never>;

export type MeInfo = {
  is_owner: boolean;
  name: string;
  super_admin: boolean;
  user: Id<"User">;
  workspace: Id<"Workspace">;
  workspace_name: string;
};

export type Member = {
  disabled: boolean;
  is_owner: boolean;
  joined: number;
  name: string;
  user: Id<"User">;
};

export type Members = Record<string, never>;

export type NewApiKey = {
  id: Id<"ApiKey">;
  /** Shown only once. */
  key: string;
};

export type NewInvite = {
  code: string;
  expires: number;
  id: Id<"Invite">;
  /** Opens the sign-in page with the code. */
  link: string;
};

/** Eight new ones. Earlier ones stop working. */
export type NewRecoveryCodes = Record<string, never>;

export type PluginInfo = {
  enabled: boolean;
  id: string;
  version: string;
};

export type Plugins = Record<string, never>;

/** What deleting it would delete, to show it first. */
export type PreviewDeleteSpace = {
  space: Id<"Space">;
};

/** The name of the device that shows this code. Ask the user before allowing it. */
export type PreviewPairing = {
  code: string;
};

/** What a website gives the browser to get an address for notifications, as `applicationServerKey`. */
export type PushKey = Record<string, never>;

export type RemoveLogin = {
  provider: string;
  subject: string;
};

/** The owner removes somebody, or a member leaves. */
export type RemoveMember = {
  user: Id<"User">;
};

export type RemovePush = {
  address: string;
  plugin: string;
};

export type RenameAccount = {
  name: string;
};

export type RenameSpace = {
  name: string;
  space: Id<"Space">;
};

export type RenameWorkspace = {
  name: string;
};

/** Only while the owner is disabled. */
export type ReplaceOwner = {
  user: Id<"User">;
  workspace: Id<"Workspace">;
};

export type RetryJob = {
  job: number;
  workspace: Id<"Workspace">;
};

export type RevokeApiKey = {
  key: Id<"ApiKey">;
};

/** Ends all keys of a device. */
export type RevokeDevice = {
  device: Id<"Device">;
};

export type SetDefaultWorkspace = {
  workspace: Id<"Workspace">;
};

/** For all files of the workspace together. Null for the limit of the server. */
export type SetFileLimit = {
  bytes?: number | null;
  workspace: Id<"Workspace">;
};

export type SetPlugin = {
  enabled: boolean;
  plugin: string;
};

export type SetSuperAdmin = {
  on: boolean;
  user: Id<"User">;
};

export type SetUserDisabled = {
  on: boolean;
  user: Id<"User">;
};

/** Ends the key that is used for this call. */
export type SignOut = Record<string, never>;

export type Space = {
  id: Id<"Space">;
  name: string;
};

export type Spaces = Record<string, never>;

/** Where and how to send a file: a `PUT` to `url` with exactly these headers. */
export type UploadLink = {
  headers: ([string, string])[];
  url: string;
};

export type User = {
  created: number;
  disabled: boolean;
  email: string | null;
  id: Id<"User">;
  name: string;
  super_admin: boolean;
};

export type Users = Record<string, never>;

export type WithdrawInvite = {
  invite: Id<"Invite">;
};

export type WorkspaceSummary = {
  id: Id<"Workspace">;
  members: number;
  name: string;
  owner: Id<"User">;
};

export type Workspaces = Record<string, never>;
