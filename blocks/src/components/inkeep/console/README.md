# Inkeep Console Blocks

Controlled, presentational counterparts to the screens and dialogs in `plugins/inkeep/src/ui`.
Everything here is local to Blocks: no RPC client, network request, Tauri API, Chrome API,
native confirmation, or production plugin state is imported.

## Contracts

- `InkeepConsoleShell` / `InkeepConsoleSidebar` / `InkeepConsoleToolbar` provide the plugin chrome.
- `InkeepConsoleBoardsScreen` handles All Pins and individual boards. `PinWorkspace` supplies compact
  rows with 4:3 left media and a resizable desktop inspector; below `lg`, selected details replace
  the list as a page. The host owns selection and supplies loading/error/action callbacks.
- `InkeepConsoleBookmarksScreen` renders All, Unfiled, and nested folder selections. Folder changes
  are promises supplied by the host; `dnd` is the optional shared `FolderTreeDnd` binding contract.
- `InkeepConsoleDeletedScreen` takes mixed rows plus `selectedIds`, `confirmation`, and `busy`.
  Restore/purge callbacks report intent; they do not mutate the rows.
- `InkeepConsoleSettingsScreen` exposes the selected default board and load/save/error/saved states.
- Every dialog is controlled by `open` (or a nullable detail/target) and `onOpenChange`. Form values
  are value/onChange props. Submit callbacks receive serializable inputs or patches; upload inputs
  additionally carry the user's `File[]`. Metadata previews are supplied data, never fetched here.
- `InkeepConsoleScreen` composes the destinations and dialogs. `view`, `dialogs`, all drafts, and all
  mutations belong to its caller. This makes it suitable for both a Storybook harness and a future
  production adapter.

All exports have the `InkeepConsole` prefix (types included). `index.ts` is local to this directory;
the root Blocks barrel exports the production-adopted components.
`fixtures.ts` provides deterministic data-image SVGs for stories and local reuse.

Stories are under `Blocks/Inkeep/Console/{Screens,Dialogs}` and include happy paths, loading,
empty, error, editing, selection, and destructive states.
