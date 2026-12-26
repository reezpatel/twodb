// Written by scripts/generate-contract.mjs from `twodb types` output. Do not edit.
export type KeeperId<T extends string> = string & { readonly __keeper_id?: T };
export type Timestamp = number;
export type NodeKind = "folder" | "bookmark";
export type Operation = "create" | "update" | "move" | "remove" | "restore" | "snapshot";
export type OperationState = "applied" | "duplicate" | "conflict" | "rejected";
export type IssueChoice = "keep_keeper" | "keep_chrome" | "keep_both" | "retry" | "dismiss";
export type KeeperMethodName = keyof KeeperMethods;
export type KeeperParams<M extends KeeperMethodName> = KeeperMethods[M]["params"];
export type KeeperResult<M extends KeeperMethodName> = KeeperMethods[M]["result"];
export const LIMITS = { syncChanges: 200, syncBytes: 1024 * 1024, searchCount: 50, title: 2048, note: 20_000, tags: 50 } as const;

/** Can be called from outside. */
export interface KeeperMethods {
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
export interface KeeperTables {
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
  folder?: KeeperId<"BookmarkFolder"> | null;
  id: KeeperId<"Bookmark">;
  note: string;
  tags: string[];
  title: string;
  url: string;
};

export type AddPin = {
  board: KeeperId<"Board">;
  id: KeeperId<"Pin">;
  note: string;
  section?: KeeperId<"BoardSection"> | null;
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
  added_by: KeeperId<"User">;
  board_id: KeeperId<"Board">;
  user_id: KeeperId<"User">;
};

export type BoardRow = {
  archived: boolean;
  color: string;
  created_at: number;
  created_by: KeeperId<"User">;
  description: string;
  icon: string;
  id: KeeperId<"Board">;
  /** private, shared. Membership, not this field, grants access. */
  kind: string;
  name: string;
  owner_id: KeeperId<"User">;
  place: string;
};

export type BoardSectionRow = {
  archived: boolean;
  board_id: KeeperId<"Board">;
  id: KeeperId<"BoardSection">;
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
  board_id: KeeperId<"Board">;
  color: string;
  id: KeeperId<"BoardTag">;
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
  id: KeeperId<"BookmarkFolder">;
  name: string;
  owner_id: KeeperId<"User">;
  parent_id: KeeperId<"BookmarkFolder"> | null;
  place: string;
  previous_parent_id: KeeperId<"BookmarkFolder"> | null;
  /** manual, chrome, import. */
  source: string;
};

export type BookmarkFolderRowInput = {
  archived: boolean;
  created_at: number;
  /** normal, chrome. */
  deletion_origin: string;
  id: KeeperId<"BookmarkFolder">;
  name: string;
  owner_id: KeeperId<"User">;
  parent_id?: KeeperId<"BookmarkFolder"> | null;
  place: string;
  previous_parent_id?: KeeperId<"BookmarkFolder"> | null;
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
  folder_id: KeeperId<"BookmarkFolder"> | null;
  has_favicon: boolean;
  has_image: boolean;
  health_at: number | null;
  health_state: string;
  id: KeeperId<"Bookmark">;
  note: string;
  owner_id: KeeperId<"User">;
  place: string;
  previous_folder_id: KeeperId<"BookmarkFolder"> | null;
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
  folder_id?: KeeperId<"BookmarkFolder"> | null;
  has_favicon: boolean;
  has_image: boolean;
  health_at?: number | null;
  health_state: string;
  id: KeeperId<"Bookmark">;
  note: string;
  owner_id: KeeperId<"User">;
  place: string;
  previous_folder_id?: KeeperId<"BookmarkFolder"> | null;
  resolved_description: string;
  resolved_title: string;
  site_name: string;
  /** manual, chrome, import. */
  source: string;
  title: string;
  url: string;
};

export type BookmarkTagLinkRow = {
  bookmark_id: KeeperId<"Bookmark">;
  owner_id: KeeperId<"User">;
  tag_id: KeeperId<"BookmarkTag">;
};

export type BookmarkTagRow = {
  color: string;
  id: KeeperId<"BookmarkTag">;
  name: string;
  owner_id: KeeperId<"User">;
};

export type BrowserIssueRow = {
  chrome_id: string | null;
  code: string;
  created_at: number;
  details: string;
  id: KeeperId<"BrowserIssue">;
  /** conflict, mapping_missing, apply_failed, permission, needs_reconcile. */
  kind: string;
  operation_id: string | null;
  owner_id: KeeperId<"User">;
  profile_id: KeeperId<"BrowserProfile">;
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
  owner_id: KeeperId<"User">;
  parent_chrome_id: string | null;
  position: number;
  present: boolean;
  profile_id: KeeperId<"BrowserProfile">;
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
  id: KeeperId<"BrowserProfile">;
  installation_id: string;
  last_seen_at: number | null;
  name: string;
  owner_id: KeeperId<"User">;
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
  folder_id: KeeperId<"BookmarkFolder">;
  owner_id: KeeperId<"User">;
  profile_id: KeeperId<"BrowserProfile">;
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
  profile: KeeperId<"BrowserProfile">;
  request_hash?: string | null;
};

export type BrowserSyncReply = {
  accepted: BrowserOperationResult[];
  changes: BrowserRemoteChange[];
  generation: string;
  head_revision: number;
  issues: BrowserIssueRow[];
  next_revision: number | null;
  profile: KeeperId<"BrowserProfile">;
  reconcile_required: boolean;
};

export type ChangeBoardMembers = {
  add: KeeperId<"User">[];
  board: KeeperId<"Board">;
  remove: KeeperId<"User">[];
};

export type CreateBoard = {
  description?: string;
  id: KeeperId<"Board">;
  kind: string;
  members: KeeperId<"User">[];
  name: string;
};

/** Authoritative, access-filtered snapshot for the online web app. Offline clients use synced tables. */
export type Data = Record<string, never>;

export type DownloadExport = {
  id: KeeperId<"Import">;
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
    board: KeeperId<"Board">;
    pin: KeeperId<"Pin">;
    place: string;
    section?: KeeperId<"BoardSection"> | null;
  };
} | {
  ArchivePin: {
    archived: boolean;
    board: KeeperId<"Board">;
    pin: KeeperId<"Pin">;
  };
} | {
  SaveFolder: {
    row: BookmarkFolderRowInput;
  };
} | {
  ArchiveFolder: {
    archived: boolean;
    id: KeeperId<"BookmarkFolder">;
    restore_parent?: KeeperId<"BookmarkFolder"> | null;
  };
} | {
  SaveBookmark: {
    bookmark: BookmarkRowInput;
    tags: string[];
  };
} | {
  OrderBookmark: {
    folder?: KeeperId<"BookmarkFolder"> | null;
    id: KeeperId<"Bookmark">;
    place: string;
  };
} | {
  ArchiveBookmark: {
    archived: boolean;
    id: KeeperId<"Bookmark">;
    restore_folder?: KeeperId<"BookmarkFolder"> | null;
  };
});

export type Export = {
  folder?: KeeperId<"BookmarkFolder"> | null;
  format: string;
  id: KeeperId<"Import">;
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
  id: KeeperId<"Import">;
};

export type Import = {
  content: string;
  duplicates: string;
  folder?: KeeperId<"BookmarkFolder"> | null;
  format: string;
  id: KeeperId<"Import">;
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
  id: KeeperId<"Import">;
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
    id: KeeperId<"Bookmark">;
  };
} | {
  Pin: {
    board: KeeperId<"Board">;
    id: KeeperId<"Pin">;
  };
});

export type ListBookmarks = {
  after?: string | null;
  archived: boolean;
  count: number;
  folder?: KeeperId<"BookmarkFolder"> | null;
  recursive: boolean;
  sort: string;
  tags: KeeperId<"BookmarkTag">[];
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
  destination_board: KeeperId<"Board">;
  destination_pin: KeeperId<"Pin">;
  move: boolean;
  place: string;
  section?: KeeperId<"BoardSection"> | null;
  source_board: KeeperId<"Board">;
  source_pin: KeeperId<"Pin">;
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
  tags: KeeperId<"BoardTag">[];
};

export type PinRow = {
  archived: boolean;
  board_id: KeeperId<"Board">;
  created_at: number;
  fetch_state: string;
  fetched_at: number | null;
  final_url: string;
  has_favicon: boolean;
  has_image: boolean;
  health_at: number | null;
  health_state: string;
  id: KeeperId<"Pin">;
  /** link, note. */
  kind: string;
  note: string;
  /** Set by the server; clients cannot pin as another user. */
  pinned_by: KeeperId<"User">;
  place: string;
  resolved_description: string;
  resolved_title: string;
  section_id: KeeperId<"BoardSection"> | null;
  site_name: string;
  title: string;
  url: string;
};

export type PinRowInput = {
  archived: boolean;
  board_id: KeeperId<"Board">;
  created_at: number;
  fetch_state: string;
  fetched_at?: number | null;
  final_url: string;
  has_favicon: boolean;
  has_image: boolean;
  health_at?: number | null;
  health_state: string;
  id: KeeperId<"Pin">;
  /** link, note. */
  kind: string;
  note: string;
  /** Set by the server; clients cannot pin as another user. */
  pinned_by: KeeperId<"User">;
  place: string;
  resolved_description: string;
  resolved_title: string;
  section_id?: KeeperId<"BoardSection"> | null;
  site_name: string;
  title: string;
  url: string;
};

export type PinTagRow = {
  board_id: KeeperId<"Board">;
  pin_id: KeeperId<"Pin">;
  tag_id: KeeperId<"BoardTag">;
};

export type PreferenceRow = {
  default_board_id: KeeperId<"Board"> | null;
  default_folder_id: KeeperId<"BookmarkFolder"> | null;
  health_checks: boolean;
  id: KeeperId<"Preference">;
  owner_id: KeeperId<"User">;
};

export type PreferenceRowInput = {
  default_board_id?: KeeperId<"Board"> | null;
  default_folder_id?: KeeperId<"BookmarkFolder"> | null;
  health_checks: boolean;
  id: KeeperId<"Preference">;
  owner_id: KeeperId<"User">;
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
  id: KeeperId<"BrowserIssue">;
};

export type RevokeProfile = {
  profile: KeeperId<"BrowserProfile">;
};

export type RootChoice = {
  chrome_id: string;
  enabled: boolean;
  path: string;
};

export type SaveBoard = {
  id: KeeperId<"Board">;
  values: BoardValues;
};

export type SavePreference = {
  preference: PreferenceRowInput;
};

export type SaveRoots = {
  profile: KeeperId<"BrowserProfile">;
  roots: RootChoice[];
};

export type Search = {
  after?: string | null;
  board?: KeeperId<"Board"> | null;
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
  board: KeeperId<"Board">;
  confirm_members: KeeperId<"User">[];
};

export type Start = Record<string, never>;

export type TransferBoard = {
  board: KeeperId<"Board">;
  expected_owner: KeeperId<"User">;
  remove_old_owner: boolean;
  to: KeeperId<"User">;
};
