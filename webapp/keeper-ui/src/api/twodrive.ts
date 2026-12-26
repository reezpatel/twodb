// Written by `twodb types`. Do not edit.
import type { Id } from "./client.ts";

/** Can be called from outside. */
export interface Methods {
  /** Lazily creates the caller's private My Files drive and returns only drives they may access. */
  "twodrive.start": { params: Start; result: StartInfo; error: never };
  "twodrive.drives.list": { params: ListDrives; result: DriveInfo[]; error: never };
  "twodrive.drives.create": { params: CreateSharedDrive; result: DriveInfo; error: never };
  "twodrive.drives.rename": { params: RenameDrive; result: DriveInfo; error: never };
  "twodrive.nodes.list": { params: ListNodes; result: Page; error: never };
  "twodrive.nodes.get": { params: GetNode; result: NodeDetail; error: never };
  "twodrive.nodes.search": { params: SearchNodes; result: Page; error: never };
  "twodrive.nodes.recent": { params: ListRecent; result: Page; error: never };
  "twodrive.nodes.starred": { params: ListStarred; result: Page; error: never };
  "twodrive.nodes.star": { params: SetStar; result: null; error: never };
  "twodrive.nodes.open": { params: RecordOpen; result: null; error: never };
  "twodrive.folder.create": { params: CreateFolder; result: NodeInfo; error: never };
  "twodrive.node.rename": { params: RenameNode; result: NodeInfo; error: never };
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
  "twodrive.shares.list": { params: ListShares; result: ShareInfo[]; error: never };
  "twodrive.shares.effective": { params: ListEffectiveAccess; result: EffectiveAccessInfo; error: never };
  /** Upserts a grant. Ancestor grants immediately affect the current subtree. */
  "twodrive.shares.set": { params: SetShare; result: ShareInfo; error: never };
  "twodrive.shares.remove": { params: RemoveShare; result: null; error: never };
  "twodrive.public_links.list": { params: ListPublicLinks; result: PublicLinkInfo[]; error: never };
  /** Not with an API key. */
  "twodrive.public_links.create": { params: CreatePublicLink; result: CreatedPublicLink; error: never };
  "twodrive.public_links.revoke": { params: RevokePublicLink; result: null; error: never };
  /** Workspace-visible aggregate counts. Personal names and private node metadata are never included. */
  "twodrive.usage": { params: Usage; result: StorageUsage; error: never };
  /** Temporary explicit boundary until the framework's generic mount backend is available. */
  "twodrive.mount.nodes": { params: ListMountNodes; result: Page; error: never };
}

export type AbortUpload = {
  upload_id: Id<"Upload">;
};

export type AccessRole = "view" | "edit" | "manage";

export type Breadcrumb = {
  id: Id<"Node">;
  name: string;
};

export type CreateFolder = {
  name: string;
  operation_key: string;
  parent_id: Id<"Node">;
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
};

/** Permanently deletes selected trash roots and their complete trash subtrees. */
export type DeleteNodes = {
  node_ids: Id<"Node">[];
  operation_key: string;
};

export type DownloadFile = {
  node_id: Id<"Node">;
};

export type DriveInfo = {
  bytes: number;
  files: number;
  id: Id<"Drive">;
  kind: DriveKind;
  name: string;
  role: AccessRole;
  root_id: Id<"Node">;
  state: DriveState;
};

export type DriveKind = "personal" | "shared" | "mount";

export type DriveState = "active" | "indexing" | "unavailable" | "disabling" | "removed";

export type DriveUsage = {
  bytes: number;
  drive_id: Id<"Drive">;
  files: number;
  kind: DriveKind;
  /** Shared/mount names are workspace-visible. Personal drive names are omitted. */
  name: string | null;
};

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

export type GetNode = {
  node_id: Id<"Node">;
};

export type ImagePreview = "small" | "large";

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

export type ListNodes = {
  cursor?: string | null;
  descending: boolean;
  drive_id?: Id<"Drive"> | null;
  limit?: number | null;
  /** Exactly one of `parent_id` or `drive_id` is required; a drive lists its root's children. */
  parent_id?: Id<"Node"> | null;
  sort?: (NodeSort | null);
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
  drive_id: Id<"Drive">;
  limit?: number | null;
};

export type MemberUsage = {
  display_name: string;
  personal_bytes: number;
  personal_files: number;
  user_id: Id<"User">;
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
  id: Id<"Node">;
  kind: NodeKind;
  mime: string;
  name: string;
  /** The drive root has no parent. Its name is the empty string; use the drive name for display. */
  parent_id: Id<"Node"> | null;
  /** Only the uploader receives pending nodes. Others see only ready nodes. */
  pending: boolean;
  role: AccessRole;
  size: number;
  starred: boolean;
  state: string;
  trashed_at: number | null;
  updated_at: number;
};

export type NodeKind = "root" | "folder" | "file";

export type NodeSort = "name" | "size" | "kind" | "updated";

export type Page = {
  items: NodeInfo[];
  next: string | null;
};

export type PreviewFile = {
  image?: (ImagePreview | null);
  node_id: Id<"Node">;
};

export type PublicLinkInfo = {
  created_at: number;
  expires_at: number | null;
  id: Id<"PublicLink">;
  node_id: Id<"Node">;
  revoked_at: number | null;
};

export type RecordOpen = {
  node_id: Id<"Node">;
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

export type RestoreNodes = {
  /** Optional live same-drive destination. Every selected trash root must belong to that drive. */
  destination_id?: Id<"Node"> | null;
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
  node_id: Id<"Node">;
  role: ShareRole;
  user_id: Id<"User">;
  /** The name is returned only to callers who may manage this share. */
  user_name: string;
};

export type ShareRole = "view" | "edit";

/** Lazily creates the caller's private My Files drive and returns only drives they may access. */
export type Start = Record<string, never>;

export type StartInfo = {
  drives: DriveInfo[];
  max_page_size: number;
  mounts_available: boolean;
  my_files: DriveInfo;
};

/** Creates a new pending file. Replacement is explicit and leaves current content live until finish. */
export type StartUpload = {
  /** Required and must equal `replace_node_id` when replacing content. */
  confirm_replace?: Id<"Node"> | null;
  mime: string;
  name: string;
  operation_key: string;
  parent_id: Id<"Node">;
  replace_node_id?: Id<"Node"> | null;
  size: number;
};

export type StorageUsage = {
  drives: DriveUsage[];
  members: MemberUsage[];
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

export type UploadState = "created" | "ready" | "cancelled" | "failed" | "expired";

/** Workspace-visible aggregate counts. Personal names and private node metadata are never included. */
export type Usage = Record<string, never>;
