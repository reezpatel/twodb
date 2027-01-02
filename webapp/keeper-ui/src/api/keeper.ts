// Written by `twodb types`. Do not edit.
import type { Id } from "./client.ts";

/** Can be called from outside. */
export interface Methods {
  /** The user's boards with members, sections and number of pins, the 20 newest bookmarks, connected browsers and settings. Boards hold pins that a group can share; bookmarks are only the user's own. */
  "keeper.start": { params: Start; result: Overview; error: never };
  /** Creates a board for pins. With other members it is shared, else private. */
  "keeper.board.create": { params: CreateBoard; result: BoardSummary; error: never };
  /** Replaces the name, description, icon, color and place of a board, or archives it. Archiving also archives its pins, and an archived board cannot be changed here any more. Send all values. */
  "keeper.board.save": { params: SaveBoard; result: null; error: never };
  /** Adds people to a board or removes them. The owner cannot be removed. */
  "keeper.board.members": { params: ChangeBoardMembers; result: BoardMemberRow[]; error: never };
  /** Makes another member the owner of a board. Not with an API key. */
  "keeper.board.transfer": { params: TransferBoard; result: BoardSummary; error: never };
  /** Makes a shared board private: all others are removed from it. Not with an API key. */
  "keeper.board.set_private": { params: SetBoardPrivate; result: BoardSummary; error: never };
  /** Copies a pin to a board, with its tags. With `move`, the old one is archived. */
  "keeper.pin.to_board": { params: MovePin; result: PinRow; error: never };
  /** Pins a link to a board. Title and pictures of the page are fetched in the background. */
  "keeper.pin.add": { params: AddPin; result: PinRow; error: never };
  /** Saves a link as a bookmark of the user. Title and pictures of the page are fetched in the background. */
  "keeper.bookmark.add": { params: AddBookmark; result: BookmarkRow; error: never };
  /** Saves the user's settings: default board, default folder and whether links are checked for being dead. Send the whole row: `preference` of `keeper.start`. */
  "keeper.preference.save": { params: SavePreference; result: null; error: never };
  /** Lists the user's bookmarks, of all folders or of one. */
  "keeper.bookmarks": { params: ListBookmarks; result: BookmarkPage; error: never };
  /** Finds bookmarks and pins by their title, address, note and tags. The best matches come first. Archived ones are left out. */
  "keeper.search": { params: Search; result: SearchPage; error: never };
  /** Fetches the title and description of a page on the internet. Saves no bookmark. `state` is `failed` if the page could not be read. */
  "keeper.link.preview": { params: PreviewLink; result: MetadataPreview; error: never };
  /** Fetches the title and pictures of a saved link again, in the background. If they are younger than 30 days, they stay as they are. */
  "keeper.link.refresh": { params: RefreshLink; result: FetchView; error: never };
  /** Gives a link to the icon or picture of the page of a bookmark or pin. It works for 5 minutes. */
  "keeper.asset.url": { params: AssetUrl; result: AssetLink; error: never };
  /** Imports bookmarks from a file. Ask for the result with `keeper.import.status`. Not with an API key. */
  "keeper.import": { params: Import; result: ImportStatus; error: never };
  /** How far an import or export of bookmarks is, and what could not be imported. */
  "keeper.import.status": { params: GetImport; result: ImportStatus; error: never };
  /** Starts to write the user's bookmarks into a file. When `keeper.import.status` with the same id says `ready`, get it with `keeper.export.download`. */
  "keeper.export": { params: Export; result: ImportStatus; error: never };
  /** Gives a link to download the file of `keeper.export`. It works for 5 minutes. */
  "keeper.export.download": { params: DownloadExport; result: AssetLink; error: never };
  /** For the browser extension: tells the server about this browser. */
  "keeper.profile.register": { params: RegisterProfile; result: BrowserProfileRow; error: never };
  /** For the browser extension: which folders of the browser are kept the same in Keeper. */
  "keeper.profile.roots": { params: SaveRoots; result: BrowserSyncReply; error: never };
  /** Stops keeping the bookmarks of a browser the same here. The bookmarks stay. The ids come from `keeper.start`. */
  "keeper.profile.revoke": { params: RevokeProfile; result: null; error: never };
  /** For the browser extension: exchanges changes of bookmarks with the server. */
  "keeper.browser.sync": { params: BrowserSync; result: BrowserSyncReply; error: never };
  /** Decides about a problem between the bookmarks here and in a browser. The open ones are in `issues` of `keeper.data`. */
  "keeper.browser.issue.resolve": { params: ResolveBrowserIssue; result: BrowserSyncReply; error: never };
  /** Everything the user has in Keeper: boards with all pins and tags, folders, bookmarks, tags and browsers. Can be very long; `keeper.bookmarks` and `keeper.search` give less. This is the place to find ids of folders, sections and tags. */
  "keeper.data": { params: Data; result: KeeperData; error: never };
  /** One change to a section, pin, folder or bookmark: saves, moves, archives it or brings it back. For saving, send the whole row as `keeper.data` gives it, with the names of all its tags. Only sections, pins and folders can be created here; a bookmark is created with `keeper.bookmark.add`. */
  "keeper.edit": { params: Edit; result: null; error: never };
  /** Adds a file to a pin. Save the row, then use `kernel.file.upload_link` and `kernel.file.finish` for `keeper__pin_attachment`. */
  "keeper.pin.attachment.add": { params: AttachPinFile; result: PinAttachmentRow; error: never };
  /** Removes one attachment row. Its stored file becomes unreferenced and is cleaned by the shared file lifecycle. */
  "keeper.pin.attachment.remove": { params: RemovePinAttachment; result: null; error: never };
}

/** Available offline. */
export interface Tables {
  "keeper.board": BoardRow;
  "keeper.board_member": BoardMemberRow;
  "keeper.board_section": BoardSectionRow;
  "keeper.board_tag": BoardTagRow;
  "keeper.pin": PinRow;
  "keeper.pin_tag": PinTagRow;
  "keeper.pin_attachment": PinAttachmentRow;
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

/** Saves a link as a bookmark of the user. Title and pictures of the page are fetched in the background. */
export type AddBookmark = {
  /** Empty: in no folder. The ids come from `keeper.data`. */
  folder?: Id<"BookmarkFolderRow"> | null;
  /** The caller chooses it, so sending it again is safe. */
  id: Id<"BookmarkRow">;
  note: string;
  /** Names. Those that do not exist yet are created. */
  tags: string[];
  /** Empty: the title of the page is shown. */
  title: string;
  url: string;
};

/** Pins a link to a board. Title and pictures of the page are fetched in the background. */
export type AddPin = {
  board: Id<"BoardRow">;
  /** The caller chooses it, so sending it again is safe. */
  id: Id<"PinRow">;
  note: string;
  section?: Id<"BoardSectionRow"> | null;
  /** Names. Those that do not exist yet are created. */
  tags: string[];
  /** Empty: the title of the page is shown. */
  title: string;
  url: string;
};

export type AssetLink = {
  content_hash: string;
  expires_at: number;
  url: string;
};

/** Gives a link to the icon or picture of the page of a bookmark or pin. It works for 5 minutes. */
export type AssetUrl = {
  /** favicon, og_image */
  kind: string;
  target: LinkTarget;
};

/** Adds a file to a pin. Save the row, then use `kernel.file.upload_link` and `kernel.file.finish` for `keeper__pin_attachment`. */
export type AttachPinFile = {
  attachment: PinAttachmentRow;
};

export type BoardDetails = {
  attachments: PinAttachmentRow[];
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

/** For the browser extension: exchanges changes of bookmarks with the server. */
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

/** Adds people to a board or removes them. The owner cannot be removed. */
export type ChangeBoardMembers = {
  add: Id<"User">[];
  board: Id<"BoardRow">;
  remove: Id<"User">[];
};

/** Creates a board for pins. With other members it is shared, else private. */
export type CreateBoard = {
  description?: string;
  /** One emoji, or empty for the default board icon. */
  icon?: string;
  /** The caller chooses it, so sending it again is safe. */
  id: Id<"BoardRow">;
  /** private, shared */
  kind: string;
  /** Others who may see and change it. Empty for a private one. */
  members: Id<"User">[];
  name: string;
};

/** Everything the user has in Keeper: boards with all pins and tags, folders, bookmarks, tags and browsers. Can be very long; `keeper.bookmarks` and `keeper.search` give less. This is the place to find ids of folders, sections and tags. */
export type Data = Record<string, never>;

/** Gives a link to download the file of `keeper.export`. It works for 5 minutes. */
export type DownloadExport = {
  id: Id<"Import">;
};

/** One change to a section, pin, folder or bookmark: saves, moves, archives it or brings it back. For saving, send the whole row as `keeper.data` gives it, with the names of all its tags. Only sections, pins and folders can be created here; a bookmark is created with `keeper.bookmark.add`. */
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

/** Starts to write the user's bookmarks into a file. When `keeper.import.status` with the same id says `ready`, get it with `keeper.export.download`. */
export type Export = {
  /** Only this folder. Empty: all bookmarks. */
  folder?: Id<"BookmarkFolderRow"> | null;
  /** html, json */
  format: string;
  /** The caller chooses it, so sending it again is safe. */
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

/** How far an import or export of bookmarks is, and what could not be imported. */
export type GetImport = {
  id: Id<"Import">;
};

/** Imports bookmarks from a file. Ask for the result with `keeper.import.status`. */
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

/** Lists the user's bookmarks, of all folders or of one. */
export type ListBookmarks = {
  /** `next` of the last page. */
  after?: string | null;
  /** True: only archived ones. */
  archived: boolean;
  /** At most 100. 0: 50. */
  count: number;
  /** Empty: all of them. */
  folder?: Id<"BookmarkFolderRow"> | null;
  /** Also those in folders below it. */
  recursive: boolean;
  /** created (the newest first), title, place, url */
  sort: string;
  /** Only those with all of these tags. */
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

/** Copies a pin to a board, with its tags. With `move`, the old one is archived. */
export type MovePin = {
  destination_board: Id<"BoardRow">;
  /** A new id for the copy, which the caller chooses. */
  destination_pin: Id<"PinRow">;
  /** False: only copies it. */
  move: boolean;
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

/** A user-supplied file on a pin. Bookmarks deliberately have no attachment rows. */
export type PinAttachmentRow = {
  added_by: Id<"User">;
  board_id: Id<"BoardRow">;
  created_at: number;
  file: Id<"File">;
  id: Id<"PinAttachmentRow">;
  /** MIME type, for example application/pdf or image/png. */
  kind: string;
  name: string;
  pin_id: Id<"PinRow">;
  place: string;
  size: number;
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

/** Fetches the title and description of a page on the internet. Saves no bookmark. `state` is `failed` if the page could not be read. */
export type PreviewLink = {
  url: string;
};

/** Fetches the title and pictures of a saved link again, in the background. If they are younger than 30 days, they stay as they are. */
export type RefreshLink = {
  target: LinkTarget;
};

/** For the browser extension: tells the server about this browser. */
export type RegisterProfile = {
  credential_id: string;
  installation_id: string;
  name: string;
};

/** Removes one attachment row. Its stored file becomes unreferenced and is cleaned by the shared file lifecycle. */
export type RemovePinAttachment = {
  attachment: Id<"PinAttachmentRow">;
  board: Id<"BoardRow">;
  pin: Id<"PinRow">;
};

/** Decides about a problem between the bookmarks here and in a browser. The open ones are in `issues` of `keeper.data`. */
export type ResolveBrowserIssue = {
  /** keep_keeper: the browser gets what is here. keep_chrome, keep_both, retry: the browser sends its bookmarks again. dismiss: leaves it as it is. */
  choice: string;
  id: Id<"BrowserIssueRow">;
};

/** Stops keeping the bookmarks of a browser the same here. The bookmarks stay. The ids come from `keeper.start`. */
export type RevokeProfile = {
  profile: Id<"BrowserProfileRow">;
};

export type RootChoice = {
  chrome_id: string;
  enabled: boolean;
  path: string;
};

/** Replaces the name, description, icon, color and place of a board, or archives it. Archiving also archives its pins, and an archived board cannot be changed here any more. Send all values. */
export type SaveBoard = {
  id: Id<"BoardRow">;
  values: BoardValues;
};

/** Saves the user's settings: default board, default folder and whether links are checked for being dead. Send the whole row: `preference` of `keeper.start`. */
export type SavePreference = {
  preference: PreferenceRowInput;
};

/** For the browser extension: which folders of the browser are kept the same in Keeper. */
export type SaveRoots = {
  profile: Id<"BrowserProfileRow">;
  roots: RootChoice[];
};

/** Finds bookmarks and pins by their title, address, note and tags. The best matches come first. Archived ones are left out. */
export type Search = {
  /** `next` of the last page. */
  after?: string | null;
  /** Only pins of this board. */
  board?: Id<"BoardRow"> | null;
  /** At most 100. 0: 50. */
  count: number;
  /** bookmarks, pins, all */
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

/** Makes a shared board private: all others are removed from it. */
export type SetBoardPrivate = {
  board: Id<"BoardRow">;
  confirm_members: Id<"User">[];
};

/** The user's boards with members, sections and number of pins, the 20 newest bookmarks, connected browsers and settings. Boards hold pins that a group can share; bookmarks are only the user's own. */
export type Start = Record<string, never>;

/** Makes another member the owner of a board. */
export type TransferBoard = {
  board: Id<"BoardRow">;
  expected_owner: Id<"User">;
  remove_old_owner: boolean;
  to: Id<"User">;
};
