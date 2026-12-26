// Written by `twodb types`. Do not edit.
import type { Id } from "./client.ts";

/** Can be called from outside. */
export interface Methods {
  /** Lazily creates the caller's private My Files drive and returns only drives they may access. */
  "twodrive.start": { params: Start; result: StartInfo; error: never };
  "twodrive.drives.list": { params: ListDrives; result: DriveInfo[]; error: never };
  "twodrive.drives.create": { params: CreateSharedDrive; result: DriveInfo; error: never };
  "twodrive.drives.rename": { params: RenameDrive; result: DriveInfo; error: never };
  /** Not with an API key. */
  "twodrive.drives.delete": { params: DeleteDrive; result: null; error: never };
  /** Only for the owner of the workspace. */
  "twodrive.drives.recover": { params: RecoverDrive; result: DriveInfo; error: never };
  /** Only for super admins, with a session. */
  "twodrive.admin.drives.recover": { params: AdminRecoverDrive; result: DriveInfo; error: never };
  "twodrive.nodes.list": { params: ListNodes; result: Page; error: never };
  "twodrive.nodes.get": { params: GetNode; result: NodeDetail; error: never };
  "twodrive.nodes.search": { params: SearchNodes; result: Page; error: never };
  "twodrive.shared_with_me": { params: SharedWithMe; result: Page; error: never };
  "twodrive.nodes.recent": { params: ListRecent; result: Page; error: never };
  "twodrive.nodes.starred": { params: ListStarred; result: Page; error: never };
  "twodrive.nodes.star": { params: SetStar; result: null; error: never };
  "twodrive.nodes.open": { params: RecordOpen; result: null; error: never };
  "twodrive.folder.create": { params: CreateFolder; result: NodeInfo; error: never };
  "twodrive.folder.ensure": { params: EnsureFolder; result: NodeInfo; error: never };
  "twodrive.node.rename": { params: RenameNode; result: NodeInfo; error: never };
  "twodrive.nodes.move": { params: MoveNodes; result: OperationInfo; error: never };
  "twodrive.nodes.copy": { params: CopyNodes; result: OperationInfo; error: never };
  "twodrive.nodes.trash": { params: TrashNodes; result: null; error: never };
  "twodrive.nodes.restore": { params: RestoreNodes; result: null; error: never };
  "twodrive.trash.list": { params: ListTrash; result: Page; error: never };
  /** Permanently deletes selected trash roots and their complete trash subtrees. Not with an API key. */
  "twodrive.nodes.delete": { params: DeleteNodes; result: number; error: never };
  /** Not with an API key. */
  "twodrive.trash.empty": { params: EmptyTrash; result: number; error: never };
  /** Creates a new pending file. Replacement is explicit and leaves current content live until finish. */
  "twodrive.upload.start": { params: StartUpload; result: TransferLink; error: never };
  "twodrive.upload.finish": { params: FinishUpload; result: NodeInfo; error: never };
  "twodrive.upload.abort": { params: AbortUpload; result: UploadState; error: never };
  "twodrive.file.download": { params: DownloadFile; result: FileLink; error: never };
  "twodrive.file.preview": { params: PreviewFile; result: FileLink; error: never };
  "twodrive.shares.list": { params: ListShares; result: SharesInfo; error: never };
  "twodrive.shares.effective": { params: ListEffectiveAccess; result: EffectiveAccessInfo; error: never };
  /** Upserts a grant. Ancestor grants immediately affect the current subtree. */
  "twodrive.shares.set": { params: SetShare; result: ShareInfo; error: never };
  "twodrive.shares.remove": { params: RemoveShare; result: null; error: never };
  "twodrive.public_links.list": { params: ListPublicLinks; result: PublicLinkInfo[]; error: never };
  /** Not with an API key. */
  "twodrive.public_links.create": { params: CreatePublicLink; result: CreatedPublicLink; error: never };
  "twodrive.public_links.revoke": { params: RevokePublicLink; result: null; error: never };
  /** Workspace-visible aggregate counts. Personal names and private node metadata are never included. */
  "twodrive.usage": { params: Usage; result: UsagePage; error: never };
  /** Temporary explicit boundary until the framework's generic mount backend is available. */
  "twodrive.mount.nodes": { params: ListMountNodes; result: Page; error: never };
  "twodrive.operation.get": { params: GetOperation; result: OperationInfo; error: never };
  "twodrive.operation.list": { params: ListOperations; result: Page2; error: never };
  "twodrive.operation.cancel": { params: CancelOperation; result: OperationInfo; error: never };
  "twodrive.batch.create": { params: CreateBatch; result: BatchInfo; error: never };
  "twodrive.batch.list": { params: ListBatches; result: Page3; error: never };
  "twodrive.batch.get": { params: GetBatch; result: BatchInfo; error: never };
  "twodrive.archive.create": { params: CreateArchive; result: ArchiveInfo; error: never };
  "twodrive.archive.get": { params: GetArchive; result: ArchiveInfo; error: never };
  "twodrive.archive.cancel": { params: CancelArchive; result: ArchiveInfo; error: never };
  "twodrive.archive.download": { params: DownloadArchive; result: FileLink; error: never };
  "twodrive.resolve_drive_file": { params: ResolveDriveFile; result: DriveFile; error: never };
  "twodrive.mounts.list": { params: ListMounts; result: MountInfo[]; error: never };
  /** Only for super admins, with a session. */
  "twodrive.mounts.create": { params: CreateMount; result: MountInfo; error: never };
  /** Only for super admins, with a session. */
  "twodrive.mounts.update": { params: UpdateMount; result: MountInfo; error: never };
  /** Only for super admins, with a session. */
  "twodrive.mounts.rescan": { params: RescanMount; result: OperationInfo; error: never };
  /** Only for super admins, with a session. */
  "twodrive.mounts.remove": { params: RemoveMount; result: null; error: never };
}

export type AbortUpload = {
  upload_id: Id<"Upload">;
};

export type AccessRole = "view" | "edit" | "manage";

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

export type CancelArchive = {
  archive_id: Id<"Archive">;
};

export type CancelOperation = {
  operation_id: Id<"NodeOperation">;
};

export type CopyNodes = {
  destination_drive_id: Id<"Drive">;
  destination_parent_id?: Id<"Node"> | null;
  ids: Id<"Node">[];
  operation_key: string;
};

export type CreateArchive = {
  ids: Id<"Node">[];
  name: string;
  operation_key: string;
};

export type CreateBatch = {
  destination_parent_id?: Id<"Node"> | null;
  drive_id: Id<"Drive">;
  expected_bytes: number;
  expected_files: number;
  expected_folders: number;
};

export type CreateFolder = {
  name: string;
  operation_key: string;
  parent_id: Id<"Node">;
};

export type CreateMount = {
  /** Optional relative folder beneath that approved root. No absolute path or `..`. */
  descendant?: string | null;
  mode: MountMode;
  name: string;
  /** A configured root label, not an arbitrary host path. */
  root: string;
  scan_seconds: number;
};

export type CreatePublicLink = {
  expires_at?: number | null;
  node_id: Id<"Node">;
};

export type CreateSharedDrive = {
  name: string;
  operation_key: string;
};

export type CreatedPublicLink = {
  link: PublicLinkInfo;
  /** Raw bearer token. It is never stored and cannot be recovered. */
  token: string;
  url: string;
};

export type DeleteDrive = {
  confirmation: string;
  delete_contents: boolean;
  drive_id: Id<"Drive">;
  operation_key: string;
};

/** Permanently deletes selected trash roots and their complete trash subtrees. */
export type DeleteNodes = {
  mounted_permanent: boolean;
  node_ids: Id<"Node">[];
  operation_key: string;
};

export type DownloadArchive = {
  archive_id: Id<"Archive">;
};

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

export type EmptyTrash = {
  drive_id: Id<"Drive">;
  operation_key: string;
};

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

export type FinishUpload = {
  operation_key: string;
  upload_id: Id<"Upload">;
};

export type GetArchive = {
  archive_id: Id<"Archive">;
};

export type GetBatch = {
  batch_id: Id<"Batch">;
};

export type GetNode = {
  node_id: Id<"Node">;
};

export type GetOperation = {
  operation_id: Id<"NodeOperation">;
};

export type ImagePreview = "small" | "large";

export type ListBatches = {
  cursor?: string | null;
  limit?: number | null;
};

export type ListDrives = {
  kind?: (DriveKind | null);
};

export type ListEffectiveAccess = {
  node_id: Id<"Node">;
};

/** Temporary explicit boundary until the framework's generic mount backend is available. */
export type ListMountNodes = {
  cursor?: string | null;
  drive_id: Id<"Drive">;
  limit?: number | null;
  parent_id?: Id<"Node"> | null;
};

export type ListMounts = Record<string, never>;

export type ListNodes = {
  cursor?: string | null;
  descending: boolean;
  drive_id?: Id<"Drive"> | null;
  limit?: number | null;
  /** Exactly one of `parent_id` or `drive_id` is required; a drive lists its root's children. */
  parent_id?: Id<"Node"> | null;
  sort?: (NodeSort | null);
};

export type ListOperations = {
  cursor?: string | null;
  limit?: number | null;
};

export type ListPublicLinks = {
  node_id: Id<"Node">;
};

export type ListRecent = {
  cursor?: string | null;
  limit?: number | null;
};

export type ListShares = {
  node_id: Id<"Node">;
};

export type ListStarred = {
  cursor?: string | null;
  limit?: number | null;
};

export type ListTrash = {
  cursor?: string | null;
  drive_id?: Id<"Drive"> | null;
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

export type MoveNodes = {
  destination_drive_id: Id<"Drive">;
  destination_parent_id?: Id<"Node"> | null;
  ids: Id<"Node">[];
  operation_key: string;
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

export type PreviewFile = {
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

export type RecordOpen = {
  node_id: Id<"Node">;
};

export type RecoverDrive = {
  drive_id: Id<"Drive">;
  new_manager: Id<"User">;
  operation_key: string;
};

export type RemoveMount = {
  confirmation: string;
  mount_id: Id<"Mount">;
};

export type RemoveShare = {
  node_id: Id<"Node">;
  user_id: Id<"User">;
};

export type RenameDrive = {
  drive_id: Id<"Drive">;
  name: string;
  operation_key: string;
};

export type RenameNode = {
  name: string;
  node_id: Id<"Node">;
  operation_key: string;
};

export type RescanMount = {
  mount_id: Id<"Mount">;
};

export type ResolveDriveFile = {
  node_id: Id<"Node">;
};

export type RestoreNodes = {
  /** Optional live same-drive destination. Every selected trash root must belong to that drive. */
  destination_id?: Id<"Node"> | null;
  names?: Record<string, string> | null;
  node_ids: Id<"Node">[];
  operation_key: string;
};

export type RevokePublicLink = {
  link_id: Id<"PublicLink">;
};

export type SearchNodes = {
  cursor?: string | null;
  drive_id?: Id<"Drive"> | null;
  kind?: (NodeKind | null);
  limit?: number | null;
  query: string;
  /** When present, only this live folder's current subtree is searched. */
  subtree_id?: Id<"Node"> | null;
};

/** Upserts a grant. Ancestor grants immediately affect the current subtree. */
export type SetShare = {
  node_id: Id<"Node">;
  role: ShareRole;
  user_id: Id<"User">;
};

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

export type SharedWithMe = {
  cursor?: string | null;
  limit?: number | null;
};

export type SharesInfo = {
  can_manage: boolean;
  items: ShareInfo[];
};

/** Lazily creates the caller's private My Files drive and returns only drives they may access. */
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

/** Creates a new pending file. Replacement is explicit and leaves current content live until finish. */
export type StartUpload = {
  batch_id?: Id<"Batch"> | null;
  /** Required and must equal `replace_node_id` when replacing content. */
  confirm_replace?: Id<"Node"> | null;
  mime: string;
  name: string;
  operation_key: string;
  parent_id: Id<"Node">;
  replace_node_id?: Id<"Node"> | null;
  size: number;
};

export type TransferLink = {
  expires_at: number;
  headers: ([string, string])[];
  upload_id: Id<"Upload">;
  url: string;
};

export type TrashNodes = {
  node_ids: Id<"Node">[];
  operation_key: string;
};

export type UpdateMount = {
  mode: MountMode;
  mount_id: Id<"Mount">;
  name: string;
  scan_seconds: number;
};

export type UploadState = "created" | "ready" | "cancelled" | "failed" | "expired";

/** Workspace-visible aggregate counts. Personal names and private node metadata are never included. */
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
