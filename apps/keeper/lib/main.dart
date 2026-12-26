import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';

import 'app_state.dart';
import 'features/boards/boards_screen.dart';
import 'features/bookmarks/bookmarks_screen.dart';
import 'features/browser/browser_sync_screen.dart';
import 'features/quick_add/board_editors.dart';
import 'features/quick_add/quick_add_screen.dart';
import 'features/recovery/deleted_screen.dart';
import 'features/search/search_screen.dart';
import 'features/settings/settings_screen.dart';
import 'features/settings/workspace_connection.dart';
import 'models.dart';
import 'theme.dart';
import 'widgets.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(
    ChangeNotifierProvider(
      create: (_) => KeeperController(),
      child: const KeeperApp(),
    ),
  );
}

class KeeperApp extends StatelessWidget {
  const KeeperApp({super.key});
  @override
  Widget build(BuildContext context) => MaterialApp(
    title: 'Keeper',
    debugShowCheckedModeBanner: false,
    theme: keeperTheme(Brightness.light),
    darkTheme: keeperTheme(Brightness.dark),
    themeMode: ThemeMode.system,
    home: const KeeperRoot(),
  );
}

class KeeperRoot extends StatelessWidget {
  const KeeperRoot({super.key});
  @override
  Widget build(BuildContext context) {
    final controller = context.watch<KeeperController>();
    if (controller.busy && controller.repositoryForStartup == null)
      return const _StartingScreen();
    if (controller.ready) return const KeeperHome();
    return _UnavailableScreen(controller: controller);
  }
}

class _StartingScreen extends StatelessWidget {
  const _StartingScreen();
  @override
  Widget build(BuildContext context) => Scaffold(
    body: Center(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          const KeeperLogo(),
          const SizedBox(height: 32),
          const CircularProgressIndicator(),
          const SizedBox(height: 16),
          Text(
            'Opening the encrypted native library…',
            style: Theme.of(context).textTheme.bodyLarge,
          ),
        ],
      ),
    ),
  );
}

class _UnavailableScreen extends StatelessWidget {
  const _UnavailableScreen({required this.controller});
  final KeeperController controller;
  @override
  Widget build(BuildContext context) => Scaffold(
    body: SafeArea(
      child: Center(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(28),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 580),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                const Align(
                  alignment: Alignment.centerLeft,
                  child: KeeperLogo(),
                ),
                const SizedBox(height: 48),
                Icon(
                  controller.needsPairing
                      ? Icons.phonelink_lock_outlined
                      : Icons.hub_outlined,
                  size: 64,
                  color: Theme.of(context).colorScheme.primary,
                ),
                const SizedBox(height: 24),
                Semantics(
                  header: true,
                  child: Text(
                    controller.needsPairing
                        ? 'Pair Keeper with a workspace'
                        : 'Keeper needs its native client',
                    style: Theme.of(context).textTheme.headlineMedium,
                  ),
                ),
                const SizedBox(height: 12),
                Text(
                  controller.needsPairing
                      ? 'Initial workspace pairing needs a connection. After the first sync, your last synced library and boards open offline.'
                      : 'The production UI does not replace an unavailable Rust repository with fake offline data. Your native client contract or host integration needs attention before content can open.',
                  style: Theme.of(context).textTheme.bodyLarge?.copyWith(
                    color: Theme.of(context).colorScheme.onSurfaceVariant,
                  ),
                ),
                if (controller.startupError != null) ...[
                  const SizedBox(height: 20),
                  SettingsCard(
                    children: [
                      Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Icon(
                            Icons.error_outline,
                            color: Theme.of(context).colorScheme.error,
                          ),
                          const SizedBox(width: 12),
                          Expanded(
                            child: Text(
                              errorMessage(controller.startupError!),
                              style: Theme.of(context).textTheme.bodyMedium,
                            ),
                          ),
                        ],
                      ),
                    ],
                  ),
                ],
                const SizedBox(height: 24),
                if (controller.needsPairing) ...[
                  FilledButton.icon(
                    onPressed: controller.busy
                        ? null
                        : () => showWorkspaceConnection(context),
                    icon: const Icon(Icons.hub_outlined),
                    label: const Text('Connect to TwoDB'),
                  ),
                  const SizedBox(height: 12),
                ],
                OutlinedButton.icon(
                  onPressed: controller.busy
                      ? null
                      : controller.retryConnection,
                  icon: const Icon(Icons.refresh),
                  label: Text(
                    controller.needsPairing
                        ? 'Check for a saved workspace'
                        : 'Try connecting again',
                  ),
                ),
                const SizedBox(height: 12),
                OutlinedButton.icon(
                  onPressed: controller.busy ? null : controller.startPreview,
                  icon: const Icon(Icons.science_outlined),
                  label: const Text('Preview UI with volatile sample data'),
                ),
                const SizedBox(height: 12),
                Text(
                  'Preview is opt-in, visibly labelled, and never persists or syncs. It is for reviewing screens, not a substitute for Keeper’s encrypted repository.',
                  textAlign: TextAlign.center,
                  style: Theme.of(context).textTheme.bodySmall?.copyWith(
                    color: Theme.of(context).colorScheme.onSurfaceVariant,
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    ),
  );
}

class KeeperHome extends StatefulWidget {
  const KeeperHome({super.key});
  @override
  State<KeeperHome> createState() => _KeeperHomeState();
}

class _KeeperHomeState extends State<KeeperHome> {
  static const _destinations = [
    (
      label: 'Boards',
      icon: Icons.dashboard_outlined,
      selected: Icons.dashboard,
    ),
    (
      label: 'Bookmarks',
      icon: Icons.bookmark_outline,
      selected: Icons.bookmark,
    ),
    (label: 'Search', icon: Icons.search, selected: Icons.manage_search),
    (label: 'Browser sync', icon: Icons.sync_outlined, selected: Icons.sync),
    (label: 'Deleted', icon: Icons.delete_outline, selected: Icons.delete),
    (
      label: 'Settings',
      icon: Icons.settings_outlined,
      selected: Icons.settings,
    ),
  ];
  int _index = 0;
  String? _boardId;
  String? _folderId = allFolders;
  bool _boardListVisible = false;
  bool _folderTreeVisible = false;
  bool _archivedBoards = false;
  StreamSubscription<QuickAddDraft>? _quickAdds;
  int _navigationGeneration = 0;

  @override
  void initState() {
    super.initState();
    final controller = context.read<KeeperController>();
    _boardId = controller.snapshot.boards
        .where((row) => !row.archived)
        .firstOrNull
        ?.id;
    _quickAdds = controller.quickAddRequests.listen((draft) {
      if (!mounted) return;
      showQuickAdd(context, draft: draft);
    });
  }

  @override
  void dispose() {
    _quickAdds?.cancel();
    super.dispose();
  }

  void _select(int index) {
    setState(() {
      _index = index;
      _navigationGeneration++;
    });
  }

  Future<void> _newFolder() async {
    final controller = context.read<KeeperController>();
    final text = TextEditingController();
    final result = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: const Text('New folder'),
        content: TextField(
          controller: text,
          autofocus: true,
          maxLength: 200,
          decoration: const InputDecoration(labelText: 'Folder name'),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogContext, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () async {
              try {
                await controller.action(
                  (repository) => repository.createFolder(
                    name: text.text,
                    parentId: _folderId == allFolders ? null : _folderId,
                  ),
                );
                if (dialogContext.mounted) Navigator.pop(dialogContext, true);
              } on Object catch (error) {
                if (dialogContext.mounted) showError(dialogContext, error);
              }
            },
            child: const Text('Create folder'),
          ),
        ],
      ),
    );
    text.dispose();
    if (result == true && mounted) showNotice(context, 'Folder created.');
  }

  @override
  Widget build(BuildContext context) {
    final controller = context.watch<KeeperController>();
    if (_boardId == null ||
        !controller.snapshot.boards.any(
          (row) => row.id == _boardId && row.archived == _archivedBoards,
        )) {
      _boardId = controller.snapshot.boards
          .where((row) => row.archived == _archivedBoards)
          .firstOrNull
          ?.id;
    }
    final wide = MediaQuery.sizeOf(context).width >= 900;
    final desktop = wide || defaultTargetPlatform == TargetPlatform.macOS;
    final showBoardList = wide || _boardListVisible || _boardId == null;
    final showFolderTree = wide || _folderTreeVisible;
    final navigation = NavigationRail(
      selectedIndex: _index,
      onDestinationSelected: _select,
      labelType: NavigationRailLabelType.all,
      leading: Padding(
        padding: const EdgeInsets.only(bottom: 20),
        child: Column(
          children: [
            const KeeperLogo(compact: true),
            const SizedBox(height: 16),
            IconButton.filled(
              onPressed: () => showQuickAdd(context),
              tooltip: 'Quick add (Control or Command K)',
              icon: const Icon(Icons.add),
            ),
          ],
        ),
      ),
      trailing: Expanded(
        child: Align(
          alignment: Alignment.bottomCenter,
          child: Padding(
            padding: const EdgeInsets.only(bottom: 20),
            child: IconButton(
              onPressed: controller.isPreview
                  ? null
                  : () => runKeeperAction(
                      context,
                      controller,
                      (c) => c.action((r) => r.syncNow()),
                      success: 'Sync finished.',
                    ),
              tooltip: 'Sync now',
              icon: const Icon(Icons.sync),
            ),
          ),
        ),
      ),
      destinations: [
        for (final destination in _destinations)
          NavigationRailDestination(
            icon: Icon(destination.icon),
            selectedIcon: Icon(destination.selected),
            label: Text(destination.label),
          ),
      ],
    );
    final page = IndexedStack(
      index: _index,
      children: [
        Row(
          children: [
            if (showBoardList)
              SizedBox(
                width: wide ? 292 : MediaQuery.sizeOf(context).width,
                child: ColoredBox(
                  color: Theme.of(context).colorScheme.surfaceContainerLowest,
                  child: BoardDirectory(
                    selectedId: _boardId,
                    onSelected: (id) => setState(() {
                      _boardId = id;
                      _boardListVisible = false;
                    }),
                    onCreate: () => showBoardEditor(context),
                    showArchived: _archivedBoards,
                    onArchivedChanged: (value) => setState(() {
                      _archivedBoards = value;
                      _boardListVisible = true;
                    }),
                  ),
                ),
              ),
            if (showBoardList && wide) const VerticalDivider(width: 1),
            if (!showBoardList || wide)
              Expanded(
                child: _boardId == null
                    ? const SizedBox.shrink()
                    : BoardContent(
                        key: ValueKey('${_boardId}_$_navigationGeneration'),
                        boardId: _boardId!,
                        showBack: !wide,
                        onBack: () => setState(() => _boardListVisible = true),
                      ),
              ),
          ],
        ),
        Row(
          children: [
            if (showFolderTree)
              SizedBox(
                width: wide ? 272 : MediaQuery.sizeOf(context).width,
                child: ColoredBox(
                  color: Theme.of(context).colorScheme.surfaceContainerLowest,
                  child: FolderTree(
                    selectedId: _folderId,
                    onSelected: (id) => setState(() {
                      _folderId = id;
                      _folderTreeVisible = false;
                    }),
                    onCreate: _newFolder,
                  ),
                ),
              ),
            if (showFolderTree && wide) const VerticalDivider(width: 1),
            if (!showFolderTree || wide)
              Expanded(
                child: BookmarkDirectory(
                  key: ValueKey('${_folderId}_$_navigationGeneration'),
                  selectedFolder: _folderId,
                  showBack: !wide,
                  onBack: () => setState(() => _folderTreeVisible = true),
                ),
              ),
          ],
        ),
        const UnifiedSearchScreen(),
        const BrowserSyncScreen(),
        const DeletedScreen(),
        const SettingsScreen(),
      ],
    );
    final keyboard = CallbackShortcuts(
      bindings: {
        const SingleActivator(LogicalKeyboardKey.keyK, control: true): () =>
            showQuickAdd(context),
        const SingleActivator(LogicalKeyboardKey.keyK, meta: true): () =>
            showQuickAdd(context),
        const SingleActivator(LogicalKeyboardKey.keyF, control: true): () =>
            _select(2),
        const SingleActivator(LogicalKeyboardKey.keyF, meta: true): () =>
            _select(2),
        for (var index = 0; index < 3; index++)
          SingleActivator(
            LogicalKeyboardKey.digit1,
            meta: true,
            shift: index == 1,
            control: index == 2,
          ): () =>
              _select(index),
      },
      child: Focus(autofocus: desktop, child: page),
    );
    return PopScope(
      canPop: _index == 0 && !(_boardListVisible && _boardId != null),
      onPopInvokedWithResult: (didPop, _) {
        if (didPop) return;
        setState(() {
          if (_index == 1 && !_folderTreeVisible && !wide)
            _folderTreeVisible = true;
          else if (_index == 0 && !_boardListVisible && !wide)
            _boardListVisible = true;
          else
            _index = 0;
        });
      },
      child: Scaffold(
        body: Column(
          children: [
            if (controller.isPreview) const PreviewBanner(),
            if (!controller.isPreview)
              ConnectionBanner(
                summary: controller.summary,
                error: controller.error,
                onSettings: () => _select(5),
              ),
            Expanded(
              child: SafeArea(
                top: false,
                child: desktop
                    ? Row(
                        children: [
                          navigation,
                          const VerticalDivider(width: 1),
                          Expanded(child: keyboard),
                        ],
                      )
                    : keyboard,
              ),
            ),
          ],
        ),
        bottomNavigationBar: desktop
            ? null
            : NavigationBar(
                selectedIndex: _index <= 2 ? _index : 0,
                onDestinationSelected: _select,
                destinations: [
                  for (final destination in _destinations.take(3))
                    NavigationDestination(
                      icon: Icon(destination.icon),
                      selectedIcon: Icon(destination.selected),
                      label: destination.label,
                    ),
                ],
              ),
        floatingActionButton: desktop
            ? null
            : Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  FloatingActionButton.small(
                    heroTag: 'more',
                    onPressed: _more,
                    tooltip: 'More destinations',
                    backgroundColor: Theme.of(
                      context,
                    ).colorScheme.surfaceContainerHighest,
                    foregroundColor: Theme.of(context).colorScheme.onSurface,
                    child: const Icon(Icons.more_horiz),
                  ),
                  const SizedBox(height: 12),
                  FloatingActionButton(
                    heroTag: 'add',
                    onPressed: () => showQuickAdd(context),
                    tooltip: 'Quick add',
                    child: const Icon(Icons.add),
                  ),
                ],
              ),
      ),
    );
  }

  void _more() {
    showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      builder: (sheetContext) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ListTile(
              leading: const Icon(Icons.sync_outlined),
              title: const Text('Browser sync'),
              subtitle: const Text('Profiles, selected roots, and issues'),
              onTap: () {
                Navigator.pop(sheetContext);
                _select(3);
              },
            ),
            ListTile(
              leading: const Icon(Icons.delete_outline),
              title: const Text('Deleted'),
              subtitle: const Text('Recover bookmarks, folders, and pins'),
              onTap: () {
                Navigator.pop(sheetContext);
                _select(4);
              },
            ),
            ListTile(
              leading: const Icon(Icons.settings_outlined),
              title: const Text('Settings'),
              subtitle: const Text('Connection, pending changes, and cache'),
              onTap: () {
                Navigator.pop(sheetContext);
                _select(5);
              },
            ),
          ],
        ),
      ),
    );
  }
}
