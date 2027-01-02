import type { Host as AppHost, Shared } from "@twodb/app-kit/lib";
import type {
  AssetLink, BoardMemberRow, BoardRow, BoardSectionRow, BoardSummary, BoardTagRow,
  BookmarkFolderRow, BookmarkPage, BookmarkRow, BookmarkTagLinkRow, BookmarkTagRow,
  BrowserIssueRow as ApiBrowserIssueRow, BrowserProfileRow as ApiBrowserProfileRow,
  BrowserRootRow, BrowserSyncReply, FetchView, ImportStatus as ApiImportStatus,
  KeeperData as ApiSnapshot, LinkTarget, MetadataPreview, Methods as ApiKeeperMethods,
  Overview, PinAttachmentRow, PinRow as ApiPinRow, PinTagRow, PreferenceRow, RootChoice, SearchPage,
} from "./api/keeper.ts";

/** Public wire types come from `twodb types`; only the explicit view models below extend them. */
export type {
  AssetLink, BoardMemberRow, BoardRow, BoardSectionRow, BoardSummary, BoardTagRow,
  BookmarkFolderRow, BookmarkPage, BookmarkRow, BookmarkTagLinkRow, BookmarkTagRow,
  BrowserRootRow, BrowserSyncReply, FetchView, LinkTarget, MetadataPreview, Overview,
  PinTagRow, PinAttachmentRow, PreferenceRow, RootChoice, SearchPage,
};
export type KeeperMethods = ApiKeeperMethods;
export type Methods = Shared & KeeperMethods;
export type BoardId = BoardRow["id"];
export type SectionId = BoardSectionRow["id"];
export type PinId = ApiPinRow["id"];
export type BookmarkId = BookmarkRow["id"];
export type FolderId = BookmarkFolderRow["id"];
export type TagId = BookmarkTagRow["id"];
export type ProfileId = ApiBrowserProfileRow["id"];
export type IssueId = ApiBrowserIssueRow["id"];
export type ImportId = ApiImportStatus["id"];
export type UserId = BoardRow["owner_id"];
export type LinkProjection = Pick<BookmarkRow, "resolved_title" | "resolved_description" | "site_name" | "fetch_state" | "fetched_at" | "has_favicon" | "has_image" | "health_state" | "health_at" | "final_url">;
export type Source = "manual" | "chrome" | "import";
export type BookmarkSort = "created" | "title" | "place" | "url";
export type KeeperEditOperation = import("./api/keeper.ts").EditOperation;

/** Validated states narrow the wire strings; extra recovery metadata is optional. */
export interface PinRow extends ApiPinRow {
  kind: "link" | "note";
  previous_section_id?: SectionId | null;
}
export interface BoardDetails extends BoardSummary {
  items: PinRow[];
  tags: BoardTagRow[];
  pin_tags: PinTagRow[];
  attachments: PinAttachmentRow[];
}
export type KeeperDataSnapshot = Omit<ApiSnapshot, "boards"> & {
  boards: { summary: BoardSummary; items: PinRow[]; tags: BoardTagRow[]; pin_tags: PinTagRow[]; attachments: PinAttachmentRow[] }[];
};
export interface BrowserProfileRow extends ApiBrowserProfileRow {
  revision?: number;
  generation?: string;
  tracked_nodes?: number;
  pending_changes?: number;
  last_error?: string;
}
export interface ConflictVersion { title: string; url: string; folder: string; note: string; updated_at: number | null }
export interface BrowserIssueRow extends ApiBrowserIssueRow {
  keeper_version?: ConflictVersion | null;
  chrome_version?: ConflictVersion | null;
}
export interface ImportStatus extends ApiImportStatus {
  state: "queued" | "running" | "complete" | "failed" | "cancelled";
}
export interface BookmarkQuery {
  text: string;
  folder: FolderId | null;
  recursive: boolean;
  tags: TagId[];
  source: Source | "all";
  archived: boolean;
  sort: BookmarkSort;
  after: string | null;
  count: number;
}
export interface BoardValues { name?: string; description?: string; icon?: string; color?: string; place?: string; archived?: boolean }
export interface PinValues { kind: "link" | "note"; url: string; title: string; note: string; section: SectionId | null; tags: string[] }
export interface PinPatch { url?: string; title?: string; note?: string; section_id?: SectionId | null; tags?: string[] }
export interface BookmarkValues { folder: FolderId | null; url: string; title: string; note: string; tags: string[] }
export interface BookmarkPatch { folder_id?: FolderId | null; url?: string; title?: string; note?: string; tags?: string[] }
export interface OrderedPlace { before?: PinId | BookmarkId; after?: PinId | BookmarkId }
export interface FolderNode { folder: BookmarkFolderRow; children: FolderNode[]; bookmarks: number }
export interface RecoveryItem {
  key: string;
  kind: "bookmark" | "folder" | "board";
  title: string;
  detail: string;
  original_location: string;
  location_valid: boolean;
  deletion_origin: "normal" | "chrome";
  archived_at: number | null;
  bookmark?: BookmarkRow;
  folder?: BookmarkFolderRow;
  board?: BoardSummary;
}

export type Area = "boards" | "board" | "bookmarks" | "folders" | "deleted" | "profiles" | "preferences" | "transfers";
export const AREAS: Area[] = ["boards", "board", "bookmarks", "folders", "deleted", "profiles", "preferences", "transfers"];
export type Host = AppHost<Methods, Area>;

/** Names coordinated with the synced tables; no SQL crosses this boundary. */
export const TABLES = {
  board: "board", boardMember: "board_member", boardSection: "board_section",
  boardTag: "board_tag", pin: "pin", pinTag: "pin_tag", folder: "bookmark_folder",
  bookmark: "bookmark", bookmarkTag: "bookmark_tag", bookmarkTagLink: "bookmark_tag_link",
  profile: "browser_profile", root: "browser_root", browserNode: "browser_node",
  issue: "browser_issue", preference: "preference",
} as const;

/** Online application port. Rejected writes are never reported as successful. */
export interface KeeperData {
  start(): Promise<Overview>;
  /** Search-ready snapshot used by the global header search. */
  globalSearch(): Promise<KeeperDataSnapshot>;
  boards(archived?: boolean): Promise<BoardSummary[]>;
  board(id: BoardId): Promise<BoardDetails | null>;
  library(): Promise<{ folders: BookmarkFolderRow[]; bookmarks: BookmarkRow[]; tags: BookmarkTagRow[]; links: BookmarkTagLinkRow[] }>;
  bookmark(id: BookmarkId): Promise<{ bookmark: BookmarkRow; tags: BookmarkTagRow[] } | null>;
  deleted(): Promise<RecoveryItem[]>;
  profiles(): Promise<{ profiles: BrowserProfileRow[]; roots: BrowserRootRow[]; issues: BrowserIssueRow[] }>;
  workspaceMembers(): Promise<{ user: UserId; name: string; email?: string }[]>;
  createBoard(id: BoardId, name: string, members: UserId[], description?: string, icon?: string): Promise<BoardSummary>;
  saveBoard(id: BoardId, values: BoardValues): Promise<void>;
  createSection(board: BoardId, id: SectionId, name: string): Promise<void>;
  createPin(board: BoardId, id: PinId, values: PinValues): Promise<PinRow>;
  savePin(board: BoardId, id: PinId, values: PinPatch): Promise<void>;
  movePin(board: BoardId, id: PinId, destination: BoardId, destinationId: PinId, section: SectionId | null, move: boolean): Promise<PinRow>;
  addPinAttachment(board: BoardId, pin: PinId, id: PinAttachmentRow["id"], file: Blob, name: string, kind: string, progress?: (part: number) => void): Promise<PinAttachmentRow>;
  removePinAttachment(board: BoardId, pin: PinId, id: PinAttachmentRow["id"]): Promise<void>;
  /** Resolves once the host has accepted the temporary file for opening. */
  openPinAttachment(attachment: PinAttachmentRow): Promise<void>;
  /** Temporary signed storage URL for an authenticated image preview. */
  pinAttachmentUrl(attachment: PinAttachmentRow): Promise<string>;
  changeMembers(board: BoardId, add: UserId[], remove: UserId[]): Promise<BoardMemberRow[]>;
  transferBoard(board: BoardId, expectedOwner: UserId, to: UserId, removeOldOwner: boolean): Promise<BoardSummary>;
  setBoardPrivate(board: BoardId, members: UserId[]): Promise<BoardSummary>;
  createFolder(id: FolderId, name: string, parent: FolderId | null): Promise<void>;
  moveFolder(id: FolderId, parent: FolderId | null): Promise<void>;
  archiveFolder(id: FolderId, archived: boolean): Promise<void>;
  createBookmark(id: BookmarkId, values: BookmarkValues): Promise<BookmarkRow>;
  saveBookmark(id: BookmarkId, values: BookmarkPatch): Promise<void>;
  orderBookmarks(moves: { id: BookmarkId; folder: FolderId | null; place: OrderedPlace }[]): Promise<void>;
  archiveBookmark(id: BookmarkId, archived: boolean): Promise<void>;
  restore(item: RecoveryItem, folder?: FolderId | null): Promise<void>;
  preview(url: string): Promise<MetadataPreview>;
  refresh(target: LinkTarget): Promise<FetchView>;
  asset(target: LinkTarget, kind: "favicon" | "og_image"): Promise<AssetLink>;
  savePreference(preference: PreferenceRow): Promise<void>;
  saveRoots(profile: ProfileId, roots: RootChoice[]): Promise<BrowserSyncReply>;
  revokeProfile(profile: ProfileId): Promise<void>;
  resolveIssue(id: IssueId, choice: "keep_keeper" | "keep_chrome" | "keep_both" | "retry" | "dismiss"): Promise<BrowserSyncReply>;
  importFile(input: { id: ImportId; format: "html" | "json_v1"; name: string; content: string; folder: FolderId | null; duplicates: "preserve" | "skip_exact_duplicates" }): Promise<ImportStatus>;
  importStatus(id: ImportId): Promise<ImportStatus>;
  exportLibrary(input: { id: ImportId; format: "html" | "json_v1"; folder: FolderId | null; include_archived: boolean }): Promise<ImportStatus>;
  exportStatus(id: ImportId): Promise<ImportStatus>;
  downloadExport(id: ImportId): Promise<AssetLink>;
}

/** Used only by explicitly labelled demo fixtures. */
export const emptyProjection = {
  resolved_title: "", resolved_description: "", site_name: "", fetch_state: "pending" as const,
  fetched_at: null, has_favicon: false, has_image: false, health_state: "unchecked" as const,
  health_at: null, final_url: "",
};
