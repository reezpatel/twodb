import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../app_state.dart';
import '../../data/keeper_repository.dart';
import '../../models.dart';
import '../../widgets.dart';
import '../details/item_details_screen.dart';
import '../quick_add/board_editors.dart';

class BoardDirectory extends StatelessWidget {
  const BoardDirectory({
    super.key,
    required this.selectedId,
    required this.onSelected,
    required this.onCreate,
    this.showArchived = false,
    this.onArchivedChanged,
  });
  final String? selectedId;
  final ValueChanged<String> onSelected;
  final VoidCallback onCreate;
  final bool showArchived;
  final ValueChanged<bool>? onArchivedChanged;
  @override
  Widget build(BuildContext context) {
    final controller = context.watch<KeeperController>();
    final boards =
        controller.snapshot.boards
            .where(
              (board) =>
                  board.archived == showArchived && board.deletedAt == null,
            )
            .toList()
          ..sort(
            (a, b) => a.name.toLowerCase().compareTo(b.name.toLowerCase()),
          );
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(20, 24, 12, 16),
          child: Row(
            children: [
              Expanded(
                child: Semantics(
                  header: true,
                  child: Text(
                    'Boards',
                    style: Theme.of(context).textTheme.titleLarge,
                  ),
                ),
              ),
              if (onArchivedChanged != null)
                IconButton(
                  onPressed: () => onArchivedChanged!(!showArchived),
                  tooltip: showArchived
                      ? 'Show active boards'
                      : 'Show archived boards',
                  icon: Icon(
                    showArchived
                        ? Icons.dashboard_outlined
                        : Icons.archive_outlined,
                  ),
                ),
              IconButton(
                onPressed: onCreate,
                tooltip: 'New board',
                icon: const Icon(Icons.add),
              ),
            ],
          ),
        ),
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 20),
          child: Text(
            showArchived
                ? 'Archived boards can be restored by any member.'
                : 'Private collections and shared spaces, kept in one ordered list.',
            style: Theme.of(context).textTheme.bodySmall?.copyWith(
              color: Theme.of(context).colorScheme.onSurfaceVariant,
            ),
          ),
        ),
        const SizedBox(height: 12),
        Expanded(
          child: boards.isEmpty
              ? KeeperEmptyState(
                  icon: showArchived
                      ? Icons.archive_outlined
                      : Icons.dashboard_outlined,
                  title: showArchived
                      ? 'No archived boards'
                      : 'Start your first board',
                  message: showArchived
                      ? 'Archived boards appear here without losing their pins or members.'
                      : 'Collect links and notes around a project, interest, or plan.',
                  action: showArchived
                      ? null
                      : FilledButton.icon(
                          onPressed: onCreate,
                          icon: const Icon(Icons.add),
                          label: const Text('New board'),
                        ),
                )
              : ListView.separated(
                  padding: const EdgeInsets.fromLTRB(12, 4, 12, 24),
                  itemCount: boards.length,
                  separatorBuilder: (_, _) => const SizedBox(height: 4),
                  itemBuilder: (context, index) {
                    final board = boards[index];
                    final count = controller.snapshot.pins
                        .where(
                          (pin) =>
                              pin.boardId == board.id &&
                              !pin.archived &&
                              pin.deletedAt == null,
                        )
                        .length;
                    return Semantics(
                      selected: board.id == selectedId,
                      button: true,
                      label:
                          '${board.name}, ${board.isShared ? 'shared' : 'private'} board, $count pins',
                      child: Material(
                        color: board.id == selectedId
                            ? Theme.of(context).colorScheme.primaryContainer
                                  .withValues(alpha: .55)
                            : Colors.transparent,
                        borderRadius: BorderRadius.circular(14),
                        child: InkWell(
                          borderRadius: BorderRadius.circular(14),
                          onTap: () => onSelected(board.id),
                          child: Padding(
                            padding: const EdgeInsets.all(14),
                            child: Row(
                              children: [
                                Container(
                                  width: 38,
                                  height: 38,
                                  decoration: BoxDecoration(
                                    color: Color(
                                      board.color,
                                    ).withValues(alpha: .14),
                                    borderRadius: BorderRadius.circular(11),
                                  ),
                                  child: Icon(
                                    Icons.dashboard_outlined,
                                    size: 20,
                                    color: Color(board.color),
                                  ),
                                ),
                                const SizedBox(width: 12),
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        board.name,
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: Theme.of(
                                          context,
                                        ).textTheme.titleSmall,
                                      ),
                                      const SizedBox(height: 4),
                                      Text(
                                        '${board.isShared ? 'Shared' : 'Private'} · $count ${count == 1 ? 'pin' : 'pins'}',
                                        style: Theme.of(context)
                                            .textTheme
                                            .bodySmall
                                            ?.copyWith(
                                              color: Theme.of(
                                                context,
                                              ).colorScheme.onSurfaceVariant,
                                            ),
                                      ),
                                    ],
                                  ),
                                ),
                                if (board.archived)
                                  const Padding(
                                    padding: EdgeInsets.only(left: 6),
                                    child: Icon(
                                      Icons.archive_outlined,
                                      size: 17,
                                    ),
                                  )
                                else
                                  const Icon(Icons.chevron_right, size: 18),
                              ],
                            ),
                          ),
                        ),
                      ),
                    );
                  },
                ),
        ),
      ],
    );
  }
}

class BoardContent extends StatefulWidget {
  const BoardContent({
    super.key,
    required this.boardId,
    this.showBack = false,
    this.onBack,
  });
  final String boardId;
  final bool showBack;
  final VoidCallback? onBack;
  @override
  State<BoardContent> createState() => _BoardContentState();
}

class _BoardContentState extends State<BoardContent> {
  final _search = TextEditingController();
  String _query = '';
  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  List<Pin> _pinsIn(
    KeeperSnapshot snapshot,
    String boardId,
    String? sectionId,
  ) {
    final result = snapshot.pins
        .where(
          (pin) =>
              pin.boardId == boardId &&
              pin.sectionId == sectionId &&
              !pin.archived &&
              pin.deletedAt == null &&
              (_query.isEmpty ||
                  '${pin.title} ${pin.url ?? ''} ${pin.note} ${pin.tags.join(' ')}'
                      .toLowerCase()
                      .contains(_query)),
        )
        .toList();
    result.sort((a, b) => a.position.compareTo(b.position));
    return result;
  }

  @override
  Widget build(BuildContext context) {
    final controller = context.watch<KeeperController>();
    final board = controller.snapshot.boards
        .where((row) => row.id == widget.boardId)
        .firstOrNull;
    if (board == null)
      return const KeeperEmptyState(
        icon: Icons.dashboard_outlined,
        title: 'Board unavailable',
        message:
            'Choose another board. Access changes remove local board content but never remove your private bookmarks.',
      );
    final sections =
        controller.snapshot.sections
            .where((row) => row.boardId == board.id)
            .toList()
          ..sort((a, b) => a.position.compareTo(b.position));
    final items = <_BoardListItem>[];
    void addSection(String? id, String title) {
      final pins = _pinsIn(controller.snapshot, board.id, id);
      if (_query.isNotEmpty && pins.isEmpty) return;
      items.add(_BoardListItem.header(id, title, pins.length));
      for (var index = 0; index < pins.length; index++)
        items.add(_BoardListItem.pin(pins[index], index, pins.length));
    }

    addSection(null, 'Unsectioned');
    for (final section in sections) addSection(section.id, section.name);
    final allPins = controller.snapshot.pins
        .where(
          (pin) =>
              pin.boardId == board.id && !pin.archived && pin.deletedAt == null,
        )
        .length;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(24, 28, 20, 12),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  if (widget.showBack) ...[
                    IconButton(
                      onPressed: widget.onBack,
                      icon: const Icon(Icons.arrow_back),
                      tooltip: 'Back to boards',
                    ),
                    const SizedBox(width: 4),
                  ],
                  Expanded(
                    child: Row(
                      children: [
                        Flexible(
                          child: Semantics(
                            header: true,
                            child: Text(
                              board.name,
                              maxLines: 2,
                              overflow: TextOverflow.ellipsis,
                              style: Theme.of(context).textTheme.headlineMedium,
                            ),
                          ),
                        ),
                        const SizedBox(width: 10),
                        Icon(
                          board.isShared
                              ? Icons.group_outlined
                              : Icons.lock_outline,
                          size: 20,
                          color: Theme.of(context).colorScheme.onSurfaceVariant,
                        ),
                      ],
                    ),
                  ),
                  PopupMenuButton<String>(
                    tooltip: 'Board actions',
                    onSelected: (value) {
                      if (value == 'edit')
                        showBoardEditor(context, board: board);
                      if (value == 'members') showBoardMembers(context, board);
                      if (value == 'archive')
                        runKeeperAction(
                          context,
                          controller,
                          (c) => c.action(
                            (r) => r.archiveBoard(board.id, !board.archived),
                          ),
                          success: board.archived
                              ? 'Board restored.'
                              : 'Board archived. You can restore it from Archived boards.',
                        );
                    },
                    itemBuilder: (_) => [
                      const PopupMenuItem(
                        value: 'edit',
                        child: ListTile(
                          leading: Icon(Icons.edit_outlined),
                          title: Text('Edit board'),
                        ),
                      ),
                      const PopupMenuItem(
                        value: 'members',
                        child: ListTile(
                          leading: Icon(Icons.group_outlined),
                          title: Text('Members and ownership'),
                        ),
                      ),
                      PopupMenuItem(
                        value: 'archive',
                        child: ListTile(
                          leading: Icon(
                            board.archived
                                ? Icons.unarchive_outlined
                                : Icons.archive_outlined,
                          ),
                          title: Text(
                            board.archived ? 'Restore board' : 'Archive board',
                          ),
                        ),
                      ),
                    ],
                  ),
                ],
              ),
              if (board.description.isNotEmpty) ...[
                const SizedBox(height: 8),
                Text(
                  board.description,
                  style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                    color: Theme.of(context).colorScheme.onSurfaceVariant,
                  ),
                ),
              ],
              const SizedBox(height: 10),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  StatusPill(
                    label: board.isShared
                        ? 'Shared with ${board.members.length} members'
                        : 'Private · only you',
                    icon: board.isShared
                        ? Icons.group_outlined
                        : Icons.lock_outline,
                  ),
                  StatusPill(
                    label: '$allPins ${allPins == 1 ? 'pin' : 'pins'}',
                    icon: Icons.push_pin_outlined,
                  ),
                ],
              ),
              const SizedBox(height: 20),
              Row(
                children: [
                  Expanded(
                    child: TextField(
                      controller: _search,
                      onChanged: (value) =>
                          setState(() => _query = value.trim().toLowerCase()),
                      decoration: InputDecoration(
                        hintText: 'Search this board',
                        prefixIcon: const Icon(Icons.search),
                        suffixIcon: _query.isEmpty
                            ? null
                            : IconButton(
                                onPressed: () {
                                  _search.clear();
                                  setState(() => _query = '');
                                },
                                icon: const Icon(Icons.clear),
                                tooltip: 'Clear board search',
                              ),
                        isDense: true,
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  IconButton.filledTonal(
                    onPressed: () => showSectionEditor(context, board.id),
                    tooltip: 'Add section',
                    icon: const Icon(Icons.playlist_add),
                  ),
                  const SizedBox(width: 4),
                  IconButton.filled(
                    onPressed: board.archived
                        ? null
                        : () => _addPin(context, board.id),
                    tooltip: 'Add link or note pin',
                    icon: const Icon(Icons.add),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              Text(
                'Ordered list · drag pins or use their Move menu',
                style: Theme.of(context).textTheme.bodySmall?.copyWith(
                  color: Theme.of(context).colorScheme.onSurfaceVariant,
                ),
              ),
            ],
          ),
        ),
        Expanded(
          child: items.isEmpty
              ? KeeperEmptyState(
                  icon: Icons.push_pin_outlined,
                  title: _query.isEmpty
                      ? 'A place for useful things'
                      : 'No matching pins',
                  message: _query.isEmpty
                      ? 'Add a link or note. Everything stays in a simple ordered list, grouped only by sections.'
                      : 'Try another title, URL, note, or tag.',
                  action: _query.isEmpty && !board.archived
                      ? FilledButton.icon(
                          onPressed: () => _addPin(context, board.id),
                          icon: const Icon(Icons.add),
                          label: const Text('Add a pin'),
                        )
                      : null,
                )
              : ListView.builder(
                  padding: const EdgeInsets.fromLTRB(20, 8, 20, 36),
                  itemCount: items.length,
                  itemBuilder: (context, index) {
                    final item = items[index];
                    if (item.pin == null) {
                      return DragTarget<Pin>(
                        onAcceptWithDetails: (details) {
                          final operation = details.data.boardId == board.id
                              ? (KeeperRepository repository) =>
                                    repository.movePin(
                                      board.id,
                                      details.data.id,
                                      item.sectionId,
                                      0,
                                    )
                              : (KeeperRepository repository) =>
                                    repository.moveOrCopyPin(
                                      details.data.boardId,
                                      details.data.id,
                                      board.id,
                                      item.sectionId,
                                      move: true,
                                    );
                          runKeeperAction(
                            context,
                            controller,
                            (c) => c.action(operation),
                            success: 'Pin moved.',
                          );
                        },
                        builder: (context, candidate, _) => AnimatedContainer(
                          duration: const Duration(milliseconds: 150),
                          margin: EdgeInsets.only(
                            top: index == 0 ? 0 : 24,
                            bottom: 8,
                          ),
                          padding: const EdgeInsets.symmetric(
                            horizontal: 4,
                            vertical: 8,
                          ),
                          decoration: candidate.isEmpty
                              ? null
                              : BoxDecoration(
                                  color: Theme.of(
                                    context,
                                  ).colorScheme.primaryContainer,
                                  borderRadius: BorderRadius.circular(10),
                                ),
                          child: Row(
                            children: [
                              Expanded(
                                child: Semantics(
                                  header: true,
                                  child: Text(
                                    item.title,
                                    style: Theme.of(
                                      context,
                                    ).textTheme.titleSmall,
                                  ),
                                ),
                              ),
                              Text(
                                '${item.count}',
                                style: Theme.of(context).textTheme.labelMedium
                                    ?.copyWith(
                                      color: Theme.of(
                                        context,
                                      ).colorScheme.onSurfaceVariant,
                                    ),
                              ),
                            ],
                          ),
                        ),
                      );
                    }
                    return Padding(
                      padding: const EdgeInsets.only(bottom: 8),
                      child: _PinRow(
                        pin: item.pin!,
                        index: item.index,
                        count: item.count,
                        onMove: (delta) {
                          final pins = _pinsIn(
                            controller.snapshot,
                            board.id,
                            item.pin!.sectionId,
                          );
                          final destination = (item.index + delta).clamp(
                            0,
                            pins.length - 1,
                          );
                          if (destination == item.index) return;
                          runKeeperAction(
                            context,
                            controller,
                            (c) => c.action(
                              (r) => r.movePin(
                                board.id,
                                item.pin!.id,
                                item.pin!.sectionId,
                                destination,
                              ),
                            ),
                            success: 'Pin reordered.',
                          );
                        },
                      ),
                    );
                  },
                ),
        ),
      ],
    );
  }

  void _addPin(BuildContext context, String boardId) {
    showQuickAddDestination(context, boardId);
  }
}

class _BoardListItem {
  _BoardListItem.header(this.sectionId, this.title, this.count)
    : pin = null,
      index = 0;
  _BoardListItem.pin(this.pin, this.index, this.count)
    : sectionId = null,
      title = '';
  final String? sectionId;
  final String title;
  final int count;
  final Pin? pin;
  final int index;
}

class _PinRow extends StatelessWidget {
  const _PinRow({
    required this.pin,
    required this.index,
    required this.count,
    required this.onMove,
  });
  final Pin pin;
  final int index;
  final int count;
  final ValueChanged<int> onMove;
  @override
  Widget build(BuildContext context) {
    final controller = context.read<KeeperController>();
    final scheme = Theme.of(context).colorScheme;
    final card = Card(
      child: InkWell(
        borderRadius: BorderRadius.circular(16),
        onTap: () => Navigator.push(
          context,
          MaterialPageRoute<void>(
            builder: (_) => ChangeNotifierProvider.value(
              value: controller,
              child: PinDetailsScreen(boardId: pin.boardId, pinId: pin.id),
            ),
          ),
        ),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(14, 14, 6, 14),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              LinkGlyph(note: pin.isNote),
              const SizedBox(width: 14),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      pin.title,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.titleMedium,
                    ),
                    if (pin.note.isNotEmpty || pin.url != null) ...[
                      const SizedBox(height: 5),
                      Text(
                        pin.note.isNotEmpty ? pin.note : pin.url!,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                          color: scheme.onSurfaceVariant,
                        ),
                      ),
                    ],
                    if (pin.tags.isNotEmpty ||
                        pin.delivery != DeliveryState.synced) ...[
                      const SizedBox(height: 10),
                      Wrap(
                        spacing: 8,
                        runSpacing: 6,
                        crossAxisAlignment: WrapCrossAlignment.center,
                        children: [
                          DeliveryPill(pin.delivery),
                          if (pin.tags.isNotEmpty)
                            Text(
                              pin.tags.take(3).map((tag) => '#$tag').join('  '),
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
                tooltip: 'Actions for ${pin.title}',
                onSelected: (value) {
                  if (value == 'up') onMove(-1);
                  if (value == 'down') onMove(1);
                  if (value == 'details')
                    Navigator.push(
                      context,
                      MaterialPageRoute<void>(
                        builder: (_) => ChangeNotifierProvider.value(
                          value: controller,
                          child: PinDetailsScreen(
                            boardId: pin.boardId,
                            pinId: pin.id,
                          ),
                        ),
                      ),
                    );
                  if (value == 'edit')
                    showModalBottomSheet<void>(
                      context: context,
                      showDragHandle: true,
                      isScrollControlled: true,
                      builder: (_) => ChangeNotifierProvider.value(
                        value: controller,
                        child: PinEditor(pin: pin),
                      ),
                    );
                  if (value == 'section')
                    showMovePin(context, pin, copy: false, sectionOnly: true);
                  if (value == 'move') showMovePin(context, pin, copy: false);
                  if (value == 'copy') showMovePin(context, pin, copy: true);
                  if (value == 'archive')
                    runKeeperAction(
                      context,
                      controller,
                      (c) => c.action(
                        (r) => r.archivePin(pin.boardId, pin.id, true),
                      ),
                      success: 'Pin moved to Archived.',
                    );
                  if (value == 'delete')
                    runKeeperAction(
                      context,
                      controller,
                      (c) => c.action((r) => r.deletePin(pin.boardId, pin.id)),
                      success: 'Pin moved to Deleted.',
                    );
                },
                itemBuilder: (_) => [
                  const PopupMenuItem(
                    value: 'details',
                    child: Text('Open details'),
                  ),
                  const PopupMenuItem(value: 'edit', child: Text('Edit pin')),
                  const PopupMenuDivider(),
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
                    value: 'section',
                    child: Text('Move to section…'),
                  ),
                  const PopupMenuItem(
                    value: 'move',
                    child: Text('Move to board…'),
                  ),
                  const PopupMenuItem(
                    value: 'copy',
                    child: Text('Copy to board…'),
                  ),
                  const PopupMenuDivider(),
                  const PopupMenuItem(value: 'archive', child: Text('Archive')),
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
    return DragTarget<Pin>(
      onAcceptWithDetails: (details) {
        if (details.data.id != pin.id)
          runKeeperAction(
            context,
            controller,
            (c) => c.action(
              (r) =>
                  r.movePin(pin.boardId, details.data.id, pin.sectionId, index),
            ),
            success: 'Pin reordered.',
          );
      },
      builder: (context, candidate, _) => LongPressDraggable<Pin>(
        data: pin,
        feedback: Material(
          elevation: 8,
          borderRadius: BorderRadius.circular(16),
          child: SizedBox(
            width: 340,
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Text(pin.title),
            ),
          ),
        ),
        childWhenDragging: Opacity(opacity: .35, child: card),
        child: Semantics(
          container: true,
          label:
              '${pin.title}. Pin ${index + 1} of $count. Open actions to reorder without dragging.',
          child: card,
        ),
      ),
    );
  }
}
