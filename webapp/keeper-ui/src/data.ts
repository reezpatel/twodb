import { HostError, newId } from "@twodb/app-kit/lib";
import { byPlace, placeForIntent } from "./domain.ts";
import type {
  Area, BoardDetails, BoardId, BoardSummary, BookmarkPatch, BookmarkQuery, BookmarkValues,
  Host, ImportId, ImportStatus, KeeperData, KeeperEditOperation, KeeperDataSnapshot, PinAttachmentRow, PinId, PinRow, RecoveryItem, UserId,
} from "./types.ts";

type Snapshot = KeeperDataSnapshot;
const fullValues = (row: import("./types.ts").BoardRow) => ({ name: row.name, description: row.description, icon: row.icon, color: row.color, place: row.place, archived: row.archived });

/** Online adapter over checked Keeper RPCs. No browser-local tables or fake optimistic writes. */
export function keeperData(host: Host): KeeperData {
  let me: UserId | undefined;
  const start = async () => {
    const value = await host.call("keeper.start", {});
    me ??= value.preference?.owner_id;
    return value;
  };
  const snapshot = () => host.call("keeper.data", {}) as Promise<KeeperDataSnapshot>;
  const edit = (operation: KeeperEditOperation) => host.call("keeper.edit", { operation });
  const details = (data: Snapshot, id: BoardId): BoardDetails => {
    const found = data.boards.find((item) => item.summary.board.id === id);
    if (!found) throw new HostError("keeper.not_found", "This board is missing or no longer visible to you.");
    return { ...found.summary, items: found.items, tags: found.tags, pin_tags: found.pin_tags, attachments: found.attachments };
  };
  return {
    start,
    globalSearch: snapshot,
    async boards(archived = false) { return (await start()).boards.filter((item) => item.board.archived === archived); },
    async board(id) { return details(await snapshot(), id); },
    async library() { const data = await snapshot(); return { folders: data.folders, bookmarks: data.bookmarks, tags: data.tags, links: data.links }; },
    async bookmark(id) {
      const data = await snapshot();
      const bookmark = data.bookmarks.find((row) => row.id === id);
      if (!bookmark) throw new HostError("keeper.not_found", "This bookmark is missing or no longer visible to you.");
      const ids = new Set(data.links.filter((link) => link.bookmark_id === id).map((link) => link.tag_id));
      return { bookmark, tags: data.tags.filter((tag) => ids.has(tag.id)) };
    },
    async deleted() {
      const data = await snapshot();
      const folderName = (id: string | null) => id ? data.folders.find((f) => f.id === id)?.name ?? "Previous folder" : "Unsorted";
      const items: RecoveryItem[] = [];
      for (const bookmark of data.bookmarks.filter((b) => b.archived)) items.push({ key: `bookmark:${bookmark.id}`, kind: "bookmark", title: bookmark.title || bookmark.resolved_title || bookmark.url, detail: bookmark.url, original_location: folderName(bookmark.previous_folder_id), location_valid: !bookmark.previous_folder_id || data.folders.some((f) => f.id === bookmark.previous_folder_id && !f.archived), deletion_origin: bookmark.deletion_origin as "normal" | "chrome", archived_at: bookmark.created_at, bookmark });
      for (const folder of data.folders.filter((f) => f.archived)) items.push({ key: `folder:${folder.id}`, kind: "folder", title: folder.name, detail: "Folder and its saved contents", original_location: folderName(folder.previous_parent_id), location_valid: !folder.previous_parent_id || data.folders.some((f) => f.id === folder.previous_parent_id && !f.archived), deletion_origin: folder.deletion_origin as "normal" | "chrome", archived_at: folder.created_at, folder });
      for (const board of data.boards) {
        if (board.summary.board.archived) items.push({ key: `board:${board.summary.board.id}`, kind: "board", title: board.summary.board.name, detail: `${board.items.length} pins`, original_location: "Boards", location_valid: true, deletion_origin: "normal", archived_at: board.summary.board.created_at, board: board.summary });
      }
      return items.sort((a, b) => (b.archived_at ?? 0) - (a.archived_at ?? 0));
    },
    async profiles() { const data = await snapshot(); return { profiles: data.profiles, roots: data.roots, issues: data.issues }; },
    async workspaceMembers() { return host.call("kernel.members", {}); },
    async createBoard(id, name, members, description = "") { return host.call("keeper.board.create", { id, name, description, kind: members.length ? "shared" : "private", members }); },
    async saveBoard(id, values) {
      const board = (await snapshot()).boards.find((b) => b.summary.board.id === id)?.summary.board;
      if (!board) throw new HostError("keeper.not_found", "Board not found.");
      await host.call("keeper.board.save", { id, values: { ...fullValues(board), ...values } });
    },
    async createSection(board, id, name) { const current = details(await snapshot(), board); await edit({ SaveSection: { row: { board_id: board, id, name, place: placeForIntent(current.sections, {}), archived: false } } }); },
    async createPin(board, id, values) {
      if (values.kind === "note") {
        const now = Date.now();
        const me = (await host.call("kernel.me", {})).user;
        const pin: PinRow = { board_id: board, id, kind: "note", url: "", title: values.title, note: values.note, section_id: values.section, pinned_by: me, created_at: now, archived: false, resolved_title: "", resolved_description: "", site_name: "", fetch_state: "unsupported", fetched_at: null, has_favicon: false, has_image: false, health_state: "unchecked", health_at: null, final_url: "" };
        await edit({ SavePin: { pin, tags: values.tags } });
        return (await snapshot()).boards.find((item) => item.summary.board.id === board)?.items.find((item) => item.id === id) ?? pin;
      }
      return host.call("keeper.pin.add", { board, id, url: values.url, title: values.title, note: values.note, section: values.section, tags: values.tags }) as Promise<PinRow>;
    },
    async savePin(board, id, values) {
      const current = details(await snapshot(), board);
      const pin = current.items.find((p) => p.id === id);
      if (!pin) throw new HostError("keeper.not_found", "Pin not found.");
      const tags = values.tags ?? current.pin_tags.filter((l) => l.pin_id === id).map((l) => current.tags.find((t) => t.id === l.tag_id)?.name).filter((n): n is string => !!n);
      await edit({ SavePin: { pin: { ...pin, title: values.title ?? pin.title, url: values.url ?? pin.url, note: values.note ?? pin.note, section_id: values.section_id === undefined ? pin.section_id : values.section_id }, tags } });
    },

    async movePin(source_board, source_pin, destination_board, destination_pin, section, move) {
      return host.call("keeper.pin.to_board", { source_board, source_pin, destination_board, destination_pin, section, move }) as Promise<PinRow>; },
    async addPinAttachment(board, pin, id, file, name, kind, progress = () => {}) {
      const current = details(await snapshot(), board);
      const owner = (await host.call("kernel.me", {})).user;
      const attachment: PinAttachmentRow = { board_id: board, pin_id: pin, id, file: newId<"File">() as PinAttachmentRow["file"], name, kind: kind || "application/octet-stream", size: file.size, added_by: owner, created_at: Date.now(), place: placeForIntent(current.attachments.filter((row) => row.pin_id === pin), {}) };
      try {
        await host.call("keeper.pin.attachment.add", { attachment });
        let link = await host.call("kernel.file.upload_link", { table: "keeper__pin_attachment", key: [id], file: attachment.file, kind: attachment.kind, size: attachment.size });
        await host.sendFile(link, file, progress);
        await host.call("kernel.file.finish", { table: "keeper__pin_attachment", key: [id], file: attachment.file });
        return attachment;
      } catch (cause) {
        await host.call("keeper.pin.attachment.remove", { board, pin, attachment: id }).catch(() => {});
        throw cause;
      }
    },
    async removePinAttachment(board, pin, attachment) { await host.call("keeper.pin.attachment.remove", { board, pin, attachment }); },
    async openPinAttachment(attachment) {
      const link = await host.call("kernel.file.download_link", { table: "keeper__pin_attachment", key: [attachment.id], file: attachment.file, name: attachment.name });
      host.openFile(link);
      await Promise.resolve();
    },
    async pinAttachmentUrl(attachment) {
      return host.call("kernel.file.download_link", { table: "keeper__pin_attachment", key: [attachment.id], file: attachment.file, name: attachment.name });
    },
    async changeMembers(board, add, remove) { return host.call("keeper.board.members", { board, add, remove }); },
    async transferBoard(board, expected_owner, to, remove_old_owner) { return host.call("keeper.board.transfer", { board, expected_owner, to, remove_old_owner }); },
    async setBoardPrivate(board, confirm_members) { return host.call("keeper.board.set_private", { board, confirm_members }); },
    async createFolder(id, name, parent) {
      const me = (await host.call("kernel.me", {})).user;
      const current = await snapshot();
      await edit({ SaveFolder: { row: { id, owner_id: me, parent_id: parent, name, place: placeForIntent(current.folders.filter((row) => !row.archived && row.parent_id === parent), {}), source: "manual", created_at: Date.now(), archived: false, previous_parent_id: null, deletion_origin: "normal" } } });
    },
    async moveFolder(id, parent) {
      const row = (await snapshot()).folders.find((f) => f.id === id);
      if (!row) throw new HostError("keeper.not_found", "Folder not found.");
      await edit({ SaveFolder: { row: { ...row, parent_id: parent } } });
    },
    async archiveFolder(id, archived) { await edit({ ArchiveFolder: { id, archived, restore_parent: null } }); },
    async createBookmark(id, values) { return host.call("keeper.bookmark.add", { id, ...values }); },
    async saveBookmark(id, values) {
      const data = await snapshot();
      const bookmark = data.bookmarks.find((b) => b.id === id);
      if (!bookmark) throw new HostError("keeper.not_found", "Bookmark not found.");
      const tags = values.tags ?? data.links.filter((l) => l.bookmark_id === id).map((l) => data.tags.find((t) => t.id === l.tag_id)?.name).filter((n): n is string => !!n);
      await edit({ SaveBookmark: { bookmark: { ...bookmark, title: values.title ?? bookmark.title, url: values.url ?? bookmark.url, note: values.note ?? bookmark.note, folder_id: values.folder_id === undefined ? bookmark.folder_id : values.folder_id }, tags } });
    },
    async orderBookmarks(moves) {
      const data = await snapshot();
      for (const move of moves) {
        const rows = data.bookmarks.filter((bookmark) => !bookmark.archived && bookmark.id !== move.id && bookmark.folder_id === move.folder).sort(byPlace);
        await edit({ OrderBookmark: { id: move.id, folder: move.folder, place: placeForIntent(rows, move.place) } });
      }
    },
    async archiveBookmark(id, archived) { await edit({ ArchiveBookmark: { id, archived, restore_folder: null } }); },
    async restore(item, folder) {
      if (item.kind === "board" && item.board) { await this.saveBoard(item.board.board.id, { archived: false }); return; }
      if (item.kind === "bookmark") {
        const restore_folder = folder !== undefined ? folder : item.bookmark!.previous_folder_id;
        await edit({ ArchiveBookmark: { id: item.bookmark!.id, archived: false, restore_folder } });
        return;
      }
      if (item.kind === "folder") {
        const restore_parent = folder !== undefined ? folder : item.folder!.previous_parent_id;
        await edit({ ArchiveFolder: { id: item.folder!.id, archived: false, restore_parent } });
        return;
      }
      throw new HostError("keeper.invalid", "Choose an item to restore.");
    },
    async preview(url) { return host.call("keeper.link.preview", { url }); },
    async refresh(target) { return host.call("keeper.link.refresh", { target }); },
    async asset(target, kind) { return host.call("keeper.asset.url", { target, kind }); },
    async savePreference(preference) { await host.call("keeper.preference.save", { preference }); },
    async saveRoots(profile, roots) { return host.call("keeper.profile.roots", { profile, roots }); },
    async revokeProfile(profile) { await host.call("keeper.profile.revoke", { profile }); },
    async resolveIssue(id, choice) { return host.call("keeper.browser.issue.resolve", { id, choice }); },
    async importFile(input) { return host.call("keeper.import", input) as Promise<ImportStatus>; },
    async importStatus(id: ImportId) { return host.call("keeper.import.status", { id }) as Promise<ImportStatus>; },
    async exportLibrary(input) { return host.call("keeper.export", input) as Promise<ImportStatus>; },
    async exportStatus(id) { return host.call("keeper.import.status", { id }) as Promise<ImportStatus>; },
    async downloadExport(id) { return host.call("keeper.export.download", { id }); },
  };
}
export const KEEPER_AREAS: Area[] = ["boards", "board", "bookmarks", "folders", "deleted", "profiles", "preferences", "transfers"];
export type { BoardSummary, BookmarkPatch, BookmarkQuery, BookmarkValues, PinId, UserId };
