import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../app_state.dart';
import '../../data/native_keeper_repository.dart';
import '../../models.dart';
import '../../widgets.dart';
import '../../widgets/link_image.dart';

Future<void> openKeeperUrl(BuildContext context, String value) async {
  try {
    final normalized = normalizeHttpUrl(value);
    final uri = Uri.parse(normalized);
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Open external link?'),
        content: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 520),
          child: SelectableText(normalized),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('Cancel'),
          ),
          FilledButton.icon(
            onPressed: () => Navigator.pop(context, true),
            icon: const Icon(Icons.open_in_new),
            label: const Text('Open link'),
          ),
        ],
      ),
    );
    if (confirmed == true &&
        !await launchUrl(uri, mode: LaunchMode.externalApplication) &&
        context.mounted) {
      showError(context, 'No application could open this link.');
    }
  } on Object catch (error) {
    if (context.mounted) showError(context, error);
  }
}

class LinkMetadata extends StatelessWidget {
  const LinkMetadata({
    super.key,
    this.title,
    this.description,
    this.siteName,
    required this.state,
    this.onRefresh,
    this.targetId,
    this.hasFavicon = false,
    this.hasImage = false,
  });
  final String? title;
  final String? description;
  final String? siteName;
  final MetadataState state;
  final VoidCallback? onRefresh;
  final String? targetId;
  final bool hasFavicon;
  final bool hasImage;
  @override
  Widget build(BuildContext context) => SettingsCard(
    children: [
      if (targetId != null) ...[
        Center(
          child: KeeperLinkImage(
            targetId: targetId!,
            available: hasFavicon || hasImage,
            image: hasImage,
          ),
        ),
        const SizedBox(height: 16),
      ],
      SectionLabel(
        'Link metadata',
        trailing: onRefresh == null
            ? null
            : IconButton(
                onPressed: onRefresh,
                icon: const Icon(Icons.refresh),
                tooltip: 'Refresh metadata online',
              ),
      ),
      const SizedBox(height: 8),
      Text(
        'Fetched separately by Keeper. These values never overwrite your title, note, or tags.',
        style: Theme.of(context).textTheme.bodySmall?.copyWith(
          color: Theme.of(context).colorScheme.onSurfaceVariant,
        ),
      ),
      const SizedBox(height: 16),
      if (state == MetadataState.pending)
        const StatusPill(
          label: 'Metadata pending · row delivery is independent',
          icon: Icons.schedule_outlined,
        )
      else if (state == MetadataState.failed)
        StatusPill(
          label: 'Metadata failed',
          icon: Icons.error_outline,
          color: Theme.of(context).colorScheme.error,
        )
      else if (state == MetadataState.unknown)
        const Text('No fetched metadata is available.')
      else ...[
        if (title != null)
          SelectableText(
            title!,
            style: Theme.of(context).textTheme.titleMedium,
          ),
        if (description != null) ...[
          const SizedBox(height: 8),
          SelectableText(
            description!,
            style: Theme.of(context).textTheme.bodyMedium,
          ),
        ],
        if (siteName != null) ...[
          const SizedBox(height: 12),
          Text(
            siteName!,
            style: Theme.of(context).textTheme.labelLarge?.copyWith(
              color: Theme.of(context).colorScheme.primary,
            ),
          ),
        ],
      ],
    ],
  );
}

class BookmarkDetailsScreen extends StatelessWidget {
  const BookmarkDetailsScreen({super.key, required this.bookmarkId});
  final String bookmarkId;
  @override
  Widget build(BuildContext context) {
    final controller = context.watch<KeeperController>();
    final bookmark = controller.snapshot.bookmarks
        .where((row) => row.id == bookmarkId)
        .firstOrNull;
    if (bookmark == null)
      return const Scaffold(
        body: KeeperEmptyState(
          icon: Icons.bookmark_border,
          title: 'Bookmark not found',
          message:
              'It may have been removed or is no longer available in this workspace.',
        ),
      );
    final folder = controller.snapshot.folders
        .where((row) => row.id == bookmark.folderId)
        .firstOrNull;
    return Scaffold(
      appBar: AppBar(
        title: const Text('Bookmark details'),
        actions: [
          IconButton(
            onPressed: () => showModalBottomSheet<void>(
              context: context,
              showDragHandle: true,
              builder: (_) => ChangeNotifierProvider.value(
                value: controller,
                child: BookmarkEditor(bookmark: bookmark),
              ),
            ),
            icon: const Icon(Icons.edit_outlined),
            tooltip: 'Edit bookmark',
          ),
          PopupMenuButton<String>(
            tooltip: 'Bookmark actions',
            onSelected: (value) async {
              if (value == 'open') {
                await openKeeperUrl(context, bookmark.url);
                return;
              }
              if (value == 'archive') {
                if (!context.mounted) return;
                await runKeeperAction(
                  context,
                  controller,
                  (c) => c.action(
                    (r) => r.archiveBookmark(bookmark.id, !bookmark.archived),
                  ),
                  success: bookmark.archived
                      ? 'Restored from Archived.'
                      : 'Moved to Archived.',
                );
                return;
              }
              if (value == 'delete') {
                if (!context.mounted) return;
                final confirmed = await confirmKeeperAction(
                  context,
                  title: 'Move bookmark to Deleted?',
                  message:
                      'You can recover it to its original folder or choose Unsorted later.',
                  confirmLabel: 'Move to Deleted',
                  destructive: true,
                );
                if (confirmed && context.mounted) {
                  await runKeeperAction(
                    context,
                    controller,
                    (c) => c.action((r) => r.deleteBookmark(bookmark.id)),
                    success: 'Moved to Deleted.',
                  );
                }
              }
            },
            itemBuilder: (_) => [
              const PopupMenuItem(
                value: 'open',
                child: ListTile(
                  leading: Icon(Icons.open_in_new),
                  title: Text('Open external link'),
                ),
              ),
              PopupMenuItem(
                value: 'archive',
                child: ListTile(
                  leading: Icon(
                    bookmark.archived
                        ? Icons.unarchive_outlined
                        : Icons.archive_outlined,
                  ),
                  title: Text(
                    bookmark.archived
                        ? 'Restore from Archived'
                        : 'Move to Archived',
                  ),
                ),
              ),
              const PopupMenuItem(
                value: 'delete',
                child: ListTile(
                  leading: Icon(Icons.delete_outline),
                  title: Text('Move to Deleted'),
                ),
              ),
            ],
          ),
        ],
      ),
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(24),
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 760),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const LinkGlyph(size: 52),
                    const SizedBox(width: 16),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          SelectableText(
                            bookmark.title,
                            style: Theme.of(context).textTheme.headlineSmall,
                          ),
                          const SizedBox(height: 8),
                          DeliveryPill(bookmark.delivery),
                        ],
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 24),
                SettingsCard(
                  children: [
                    Text(
                      'SAVED URL',
                      style: Theme.of(context).textTheme.labelMedium?.copyWith(
                        color: Theme.of(context).colorScheme.onSurfaceVariant,
                      ),
                    ),
                    const SizedBox(height: 8),
                    SelectableText(
                      bookmark.url,
                      style: Theme.of(context).textTheme.bodyLarge,
                    ),
                    const SizedBox(height: 16),
                    Wrap(
                      spacing: 8,
                      runSpacing: 8,
                      children: [
                        OutlinedButton.icon(
                          onPressed: () => openKeeperUrl(context, bookmark.url),
                          icon: const Icon(Icons.open_in_new),
                          label: const Text('Open external link'),
                        ),
                        OutlinedButton.icon(
                          onPressed: () => showModalBottomSheet<void>(
                            context: context,
                            showDragHandle: true,
                            isScrollControlled: true,
                            builder: (_) => ChangeNotifierProvider.value(
                              value: controller,
                              child: BookmarkEditor(bookmark: bookmark),
                            ),
                          ),
                          icon: const Icon(Icons.edit_outlined),
                          label: const Text('Edit'),
                        ),
                      ],
                    ),
                  ],
                ),
                const SizedBox(height: 16),
                SettingsCard(
                  children: [
                    const SectionLabel('Your details'),
                    const SizedBox(height: 16),
                    _DetailRow(
                      icon: Icons.folder_outlined,
                      label: 'Folder',
                      value: folder?.name ?? 'Unsorted',
                    ),
                    _DetailRow(
                      icon: Icons.download_outlined,
                      label: 'Source',
                      value: bookmark.source,
                    ),
                    if (bookmark.note.isNotEmpty) ...[
                      const Divider(height: 28),
                      Text(
                        'Note',
                        style: Theme.of(context).textTheme.labelLarge,
                      ),
                      const SizedBox(height: 8),
                      SelectableText(
                        bookmark.note,
                        style: Theme.of(context).textTheme.bodyLarge,
                      ),
                    ],
                    if (bookmark.tags.isNotEmpty) ...[
                      const Divider(height: 28),
                      Text(
                        'Private tags',
                        style: Theme.of(context).textTheme.labelLarge,
                      ),
                      const SizedBox(height: 12),
                      TagList(bookmark.tags, max: 50),
                    ],
                  ],
                ),
                const SizedBox(height: 16),
                LinkMetadata(
                  title: bookmark.fetchedTitle,
                  description: bookmark.fetchedDescription,
                  siteName: bookmark.siteName,
                  state: bookmark.metadata,
                  targetId: bookmark.id,
                  hasFavicon: bookmark.hasFavicon,
                  hasImage: bookmark.hasImage,
                  onRefresh: () => runKeeperAction(
                    context,
                    controller,
                    (c) => c.action((r) => r.requestOnlineRefresh(bookmark.id)),
                    success:
                        'Metadata refresh requested. This does not change row delivery state.',
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class PinDetailsScreen extends StatelessWidget {
  const PinDetailsScreen({
    super.key,
    required this.boardId,
    required this.pinId,
  });
  final String boardId;
  final String pinId;
  @override
  Widget build(BuildContext context) {
    final controller = context.watch<KeeperController>();
    final pin = controller.snapshot.pins
        .where((row) => row.id == pinId)
        .firstOrNull;
    if (pin == null)
      return const Scaffold(
        body: KeeperEmptyState(
          icon: Icons.push_pin_outlined,
          title: 'Pin not found',
          message:
              'It may have been removed or your access to its board changed.',
        ),
      );
    final board = controller.snapshot.boards
        .where((row) => row.id == pin.boardId)
        .firstOrNull;
    final section = controller.snapshot.sections
        .where((row) => row.id == pin.sectionId)
        .firstOrNull;
    return Scaffold(
      appBar: AppBar(
        title: const Text('Pin details'),
        actions: [
          IconButton(
            onPressed: () => showModalBottomSheet<void>(
              context: context,
              isScrollControlled: true,
              showDragHandle: true,
              builder: (_) => ChangeNotifierProvider.value(
                value: controller,
                child: PinEditor(pin: pin),
              ),
            ),
            icon: const Icon(Icons.edit_outlined),
            tooltip: 'Edit pin',
          ),
        ],
      ),
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(24),
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 760),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    LinkGlyph(note: pin.isNote, size: 52),
                    const SizedBox(width: 16),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          SelectableText(
                            pin.title,
                            style: Theme.of(context).textTheme.headlineSmall,
                          ),
                          const SizedBox(height: 8),
                          Wrap(
                            spacing: 8,
                            children: [
                              StatusPill(
                                label: board?.isShared == true
                                    ? 'Shared board'
                                    : 'Private board',
                                icon: board?.isShared == true
                                    ? Icons.group_outlined
                                    : Icons.lock_outline,
                              ),
                              DeliveryPill(pin.delivery),
                            ],
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 24),
                SettingsCard(
                  children: [
                    _DetailRow(
                      icon: Icons.dashboard_outlined,
                      label: 'Board',
                      value: board?.name ?? 'Unavailable board',
                    ),
                    _DetailRow(
                      icon: Icons.segment,
                      label: 'Section',
                      value: section?.name ?? 'No section',
                    ),
                    if (pin.url != null) ...[
                      const Divider(height: 28),
                      Text(
                        'Saved URL',
                        style: Theme.of(context).textTheme.labelLarge,
                      ),
                      const SizedBox(height: 8),
                      SelectableText(pin.url!),
                      const SizedBox(height: 16),
                      OutlinedButton.icon(
                        onPressed: () => openKeeperUrl(context, pin.url!),
                        icon: const Icon(Icons.open_in_new),
                        label: const Text('Open external link'),
                      ),
                    ],
                  ],
                ),
                if (pin.note.isNotEmpty || pin.tags.isNotEmpty) ...[
                  const SizedBox(height: 16),
                  SettingsCard(
                    children: [
                      if (pin.note.isNotEmpty) ...[
                        Text(
                          'Note',
                          style: Theme.of(context).textTheme.labelLarge,
                        ),
                        const SizedBox(height: 10),
                        SelectableText(
                          pin.note,
                          style: Theme.of(context).textTheme.bodyLarge,
                        ),
                      ],
                      if (pin.note.isNotEmpty && pin.tags.isNotEmpty)
                        const Divider(height: 28),
                      if (pin.tags.isNotEmpty) ...[
                        Text(
                          'Tags',
                          style: Theme.of(context).textTheme.labelLarge,
                        ),
                        const SizedBox(height: 12),
                        TagList(pin.tags, max: 50),
                      ],
                    ],
                  ),
                ],
                if (pin.url != null) ...[
                  const SizedBox(height: 16),
                  LinkMetadata(
                    title: pin.fetchedTitle,
                    description: pin.fetchedDescription,
                    siteName: pin.siteName,
                    state: pin.metadata,
                    targetId: pin.id,
                    hasFavicon: pin.hasFavicon,
                    hasImage: pin.hasImage,
                    onRefresh: () => runKeeperAction(
                      context,
                      controller,
                      (c) => c.action((r) => r.requestOnlineRefresh(pin.id)),
                      success: 'Metadata refresh requested.',
                    ),
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _DetailRow extends StatelessWidget {
  const _DetailRow({
    required this.icon,
    required this.label,
    required this.value,
  });
  final IconData icon;
  final String label;
  final String value;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 6),
    child: Row(
      children: [
        Icon(
          icon,
          size: 20,
          color: Theme.of(context).colorScheme.onSurfaceVariant,
        ),
        const SizedBox(width: 12),
        SizedBox(
          width: 74,
          child: Text(
            label,
            style: Theme.of(context).textTheme.bodyMedium?.copyWith(
              color: Theme.of(context).colorScheme.onSurfaceVariant,
            ),
          ),
        ),
        Expanded(child: SelectableText(value)),
      ],
    ),
  );
}

class BookmarkEditor extends StatefulWidget {
  const BookmarkEditor({super.key, required this.bookmark});
  final Bookmark bookmark;
  @override
  State<BookmarkEditor> createState() => _BookmarkEditorState();
}

class _BookmarkEditorState extends State<BookmarkEditor> {
  late final _title = TextEditingController(text: widget.bookmark.title);
  late final _url = TextEditingController(text: widget.bookmark.url);
  late final _note = TextEditingController(text: widget.bookmark.note);
  late final _tags = TextEditingController(
    text: widget.bookmark.tags.join(', '),
  );
  late String? _folder = widget.bookmark.folderId;
  bool _saving = false;
  @override
  void dispose() {
    _title.dispose();
    _url.dispose();
    _note.dispose();
    _tags.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final controller = context.watch<KeeperController>();
    return Padding(
      padding: EdgeInsets.fromLTRB(
        24,
        0,
        24,
        MediaQuery.viewInsetsOf(context).bottom + 24,
      ),
      child: SingleChildScrollView(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              'Edit bookmark',
              style: Theme.of(context).textTheme.headlineSmall,
            ),
            const SizedBox(height: 20),
            TextField(
              controller: _title,
              decoration: const InputDecoration(labelText: 'Title'),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _url,
              decoration: const InputDecoration(labelText: 'URL'),
              keyboardType: TextInputType.url,
            ),
            const SizedBox(height: 12),
            DropdownButtonFormField<String?>(
              initialValue: _folder,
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
              onChanged: (value) => setState(() => _folder = value),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _note,
              minLines: 3,
              maxLines: 5,
              decoration: const InputDecoration(
                labelText: 'Note',
                alignLabelWithHint: true,
              ),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _tags,
              decoration: const InputDecoration(
                labelText: 'Tags',
                hintText: 'research, later',
              ),
            ),
            const SizedBox(height: 20),
            FilledButton(
              onPressed: _saving
                  ? null
                  : () async {
                      setState(() => _saving = true);
                      try {
                        await controller.action(
                          (repository) => repository.saveBookmark(
                            widget.bookmark.id,
                            title: _title.text,
                            url: _url.text,
                            note: _note.text,
                            tags: _tags.text.split(','),
                            folderId: _folder,
                            moveFolder: _folder != widget.bookmark.folderId,
                          ),
                        );
                        if (context.mounted) Navigator.pop(context);
                      } on Object catch (error) {
                        if (context.mounted) showError(context, error);
                      } finally {
                        if (mounted) setState(() => _saving = false);
                      }
                    },
              child: Text(_saving ? 'Saving…' : 'Save changes'),
            ),
          ],
        ),
      ),
    );
  }
}

class PinEditor extends StatefulWidget {
  const PinEditor({super.key, required this.pin});
  final Pin pin;
  @override
  State<PinEditor> createState() => _PinEditorState();
}

class _PinEditorState extends State<PinEditor> {
  late final _title = TextEditingController(text: widget.pin.title);
  late final _url = TextEditingController(text: widget.pin.url ?? '');
  late final _note = TextEditingController(text: widget.pin.note);
  late final _tags = TextEditingController(text: widget.pin.tags.join(', '));
  bool _saving = false;
  @override
  void dispose() {
    _title.dispose();
    _url.dispose();
    _note.dispose();
    _tags.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final controller = context.read<KeeperController>();
    return Padding(
      padding: EdgeInsets.fromLTRB(
        24,
        0,
        24,
        MediaQuery.viewInsetsOf(context).bottom + 24,
      ),
      child: SingleChildScrollView(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text('Edit pin', style: Theme.of(context).textTheme.headlineSmall),
            const SizedBox(height: 20),
            TextField(
              controller: _title,
              decoration: const InputDecoration(labelText: 'Title'),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _url,
              decoration: const InputDecoration(
                labelText: 'URL',
                helperText: 'Leave blank for a note-only pin.',
              ),
              keyboardType: TextInputType.url,
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _note,
              minLines: 3,
              maxLines: 5,
              decoration: const InputDecoration(
                labelText: 'Note',
                alignLabelWithHint: true,
              ),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _tags,
              decoration: const InputDecoration(
                labelText: 'Tags',
                hintText: 'research, later',
              ),
            ),
            const SizedBox(height: 20),
            FilledButton(
              onPressed: _saving
                  ? null
                  : () async {
                      setState(() => _saving = true);
                      try {
                        await controller.action(
                          (repository) => repository.savePin(
                            widget.pin.id,
                            title: _title.text,
                            url: _url.text,
                            changeUrl:
                                _url.text.trim() != (widget.pin.url ?? ''),
                            note: _note.text,
                            tags: _tags.text.split(','),
                          ),
                        );
                        if (context.mounted) Navigator.pop(context);
                      } on Object catch (error) {
                        if (context.mounted) showError(context, error);
                      } finally {
                        if (mounted) setState(() => _saving = false);
                      }
                    },
              child: Text(_saving ? 'Saving…' : 'Save changes'),
            ),
          ],
        ),
      ),
    );
  }
}
