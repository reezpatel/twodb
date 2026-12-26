import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../app_state.dart';
import '../../models.dart';
import '../../widgets.dart';

Future<void> showQuickAdd(
  BuildContext context, {
  QuickAddDraft draft = const QuickAddDraft(),
}) async {
  await Navigator.of(context).push(
    MaterialPageRoute<void>(
      fullscreenDialog: MediaQuery.sizeOf(context).width < 700,
      builder: (_) => ChangeNotifierProvider.value(
        value: context.read<KeeperController>(),
        child: QuickAddScreen(initial: draft),
      ),
    ),
  );
}

class QuickAddScreen extends StatefulWidget {
  const QuickAddScreen({super.key, this.initial = const QuickAddDraft()});
  final QuickAddDraft initial;
  @override
  State<QuickAddScreen> createState() => _QuickAddScreenState();
}

class _QuickAddScreenState extends State<QuickAddScreen> {
  final _formKey = GlobalKey<FormState>();
  late final TextEditingController _url;
  late final TextEditingController _title;
  late final TextEditingController _note;
  late final TextEditingController _tags;
  late QuickDestination _destination;
  String? _folderId;
  String? _boardId;
  String? _sectionId;
  bool _saving = false;

  @override
  void initState() {
    super.initState();
    _url = TextEditingController(text: widget.initial.url);
    _title = TextEditingController(text: widget.initial.title);
    _note = TextEditingController(text: widget.initial.note);
    _tags = TextEditingController(text: widget.initial.tags.join(', '));
    _destination = widget.initial.destination;
    _folderId = widget.initial.folderId;
    _boardId = widget.initial.boardId;
    _sectionId = widget.initial.sectionId;
    final snapshot = context.read<KeeperController>().snapshot;
    if (_destination == QuickDestination.pin) {
      _boardId ??= snapshot.boards
          .where((row) => !row.archived)
          .firstOrNull
          ?.id;
      _sectionId ??= snapshot.sections
          .where((row) => row.boardId == _boardId)
          .firstOrNull
          ?.id;
    }
  }

  @override
  void dispose() {
    _url.dispose();
    _title.dispose();
    _note.dispose();
    _tags.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (_formKey.currentState?.validate() != true) return;
    setState(() => _saving = true);
    final draft = QuickAddDraft(
      id: widget.initial.id,
      url: _url.text,
      title: _title.text,
      note: _note.text,
      tags: _tags.text.split(','),
      destination: _destination,
      folderId: _folderId,
      boardId: _boardId,
      sectionId: _sectionId,
    );
    try {
      final id = await context.read<KeeperController>().quickAdd(draft);
      if (!mounted) return;
      final preview = context.read<KeeperController>().isPreview;
      showNotice(
        context,
        preview
            ? 'Added to this volatile preview only. Nothing was synced.'
            : 'Native local write accepted. Check delivery and metadata state separately; this does not mean Chrome or the hub has synced.',
      );
      Navigator.pop(context, id);
    } on Object catch (error) {
      if (mounted) showError(context, error);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final controller = context.watch<KeeperController>();
    final boards = controller.snapshot.boards
        .where((row) => !row.archived)
        .toList();
    final folders = controller.snapshot.folders
        .where((row) => !row.archived && row.deletedAt == null)
        .toList();
    final sections =
        controller.snapshot.sections
            .where((row) => row.boardId == _boardId)
            .toList()
          ..sort((a, b) => a.position.compareTo(b.position));
    final preview = controller.isPreview;
    return Scaffold(
      appBar: AppBar(
        title: const Text('Quick add'),
        leading: IconButton(
          onPressed: _saving ? null : () => Navigator.pop(context),
          icon: const Icon(Icons.close),
          tooltip: 'Close quick add',
        ),
      ),
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.fromLTRB(24, 20, 24, 36),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 680),
              child: Form(
                key: _formKey,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(
                      'Keep something worth returning to.',
                      style: Theme.of(context).textTheme.headlineMedium,
                    ),
                    const SizedBox(height: 10),
                    Text(
                      'Save a private bookmark or add a pin to a board. You choose the destination; Keeper never saves a pin and bookmark implicitly together.',
                      style: Theme.of(context).textTheme.bodyLarge?.copyWith(
                        color: Theme.of(context).colorScheme.onSurfaceVariant,
                      ),
                    ),
                    const SizedBox(height: 28),
                    SegmentedButton<QuickDestination>(
                      segments: const [
                        ButtonSegment(
                          value: QuickDestination.bookmark,
                          icon: Icon(Icons.bookmark_outline),
                          label: Text('Bookmark'),
                        ),
                        ButtonSegment(
                          value: QuickDestination.pin,
                          icon: Icon(Icons.push_pin_outlined),
                          label: Text('Board pin'),
                        ),
                      ],
                      selected: {_destination},
                      onSelectionChanged: _saving
                          ? null
                          : (selection) => setState(() {
                              _destination = selection.first;
                              if (_destination == QuickDestination.pin)
                                _boardId ??= boards.firstOrNull?.id;
                            }),
                    ),
                    const SizedBox(height: 24),
                    TextFormField(
                      controller: _url,
                      enabled: !_saving,
                      autofocus: _url.text.isEmpty,
                      keyboardType: TextInputType.url,
                      autofillHints: const [AutofillHints.url],
                      decoration: const InputDecoration(
                        labelText: 'URL',
                        hintText: 'https://example.com/article',
                        prefixIcon: Icon(Icons.link),
                      ),
                      validator: (value) {
                        try {
                          normalizeInputUrl(value ?? '');
                          return null;
                        } on Object catch (error) {
                          return errorMessage(error);
                        }
                      },
                      onFieldSubmitted: (_) => _save(),
                    ),
                    const SizedBox(height: 16),
                    TextFormField(
                      controller: _title,
                      enabled: !_saving,
                      maxLength: 500,
                      decoration: const InputDecoration(
                        labelText: 'Title (optional)',
                        helperText:
                            'If blank, the site host is used. Fetched metadata stays separate.',
                      ),
                    ),
                    const SizedBox(height: 8),
                    if (_destination == QuickDestination.bookmark)
                      DropdownButtonFormField<String?>(
                        initialValue: _folderId,
                        decoration: const InputDecoration(
                          labelText: 'Folder',
                          prefixIcon: Icon(Icons.folder_outlined),
                        ),
                        items: [
                          const DropdownMenuItem<String?>(
                            child: Text('Unsorted'),
                          ),
                          ...folders.map(
                            (folder) => DropdownMenuItem<String?>(
                              value: folder.id,
                              child: Text(folder.name),
                            ),
                          ),
                        ],
                        onChanged: _saving
                            ? null
                            : (value) => setState(() => _folderId = value),
                      )
                    else ...[
                      DropdownButtonFormField<String>(
                        initialValue:
                            boards.any((board) => board.id == _boardId)
                            ? _boardId
                            : null,
                        decoration: const InputDecoration(
                          labelText: 'Board',
                          prefixIcon: Icon(Icons.dashboard_outlined),
                        ),
                        items: boards
                            .map(
                              (board) => DropdownMenuItem(
                                value: board.id,
                                child: Text(board.name),
                              ),
                            )
                            .toList(),
                        validator: (value) =>
                            value == null ? 'Choose a board.' : null,
                        onChanged: _saving
                            ? null
                            : (value) => setState(() {
                                _boardId = value;
                                _sectionId = null;
                              }),
                      ),
                      const SizedBox(height: 16),
                      DropdownButtonFormField<String?>(
                        initialValue: _sectionId,
                        decoration: const InputDecoration(
                          labelText: 'Section (optional)',
                          prefixIcon: Icon(Icons.segment),
                        ),
                        items: [
                          const DropdownMenuItem<String?>(
                            child: Text('No section'),
                          ),
                          ...sections.map(
                            (section) => DropdownMenuItem<String?>(
                              value: section.id,
                              child: Text(section.name),
                            ),
                          ),
                        ],
                        onChanged: _saving
                            ? null
                            : (value) => setState(() => _sectionId = value),
                      ),
                    ],
                    const SizedBox(height: 16),
                    TextFormField(
                      controller: _note,
                      enabled: !_saving,
                      minLines: 3,
                      maxLines: 5,
                      maxLength: 20000,
                      decoration: const InputDecoration(
                        labelText: 'Note',
                        alignLabelWithHint: true,
                        hintText: 'Why is this worth keeping?',
                      ),
                    ),
                    const SizedBox(height: 8),
                    TextFormField(
                      controller: _tags,
                      enabled: !_saving,
                      decoration: const InputDecoration(
                        labelText: 'Tags',
                        hintText: 'research, design, later',
                        helperText:
                            'Separate tags with commas. Bookmarks remain private; board tags are visible to board members.',
                      ),
                    ),
                    const SizedBox(height: 24),
                    Container(
                      padding: const EdgeInsets.all(14),
                      decoration: BoxDecoration(
                        color: Theme.of(
                          context,
                        ).colorScheme.surfaceContainerLow,
                        borderRadius: BorderRadius.circular(12),
                      ),
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Icon(
                            preview
                                ? Icons.science_outlined
                                : Icons.offline_bolt_outlined,
                            size: 20,
                          ),
                          const SizedBox(width: 12),
                          Expanded(
                            child: Text(
                              preview
                                  ? 'Preview mode: this demonstrates the form only. It cannot persist or sync.'
                                  : 'Save does not wait for link resolution. If offline, the native encrypted row and ordinary TwoDB outbox are pending until reconnection.',
                              style: Theme.of(context).textTheme.bodySmall,
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 24),
                    FilledButton.icon(
                      onPressed: _saving ? null : _save,
                      icon: _saving
                          ? const SizedBox(
                              width: 18,
                              height: 18,
                              child: CircularProgressIndicator(strokeWidth: 2),
                            )
                          : const Icon(Icons.check),
                      label: Text(
                        _saving
                            ? 'Saving…'
                            : _destination == QuickDestination.pin
                            ? 'Save pin'
                            : 'Save bookmark',
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

// Kept local so the form can validate without contacting a repository.
String normalizeInputUrl(String input) {
  var value = input.trim();
  if (value.isEmpty) throw const FormatException('Enter a URL.');
  if (value.length > 8192)
    throw const FormatException('URLs can have at most 8,192 characters.');
  if (!value.contains('://')) value = 'https://$value';
  final uri = Uri.tryParse(value);
  if (uri == null ||
      !(uri.scheme == 'http' || uri.scheme == 'https') ||
      uri.host.isEmpty ||
      uri.userInfo.isNotEmpty)
    throw const FormatException('Enter a valid http:// or https:// URL.');
  return uri.toString();
}
