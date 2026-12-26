// Written by `twodb types`. Do not edit.
import type { Id } from "./client.ts";

/** Can be called from outside. */
export interface Methods {
  "keeper.start": { params: Start; result: Overview; error: never };
  "keeper.board.create": { params: CreateBoard; result: BoardSummary; error: never };
  "keeper.board.save": { params: SaveBoard; result: null; error: never };
  "keeper.board.members": { params: ChangeBoardMembers; result: BoardMemberRow[]; error: never };
  /** Not with an API key. */
  "keeper.board.transfer": { params: TransferBoard; result: BoardSummary; error: never };
  /** Not with an API key. */
  "keeper.board.set_private": { params: SetBoardPrivate; result: BoardSummary; error: never };
  "keeper.pin.to_board": { params: MovePin; result: PinRow; error: never };
  "keeper.pin.add": { params: AddPin; result: PinRow; error: never };
  "keeper.bookmark.add": { params: AddBookmark; result: BookmarkRow; error: never };
  "keeper.preference.save": { params: SavePreference; result: null; error: never };
  "keeper.bookmarks": { params: ListBookmarks; result: BookmarkPage; error: never };
  "keeper.search": { params: Search; result: SearchPage; error: never };
  "keeper.link.preview": { params: PreviewLink; result: MetadataPreview; error: never };
  "keeper.link.refresh": { params: RefreshLink; result: FetchView; error: never };
  "keeper.asset.url": { params: AssetUrl; result: AssetLink; error: never };
  /** Not with an API key. */
  "keeper.import": { params: Import; result: ImportStatus; error: never };
  "keeper.import.status": { params: GetImport; result: ImportStatus; error: never };
  "keeper.export": { params: Export; result: ImportStatus; error: never };
  "keeper.export.download": { params: DownloadExport; result: AssetLink; error: never };
  "keeper.profile.register": { params: RegisterProfile; result: BrowserProfileRow; error: never };
  "keeper.profile.roots": { params: SaveRoots; result: BrowserSyncReply; error: never };
  "keeper.profile.revoke": { params: RevokeProfile; result: null; error: never };
  "keeper.browser.sync": { params: BrowserSync; result: BrowserSyncReply; error: never };
  "keeper.browser.issue.resolve": { params: ResolveBrowserIssue; result: BrowserSyncReply; error: never };
  /** Authoritative, access-filtered snapshot for the online web app. Offline clients use synced tables. */
  "keeper.data": { params: Data; result: KeeperData; error: never };
  /** Checked web mutations. Offline clients use the equivalent local row transactions. */
  "keeper.edit": { params: Edit; result: null; error: never };
}

/** Available offline. */
export interface Tables {
  "keeper.board": BoardRow;
  "keeper.board_member": BoardMemberRow;
  "keeper.board_section": BoardSectionRow;
  "keeper.board_tag": BoardTagRow;
  "keeper.pin": PinRow;
  "keeper.pin_tag": PinTagRow;
  "keeper.bookmark_folder": BookmarkFolderRow;
  "keeper.bookmark": BookmarkRow;
  "keeper.bookmark_tag": BookmarkTagRow;
  "keeper.bookmark_tag_link": BookmarkTagLinkRow;
  "keeper.browser_profile": BrowserProfileRow;
  "keeper.browser_root": BrowserRootRow;
  "keeper.browser_node": BrowserNodeRow;
  "keeper.browser_issue": BrowserIssueRow;
  "keeper.preference": PreferenceRow;
}

export type AddBookmark = {
  folder?: Id<"BookmarkFolderRow"> | null;
  id: Id<"BookmarkRow">;
  note: string;
  tags: string[];
  title: string;
  url: string;
};

export type AddPin = {
  board: Id<"BoardRow">;
  id: Id<"PinRow">;
  note: string;
  section?: Id<"BoardSectionRow"> | null;
  tags: string[];
  title: string;
  url: string;
};

export type AssetLink = {
  content_hash: string;
  expires_at: number;
  url: string;
};

export type AssetUrl = {
  kind: string;
  target: LinkTarget;
};

export type BoardDetails = {
  items: PinRow[];
  pin_tags: PinTagRow[];
  summary: BoardSummary;
  tags: BoardTagRow[];
};

export type BoardMemberRow = {
  added_at: number;
  added_by: Id<"User">;
  board_id: Id<"BoardRow">;
  user_id: Id<"User">;
};

export type BoardRow = {
  archived: boolean;
  color: string;
  created_at: number;
  created_by: Id<"User">;
  description: string;
  icon: string;
  id: Id<"BoardRow">;
  /** private, shared. Membership, not this field, grants access. */
  kind: string;
  name: string;
  owner_id: Id<"User">;
  place: string;
};

export type BoardSectionRow = {
  archived: boolean;
  board_id: Id<"BoardRow">;
  id: Id<"BoardSectionRow">;
  name: string;
  place: string;
};

export type BoardSummary = {
  board: BoardRow;
  members: BoardMemberRow[];
  pins: number;
  sections: BoardSectionRow[];
};

export type BoardTagRow = {
  board_id: Id<"BoardRow">;
  color: string;
  id: Id<"BoardTagRow">;
  name: string;
};

export type BoardValues = {
  archived: boolean;
  color: string;
  description?: string;
  icon: string;
  name: string;
  place: string;
};

export type BookmarkFolderRow = {
  archived: boolean;
  created_at: number;
  /** normal, chrome. */
  deletion_origin: string;
  id: Id<"BookmarkFolderRow">;
  name: string;
  owner_id: Id<"User">;
  parent_id: Id<"BookmarkFolderRow"> | null;
  place: string;
  previous_parent_id: Id<"BookmarkFolderRow"> | null;
  /** manual, chrome, import. */
  source: string;
};

export type BookmarkFolderRowInput = {
  archived: boolean;
  created_at: number;
  /** normal, chrome. */
  deletion_origin: string;
  id: Id<"BookmarkFolderRow">;
  name: string;
  owner_id: Id<"User">;
  parent_id?: Id<"BookmarkFolderRow"> | null;
  place: string;
  previous_parent_id?: Id<"BookmarkFolderRow"> | null;
  /** manual, chrome, import. */
  source: string;
};

export type BookmarkPage = {
  bookmarks: BookmarkRow[];
  next: string | null;
};

export type BookmarkRow = {
  added_at: number;
  archived: boolean;
  created_at: number;
  /** normal, chrome. */
  deletion_origin: string;
  fetch_state: string;
  fetched_at: number | null;
  final_url: string;
  folder_id: Id<"BookmarkFolderRow"> | null;
  has_favicon: boolean;
  has_image: boolean;
  health_at: number | null;
  health_state: string;
  id: Id<"BookmarkRow">;
  note: string;
  owner_id: Id<"User">;
  place: string;
  previous_folder_id: Id<"BookmarkFolderRow"> | null;
  resolved_description: string;
  resolved_title: string;
  site_name: string;
  /** manual, chrome, import. */
  source: string;
  title: string;
  url: string;
};

export type BookmarkRowInput = {
  added_at: number;
  archived: boolean;
  created_at: number;
  /** normal, chrome. */
  deletion_origin: string;
  fetch_state: string;
  fetched_at?: number | null;
  final_url: string;
  folder_id?: Id<"BookmarkFolderRow"> | null;
  has_favicon: boolean;
  has_image: boolean;
  health_at?: number | null;
  health_state: string;
  id: Id<"BookmarkRow">;
  note: string;
  owner_id: Id<"User">;
  place: string;
  previous_folder_id?: Id<"BookmarkFolderRow"> | null;
  resolved_description: string;
  resolved_title: string;
  site_name: string;
  /** manual, chrome, import. */
  source: string;
  title: string;
  url: string;
};

export type BookmarkTagLinkRow = {
  bookmark_id: Id<"BookmarkRow">;
  owner_id: Id<"User">;
  tag_id: Id<"BookmarkTagRow">;
};

export type BookmarkTagRow = {
  color: string;
  id: Id<"BookmarkTagRow">;
  name: string;
  owner_id: Id<"User">;
};

export type BrowserIssueRow = {
  chrome_id: string | null;
  code: string;
  created_at: number;
  details: string;
  id: Id<"BrowserIssueRow">;
  /** conflict, mapping_missing, apply_failed, permission, needs_reconcile. */
  kind: string;
  operation_id: string | null;
  owner_id: Id<"User">;
  profile_id: Id<"BrowserProfileRow">;
  resolved_at: number | null;
  row_id: string | null;
  /** open, resolved, dismissed. */
  state: string;
};

export type BrowserLocalChange = {
  base_hash?: string | null;
  chrome_id?: string | null;
  /** One bounded part of a selected-root full snapshot. */
  chunk?: (BrowserSnapshotChunk | null);
  descendants?: string[];
  node?: (BrowserNodeValueInput | null);
  operation: string;
  operation_id: string;
  parent_chrome_id?: string | null;
  position?: number | null;
  /** Present on the root removal; the complete subtree is validated before deletion. */
  removal_manifest?: (BrowserRemovalManifest | null);
};

export type BrowserNodeRow = {
  chrome_id: string;
  content_hash: string;
  /** folder, bookmark. */
  kind: string;
  owner_id: Id<"User">;
  parent_chrome_id: string | null;
  position: number;
  present: boolean;
  profile_id: Id<"BrowserProfileRow">;
  row_id: string;
  tombstoned_at: number | null;
};

export type BrowserNodeValue = {
  added_at: number | null;
  chrome_id: string;
  kind: string;
  parent_chrome_id: string | null;
  position: number;
  present: boolean;
  title: string;
  url: string | null;
};

export type BrowserNodeValueInput = {
  added_at?: number | null;
  chrome_id: string;
  kind: string;
  parent_chrome_id?: string | null;
  position: number;
  present: boolean;
  title: string;
  url?: string | null;
};

export type BrowserOperationResult = {
  chrome_id: string | null;
  code: string | null;
  keeper_row_id: string | null;
  operation_id: string;
  server_hash: string | null;
  state: string;
};

export type BrowserProfileRow = {
  /** Public key id, never a credential or token. */
  credential_id: string;
  id: Id<"BrowserProfileRow">;
  installation_id: string;
  last_seen_at: number | null;
  name: string;
  owner_id: Id<"User">;
  paired_at: number;
  revoked_at: number | null;
};

export type BrowserRemoteChange = {
  chrome_id: string | null;
  keeper_row_id: string | null;
  node: (BrowserNodeValue | null);
  operation: string;
  operation_id: string;
  parent_chrome_id: string | null;
  position: number | null;
  revision: number;
};

export type BrowserRemovalManifest = {
  complete: boolean;
  descendants: BrowserNodeValueInput[];
  root_chrome_id: string;
  snapshot_hash: string;
};

export type BrowserRootRow = {
  enabled: boolean;
  folder_id: Id<"BookmarkFolderRow">;
  owner_id: Id<"User">;
  profile_id: Id<"BrowserProfileRow">;
  root_chrome_id: string;
  root_path: string;
};

export type BrowserSnapshotChunk = {
  count: number;
  final: boolean;
  index: number;
  nodes: BrowserNodeValueInput[];
  request_hash: string;
  root_chrome_id: string;
  total: number;
};

export type BrowserSync = {
  activation?: boolean;
  after_revision: number;
  batch_id: string;
  changes: BrowserLocalChange[];
  count: number;
  generation?: string | null;
  profile: Id<"BrowserProfileRow">;
  request_hash?: string | null;
};

export type BrowserSyncReply = {
  accepted: BrowserOperationResult[];
  changes: BrowserRemoteChange[];
  generation: string;
  head_revision: number;
  issues: BrowserIssueRow[];
  next_revision: number | null;
  profile: Id<"BrowserProfileRow">;
  reconcile_required: boolean;
};

export type ChangeBoardMembers = {
  add: Id<"User">[];
  board: Id<"BoardRow">;
  remove: Id<"User">[];
};

export type CreateBoard = {
  description?: string;
  id: Id<"BoardRow">;
  kind: string;
  members: Id<"User">[];
  name: string;
};

/** Authoritative, access-filtered snapshot for the online web app. Offline clients use synced tables. */
export type Data = Record<string, never>;

export type DownloadExport = {
  id: Id<"Import">;
};

/** Checked web mutations. Offline clients use the equivalent local row transactions. */
export type Edit = {
  operation: EditOperation;
};

export type EditOperation = ({
  SaveSection: {
    row: BoardSectionRow;
  };
} | {
  SavePin: {
    pin: PinRowInput;
    tags: string[];
  };
} | {
  OrderPin: {
    board: Id<"BoardRow">;
    pin: Id<"PinRow">;
    place: string;
    section?: Id<"BoardSectionRow"> | null;
  };
} | {
  ArchivePin: {
    archived: boolean;
    board: Id<"BoardRow">;
    pin: Id<"PinRow">;
  };
} | {
  SaveFolder: {
    row: BookmarkFolderRowInput;
  };
} | {
  ArchiveFolder: {
    archived: boolean;
    id: Id<"BookmarkFolderRow">;
    restore_parent?: Id<"BookmarkFolderRow"> | null;
  };
} | {
  SaveBookmark: {
    bookmark: BookmarkRowInput;
    tags: string[];
  };
} | {
  OrderBookmark: {
    folder?: Id<"BookmarkFolderRow"> | null;
    id: Id<"BookmarkRow">;
    place: string;
  };
} | {
  ArchiveBookmark: {
    archived: boolean;
    id: Id<"BookmarkRow">;
    restore_folder?: Id<"BookmarkFolderRow"> | null;
  };
});

export type Export = {
  folder?: Id<"BookmarkFolderRow"> | null;
  format: string;
  id: Id<"Import">;
  include_archived: boolean;
};

export type FetchView = {
  fetched_at: number | null;
  final_url: string;
  health_state: string;
  state: string;
  target: LinkTarget;
};

export type GetImport = {
  id: Id<"Import">;
};

export type Import = {
  content: string;
  duplicates: string;
  folder?: Id<"BookmarkFolderRow"> | null;
  format: string;
  id: Id<"Import">;
  name: string;
};

export type ImportError = {
  code: string;
  message: string;
  row: number;
};

export type ImportStatus = {
  completed: number;
  failed: number;
  id: Id<"Import">;
  state: string;
  summary: ImportSummary;
  total: number;
};

export type ImportSummary = {
  created: number;
  errors: ImportError[];
  failed: number;
  skipped: number;
};

export type KeeperData = {
  boards: BoardDetails[];
  bookmarks: BookmarkRow[];
  folders: BookmarkFolderRow[];
  issues: BrowserIssueRow[];
  links: BookmarkTagLinkRow[];
  nodes: BrowserNodeRow[];
  preference: (PreferenceRow | null);
  profiles: BrowserProfileRow[];
  roots: BrowserRootRow[];
  tags: BookmarkTagRow[];
};

export type LinkTarget = ({
  Bookmark: {
    id: Id<"BookmarkRow">;
  };
} | {
  Pin: {
    board: Id<"BoardRow">;
    id: Id<"PinRow">;
  };
});

export type ListBookmarks = {
  after?: string | null;
  archived: boolean;
  count: number;
  folder?: Id<"BookmarkFolderRow"> | null;
  recursive: boolean;
  sort: string;
  tags: Id<"BookmarkTagRow">[];
};

export type MetadataPreview = {
  description: string;
  final_url: string;
  site_name: string;
  state: string;
  suggested_title: string;
  title: string;
};

export type MovePin = {
  destination_board: Id<"BoardRow">;
  destination_pin: Id<"PinRow">;
  move: boolean;
  place: string;
  section?: Id<"BoardSectionRow"> | null;
  source_board: Id<"BoardRow">;
  source_pin: Id<"PinRow">;
};

export type Overview = {
  boards: BoardSummary[];
  open_browser_issues: number;
  preference: (PreferenceRow | null);
  profiles: BrowserProfileRow[];
  recent_bookmarks: BookmarkRow[];
};

export type PinInfo = {
  board_name: string;
  pin: PinRow;
  tags: Id<"BoardTagRow">[];
};

export type PinRow = {
  archived: boolean;
  board_id: Id<"BoardRow">;
  created_at: number;
  fetch_state: string;
  fetched_at: number | null;
  final_url: string;
  has_favicon: boolean;
  has_image: boolean;
  health_at: number | null;
  health_state: string;
  id: Id<"PinRow">;
  /** link, note. */
  kind: string;
  note: string;
  /** Set by the server; clients cannot pin as another user. */
  pinned_by: Id<"User">;
  place: string;
  resolved_description: string;
  resolved_title: string;
  section_id: Id<"BoardSectionRow"> | null;
  site_name: string;
  title: string;
  url: string;
};

export type PinRowInput = {
  archived: boolean;
  board_id: Id<"BoardRow">;
  created_at: number;
  fetch_state: string;
  fetched_at?: number | null;
  final_url: string;
  has_favicon: boolean;
  has_image: boolean;
  health_at?: number | null;
  health_state: string;
  id: Id<"PinRow">;
  /** link, note. */
  kind: string;
  note: string;
  /** Set by the server; clients cannot pin as another user. */
  pinned_by: Id<"User">;
  place: string;
  resolved_description: string;
  resolved_title: string;
  section_id?: Id<"BoardSectionRow"> | null;
  site_name: string;
  title: string;
  url: string;
};

export type PinTagRow = {
  board_id: Id<"BoardRow">;
  pin_id: Id<"PinRow">;
  tag_id: Id<"BoardTagRow">;
};

export type PreferenceRow = {
  default_board_id: Id<"BoardRow"> | null;
  default_folder_id: Id<"BookmarkFolderRow"> | null;
  health_checks: boolean;
  id: Id<"PreferenceRow">;
  owner_id: Id<"User">;
};

export type PreferenceRowInput = {
  default_board_id?: Id<"BoardRow"> | null;
  default_folder_id?: Id<"BookmarkFolderRow"> | null;
  health_checks: boolean;
  id: Id<"PreferenceRow">;
  owner_id: Id<"User">;
};

export type PreviewLink = {
  url: string;
};

export type RefreshLink = {
  target: LinkTarget;
};

export type RegisterProfile = {
  credential_id: string;
  installation_id: string;
  name: string;
};

export type ResolveBrowserIssue = {
  choice: string;
  id: Id<"BrowserIssueRow">;
};

export type RevokeProfile = {
  profile: Id<"BrowserProfileRow">;
};

export type RootChoice = {
  chrome_id: string;
  enabled: boolean;
  path: string;
};

export type SaveBoard = {
  id: Id<"BoardRow">;
  values: BoardValues;
};

export type SavePreference = {
  preference: PreferenceRowInput;
};

export type SaveRoots = {
  profile: Id<"BrowserProfileRow">;
  roots: RootChoice[];
};

export type Search = {
  after?: string | null;
  board?: Id<"BoardRow"> | null;
  count: number;
  scope: string;
  text: string;
};

export type SearchPage = {
  next: string | null;
  results: SearchResult[];
};

export type SearchResult = ({
  Bookmark: BookmarkRow;
} | {
  Pin: PinInfo;
});

export type SetBoardPrivate = {
  board: Id<"BoardRow">;
  confirm_members: Id<"User">[];
};

export type Start = Record<string, never>;

export type TransferBoard = {
  board: Id<"BoardRow">;
  expected_owner: Id<"User">;
  remove_old_owner: boolean;
  to: Id<"User">;
};
