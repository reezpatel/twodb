import 'dart:async';

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../app_state.dart';
import '../../models.dart';
import '../../widgets.dart';
import '../details/item_details_screen.dart';

class UnifiedSearchScreen extends StatefulWidget {
  const UnifiedSearchScreen({super.key});
  @override
  State<UnifiedSearchScreen> createState() => _UnifiedSearchScreenState();
}

class _UnifiedSearchScreenState extends State<UnifiedSearchScreen> {
  final _search = TextEditingController();
  Timer? _debounce;
  SearchScope _scope = SearchScope.all;
  String? _boardId;
  String? _folderId;
  String? _tag;
  List<KeeperSearchResult> _results = const [];
  bool _loading = false;
  Object? _error;
  int _request = 0;

  @override
  void initState() {
    super.initState();
    _performSearch();
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _search.dispose();
    super.dispose();
  }

  void _changed() {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 260), _performSearch);
    setState(() {});
  }

  Future<void> _performSearch() async {
    final request = ++_request;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final results = await context.read<KeeperController>().repository.search(
        _search.text,
        SearchFilter(
          scope: _scope,
          boardId: _boardId,
          folderId: _folderId,
          tag: _tag,
        ),
      );
      if (!mounted || request != _request) return;
      setState(() {
        _results = results;
        _loading = false;
      });
    } on Object catch (error) {
      if (!mounted || request != _request) return;
      setState(() {
        _error = error;
        _loading = false;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final controller = context.watch<KeeperController>();
    final tags = <String>{
      ...controller.snapshot.bookmarks.expand((row) => row.tags),
      ...controller.snapshot.pins.expand((row) => row.tags),
    }.toList()..sort();
    final hasFilter = _boardId != null || _folderId != null || _tag != null;
    return Scaffold(
      appBar: AppBar(
        title: const Text('Search'),
        automaticallyImplyLeading: false,
      ),
      body: SafeArea(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(24, 16, 24, 12),
              child: Center(
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 920),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Text(
                        'Find anything you kept.',
                        style: Theme.of(context).textTheme.headlineMedium,
                      ),
                      const SizedBox(height: 8),
                      Text(
                        'Search private bookmarks and visible board pins together. Results come from the native local index when connected.',
                        style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                          color: Theme.of(context).colorScheme.onSurfaceVariant,
                        ),
                      ),
                      const SizedBox(height: 20),
                      Semantics(
                        label: 'Search Keeper',
                        child: TextField(
                          controller: _search,
                          autofocus: MediaQuery.sizeOf(context).width >= 700,
                          onChanged: (_) => _changed(),
                          onSubmitted: (_) {
                            _debounce?.cancel();
                            _performSearch();
                          },
                          textInputAction: TextInputAction.search,
                          decoration: InputDecoration(
                            hintText: 'Title, URL, note, or tag',
                            prefixIcon: const Icon(Icons.search),
                            suffixIcon: _search.text.isEmpty
                                ? null
                                : IconButton(
                                    onPressed: () {
                                      _search.clear();
                                      _changed();
                                    },
                                    icon: const Icon(Icons.clear),
                                    tooltip: 'Clear search',
                                  ),
                          ),
                        ),
                      ),
                      const SizedBox(height: 16),
                      SegmentedButton<SearchScope>(
                        showSelectedIcon: false,
                        segments: const [
                          ButtonSegment(
                            value: SearchScope.all,
                            label: Text('Everything'),
                          ),
                          ButtonSegment(
                            value: SearchScope.bookmarks,
                            label: Text('Bookmarks'),
                          ),
                          ButtonSegment(
                            value: SearchScope.boards,
                            label: Text('Board pins'),
                          ),
                        ],
                        selected: {_scope},
                        onSelectionChanged: (selection) {
                          setState(() {
                            _scope = selection.first;
                            _boardId = null;
                            _folderId = null;
                          });
                          _performSearch();
                        },
                      ),
                      const SizedBox(height: 12),
                      Wrap(
                        spacing: 8,
                        runSpacing: 8,
                        children: [
                          if (_scope != SearchScope.bookmarks)
                            PopupMenuButton<String>(
                              tooltip: 'Filter by board',
                              onSelected: (value) {
                                setState(
                                  () => _boardId = value == '__all__'
                                      ? null
                                      : value,
                                );
                                _performSearch();
                              },
                              itemBuilder: (_) => [
                                const PopupMenuItem(
                                  value: '__all__',
                                  child: Text('All visible boards'),
                                ),
                                ...controller.snapshot.boards
                                    .where((row) => !row.archived)
                                    .map(
                                      (board) => PopupMenuItem(
                                        value: board.id,
                                        child: Text(board.name),
                                      ),
                                    ),
                              ],
                              child: Chip(
                                avatar: const Icon(
                                  Icons.dashboard_outlined,
                                  size: 18,
                                ),
                                label: Text(
                                  _boardId == null
                                      ? 'All boards'
                                      : controller.snapshot.boards
                                                .where(
                                                  (row) => row.id == _boardId,
                                                )
                                                .map((row) => row.name)
                                                .firstOrNull ??
                                            'Board',
                                ),
                              ),
                            ),
                          if (_scope != SearchScope.boards)
                            PopupMenuButton<String>(
                              tooltip: 'Filter by folder',
                              onSelected: (value) {
                                setState(
                                  () => _folderId = value == '__all__'
                                      ? null
                                      : value,
                                );
                                _performSearch();
                              },
                              itemBuilder: (_) => [
                                const PopupMenuItem(
                                  value: '__all__',
                                  child: Text('All folders'),
                                ),
                                ...controller.snapshot.folders
                                    .where((row) => !row.archived)
                                    .map(
                                      (folder) => PopupMenuItem(
                                        value: folder.id,
                                        child: Text(folder.name),
                                      ),
                                    ),
                              ],
                              child: Chip(
                                avatar: const Icon(
                                  Icons.folder_outlined,
                                  size: 18,
                                ),
                                label: Text(
                                  _folderId == null
                                      ? 'All folders'
                                      : controller.snapshot.folders
                                                .where(
                                                  (row) => row.id == _folderId,
                                                )
                                                .map((row) => row.name)
                                                .firstOrNull ??
                                            'Folder',
                                ),
                              ),
                            ),
                          PopupMenuButton<String>(
                            tooltip: 'Filter by tag',
                            onSelected: (value) {
                              setState(
                                () => _tag = value == '__all__' ? null : value,
                              );
                              _performSearch();
                            },
                            itemBuilder: (_) => [
                              const PopupMenuItem(
                                value: '__all__',
                                child: Text('All tags'),
                              ),
                              ...tags.map(
                                (tag) => PopupMenuItem(
                                  value: tag,
                                  child: Text('#$tag'),
                                ),
                              ),
                            ],
                            child: Chip(
                              avatar: const Icon(Icons.sell_outlined, size: 18),
                              label: Text(_tag == null ? 'All tags' : '#$_tag'),
                            ),
                          ),
                          if (hasFilter)
                            ActionChip(
                              avatar: const Icon(
                                Icons.filter_alt_off_outlined,
                                size: 18,
                              ),
                              label: const Text('Clear filters'),
                              onPressed: () {
                                setState(() {
                                  _boardId = null;
                                  _folderId = null;
                                  _tag = null;
                                });
                                _performSearch();
                              },
                            ),
                        ],
                      ),
                    ],
                  ),
                ),
              ),
            ),
            const Divider(),
            Expanded(child: _resultsBody(controller, hasFilter)),
          ],
        ),
      ),
    );
  }

  Widget _resultsBody(KeeperController controller, bool hasFilter) {
    if (_error != null) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(
                Icons.error_outline,
                size: 40,
                color: Theme.of(context).colorScheme.error,
              ),
              const SizedBox(height: 12),
              Text(errorMessage(_error!), textAlign: TextAlign.center),
              const SizedBox(height: 16),
              OutlinedButton(
                onPressed: _performSearch,
                child: const Text('Try again'),
              ),
            ],
          ),
        ),
      );
    }
    if (_loading && _results.isEmpty)
      return const Center(child: CircularProgressIndicator());
    if (_results.isEmpty) {
      return KeeperEmptyState(
        icon: Icons.search,
        title: _search.text.isEmpty && !hasFilter
            ? 'Your library, within reach'
            : 'No matches',
        message: _search.text.isEmpty && !hasFilter
            ? 'Search across all your bookmarks and the boards you can see. Private rows stay private.'
            : 'Try different words, another scope, or clear a filter.',
      );
    }
    return ListView.separated(
      padding: const EdgeInsets.fromLTRB(24, 20, 24, 36),
      itemCount: _results.length + 1,
      separatorBuilder: (_, _) => const SizedBox(height: 8),
      itemBuilder: (context, index) {
        if (index == 0) {
          return Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: Text(
              '${_results.length}${_results.length == 50 ? '+' : ''} results · local index',
              style: Theme.of(context).textTheme.labelMedium?.copyWith(
                color: Theme.of(context).colorScheme.onSurfaceVariant,
              ),
            ),
          );
        }
        final result = _results[index - 1];
        return Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 920),
            child: Card(
              child: ListTile(
                contentPadding: const EdgeInsets.symmetric(
                  horizontal: 16,
                  vertical: 8,
                ),
                leading: LinkGlyph(note: result.url == null),
                title: Text(
                  result.title,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                ),
                subtitle: Padding(
                  padding: const EdgeInsets.only(top: 5),
                  child: Text(
                    '${result.kind == SearchScope.bookmarks ? 'Bookmark' : 'Board pin'} · ${result.subtitle.isEmpty ? 'Unsorted' : result.subtitle}\n${result.url ?? 'Note'}',
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
                trailing: const Icon(Icons.chevron_right),
                onTap: () => Navigator.push(
                  context,
                  MaterialPageRoute<void>(
                    builder: (_) => ChangeNotifierProvider.value(
                      value: controller,
                      child: result.kind == SearchScope.bookmarks
                          ? BookmarkDetailsScreen(bookmarkId: result.id)
                          : PinDetailsScreen(
                              boardId: result.containerId,
                              pinId: result.id,
                            ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        );
      },
    );
  }
}
