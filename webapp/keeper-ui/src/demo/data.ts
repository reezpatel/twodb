import { HostError, newId } from "@twodb/app-kit/lib";
import { checkedName, checkedNote, checkedTags, checkedTitle, checkedUrl, descendantsOf } from "../domain.ts";
import type { BoardId, BookmarkId, ImportStatus, KeeperData, PinAttachmentRow } from "../types.ts";
import { createDemoState, demoDeleted, demoOverview, summaryOf, type DemoState } from "./fixtures.ts";

/**
 * Clearly labelled, fully testable in-memory adapter for development only.
 * It is never selected by production bootstrap. Mutations complete only after
 * local fixture validation and are not presented as hub acknowledgements.
 */
export function createDemoData(options: { latency?: number; initial?: DemoState } = {}): KeeperData {
  const state = options.initial ?? createDemoState();
  const wait = () => options.latency ? new Promise((resolve) => setTimeout(resolve, options.latency)) : Promise.resolve();
  const board = (id: BoardId) => {
    const found = state.boards.find((item) => item.board.id === id);
    if (!found) throw new HostError("keeper.not_found", "Board not found.");
    return found;
  };
  const bookmark = (id: BookmarkId) => {
    const found = state.bookmarks.find((item) => item.id === id);
    if (!found) throw new HostError("keeper.not_found", "Bookmark not found.");
    return found;
  };
  const ensureTags = (names: string[]) => checkedTags(names).map((name) => {
    let tag = state.tags.find((item) => item.name.toLocaleLowerCase() === name.toLocaleLowerCase());
    if (!tag) {
      tag = { id: `tag-demo-${newId()}`, owner_id: state.preference.owner_id, name, color: "#71717a" } as typeof state.tags[number];
      state.tags.push(tag);
    }
    return tag;
  });
  const clone = <T>(value: T): T => structuredClone(value);
  let importStatus: ImportStatus | undefined;
  const transfer = (id: import("../types.ts").ImportId): import("../types.ts").ImportStatus => ({ id, state: "complete", total: 1, completed: 1, failed: 0, summary: { created: 1, skipped: 0, failed: 0, errors: [] } });
  return {
    async globalSearch() { await wait(); return clone({ boards: state.boards.map((board) => ({ summary: summaryOf(board), items: board.items, tags: board.tags, pin_tags: board.pin_tags, attachments: board.attachments })), folders: state.folders, bookmarks: state.bookmarks, tags: state.tags, links: state.links, profiles: state.profiles, roots: state.roots, nodes: [], issues: state.issues, preference: state.preference }); },
    async start() { await wait(); return clone(demoOverview(state)); },
    async boards(archived = false) { await wait(); return clone(state.boards.filter((b) => b.board.archived === archived).map(summaryOf)); },
    async board(id) { await wait(); return clone(board(id)); },
    async library() { await wait(); return clone({ folders: state.folders, bookmarks: state.bookmarks, tags: state.tags, links: state.links }); },
    async bookmark(id) { await wait(); const row = bookmark(id); const ids = new Set(state.links.filter((l) => l.bookmark_id === id).map((l) => l.tag_id)); return clone({ bookmark: row, tags: state.tags.filter((t) => ids.has(t.id)) }); },
    async deleted() { await wait(); return clone(demoDeleted(state)); },
    async profiles() { await wait(); return clone({ profiles: state.profiles, roots: state.roots, issues: state.issues }); },
    async workspaceMembers() { await wait(); return clone(state.people); },
    async createBoard(id, name, members, description = "", icon = "🔖") {
      await wait();
      const memberRows = [state.preference.owner_id, ...members.filter((m) => m !== state.preference.owner_id)].map((user_id) => ({ board_id: id, user_id, added_by: state.preference.owner_id, added_at: Date.now() }));
      const created = { board: { id, owner_id: state.preference.owner_id, kind: memberRows.length > 1 ? "shared" as const : "private" as const, name: checkedName(name, "Board name"), description, icon, color: "#475ba4", place: state.boards.length.toString(), archived: false, created_by: state.preference.owner_id, created_at: Date.now() }, members: memberRows, sections: [], pins: 0, items: [], tags: [], pin_tags: [], attachments: [] };
      state.boards.push(created);
      return summaryOf(created);
    },
    async saveBoard(id, values) { await wait(); Object.assign(board(id).board, values); },
    async createSection(boardId, id, name) { await wait(); const found = board(boardId); found.sections.push({ board_id: boardId, id, name: checkedName(name, "Section name"), place: found.sections.length.toString(), archived: false }); },
    async createPin(boardId, id, values) {
      await wait(); const found = board(boardId);
      if (found.board.archived) throw new HostError("keeper.board_archived", "Restore the board before adding pins.");
      const pin = { board_id: boardId, id, kind: values.kind, url: values.kind === "link" ? checkedUrl(values.url) : "", title: checkedTitle(values.title), note: checkedNote(values.note), section_id: values.section, pinned_by: state.preference.owner_id, created_at: Date.now(), archived: false, resolved_title: "", resolved_description: "", site_name: "", fetch_state: values.kind === "link" ? "pending" as const : "unsupported" as const, fetched_at: null, has_favicon: false, has_image: false, health_state: "unchecked" as const, health_at: null, final_url: "" };
      found.items.push(pin);
      const names = ensureTags(values.tags);
      for (const tag of names) {
        let boardTag = found.tags.find((t) => t.id === tag.id || t.name.toLocaleLowerCase() === tag.name.toLocaleLowerCase());
        if (!boardTag) { boardTag = { board_id: boardId, id: `board-tag-${newId()}`, name: tag.name, color: tag.color } as typeof found.tags[number]; found.tags.push(boardTag); }
        found.pin_tags.push({ board_id: boardId, pin_id: id, tag_id: boardTag.id });
      }
      return pin;
    },
    async savePin(boardId, id, values) {
      await wait(); const found = board(boardId); const pin = found.items.find((p) => p.id === id);
      if (!pin) throw new HostError("keeper.not_found", "Pin not found.");
      if (values.url !== undefined && pin.kind === "link") pin.url = checkedUrl(values.url);
      if (values.title !== undefined) pin.title = checkedTitle(values.title);
      if (values.note !== undefined) pin.note = checkedNote(values.note);
      if (values.section_id !== undefined) pin.section_id = values.section_id;
      if (values.tags !== undefined) {
        found.pin_tags = found.pin_tags.filter((link) => link.pin_id !== id);
        for (const tag of ensureTags(values.tags)) {
          let boardTag = found.tags.find((t) => t.id === tag.id || t.name.toLocaleLowerCase() === tag.name.toLocaleLowerCase());
          if (!boardTag) { boardTag = { board_id: boardId, id: `board-tag-${newId()}`, name: tag.name, color: tag.color } as typeof found.tags[number]; found.tags.push(boardTag); }
          found.pin_tags.push({ board_id: boardId, pin_id: id, tag_id: boardTag.id });
        }
      }
    },
    async movePin(sourceBoard, sourcePin, destinationBoard, destinationPin, section, move) {      await wait(); const source = board(sourceBoard); const pin = source.items.find((p) => p.id === sourcePin);
      if (!pin) throw new HostError("keeper.not_found", "Pin not found.");
      const copy = { ...pin, board_id: destinationBoard, id: destinationPin, section_id: section, created_at: Date.now(), archived: false };
      board(destinationBoard).items.push(copy);
      const destination = board(destinationBoard);
      const copiedAttachments = source.attachments.filter((row) => row.pin_id === sourcePin);
      for (const old of copiedAttachments) destination.attachments.push({ ...old, id: move ? old.id : newId<"PinAttachmentRow">(), file: move ? old.file : newId<"File">(), board_id: destinationBoard, pin_id: destinationPin, added_by: move ? old.added_by : state.preference.owner_id, created_at: move ? old.created_at : Date.now() });
      if (move) source.attachments = source.attachments.filter((row) => row.pin_id !== sourcePin);
      return copy;
    },
    async addPinAttachment(boardId, pinId, id, file, name, kind, progress) {
      await wait(); const found = board(boardId); const pin = found.items.find((item) => item.id === pinId);
      if (!pin || found.board.archived) throw new HostError("keeper.not_found", "This pin is not available for attachments.");
      if (!name.trim() || name.length > 255 || /[/\\:]|[\u0000-\u001f]/.test(name)) throw new HostError("keeper.invalid", "The attachment needs a safe name.");
      if (file.size < 1 || file.size > 25 * 1024 * 1024) throw new HostError("keeper.invalid", "An attachment must contain 1 byte to 25 MiB.");
      if (found.attachments.filter((item) => item.pin_id === pinId).length >= 20) throw new HostError("keeper.invalid", "A pin can have at most 20 attachments.");
      const row: PinAttachmentRow = { board_id: boardId, pin_id: pinId, id, file: newId<"File">(), name, kind: kind || "application/octet-stream", size: file.size, added_by: state.preference.owner_id, created_at: Date.now(), place: String(found.attachments.length) };
      found.attachments.push(row); progress?.(1); return clone(row);
    },
    async removePinAttachment(boardId, pinId, id) { await wait(); const found = board(boardId); found.attachments = found.attachments.filter((item) => !(item.pin_id === pinId && item.id === id)); },
    async openPinAttachment() { await wait(); },
    async pinAttachmentUrl(attachment) { await wait(); return `data:${attachment.kind};base64,`; },
    async changeMembers(boardId, add, remove) {
      await wait(); const found = board(boardId);
      if (remove.includes(found.board.owner_id)) throw new HostError("keeper.owner_required", "Transfer ownership before removing the owner.");
      found.members = found.members.filter((m) => !remove.includes(m.user_id));
      for (const user_id of add) if (!found.members.some((m) => m.user_id === user_id)) found.members.push({ board_id: boardId, user_id, added_by: state.preference.owner_id, added_at: Date.now() });
      found.board.kind = found.members.length > 1 ? "shared" : "private";
      return found.members;
    },
    async transferBoard(boardId, expectedOwner, to, removeOldOwner) {
      await wait(); const found = board(boardId);
      if (found.board.owner_id !== expectedOwner) throw new HostError("keeper.conflict", "The owner changed. Refresh before transferring.");
      const old = found.board.owner_id;
      if (!found.members.some((m) => m.user_id === to)) found.members.push({ board_id: boardId, user_id: to, added_by: old, added_at: Date.now() });
      found.board.owner_id = to;
      if (removeOldOwner) found.members = found.members.filter((m) => m.user_id === to || m.user_id !== old);
      found.board.kind = found.members.length > 1 ? "shared" : "private";
      return summaryOf(found);
    },
    async setBoardPrivate(boardId, members) {
      await wait(); const found = board(boardId);
      const current = found.members.filter((m) => m.user_id !== found.board.owner_id).map((m) => m.user_id).sort();
      if ([...members].sort().join() !== current.join()) throw new HostError("keeper.conflict", "Membership changed. Refresh before making the board private.");
      found.members = found.members.filter((m) => m.user_id === found.board.owner_id); found.board.kind = "private"; return summaryOf(found);
    },
    async createFolder(id, name, parent) { await wait(); state.folders.push({ id, owner_id: state.preference.owner_id, parent_id: parent, name: checkedName(name, "Folder name"), place: state.folders.length.toString(), source: "manual", created_at: Date.now(), archived: false, previous_parent_id: null, deletion_origin: "normal" }); },
    async moveFolder(id, parent) { await wait(); const folder = state.folders.find((f) => f.id === id); if (!folder) throw new HostError("keeper.not_found", "Folder not found."); if (id === parent || (parent && descendantsOf(id, state.folders).has(parent))) throw new HostError("keeper.folder_cycle", "A folder cannot be moved into its own subtree."); folder.parent_id = parent; },
    async archiveFolder(id, archived) { await wait(); const ids = new Set([id, ...descendantsOf(id, state.folders)]); for (const folder of state.folders) if (ids.has(folder.id)) { if (archived) folder.previous_parent_id = folder.parent_id; folder.archived = archived; } },
    async createBookmark(id, values) {
      await wait(); const row = { id, owner_id: state.preference.owner_id, folder_id: values.folder, url: checkedUrl(values.url), title: checkedTitle(values.title), note: checkedNote(values.note), place: state.bookmarks.length.toString(), source: "manual" as const, created_at: Date.now(), added_at: Date.now(), archived: false, previous_folder_id: null, deletion_origin: "normal" as const, resolved_title: "", resolved_description: "", site_name: "", fetch_state: "pending" as const, fetched_at: null, has_favicon: false, has_image: false, health_state: "unchecked" as const, health_at: null, final_url: "" };
      state.bookmarks.push(row);
      for (const tag of ensureTags(values.tags)) state.links.push({ bookmark_id: id, tag_id: tag.id, owner_id: state.preference.owner_id });
      return row;
    },
    async saveBookmark(id, values) {
      await wait(); const row = bookmark(id);
      if (values.url !== undefined) row.url = checkedUrl(values.url);
      if (values.title !== undefined) row.title = checkedTitle(values.title);
      if (values.note !== undefined) row.note = checkedNote(values.note);
      if (values.folder_id !== undefined) row.folder_id = values.folder_id;
      if (values.tags !== undefined) { state.links = state.links.filter((link) => link.bookmark_id !== id); for (const tag of ensureTags(values.tags)) state.links.push({ bookmark_id: id, tag_id: tag.id, owner_id: state.preference.owner_id }); }
    },
    async orderBookmarks(moves) { await wait(); for (const move of moves) { const row = bookmark(move.id); row.folder_id = move.folder; const before = move.place.before && state.bookmarks.find((b) => b.id === move.place.before); const after = move.place.after && state.bookmarks.find((b) => b.id === move.place.after); row.place = `${before?.place ?? after?.place ?? state.bookmarks.length}~${row.id}`; } },
    async archiveBookmark(id, archived) { await wait(); const row = bookmark(id); if (archived) row.previous_folder_id = row.folder_id; row.archived = archived; },
    async restore(item, folder) {
      await wait();
      if (item.kind === "bookmark" && item.bookmark) { const row = bookmark(item.bookmark.id); row.folder_id = folder !== undefined ? folder : row.previous_folder_id; if (row.folder_id && !state.folders.some((f) => f.id === row.folder_id && !f.archived)) throw new HostError("keeper.conflict", "Choose an active destination folder."); row.archived = false; }
      else if (item.kind === "folder" && item.folder) await this.archiveFolder(item.folder.id, false);
      else if (item.kind === "board" && item.board) board(item.board.board.id).board.archived = false;
      else throw new HostError("keeper.not_found", "Recovery item not found.");
    },
    async preview(url) { const checked = checkedUrl(url); await wait(); const parsed = new URL(checked); return { state: "ready", title: "", description: "Demo text preview only; no network request was made.", site_name: parsed.hostname, final_url: checked, suggested_title: `Saved link · ${parsed.hostname}` }; },
    async refresh(target) { await wait(); return { target, state: "pending", fetched_at: null, health_state: "unchecked", final_url: "" }; },
    async asset() { await wait(); throw new HostError("keeper.asset_unavailable", "The labelled demo does not issue signed asset URLs."); },
    async savePreference(preference) { await wait(); state.preference = preference; },
    async saveRoots(profile, roots) { await wait(); for (const root of roots) { const current = state.roots.find((r) => r.profile_id === profile && r.root_chrome_id === root.chrome_id); if (current) current.enabled = root.enabled; else state.roots.push({ profile_id: profile, root_chrome_id: root.chrome_id, owner_id: state.preference.owner_id, folder_id: state.folders[0]!.id, root_path: root.path, enabled: root.enabled }); } return { profile, generation: `demo-${Date.now()}`, accepted: [], changes: [], next_revision: null, head_revision: 0, reconcile_required: true, issues: state.issues.filter((i) => i.profile_id === profile) }; },
    async revokeProfile(profile) { await wait(); const row = state.profiles.find((p) => p.id === profile); if (row) row.revoked_at = Date.now(); },
    async resolveIssue(id, choice) { await wait(); const issue = state.issues.find((i) => i.id === id); if (!issue) throw new HostError("keeper.not_found", "Issue not found."); if (["keep_keeper", "keep_chrome", "keep_both"].includes(choice) && (!issue.keeper_version || !issue.chrome_version)) throw new HostError("keeper.conflict", "Both retained versions are required for this choice."); issue.state = choice === "dismiss" ? "dismissed" : "resolved"; issue.resolved_at = Date.now(); return { profile: issue.profile_id, generation: "demo", accepted: [], changes: [], next_revision: null, head_revision: 0, reconcile_required: false, issues: state.issues.filter((i) => i.profile_id === issue.profile_id) }; },
    async importFile(input) { await wait(); if (new TextEncoder().encode(input.content).length > 10 * 1024 * 1024) throw new HostError("keeper.limit", "Import is larger than 10 MiB."); importStatus = transfer(input.id); return importStatus; },
    async importStatus() { await wait(); if (!importStatus) throw new HostError("keeper.not_found", "Demo import not found."); return importStatus; },
    async exportLibrary(input) { await wait(); importStatus = transfer(input.id); return importStatus; },
    async exportStatus() { await wait(); if (!importStatus) throw new HostError("keeper.not_found", "Demo export not found."); return importStatus; },
    async downloadExport(id) { await wait(); if (importStatus?.id !== id) throw new HostError("keeper.not_found", "Demo export not found."); const blob = new Blob(["<html><body>Labelled Keeper demo export</body></html>"], { type: "text/html" }); return { url: URL.createObjectURL(blob), expires_at: Date.now() + 60_000, content_hash: "demo" }; },
  };
}
