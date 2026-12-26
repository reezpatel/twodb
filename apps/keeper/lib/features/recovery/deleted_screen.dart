import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../app_state.dart';
import '../../models.dart';
import '../../widgets.dart';

class DeletedScreen extends StatelessWidget {
  const DeletedScreen({super.key});
  @override
  Widget build(BuildContext context) {
    final controller = context.watch<KeeperController>();
    final deletedBookmarks = controller.snapshot.bookmarks
        .where((row) => row.deletedAt != null)
        .toList();
    final deletedPins = controller.snapshot.pins
        .where((row) => row.deletedAt != null)
        .toList();
    final deletedFolders = controller.snapshot.folders
        .where((row) => row.deletedAt != null)
        .toList();
    final count =
        deletedBookmarks.length + deletedPins.length + deletedFolders.length;
    return Scaffold(
      appBar: AppBar(title: const Text('Deleted')),
      body: SafeArea(
        child: count == 0
            ? const KeeperEmptyState(
                icon: Icons.restore_from_trash_outlined,
                title: 'Nothing in Deleted',
                message:
                    'Deleted bookmarks, folders, and pins appear here with their previous location so you can recover them safely.',
              )
            : ListView(
                padding: const EdgeInsets.all(24),
                children: [
                  const PageHeading(
                    title: 'Deleted',
                    subtitle:
                        'Review what was removed and choose a recovery destination. Permanent deletion is not part of Keeper v1.',
                  ),
                  const SizedBox(height: 24),
                  SettingsCard(
                    children: [
                      Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Icon(Icons.info_outline),
                          const SizedBox(width: 12),
                          Expanded(
                            child: Text(
                              'If the original folder or board is no longer valid, Keeper asks for Unsorted or another visible destination. Restoring never silently merges duplicate URLs.',
                              style: Theme.of(context).textTheme.bodyMedium,
                            ),
                          ),
                        ],
                      ),
                    ],
                  ),
                  const SizedBox(height: 24),
                  if (deletedBookmarks.isNotEmpty) ...[
                    const SectionLabel('Bookmarks'),
                    const SizedBox(height: 12),
                    for (final bookmark in deletedBookmarks)
                      _DeletedRow(
                        title: bookmark.title,
                        subtitle: bookmark.url,
                        location:
                            'Previous folder: ${_folderName(controller.snapshot, bookmark.previousFolderId)}',
                        kind: DeletedKind.bookmark,
                        id: bookmark.id,
                      ),
                  ],
                  if (deletedFolders.isNotEmpty) ...[
                    const SizedBox(height: 24),
                    const SectionLabel('Folders'),
                    const SizedBox(height: 12),
                    for (final folder in deletedFolders)
                      _DeletedRow(
                        title: folder.name,
                        subtitle: 'Folder and recoverable contents',
                        location:
                            'Previous parent: ${_folderName(controller.snapshot, folder.previousParentId)}',
                        kind: DeletedKind.folder,
                        id: folder.id,
                      ),
                  ],
                  if (deletedPins.isNotEmpty) ...[
                    const SizedBox(height: 24),
                    const SectionLabel('Board pins'),
                    const SizedBox(height: 12),
                    for (final pin in deletedPins)
                      _DeletedRow(
                        title: pin.title,
                        subtitle: pin.url ?? 'Note pin',
                        location:
                            'Previous board: ${controller.snapshot.boards.where((row) => row.id == pin.boardId).map((row) => row.name).firstOrNull ?? 'Unavailable'}',
                        kind: DeletedKind.pin,
                        id: pin.id,
                        boardId: pin.boardId,
                      ),
                  ],
                ],
              ),
      ),
    );
  }

  String _folderName(KeeperSnapshot snapshot, String? id) => id == null
      ? 'Unsorted'
      : snapshot.folders
                .where((row) => row.id == id)
                .map((row) => row.name)
                .firstOrNull ??
            'Unavailable · choose a destination';
}

class _DeletedRow extends StatelessWidget {
  const _DeletedRow({
    required this.title,
    required this.subtitle,
    required this.location,
    required this.kind,
    required this.id,
    this.boardId,
  });
  final String title;
  final String subtitle;
  final String location;
  final DeletedKind kind;
  final String id;
  final String? boardId;
  @override
  Widget build(BuildContext context) {
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            LinkGlyph(
              note: kind != DeletedKind.bookmark && subtitle == 'Note pin',
            ),
            const SizedBox(width: 14),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(title, style: Theme.of(context).textTheme.titleMedium),
                  const SizedBox(height: 4),
                  Text(
                    subtitle,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(context).textTheme.bodySmall,
                  ),
                  const SizedBox(height: 8),
                  Text(
                    location,
                    style: Theme.of(context).textTheme.bodySmall?.copyWith(
                      color: Theme.of(context).colorScheme.onSurfaceVariant,
                    ),
                  ),
                ],
              ),
            ),
            FilledButton.tonalIcon(
              onPressed: () => _restore(context),
              icon: const Icon(Icons.restore),
              label: const Text('Recover'),
            ),
          ],
        ),
      ),
    );
  }

  Future<void> _restore(BuildContext context) async {
    final controller = context.read<KeeperController>();
    String? destination;
    if (kind == DeletedKind.bookmark) {
      final original = controller.snapshot.bookmarks
          .where((row) => row.id == id)
          .map((row) => row.previousFolderId)
          .firstOrNull;
      destination = original;
      if (original != null &&
          !controller.snapshot.folders.any(
            (row) =>
                row.id == original && !row.archived && row.deletedAt == null,
          ))
        destination = null;
    } else if (kind == DeletedKind.pin) {
      destination = boardId;
      if (!controller.snapshot.boards.any(
        (row) => row.id == boardId && !row.archived,
      ))
        destination = null;
    }
    final validOriginal =
        destination != null ||
        (kind == DeletedKind.bookmark &&
            controller.snapshot.bookmarks
                    .where((row) => row.id == id)
                    .map((row) => row.previousFolderId)
                    .firstOrNull ==
                null);
    if (!validOriginal || kind == DeletedKind.folder) {
      destination = await _chooseDestination(context);
      if (destination == chooseCancelled ||
          (destination == null && kind == DeletedKind.pin))
        return;
    }
    if (!context.mounted) return;
    await runKeeperAction(
      context,
      controller,
      (c) => c.action(
        (r) => r.restoreDeleted(kind, id, destinationId: destination),
      ),
      success: 'Recovered. A local pending change will sync normally.',
    );
  }

  Future<String?> _chooseDestination(BuildContext context) async {
    final controller = context.read<KeeperController>();
    String? selected = kind == DeletedKind.pin ? null : unsortedDestination;
    return showDialog<String?>(
      context: context,
      builder: (dialogContext) => StatefulBuilder(
        builder: (_, setState) => AlertDialog(
          title: const Text('Choose recovery destination'),
          content: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 440),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Text(
                  'The previous location is unavailable or needs confirmation. Nothing will be merged or discarded.',
                ),
                const SizedBox(height: 16),
                if (kind == DeletedKind.pin)
                  DropdownButtonFormField<String?>(
                    initialValue: selected,
                    decoration: const InputDecoration(
                      labelText: 'Visible board',
                    ),
                    items: controller.snapshot.boards
                        .where((row) => !row.archived)
                        .map(
                          (row) => DropdownMenuItem<String?>(
                            value: row.id,
                            child: Text(row.name),
                          ),
                        )
                        .toList(),
                    onChanged: (value) => setState(() => selected = value),
                  )
                else if (kind == DeletedKind.bookmark)
                  DropdownButtonFormField<String?>(
                    initialValue: selected,
                    decoration: const InputDecoration(labelText: 'Folder'),
                    items: [
                      const DropdownMenuItem<String?>(
                        value: unsortedDestination,
                        child: Text('Unsorted'),
                      ),
                      ...controller.snapshot.folders
                          .where(
                            (row) => !row.archived && row.deletedAt == null,
                          )
                          .map(
                            (row) => DropdownMenuItem<String?>(
                              value: row.id,
                              child: Text(row.name),
                            ),
                          ),
                    ],
                    onChanged: (value) => setState(() => selected = value),
                  )
                else
                  const Text(
                    'Folder recovery uses the native client’s previous-parent record and validates that it is still visible.',
                  ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(dialogContext, chooseCancelled),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(dialogContext, selected),
              child: const Text('Recover here'),
            ),
          ],
        ),
      ),
    );
  }
}

const unsortedDestination = '__unsorted__';
const chooseCancelled = '__cancelled__';
