// Written by `twodb types`. Do not edit.
import type { Id } from "./client.ts";

/** Can be called from outside. */
export interface Methods {
  /** The drives the user can open and what they may do there. Creates their own drive "My Files" if there is none yet. */
  "twodrive.start": { params: Start; result: StartInfo; error: never };
  /** The drives the user can open, with their size and `root_id`, the folder at the top. */
  "twodrive.drives.list": { params: ListDrives; result: DriveInfo[]; error: never };
  /** Creates a shared drive that all members of the workspace can change. The user manages it. */
  "twodrive.drives.create": { params: CreateSharedDrive; result: DriveInfo; error: never };
  /** Renames a shared drive. Only for the one who manages it. */
  "twodrive.drives.rename": { params: RenameDrive; result: DriveInfo; error: never };
  /** Deletes a shared drive with everything in it. Cannot be undone. Only for the one who manages it. Not with an API key. */
  "twodrive.drives.delete": { params: DeleteDrive; result: null; error: never };
  /** Gives a shared drive to another member, who then manages it. Only for the owner of the workspace. */
  "twodrive.drives.recover": { params: RecoverDrive; result: DriveInfo; error: never };
  /** Gives a shared drive to another member, who then manages it. Only for super admins, with a session. */
  "twodrive.admin.drives.recover": { params: AdminRecoverDrive; result: DriveInfo; error: never };
  /** The files and folders in one folder, or at the top of a drive. */
  "twodrive.nodes.list": { params: ListNodes; result: Page; error: never };
  /** One file or folder with the folders above it, and how often it is shared. */
  "twodrive.nodes.get": { params: GetNode; result: NodeDetail; error: never };
  /** Finds files and folders by a part of their name, in all drives the user can open. Does not look inside of files. */
  "twodrive.nodes.search": { params: SearchNodes; result: Page; error: never };
  /** Files and folders that other members have shared with the user from their own drives. */
  "twodrive.shared_with_me": { params: SharedWithMe; result: Page; error: never };
  /** Files and folders the user has opened, the last one first. */
  "twodrive.nodes.recent": { params: ListRecent; result: Page; error: never };
  /** Files and folders with a star of the user, the newest star first. */
  "twodrive.nodes.starred": { params: ListStarred; result: Page; error: never };
  /** Gives a file or folder a star, or takes it away. Only the user sees it. */
  "twodrive.nodes.star": { params: SetStar; result: null; error: never };
  /** For apps: notes that the user has opened something, for the list of recent ones. */
  "twodrive.nodes.open": { params: RecordOpen; result: null; error: never };
  /** Creates a folder. The name must be free there. */
  "twodrive.folder.create": { params: CreateFolder; result: NodeInfo; error: never };
  /** For apps: gives a folder with this name for an upload of many files, and creates it if needed. */
  "twodrive.folder.ensure": { params: EnsureFolder; result: NodeInfo; error: never };
  /** Renames a file or folder. The name must be free in its folder. */
  "twodrive.node.rename": { params: RenameNode; result: NodeInfo; error: never };
  /** Moves files and folders into another folder or drive. Usually done at once; with a mounted drive it goes on in the background, see `twodrive.operation.get`. */
  "twodrive.nodes.move": { params: MoveNodes; result: OperationInfo; error: never };
  /** Copies files and folders with everything in them into a folder. It goes on in the background: ask `twodrive.operation.get` how far it is. */
  "twodrive.nodes.copy": { params: CopyNodes; result: OperationInfo; error: never };
  /** Puts files and folders into the trash, with everything in them. `twodrive.nodes.restore` brings them back. Not for mounted drives, which have no trash. */
  "twodrive.nodes.trash": { params: TrashNodes; result: null; error: never };
  /** Brings files and folders back from the trash. The ids come from `twodrive.trash.list`. */
  "twodrive.nodes.restore": { params: RestoreNodes; result: null; error: never };
  /** What is in the trash and can be changed by the user, the newest first. */
  "twodrive.trash.list": { params: ListTrash; result: Page; error: never };
  /** Deletes files and folders in the trash for good, with everything in them, and gives how many. Cannot be undone. Not with an API key. */
  "twodrive.nodes.delete": { params: DeleteNodes; result: number; error: never };
  /** Deletes everything in the trash of a drive for good, and gives how many. Cannot be undone. Not with an API key. */
  "twodrive.trash.empty": { params: EmptyTrash; result: number; error: never };
  /** For apps: starts sending a new file or new content for one, and gives a link for it. The old content stays until `twodrive.upload.finish`. */
  "twodrive.upload.start": { params: StartUpload; result: TransferLink; error: never };
  /** For apps: makes a file visible after it was sent to the link of `twodrive.upload.start`. */
  "twodrive.upload.finish": { params: FinishUpload; result: NodeInfo; error: never };
  /** For apps: gives up sending a file. */
  "twodrive.upload.abort": { params: AbortUpload; result: UploadState; error: never };
  /** Gives a link to download a file. It works for 5 minutes, only for the user. */
  "twodrive.file.download": { params: DownloadFile; result: FileLink; error: never };
  /** Gives a link to look at a picture, video, sound, PDF or text in the browser. It works for 5 minutes, only for the user. */
  "twodrive.file.preview": { params: PreviewFile; result: FileLink; error: never };
  /** Not with an API key. */
  "twodrive.native.file.download": { params: NativeDownloadFile; result: FileLink; error: never };
  /** Not with an API key. */
  "twodrive.native.file.preview": { params: NativePreviewFile; result: FileLink; error: never };
  /** Not with an API key. */
  "twodrive.native.upload.start": { params: NativeStartUpload; result: TransferLink; error: never };
  /** With whom a file or folder is shared, also through a folder above it. Only for those who can change it. */
  "twodrive.shares.list": { params: ListShares; result: SharesInfo; error: never };
  /** Which members can open a file or folder, and what they may do, also through the drive or a folder above it. Only for those who can change it. */
  "twodrive.shares.effective": { params: ListEffectiveAccess; result: EffectiveAccessInfo; error: never };
  /** Shares a file or folder with a member, or changes what they may do. For a folder, it counts for everything in it. Not for whole drives or mounted ones. */
  "twodrive.shares.set": { params: SetShare; result: ShareInfo; error: never };
  /** Stops sharing a file or folder with a member. What they get through a folder above it stays. */
  "twodrive.shares.remove": { params: RemoveShare; result: null; error: never };
  /** The public links to a file or folder, also those that have ended. The links themselves cannot be shown again. */
  "twodrive.public_links.list": { params: ListPublicLinks; result: PublicLinkInfo[]; error: never };
  /** Creates a link with which everybody can open a file or folder. It is shown only once. Not with an API key. */
  "twodrive.public_links.create": { params: CreatePublicLink; result: CreatedPublicLink; error: never };
  /** Ends a public link at once. It cannot be switched on again. */
  "twodrive.public_links.revoke": { params: RevokePublicLink; result: null; error: never };
  /** How many files and bytes each drive of the workspace has. For own drives, only the name of the member is shown. */
  "twodrive.usage": { params: Usage; result: UsagePage; error: never };
  /** The files and folders at the top of a mounted drive. For those in a folder, use `twodrive.nodes.list`. */
  "twodrive.mount.nodes": { params: ListMountNodes; result: Page; error: never };
  /** How far a move or copy of the user is, and whether it failed. */
  "twodrive.operation.get": { params: GetOperation; result: OperationInfo; error: never };
  /** Moves and copies of the user, the newest first. */
  "twodrive.operation.list": { params: ListOperations; result: Page2; error: never };
  /** Stops a move or copy that is not done yet. What was copied completely stays. */
  "twodrive.operation.cancel": { params: CancelOperation; result: OperationInfo; error: never };
  /** For apps: begins to send many files at once, so that their progress can be shown together. */
  "twodrive.batch.create": { params: CreateBatch; result: BatchInfo; error: never };
  /** The uploads of many files by the user, the newest first, with their progress. */
  "twodrive.batch.list": { params: ListBatches; result: Page3; error: never };
  /** How far an upload of many files by the user is, file by file. */
  "twodrive.batch.get": { params: GetBatch; result: BatchInfo; error: never };
  /** Starts to pack files and folders into a ZIP file. Ask `twodrive.archive.get` until it is ready, then get it with `twodrive.archive.download`. */
  "twodrive.archive.create": { params: CreateArchive; result: ArchiveInfo; error: never };
  /** How far a ZIP file of the user is. It is kept for a day. */
  "twodrive.archive.get": { params: GetArchive; result: ArchiveInfo; error: never };
  /** Stops packing a ZIP file. Does nothing if it is ready. */
  "twodrive.archive.cancel": { params: CancelArchive; result: ArchiveInfo; error: never };
  /** Gives a link to download a ZIP file that is ready. It works for 5 minutes. */
  "twodrive.archive.download": { params: DownloadArchive; result: FileLink; error: never };
  /** For other parts of the server: finds the stored file behind a file of a drive, if the user can open it. */
  "twodrive.resolve_drive_file": { params: ResolveDriveFile; result: DriveFile; error: never };
  /** The mounted drives: folders of the server shown as drives, with when they were last read and what went wrong. */
  "twodrive.mounts.list": { params: ListMounts; result: MountInfo[]; error: never };
  /** Shows a folder of the server as a drive for all members. Its files are read in the background first. Only for super admins, with a session. */
  "twodrive.mounts.create": { params: CreateMount; result: MountInfo; error: never };
  /** Changes the name of a mounted drive, whether its files can be changed, and how often it is read. Then it is read again. Only for super admins, with a session. */
  "twodrive.mounts.update": { params: UpdateMount; result: MountInfo; error: never };
  /** Reads a mounted drive again now, in the background. Only for super admins, with a session. */
  "twodrive.mounts.rescan": { params: RescanMount; result: OperationInfo; error: never };
  /** Removes a mounted drive and its public links from TwoDrive. The files on the server stay. Only for super admins, with a session. */
  "twodrive.mounts.remove": { params: RemoveMount; result: null; error: never };
}

/** For apps: gives up sending a file. */
export type AbortUpload = {
  upload_id: Id<"Upload">;
};

export type AccessRole = "view" | "edit" | "manage";

/** Gives a shared drive to another member, who then manages it. */
export type AdminRecoverDrive = {
  drive_id: Id<"Drive">;
  new_manager: Id<"User">;
  operation_key: string;
};

export type ArchiveInfo = {
  bytes_done: number;
  bytes_total: number;
  created_at: number;
  error: string | null;
  files_done: number;
  files_total: number;
  id: Id<"Archive">;
  name: string;
  state: ArchiveState;
};

export type ArchiveState = "queued" | "running" | "ready" | "failed" | "cancelled" | "expired";

export type BatchEntry = {
  bytes_done: number;
  bytes_total: number;
  error: string | null;
  relative_path: string;
  state: BatchEntryState;
};

export type BatchEntryState = "pending" | "uploading" | "finishing" | "ready" | "failed" | "cancelled";

export type BatchInfo = {
  bytes_done: number;
  bytes_total: number;
  cancelled: number;
  entries: BatchEntry[];
  failed: number;
  id: Id<"Batch">;
  pending: number;
  ready: number;
  state: OperationState;
};

export type Breadcrumb = {
  id: Id<"Node">;
  name: string;
};

/** Stops packing a ZIP file. Does nothing if it is ready. */
export type CancelArchive = {
  archive_id: Id<"Archive">;
};

/** Stops a move or copy that is not done yet. What was copied completely stays. */
export type CancelOperation = {
  operation_id: Id<"NodeOperation">;
};

/** Copies files and folders with everything in them into a folder. It goes on in the background: ask `twodrive.operation.get` how far it is. */
export type CopyNodes = {
  destination_drive_id: Id<"Drive">;
  /** A folder in that drive. Without one, the top of it. */
  destination_parent_id?: Id<"Node"> | null;
  /** 1 to 100. */
  ids: Id<"Node">[];
  /** Made by the caller, new for each request. The same request with the same key is done only once. */
  operation_key: string;
};

/** Starts to pack files and folders into a ZIP file. Ask `twodrive.archive.get` until it is ready, then get it with `twodrive.archive.download`. */
export type CreateArchive = {
  /** 1 to 100, with at most 10,000 files in all. */
  ids: Id<"Node">[];
  /** Of the ZIP file. */
  name: string;
  /** Made by the caller, new for each request. The same request with the same key is done only once. */
  operation_key: string;
};

/** For apps: begins to send many files at once, so that their progress can be shown together. */
export type CreateBatch = {
  destination_parent_id?: Id<"Node"> | null;
  drive_id: Id<"Drive">;
  expected_bytes: number;
  expected_files: number;
  expected_folders: number;
};

/** Creates a folder. The name must be free there. */
export type CreateFolder = {
  name: string;
  /** Made by the caller, new for each request. The same request with the same key is done only once. */
  operation_key: string;
  /** A folder, or `root_id` of a drive. */
  parent_id: Id<"Node">;
};

/** Shows a folder of the server as a drive for all members. Its files are read in the background first. */
export type CreateMount = {
  /** Optional relative folder beneath that approved root. No absolute path or `..`. */
  descendant?: string | null;
  /** `ro`: nobody can change the files. `rw`: all members can. */
  mode: MountMode;
  name: string;
  /** A configured root label, not an arbitrary host path. */
  root: string;
  /** How often to look for changes, 60 to 86400. */
  scan_seconds: number;
};

/** Creates a link with which everybody can open a file or folder. It is shown only once. */
export type CreatePublicLink = {
  /** In milliseconds since 1970, at most 90 days from now. Without one, it does not end. */
  expires_at?: number | null;
  node_id: Id<"Node">;
};

/** Creates a shared drive that all members of the workspace can change. The user manages it. */
export type CreateSharedDrive = {
  name: string;
  /** Made by the caller, new for each request. The same request with the same key is done only once. */
  operation_key: string;
};

export type CreatedPublicLink = {
  link: PublicLinkInfo;
  /** Raw bearer token. It is never stored and cannot be recovered. */
  token: string;
  url: string;
};

/** Deletes a shared drive with everything in it. Cannot be undone. Only for the one who manages it. */
export type DeleteDrive = {
  /** `DELETE ` and the name of the drive. */
  confirmation: string;
  /** Must be `true`. */
  delete_contents: boolean;
  drive_id: Id<"Drive">;
  /** Made by the caller, new for each request. The same request with the same key is done only once. */
  operation_key: string;
};

/** Deletes files and folders in the trash for good, with everything in them, and gives how many. Cannot be undone. */
export type DeleteNodes = {
  /** For mounted drives, which have no trash: deletes the files themselves. */
  mounted_permanent: boolean;
  /** 1 to 100. */
  node_ids: Id<"Node">[];
  /** Made by the caller, new for each request. The same request with the same key is done only once. */
  operation_key: string;
};

/** Gives a link to download a ZIP file that is ready. It works for 5 minutes. */
export type DownloadArchive = {
  archive_id: Id<"Archive">;
};

/** Gives a link to download a file. It works for 5 minutes, only for the user. */
export type DownloadFile = {
  node_id: Id<"Node">;
};

export type DriveFile = {
  drive_id: Id<"Drive">;
  file_id: Id<"File">;
  mime: string;
  name: string;
  node_id: Id<"Node">;
  size: number;
};

export type DriveInfo = {
  bytes: number;
  files: number;
  id: Id<"Drive">;
  kind: DriveKind;
  name: string;
  read_only: boolean;
  role: AccessRole;
  root_id: Id<"Node">;
  state: DriveState;
};

export type DriveKind = "personal" | "shared" | "mount";

export type DriveState = "active" | "indexing" | "unavailable" | "disabling" | "removed";

export type EffectiveAccessInfo = {
  entries: EffectiveShare[];
  node_id: Id<"Node">;
};

export type EffectiveShare = {
  node_id: Id<"Node">;
  role: AccessRole;
  /** `drive` means personal ownership/shared membership, `self` a grant on this node, and `ancestor` an inherited grant. This deliberately omits ancestor names. */
  source: string;
  user_id: Id<"User">;
};

/** Deletes everything in the trash of a drive for good, and gives how many. Cannot be undone. */
export type EmptyTrash = {
  drive_id: Id<"Drive">;
  /** Made by the caller, new for each request. The same request with the same key is done only once. */
  operation_key: string;
};

/** For apps: gives a folder with this name for an upload of many files, and creates it if needed. */
export type EnsureFolder = {
  batch_id: Id<"Batch">;
  drive_id: Id<"Drive">;
  name: string;
  operation_key: string;
  parent_id?: Id<"Node"> | null;
};

export type FileLink = {
  expires_at: number;
  mime: string;
  name: string;
  node_id: Id<"Node">;
  size: number;
  url: string;
};

/** For apps: makes a file visible after it was sent to the link of `twodrive.upload.start`. */
export type FinishUpload = {
  operation_key: string;
  upload_id: Id<"Upload">;
};

/** How far a ZIP file of the user is. It is kept for a day. */
export type GetArchive = {
  archive_id: Id<"Archive">;
};

/** How far an upload of many files by the user is, file by file. */
export type GetBatch = {
  batch_id: Id<"Batch">;
};

/** One file or folder with the folders above it, and how often it is shared. */
export type GetNode = {
  node_id: Id<"Node">;
};

/** How far a move or copy of the user is, and whether it failed. */
export type GetOperation = {
  operation_id: Id<"NodeOperation">;
};

export type ImagePreview = "small" | "large";

/** The uploads of many files by the user, the newest first, with their progress. */
export type ListBatches = {
  /** `next` of the page before. */
  cursor?: string | null;
  /** 50 if left out, at most 200. */
  limit?: number | null;
};

/** The drives the user can open, with their size and `root_id`, the folder at the top. */
export type ListDrives = {
  /** Without one, all. */
  kind?: (DriveKind | null);
};

/** Which members can open a file or folder, and what they may do, also through the drive or a folder above it. Only for those who can change it. */
export type ListEffectiveAccess = {
  node_id: Id<"Node">;
};

/** The files and folders at the top of a mounted drive. For those in a folder, use `twodrive.nodes.list`. */
export type ListMountNodes = {
  /** `next` of the page before. */
  cursor?: string | null;
  drive_id: Id<"Drive">;
  /** 50 if left out, at most 200. */
  limit?: number | null;
  /** Leave it out. */
  parent_id?: Id<"Node"> | null;
};

/** The mounted drives: folders of the server shown as drives, with when they were last read and what went wrong. */
export type ListMounts = Record<string, never>;

/** The files and folders in one folder, or at the top of a drive. */
export type ListNodes = {
  /** `next` of the page before. */
  cursor?: string | null;
  descending: boolean;
  /** From `twodrive.drives.list`: what is at the top of it. */
  drive_id?: Id<"Drive"> | null;
  /** 50 if left out, at most 200. */
  limit?: number | null;
  /** A folder. Give either this or `drive_id`, not both. */
  parent_id?: Id<"Node"> | null;
  /** By name if left out. */
  sort?: (NodeSort | null);
};

/** Moves and copies of the user, the newest first. */
export type ListOperations = {
  /** `next` of the page before. */
  cursor?: string | null;
  /** 50 if left out, at most 200. */
  limit?: number | null;
};

/** The public links to a file or folder, also those that have ended. The links themselves cannot be shown again. */
export type ListPublicLinks = {
  node_id: Id<"Node">;
};

/** Files and folders the user has opened, the last one first. */
export type ListRecent = {
  /** `next` of the page before. */
  cursor?: string | null;
  /** 50 if left out, at most 200. */
  limit?: number | null;
};

/** With whom a file or folder is shared, also through a folder above it. Only for those who can change it. */
export type ListShares = {
  node_id: Id<"Node">;
};

/** Files and folders with a star of the user, the newest star first. */
export type ListStarred = {
  /** `next` of the page before. */
  cursor?: string | null;
  /** 50 if left out, at most 200. */
  limit?: number | null;
};

/** What is in the trash and can be changed by the user, the newest first. */
export type ListTrash = {
  /** `next` of the page before. */
  cursor?: string | null;
  /** Without one, all drives. */
  drive_id?: Id<"Drive"> | null;
  /** 50 if left out, at most 200. */
  limit?: number | null;
};

export type MountInfo = {
  can_admin: boolean;
  descendant: string | null;
  drive: DriveInfo;
  error: string | null;
  id: Id<"Mount">;
  last_scan_at: number | null;
  mode: MountMode;
  /** Configured root label, visible only to the mount administrator. */
  root: string | null;
  scan_seconds: number;
};

export type MountMode = "ro" | "rw";

/** Moves files and folders into another folder or drive. Usually done at once; with a mounted drive it goes on in the background, see `twodrive.operation.get`. */
export type MoveNodes = {
  destination_drive_id: Id<"Drive">;
  /** A folder in that drive. Without one, the top of it. */
  destination_parent_id?: Id<"Node"> | null;
  /** 1 to 100. */
  ids: Id<"Node">[];
  /** Made by the caller, new for each request. The same request with the same key is done only once. */
  operation_key: string;
};

export type NativeDownloadFile = {
  node_id: Id<"Node">;
};

export type NativePreviewFile = {
  /** A smaller version of an image. Mounted files use their original bytes. */
  image?: (ImagePreview | null);
  node_id: Id<"Node">;
};

export type NativeStartUpload = {
  upload: StartUpload;
};

export type NodeDetail = {
  node: NodeInfo;
  path: Breadcrumb[];
  public_link_count: number;
  share_count: number;
};

export type NodeInfo = {
  created_at: number;
  drive_id: Id<"Drive">;
  drive_name: string | null;
  id: Id<"Node">;
  kind: NodeKind;
  mime: string;
  name: string;
  original_path: string | null;
  /** The drive root has no parent. Its name is the empty string; use the drive name for display. */
  parent_id: Id<"Node"> | null;
  /** Only the uploader receives pending nodes. Others see only ready nodes. */
  pending: boolean;
  role: AccessRole;
  shared: boolean;
  size: number;
  starred: boolean;
  state: NodeState;
  trashed_at: number | null;
  updated_at: number;
};

export type NodeKind = "root" | "folder" | "file";

export type NodeSort = "name" | "size" | "kind" | "updated";

export type NodeState = "pending" | "ready" | "failed";

export type OperationInfo = {
  bytes_done: number;
  bytes_total: number;
  done: number;
  error: string | null;
  id: Id<"NodeOperation">;
  kind: OperationKind;
  state: OperationState;
  total: number;
};

export type OperationKind = "copy" | "move" | "mount_scan" | "other";

export type OperationState = "queued" | "running" | "complete" | "failed" | "cancelled";

export type Page = {
  items: NodeInfo[];
  next: string | null;
};

export type Page2 = {
  items: OperationInfo[];
  next: string | null;
};

export type Page3 = {
  items: BatchInfo[];
  next: string | null;
};

/** Gives a link to look at a picture, video, sound, PDF or text in the browser. It works for 5 minutes, only for the user. */
export type PreviewFile = {
  /** A smaller version of a picture. */
  image?: (ImagePreview | null);
  node_id: Id<"Node">;
};

export type PublicLinkInfo = {
  created_at: number;
  created_by: Id<"User">;
  creator_name: string;
  expires_at: number | null;
  id: Id<"PublicLink">;
  node_id: Id<"Node">;
  revoked_at: number | null;
};

/** For apps: notes that the user has opened something, for the list of recent ones. */
export type RecordOpen = {
  node_id: Id<"Node">;
};

/** Gives a shared drive to another member, who then manages it. */
export type RecoverDrive = {
  drive_id: Id<"Drive">;
  new_manager: Id<"User">;
  operation_key: string;
};

/** Removes a mounted drive and its public links from TwoDrive. The files on the server stay. */
export type RemoveMount = {
  /** `REMOVE MOUNT` */
  confirmation: string;
  mount_id: Id<"Mount">;
};

/** Stops sharing a file or folder with a member. What they get through a folder above it stays. */
export type RemoveShare = {
  node_id: Id<"Node">;
  user_id: Id<"User">;
};

/** Renames a shared drive. Only for the one who manages it. */
export type RenameDrive = {
  drive_id: Id<"Drive">;
  name: string;
  /** Made by the caller, new for each request. The same request with the same key is done only once. */
  operation_key: string;
};

/** Renames a file or folder. The name must be free in its folder. */
export type RenameNode = {
  name: string;
  node_id: Id<"Node">;
  /** Made by the caller, new for each request. The same request with the same key is done only once. */
  operation_key: string;
};

/** Reads a mounted drive again now, in the background. */
export type RescanMount = {
  mount_id: Id<"Mount">;
};

/** For other parts of the server: finds the stored file behind a file of a drive, if the user can open it. */
export type ResolveDriveFile = {
  node_id: Id<"Node">;
};

/** Brings files and folders back from the trash. The ids come from `twodrive.trash.list`. */
export type RestoreNodes = {
  /** A folder in the same drive. Without one, where they were, or the top of the drive if that is gone. */
  destination_id?: Id<"Node"> | null;
  /** New names, by id, if the old ones are taken now. */
  names?: Record<string, string> | null;
  /** 1 to 100. */
  node_ids: Id<"Node">[];
  /** Made by the caller, new for each request. The same request with the same key is done only once. */
  operation_key: string;
};

/** Ends a public link at once. It cannot be switched on again. */
export type RevokePublicLink = {
  link_id: Id<"PublicLink">;
};

/** Finds files and folders by a part of their name, in all drives the user can open. Does not look inside of files. */
export type SearchNodes = {
  /** `next` of the page before. */
  cursor?: string | null;
  /** Only in this drive. Not for mounted ones. */
  drive_id?: Id<"Drive"> | null;
  kind?: (NodeKind | null);
  /** 50 if left out, at most 200. */
  limit?: number | null;
  query: string;
  /** When present, only this live folder's current subtree is searched. */
  subtree_id?: Id<"Node"> | null;
};

/** Shares a file or folder with a member, or changes what they may do. For a folder, it counts for everything in it. Not for whole drives or mounted ones. */
export type SetShare = {
  node_id: Id<"Node">;
  role: ShareRole;
  user_id: Id<"User">;
};

/** Gives a file or folder a star, or takes it away. Only the user sees it. */
export type SetStar = {
  node_id: Id<"Node">;
  starred: boolean;
};

export type ShareInfo = {
  created_at: number;
  inherited: boolean;
  node_id: Id<"Node">;
  role: ShareRole;
  source_node_id: Id<"Node"> | null;
  user_id: Id<"User">;
  /** The name is returned only to callers who may manage this share. */
  user_name: string;
};

export type ShareRole = "view" | "edit";

/** Files and folders that other members have shared with the user from their own drives. */
export type SharedWithMe = {
  /** `next` of the page before. */
  cursor?: string | null;
  /** 50 if left out, at most 200. */
  limit?: number | null;
};

export type SharesInfo = {
  can_manage: boolean;
  items: ShareInfo[];
};

/** The drives the user can open and what they may do there. Creates their own drive "My Files" if there is none yet. */
export type Start = Record<string, never>;

export type StartInfo = {
  can_admin_mounts: boolean;
  can_recover_drives: boolean;
  drives: DriveInfo[];
  max_file_bytes: number | null;
  max_page_size: number;
  mount_roots: string[];
  mounts_available: boolean;
  my_files: DriveInfo;
  upload_concurrency: number;
};

/** For apps: starts sending a new file or new content for one, and gives a link for it. The old content stays until `twodrive.upload.finish`. */
export type StartUpload = {
  batch_id?: Id<"Batch"> | null;
  /** Required and must equal `replace_node_id` when replacing content. */
  confirm_replace?: Id<"Node"> | null;
  mime: string;
  name: string;
  /** Made by the caller, new for each request. The same request with the same key is done only once. */
  operation_key: string;
  parent_id: Id<"Node">;
  replace_node_id?: Id<"Node"> | null;
  /** In bytes. Exactly this many have to be sent. */
  size: number;
};

export type TransferLink = {
  expires_at: number;
  headers: ([string, string])[];
  upload_id: Id<"Upload">;
  url: string;
};

/** Puts files and folders into the trash, with everything in them. `twodrive.nodes.restore` brings them back. Not for mounted drives, which have no trash. */
export type TrashNodes = {
  /** 1 to 100. */
  node_ids: Id<"Node">[];
  /** Made by the caller, new for each request. The same request with the same key is done only once. */
  operation_key: string;
};

/** Changes the name of a mounted drive, whether its files can be changed, and how often it is read. Then it is read again. */
export type UpdateMount = {
  mode: MountMode;
  mount_id: Id<"Mount">;
  name: string;
  /** 60 to 86400. */
  scan_seconds: number;
};

export type UploadState = "created" | "ready" | "cancelled" | "failed" | "expired";

/** How many files and bytes each drive of the workspace has. For own drives, only the name of the member is shown. */
export type Usage = Record<string, never>;

export type UsagePage = {
  items: UsageRow[];
  next: string | null;
  total_bytes: number;
  total_files: number;
};

export type UsageRow = {
  active_bytes: number;
  bytes: number;
  files: number;
  id: string;
  kind: DriveKind;
  manager_name: string | null;
  name: string;
  pending_bytes: number;
  state: (DriveState | null);
  trash_bytes: number;
};
