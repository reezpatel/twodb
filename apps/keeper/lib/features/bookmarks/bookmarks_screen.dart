import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../app_state.dart';
import '../../models.dart';
import '../../widgets.dart';
import '../details/item_details_screen.dart';
import '../quick_add/quick_add_screen.dart';

class FolderTree extends StatefulWidget {
  const FolderTree({
    super.key,
    required this.selectedId,
    required this.onSelected,
    required this.onCreate,
  });
  final String? selectedId;
  final ValueChanged<String?> onSelected;
  final VoidCallback onCreate;
  @override
  State<FolderTree> createState() => _FolderTreeState();
}

class _FolderTreeState extends State<FolderTree> {
  final _expanded = <String>{};
  @override
  Widget build(BuildContext context) {
    final controller = context.watch<KeeperController>();
    final folders = controller.snapshot.folders
        .where((row) => !row.archived && row.deletedAt == null)
        .toList();
    final roots =
        folders
            .where(
              (row) =>
                  row.parentId == null ||
                  !folders.any((parent) => parent.id == row.parentId),
            )
            .toList()
          ..sort((a, b) => a.position.compareTo(b.position));
    List<BookmarkFolder> children(String id) =>
        folders.where((row) => row.parentId == id).toList()
          ..sort((a, b) => a.position.compareTo(b.position));
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(20, 24, 12, 12),
          child: Row(
            children: [
              Expanded(
                child: Semantics(
                  header: true,
                  child: Text(
                    'Library',
                    style: Theme.of(context).textTheme.titleLarge,
                  ),
                ),
              ),
              IconButton(
                onPressed: widget.onCreate,
                tooltip: 'New folder',
                icon: const Icon(Icons.create_new_folder_outlined),
              ),
            ],
          ),
        ),
        Expanded(
          child: ListView(
            padding: const EdgeInsets.fromLTRB(12, 0, 12, 24),
            children: [
              _FolderRow(
                label: 'All bookmarks',
                icon: Icons.bookmarks_outlined,
                selected: widget.selectedId == allFolders,
                count: controller.snapshot.bookmarks
                    .where((row) => !row.archived && row.deletedAt == null)
                    .length,
                onTap: () => widget.onSelected(allFolders),
              ),
              _FolderRow(
                label: 'Unsorted',
                icon: Icons.inbox_outlined,
                selected: widget.selectedId == null,
                count: controller.snapshot.bookmarks
                    .where(
                      (row) =>
                          row.folderId == null &&
                          !row.archived &&
                          row.deletedAt == null,
                    )
                    .length,
                onTap: () => widget.onSelected(null),
              ),
              const SizedBox(height: 12),
              for (final root in roots) _nodes(root, children, 0),
            ],
          ),
        ),
      ],
    );
  }

  Widget _nodes(
    BookmarkFolder folder,
    List<BookmarkFolder> Function(String) children,
    int depth,
  ) {
    final descendants = children(folder.id);
    final controller = context.read<KeeperController>();
    final count = controller.snapshot.bookmarks
        .where(
          (row) =>
              row.folderId == folder.id &&
              !row.archived &&
              row.deletedAt == null,
        )
        .length;
    return Column(
      children: [
        Row(
          children: [
            SizedBox(
              width: 28 + depth * 16,
              child: descendants.isEmpty
                  ? null
                  : IconButton(
                      onPressed: () => setState(
                        () => _expanded.contains(folder.id)
                            ? _expanded.remove(folder.id)
                            : _expanded.add(folder.id),
                      ),
                      tooltip: _expanded.contains(folder.id)
                          ? 'Collapse ${folder.name}'
                          : 'Expand ${folder.name}',
                      icon: Icon(
                        _expanded.contains(folder.id)
                            ? Icons.expand_more
                            : Icons.chevron_right,
                        size: 20,
                      ),
                    ),
            ),
            Expanded(
              child: _FolderRow(
                label: folder.name,
                icon: _expanded.contains(folder.id)
                    ? Icons.folder_open_outlined
                    : Icons.folder_outlined,
                selected: widget.selectedId == folder.id,
                count: count,
                onTap: () {
                  setState(() => _expanded.add(folder.id));
                  widget.onSelected(folder.id);
                },
                onMenu: () => _folderMenu(folder),
              ),
            ),
          ],
        ),
        if (_expanded.contains(folder.id))
          for (final child in descendants) _nodes(child, children, depth + 1),
      ],
    );
  }

  void _folderMenu(BookmarkFolder folder) {
    final controller = context.read<KeeperController>();
    showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      builder: (sheetContext) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ListTile(
              leading: const Icon(Icons.drive_file_move_outline),
              title: const Text('Move folder'),
              onTap: () {
                Navigator.pop(sheetContext);
                _moveFolder(folder);
              },
            ),
            ListTile(
              leading: const Icon(Icons.archive_outlined),
              title: const Text('Archive folder and contents'),
              subtitle: const Text(
                'Reversible; this does not remove Chrome bookmarks.',
              ),
              onTap: () async {
                Navigator.pop(sheetContext);
                final confirmed = await confirmKeeperAction(
                  context,
                  title: 'Archive this folder subtree?',
                  message:
                      'The folder and its descendants move to Archived. This does not delete them from Chrome.',
                  confirmLabel: 'Archive folder',
                );
                if (confirmed && mounted)
                  runKeeperAction(
                    context,
                    controller,
                    (c) => c.action(
                      (r) => r.archiveFolderSubtree(folder.id, true),
                    ),
                    success: 'Folder subtree archived.',
                  );
              },
            ),
          ],
        ),
      ),
    );
  }

  void _moveFolder(BookmarkFolder folder) {
    final controller = context.read<KeeperController>();
    String? parentId = folder.parentId;
    showDialog<void>(
      context: context,
      builder: (dialogContext) => StatefulBuilder(
        builder: (_, setDialogState) => AlertDialog(
          title: const Text('Move folder'),
          content: DropdownButtonFormField<String?>(
            initialValue: parentId,
            decoration: const InputDecoration(labelText: 'New parent'),
            items: [
              const DropdownMenuItem<String?>(child: Text('Library root')),
              ...controller.snapshot.folders
                  .where(
                    (row) =>
                        row.id != folder.id &&
                        row.parentId != folder.id &&
                        !row.archived,
                  )
                  .map(
                    (row) => DropdownMenuItem<String?>(
                      value: row.id,
                      child: Text(row.name),
                    ),
                  ),
            ],
            onChanged: (value) => setDialogState(() => parentId = value),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(dialogContext),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () async {
                try {
                  await controller.action(
                    (repository) => repository.moveFolder(folder.id, parentId),
                  );
                  if (dialogContext.mounted) Navigator.pop(dialogContext);
                } on Object catch (error) {
                  if (dialogContext.mounted) showError(dialogContext, error);
                }
              },
              child: const Text('Move'),
            ),
          ],
        ),
      ),
    );
  }
}

const allFolders = '__all__';

class _FolderRow extends StatelessWidget {
  const _FolderRow({
    required this.label,
    required this.icon,
    required this.selected,
    required this.count,
    required this.onTap,
    this.onMenu,
  });
  final String label;
  final IconData icon;
  final bool selected;
  final int count;
  final VoidCallback onTap;
  final VoidCallback? onMenu;
  @override
  Widget build(BuildContext context) => Material(
    color: selected
        ? Theme.of(context).colorScheme.primaryContainer.withValues(alpha: .55)
        : Colors.transparent,
    borderRadius: BorderRadius.circular(12),
    child: InkWell(
      onTap: onTap,
      onLongPress: onMenu,
      borderRadius: BorderRadius.circular(12),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
        child: Row(
          children: [
            Icon(
              icon,
              size: 20,
              color: Theme.of(context).colorScheme.onSurfaceVariant,
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Text(
                label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                  fontWeight: selected ? FontWeight.w600 : FontWeight.w400,
                ),
              ),
            ),
            Text(
              '$count',
              style: Theme.of(context).textTheme.labelSmall?.copyWith(
                color: Theme.of(context).colorScheme.onSurfaceVariant,
              ),
            ),
            if (onMenu != null)
              SizedBox(
                width: 36,
                height: 36,
                child: IconButton(
                  onPressed: onMenu,
                  icon: const Icon(Icons.more_horiz, size: 19),
                  tooltip: 'Folder actions',
                  padding: EdgeInsets.zero,
                  constraints: const BoxConstraints(),
                ),
              ),
          ],
        ),
      ),
    ),
  );
}

class BookmarkDirectory extends StatefulWidget {
  const BookmarkDirectory({
    super.key,
    this.selectedFolder = allFolders,
    this.showBack = false,
    this.onBack,
  });
  final String? selectedFolder;
  final bool showBack;
  final VoidCallback? onBack;
  @override
  State<BookmarkDirectory> createState() => _BookmarkDirectoryState();
}

class _BookmarkDirectoryState extends State<BookmarkDirectory> {
  final _search = TextEditingController();
  String _query = '';
  String? _tag;
  String _sort = 'title';
  bool _archived = false;
  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final controller = context.watch<KeeperController>();
    final folders = controller.snapshot.folders;
    final selected = widget.selectedFolder == allFolders
        ? null
        : widget.selectedFolder;
    final selectedName = widget.selectedFolder == allFolders
        ? 'All bookmarks'
        : folders
                  .where((row) => row.id == widget.selectedFolder)
                  .map((row) => row.name)
                  .firstOrNull ??
              'Unsorted';
    final includedFolders = <String>{};
    if (selected != null) {
      includedFolders.add(selected);
      var changed = true;
      while (changed) {
        changed = false;
        for (final folder in folders) {
          if (folder.parentId != null &&
              includedFolders.contains(folder.parentId) &&
              includedFolders.add(folder.id))
            changed = true;
        }
      }
    }
    final allTags =
        controller.snapshot.bookmarks.expand((row) => row.tags).toSet().toList()
          ..sort();
    final rows = controller.snapshot.bookmarks.where((bookmark) {
      if (bookmark.archived != _archived || bookmark.deletedAt != null)
        return false;
      if (widget.selectedFolder == null
          ? bookmark.folderId != null
          : selected != null && !includedFolders.contains(bookmark.folderId))
        return false;
      if (_tag != null && !bookmark.tags.contains(_tag)) return false;
      return _query.isEmpty ||
          '${bookmark.title} ${bookmark.url} ${bookmark.note} ${bookmark.tags.join(' ')} ${bookmark.source}'
              .toLowerCase()
              .contains(_query);
    }).toList();
    rows.sort(
      (a, b) => _sort == 'url'
          ? a.url.compareTo(b.url)
          : _sort == 'position'
          ? a.position.compareTo(b.position)
          : a.title.toLowerCase().compareTo(b.title.toLowerCase()),
    );
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(24, 28, 20, 16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  if (widget.showBack) ...[
                    IconButton(
                      onPressed: widget.onBack,
                      icon: const Icon(Icons.arrow_back),
                      tooltip: 'Back to folders',
                    ),
                    const SizedBox(width: 4),
                  ],
                  Expanded(
                    child: Semantics(
                      header: true,
                      child: Text(
                        _archived ? 'Archived bookmarks' : selectedName,
                        style: Theme.of(context).textTheme.headlineMedium,
                      ),
                    ),
                  ),
                  IconButton(
                    onPressed: () => setState(() => _archived = !_archived),
                    tooltip: _archived
                        ? 'Show active bookmarks'
                        : 'Show archived bookmarks',
                    icon: Icon(
                      _archived
                          ? Icons.bookmarks_outlined
                          : Icons.archive_outlined,
                    ),
                  ),
                  IconButton.filled(
                    onPressed: _archived ? null : () => _addBookmark(context),
                    tooltip: 'Add bookmark',
                    icon: const Icon(Icons.add),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              Text(
                '${rows.length} ${rows.length == 1 ? 'bookmark' : 'bookmarks'} · private to you',
                style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                  color: Theme.of(context).colorScheme.onSurfaceVariant,
                ),
              ),
              const SizedBox(height: 20),
              TextField(
                controller: _search,
                onChanged: (value) =>
                    setState(() => _query = value.trim().toLowerCase()),
                decoration: InputDecoration(
                  hintText: 'Search title, URL, note, tag, or source',
                  prefixIcon: const Icon(Icons.search),
                  suffixIcon: _query.isEmpty
                      ? null
                      : IconButton(
                          onPressed: () {
                            _search.clear();
                            setState(() => _query = '');
                          },
                          tooltip: 'Clear bookmark search',
                          icon: const Icon(Icons.clear),
                        ),
                ),
              ),
              const SizedBox(height: 12),
              SingleChildScrollView(
                scrollDirection: Axis.horizontal,
                child: Row(
                  children: [
                    PopupMenuButton<String>(
                      tooltip: 'Sort bookmarks',
                      onSelected: (value) => setState(() => _sort = value),
                      itemBuilder: (_) => const [
                        PopupMenuItem(
                          value: 'title',
                          child: Text('Sort by title'),
                        ),
                        PopupMenuItem(
                          value: 'position',
                          child: Text('Manual order'),
                        ),
                        PopupMenuItem(value: 'url', child: Text('Sort by URL')),
                      ],
                      child: Chip(
                        avatar: const Icon(Icons.sort, size: 18),
                        label: Text(
                          _sort == 'title'
                              ? 'Title'
                              : _sort == 'url'
                              ? 'URL'
                              : 'Manual order',
                        ),
                      ),
                    ),
                    const SizedBox(width: 8),
                    PopupMenuButton<String>(
                      tooltip: 'Filter by tag',
                      onSelected: (value) => setState(
                        () => _tag = value == '__clear__' ? null : value,
                      ),
                      itemBuilder: (_) => [
                        const PopupMenuItem(
                          value: '__clear__',
                          child: Text('All tags'),
                        ),
                        ...allTags.map(
                          (tag) =>
                              PopupMenuItem(value: tag, child: Text('#$tag')),
                        ),
                      ],
                      child: Chip(
                        avatar: const Icon(Icons.sell_outlined, size: 18),
                        label: Text(_tag == null ? 'All tags' : '#$_tag'),
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
        Expanded(
          child: rows.isEmpty
              ? KeeperEmptyState(
                  icon: _query.isEmpty
                      ? Icons.bookmark_outline
                      : Icons.search_off,
                  title: _query.isEmpty
                      ? 'Nothing here yet'
                      : 'No matching bookmarks',
                  message: _query.isEmpty
                      ? 'Save a URL here or move a bookmark into this folder.'
                      : 'Try fewer words or clear the tag filter.',
                )
              : ListView.separated(
                  padding: const EdgeInsets.fromLTRB(20, 0, 20, 32),
                  itemCount: rows.length,
                  separatorBuilder: (_, _) => const SizedBox(height: 8),
                  itemBuilder: (context, index) => _BookmarkRow(
                    bookmark: rows[index],
                    index: index,
                    count: rows.length,
                  ),
                ),
        ),
      ],
    );
  }

  void _addBookmark(BuildContext context) {
    showQuickAdd(
      context,
      draft: QuickAddDraft(
        folderId: widget.selectedFolder == allFolders
            ? null
            : widget.selectedFolder,
      ),
    );
  }
}

class _BookmarkRow extends StatelessWidget {
  const _BookmarkRow({
    required this.bookmark,
    required this.index,
    required this.count,
  });
  final Bookmark bookmark;
  final int index;
  final int count;
  @override
  Widget build(BuildContext context) {
    final controller = context.read<KeeperController>();
    final scheme = Theme.of(context).colorScheme;
    return Card(
      child: InkWell(
        borderRadius: BorderRadius.circular(16),
        onTap: () => Navigator.push(
          context,
          MaterialPageRoute<void>(
            builder: (_) => ChangeNotifierProvider.value(
              value: controller,
              child: BookmarkDetailsScreen(bookmarkId: bookmark.id),
            ),
          ),
        ),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(14, 14, 6, 14),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const LinkGlyph(),
              const SizedBox(width: 14),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      bookmark.title,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.titleMedium,
                    ),
                    const SizedBox(height: 4),
                    Text(
                      bookmark.url,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: scheme.onSurfaceVariant,
                      ),
                    ),
                    if (bookmark.note.isNotEmpty) ...[
                      const SizedBox(height: 6),
                      Text(
                        bookmark.note,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: Theme.of(context).textTheme.bodyMedium,
                      ),
                    ],
                    if (bookmark.tags.isNotEmpty ||
                        bookmark.delivery != DeliveryState.synced) ...[
                      const SizedBox(height: 10),
                      Wrap(
                        spacing: 8,
                        runSpacing: 6,
                        children: [
                          DeliveryPill(bookmark.delivery),
                          Text(
                            bookmark.tags
                                .take(3)
                                .map((tag) => '#$tag')
                                .join('  '),
                            style: Theme.of(context).textTheme.labelSmall
                                ?.copyWith(color: scheme.onSurfaceVariant),
                          ),
                        ],
                      ),
                    ],
                  ],
                ),
              ),
              PopupMenuButton<String>(
                tooltip: 'Actions for ${bookmark.title}',
                onSelected: (value) {
                  if (value == 'up' || value == 'down')
                    runKeeperAction(
                      context,
                      controller,
                      (c) => c.action(
                        (r) => r.moveBookmark(
                          bookmark.id,
                          bookmark.folderId,
                          value == 'up' ? index - 1 : index + 1,
                        ),
                      ),
                      success: 'Bookmark reordered.',
                    );
                  if (value == 'move') _move(context);
                  if (value == 'archive')
                    runKeeperAction(
                      context,
                      controller,
                      (c) => c.action(
                        (r) =>
                            r.archiveBookmark(bookmark.id, !bookmark.archived),
                      ),
                      success: bookmark.archived
                          ? 'Bookmark restored.'
                          : 'Bookmark moved to Archived.',
                    );
                  if (value == 'delete')
                    runKeeperAction(
                      context,
                      controller,
                      (c) => c.action((r) => r.deleteBookmark(bookmark.id)),
                      success: 'Bookmark moved to Deleted.',
                    );
                },
                itemBuilder: (_) => [
                  PopupMenuItem(
                    value: 'up',
                    enabled: index > 0,
                    child: const ListTile(
                      leading: Icon(Icons.arrow_upward),
                      title: Text('Move up'),
                    ),
                  ),
                  PopupMenuItem(
                    value: 'down',
                    enabled: index < count - 1,
                    child: const ListTile(
                      leading: Icon(Icons.arrow_downward),
                      title: Text('Move down'),
                    ),
                  ),
                  const PopupMenuItem(
                    value: 'move',
                    child: ListTile(
                      leading: Icon(Icons.drive_file_move_outline),
                      title: Text('Move to folder'),
                    ),
                  ),
                  PopupMenuItem(
                    value: 'archive',
                    child: Text(
                      bookmark.archived ? 'Restore from Archived' : 'Archive',
                    ),
                  ),
                  const PopupMenuItem(
                    value: 'delete',
                    child: Text('Move to Deleted'),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }

  void _move(BuildContext context) {
    final controller = context.read<KeeperController>();
    String? folderId = bookmark.folderId;
    showDialog<void>(
      context: context,
      builder: (dialogContext) => StatefulBuilder(
        builder: (_, setState) => AlertDialog(
          title: const Text('Move bookmark'),
          content: DropdownButtonFormField<String?>(
            initialValue: folderId,
            decoration: const InputDecoration(labelText: 'Folder'),
            items: [
              const DropdownMenuItem<String?>(child: Text('Unsorted')),
              ...controller.snapshot.folders
                  .where((row) => !row.archived)
                  .map(
                    (row) => DropdownMenuItem<String?>(
                      value: row.id,
                      child: Text(row.name),
                    ),
                  ),
            ],
            onChanged: (value) => setState(() => folderId = value),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(dialogContext),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () async {
                try {
                  await controller.action(
                    (repository) =>
                        repository.moveBookmark(bookmark.id, folderId, 0),
                  );
                  if (dialogContext.mounted) Navigator.pop(dialogContext);
                } on Object catch (error) {
                  if (dialogContext.mounted) showError(dialogContext, error);
                }
              },
              child: const Text('Move'),
            ),
          ],
        ),
      ),
    );
  }
}
