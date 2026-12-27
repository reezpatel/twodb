import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../app_state.dart';
import '../../models.dart';
import '../../widgets.dart';
import 'quick_add_screen.dart';

Future<void> showQuickAddDestination(BuildContext context, String boardId) =>
    showQuickAdd(
      context,
      draft: QuickAddDraft(destination: QuickDestination.pin, boardId: boardId),
    );

Future<void> showBoardEditor(BuildContext context, {Board? board}) async {
  final controller = context.read<KeeperController>();
  await showDialog<void>(
    context: context,
    builder: (_) => ChangeNotifierProvider.value(
      value: controller,
      child: _BoardEditor(board: board),
    ),
  );
}

class _BoardEditor extends StatefulWidget {
  const _BoardEditor({this.board});
  final Board? board;
  @override
  State<_BoardEditor> createState() => _BoardEditorState();
}

class _BoardEditorState extends State<_BoardEditor> {
  late final _name = TextEditingController(text: widget.board?.name ?? '');
  late final _description = TextEditingController(
    text: widget.board?.description ?? '',
  );
  late int _color = widget.board?.color ?? 0x526f61;
  bool _saving = false;
  static const colors = [
    0x526f61,
    0x715f8c,
    0x986b3f,
    0x426b8a,
    0x8a5262,
    0x5b6650,
  ];
  @override
  void dispose() {
    _name.dispose();
    _description.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => BoundedDialog(
    title: widget.board == null ? 'New board' : 'Edit board',
    actions: [
      TextButton(
        onPressed: _saving ? null : () => Navigator.pop(context),
        child: const Text('Cancel'),
      ),
      FilledButton(
        onPressed: _saving ? null : _save,
        child: Text(
          _saving
              ? 'Saving…'
              : widget.board == null
              ? 'Create board'
              : 'Save changes',
        ),
      ),
    ],
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        TextField(
          controller: _name,
          autofocus: true,
          maxLength: 200,
          decoration: const InputDecoration(labelText: 'Board name'),
        ),
        const SizedBox(height: 12),
        TextField(
          controller: _description,
          minLines: 2,
          maxLines: 4,
          maxLength: 2000,
          decoration: const InputDecoration(
            labelText: 'Description',
            alignLabelWithHint: true,
          ),
        ),
        const SizedBox(height: 20),
        Text('Color', style: Theme.of(context).textTheme.labelLarge),
        const SizedBox(height: 12),
        Wrap(
          spacing: 12,
          runSpacing: 12,
          children: [
            for (final color in colors)
              Semantics(
                button: true,
                selected: _color == color,
                label: 'Board color ${colors.indexOf(color) + 1}',
                child: InkWell(
                  onTap: () => setState(() => _color = color),
                  customBorder: const CircleBorder(),
                  child: Container(
                    width: 48,
                    height: 48,
                    decoration: BoxDecoration(
                      color: Color(color),
                      shape: BoxShape.circle,
                      border: Border.all(
                        color: _color == color
                            ? Theme.of(context).colorScheme.onSurface
                            : Colors.transparent,
                        width: 3,
                      ),
                    ),
                    child: _color == color
                        ? const Icon(Icons.check, color: Colors.white)
                        : null,
                  ),
                ),
              ),
          ],
        ),
        const SizedBox(height: 20),
        Text(
          widget.board == null
              ? 'The board starts private, with you as its only owner and member. Add people explicitly from Members.'
              : 'Privacy comes from membership, not a board type. Every member can edit content and membership.',
          style: Theme.of(context).textTheme.bodySmall?.copyWith(
            color: Theme.of(context).colorScheme.onSurfaceVariant,
          ),
        ),
      ],
    ),
  );
  Future<void> _save() async {
    setState(() => _saving = true);
    try {
      if (widget.board == null) {
        await context.read<KeeperController>().action(
          (r) => r.createBoard(
            name: _name.text,
            description: _description.text,
            color: _color,
          ),
        );
      } else {
        await context.read<KeeperController>().action(
          (r) => r.saveBoard(
            widget.board!.id,
            name: _name.text,
            description: _description.text,
            color: _color,
          ),
        );
      }
      if (mounted) Navigator.pop(context);
    } on Object catch (error) {
      if (mounted) showError(context, error);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }
}

Future<void> showSectionEditor(BuildContext context, String boardId) async {
  final controller = context.read<KeeperController>();
  final text = TextEditingController();
  final saved = await showDialog<bool>(
    context: context,
    builder: (dialogContext) => AlertDialog(
      title: const Text('Add section'),
      content: TextField(
        controller: text,
        autofocus: true,
        maxLength: 200,
        decoration: const InputDecoration(labelText: 'Section name'),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context, false),
          child: const Text('Cancel'),
        ),
        FilledButton(
          onPressed: () async {
            try {
              await controller.action(
                (repository) => repository.createSection(boardId, text.text),
              );
              if (dialogContext.mounted) Navigator.pop(context, true);
            } on Object catch (error) {
              if (dialogContext.mounted) showError(context, error);
            }
          },
          child: const Text('Add section'),
        ),
      ],
    ),
  );
  text.dispose();
  if (saved == true && context.mounted) showNotice(context, 'Section added.');
}

Future<void> showBoardMembers(BuildContext context, Board board) async {
  final controller = context.read<KeeperController>();
  await showDialog<void>(
    context: context,
    builder: (_) => ChangeNotifierProvider.value(
      value: controller,
      child: _BoardMembers(initialBoard: board),
    ),
  );
}

class _BoardMembers extends StatefulWidget {
  const _BoardMembers({required this.initialBoard});
  final Board initialBoard;
  @override
  State<_BoardMembers> createState() => _BoardMembersState();
}

class _BoardMembersState extends State<_BoardMembers> {
  final _member = TextEditingController();
  @override
  void dispose() {
    _member.dispose();
    super.dispose();
  }

  Future<void> _transferOwnership(BoardMember member) async {
    if (!mounted) return;
    final confirmed = await confirmKeeperAction(
      context,
      title: 'Transfer board ownership?',
      message:
          '${member.name} will become the only owner. This requires a connection and cannot happen offline.',
      confirmLabel: 'Transfer ownership',
    );
    if (!confirmed || !mounted) return;
    try {
      await context.read<KeeperController>().action(
        (repository) =>
            repository.transferOwnership(widget.initialBoard.id, member.id),
      );
    } on Object catch (error) {
      if (mounted) showError(context, error);
    }
  }

  @override
  Widget build(BuildContext context) {
    final controller = context.watch<KeeperController>();
    final board =
        controller.snapshot.boards
            .where((row) => row.id == widget.initialBoard.id)
            .firstOrNull ??
        widget.initialBoard;
    return BoundedDialog(
      title: 'Members and ownership',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            'Everyone here has full content and membership access. The owner cannot be removed; ownership transfer is atomic and requires a connection.',
            style: Theme.of(context).textTheme.bodyMedium?.copyWith(
              color: Theme.of(context).colorScheme.onSurfaceVariant,
            ),
          ),
          const SizedBox(height: 20),
          for (final member in board.members)
            Card(
              child: ListTile(
                leading: CircleAvatar(
                  child: Text(
                    member.name.isEmpty
                        ? '?'
                        : member.name.characters.first.toUpperCase(),
                  ),
                ),
                title: Text(member.name),
                subtitle: Text(
                  member.owner ? 'Owner · cannot be removed' : 'Full access',
                ),
                trailing: member.owner
                    ? const Icon(Icons.verified_user_outlined)
                    : PopupMenuButton<String>(
                        tooltip: 'Actions for ${member.name}',
                        onSelected: (value) async {
                          if (value == 'remove') {
                            try {
                              await controller.action(
                                (repository) => repository.changeMembers(
                                  board.id,
                                  remove: [member.id],
                                ),
                              );
                            } on Object catch (error) {
                              if (context.mounted) showError(context, error);
                            }
                          }
                          if (value == 'owner') {
                            await _transferOwnership(member);
                          }
                        },
                        itemBuilder: (_) => const [
                          PopupMenuItem(
                            value: 'owner',
                            child: Text('Transfer ownership'),
                          ),
                          PopupMenuItem(
                            value: 'remove',
                            child: Text('Remove member'),
                          ),
                        ],
                      ),
              ),
            ),
          const SizedBox(height: 20),
          TextField(
            controller: _member,
            decoration: const InputDecoration(
              labelText: 'Workspace member id or email',
              helperText:
                  'Only explicitly added workspace members gain access.',
            ),
          ),
          const SizedBox(height: 12),
          FilledButton.icon(
            onPressed: () async {
              if (_member.text.trim().isEmpty) return;
              try {
                await controller.action(
                  (repository) => repository.changeMembers(
                    board.id,
                    add: [_member.text.trim()],
                  ),
                );
                _member.clear();
              } on Object catch (error) {
                if (context.mounted) showError(context, error);
              }
            },
            icon: const Icon(Icons.person_add_alt),
            label: const Text('Add member'),
          ),
        ],
      ),
    );
  }
}

Future<void> showMovePin(
  BuildContext context,
  Pin pin, {
  required bool copy,
  bool sectionOnly = false,
}) async {
  final controller = context.read<KeeperController>();
  String? boardId = sectionOnly ? pin.boardId : pin.boardId;
  String? sectionId = pin.sectionId;
  await showDialog<void>(
    context: context,
    builder: (dialogContext) => StatefulBuilder(
      builder: (context, setState) {
        final boards = controller.snapshot.boards
            .where((row) => !row.archived)
            .toList();
        final sections = controller.snapshot.sections
            .where((row) => row.boardId == boardId)
            .toList();
        return AlertDialog(
          title: Text(
            sectionOnly
                ? 'Move to section'
                : copy
                ? 'Copy pin to board'
                : 'Move pin to board',
          ),
          content: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 440),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                if (!sectionOnly)
                  DropdownButtonFormField<String>(
                    initialValue: boardId,
                    decoration: const InputDecoration(
                      labelText: 'Destination board',
                    ),
                    items: boards
                        .map(
                          (board) => DropdownMenuItem(
                            value: board.id,
                            child: Text(board.name),
                          ),
                        )
                        .toList(),
                    onChanged: (value) => setState(() {
                      boardId = value;
                      sectionId = null;
                    }),
                  ),
                if (!sectionOnly) const SizedBox(height: 12),
                DropdownButtonFormField<String?>(
                  initialValue: sectionId,
                  decoration: const InputDecoration(
                    labelText: 'Destination section',
                  ),
                  items: [
                    const DropdownMenuItem<String?>(child: Text('No section')),
                    ...sections.map(
                      (section) => DropdownMenuItem<String?>(
                        value: section.id,
                        child: Text(section.name),
                      ),
                    ),
                  ],
                  onChanged: (value) => setState(() => sectionId = value),
                ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(dialogContext),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () async {
                if (boardId == null) return;
                try {
                  if (sectionOnly && boardId == pin.boardId) {
                    await controller.action(
                      (repository) => repository.moveOrCopyPin(
                        pin.boardId,
                        pin.id,
                        pin.boardId,
                        sectionId,
                        move: true,
                      ),
                    );
                  } else {
                    await controller.action(
                      (repository) => repository.moveOrCopyPin(
                        pin.boardId,
                        pin.id,
                        boardId!,
                        sectionId,
                        move: !copy,
                      ),
                    );
                  }
                  if (dialogContext.mounted) Navigator.pop(dialogContext);
                } on Object catch (error) {
                  if (dialogContext.mounted) showError(context, error);
                }
              },
              child: Text(copy ? 'Copy pin' : 'Move pin'),
            ),
          ],
        );
      },
    ),
  );
}
