import 'dart:async';
import 'dart:io';
import 'dart:typed_data';

import '../models.dart';
import '../native_bridge.dart';
import 'keeper_repository.dart';
import 'native_keeper_repository.dart';

/// Volatile, explicitly labelled UI preview. It is never selected automatically
/// after a native failure and is not represented as durable or synced storage.
class PreviewKeeperRepository implements KeeperRepository {
  PreviewKeeperRepository({bool seeded = true}) {
    if (seeded) _seed();
  }

  final _changes = StreamController<void>.broadcast();
  late SyncSummary _summary = const SyncSummary(
    connection: ConnectionState.preview,
    kind: RepositoryKind.preview,
    server: 'Preview only · no server',
    workspace: 'Design preview',
    pendingCount: 2,
    cacheBytes: 18 * 1024 * 1024,
    message: 'Volatile UI data. Nothing is persisted or synchronized.',
  );
  late List<Board> _boards = [];
  late List<BoardSection> _sections = [];
  late List<Pin> _pins = [];
  late List<PinAttachment> _attachments = [];
  late List<BookmarkFolder> _folders = [];
  late List<Bookmark> _bookmarks = [];
  late List<BrowserProfile> _profiles = [];
  late List<PendingChange> _pending = [];
  final List<QuickAddDraft> _drafts = [];
  final _attachmentBytes = <String, Uint8List>{};

  @override
  Stream<void> get changes => _changes.stream;
  @override
  RepositoryKind get kind => RepositoryKind.preview;
  @override
  SyncSummary get summary => _summary;

  void _seed() {
    const people = [
      BoardMember(id: 'me', name: 'You', owner: true, self: true),
      BoardMember(id: 'maya', name: 'Maya Chen'),
      BoardMember(id: 'alex', name: 'Alex Rivera'),
    ];
    _boards = [
      Board(
        id: 'research',
        name: 'Product research',
        description: 'A shared reading list for our next product cycle.',
        members: people,
      ),
      Board(
        id: 'design',
        name: 'Design references',
        description:
            'Patterns, typography, and small details worth revisiting.',
        members: [people[0]],
        color: 0x715f8c,
      ),
      Board(
        id: 'weekend',
        name: 'Weekend field notes',
        description: 'Places to go and things to try.',
        members: [people[0], people[2]],
        color: 0x986b3f,
      ),
    ];
    _sections = const [
      BoardSection(
        id: 'now',
        boardId: 'research',
        name: 'Read next',
        position: 0,
      ),
      BoardSection(
        id: 'later',
        boardId: 'research',
        name: 'Background',
        position: 1,
      ),
      BoardSection(
        id: 'interfaces',
        boardId: 'design',
        name: 'Interfaces',
        position: 0,
      ),
      BoardSection(
        id: 'type',
        boardId: 'design',
        name: 'Typography',
        position: 1,
      ),
      BoardSection(
        id: 'places',
        boardId: 'weekend',
        name: 'Places',
        position: 0,
      ),
    ];
    _pins = [
      Pin(
        id: 'pin-1',
        createdAt: DateTime.fromMillisecondsSinceEpoch(1700000060000),
        boardId: 'research',
        sectionId: 'now',
        title: 'Designing calm software',
        url: 'https://www.designingcalmsoftware.example/',
        note: 'Useful framing for defaults, status, and focus.',
        tags: ['calm', 'principles'],
        metadata: MetadataState.ready,
        fetchedTitle: 'Designing calm software',
        fetchedDescription:
            'Principles for making technology feel quieter and more humane.',
        siteName: 'Field Notes',
      ),
      Pin(
        id: 'pin-2',
        createdAt: DateTime.fromMillisecondsSinceEpoch(1700000120000),
        boardId: 'research',
        sectionId: 'now',
        title: 'Offline is a feature, not an error state',
        url: 'https://offlinefirst.example/essay',
        tags: ['offline', 'architecture'],
        delivery: DeliveryState.localPending,
        metadata: MetadataState.pending,
        note: 'Compare the durability model with our sync client.',
      ),
      Pin(
        id: 'pin-3',
        createdAt: DateTime.fromMillisecondsSinceEpoch(1700000180000),
        boardId: 'research',
        sectionId: 'later',
        title: 'Questions for the next research session',
        note:
            'What does “done” mean when the network disappears? Which actions need a connection, and why?',
        tags: ['research'],
      ),
      Pin(
        id: 'pin-4',
        createdAt: DateTime.fromMillisecondsSinceEpoch(1700000240000),
        boardId: 'design',
        sectionId: 'interfaces',
        title: 'Accessible target sizes',
        url:
            'https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html',
        tags: ['accessibility'],
        metadata: MetadataState.ready,
        siteName: 'W3C',
      ),
      Pin(
        id: 'pin-5',
        createdAt: DateTime.fromMillisecondsSinceEpoch(1700000300000),
        boardId: 'design',
        sectionId: 'type',
        title: 'A practical guide to readable type',
        url: 'https://practicaltypography.example/',
        tags: ['type'],
        metadata: MetadataState.ready,
      ),
      Pin(
        id: 'pin-6',
        createdAt: DateTime.fromMillisecondsSinceEpoch(1700000360000),
        boardId: 'weekend',
        sectionId: 'places',
        title: 'Coastal botanical garden',
        url: 'https://gardens.example/coastal',
        note: 'Go early. The greenhouse opens at nine.',
        tags: ['outdoors'],
      ),
    ];
    _folders = const [
      BookmarkFolder(id: 'reading', name: 'Reading', position: 0),
      BookmarkFolder(
        id: 'essays',
        name: 'Essays',
        parentId: 'reading',
        position: 0,
      ),
      BookmarkFolder(
        id: 'papers',
        name: 'Papers',
        parentId: 'reading',
        position: 1,
      ),
      BookmarkFolder(id: 'work', name: 'Work', position: 1),
      BookmarkFolder(id: 'recipes', name: 'Recipes', position: 2),
      BookmarkFolder(id: 'travel', name: 'Travel', position: 3),
    ];
    _bookmarks = [
      Bookmark(
        id: 'book-1',
        title: 'The Shape of Design',
        url: 'https://shapeofdesignbook.com/',
        folderId: 'reading',
        tags: ['design', 'books'],
        metadata: MetadataState.ready,
        siteName: 'Frank Chimero',
        note: 'Revisit the chapter on improvisation.',
      ),
      Bookmark(
        id: 'book-2',
        title: 'Local-first software',
        url: 'https://www.inkandswitch.com/local-first/',
        folderId: 'essays',
        tags: ['offline', 'sync'],
        metadata: MetadataState.ready,
        siteName: 'Ink & Switch',
        note: 'Seven ideals for software that works beyond the cloud.',
      ),
      Bookmark(
        id: 'book-3',
        title: 'Designing for accessibility',
        url: 'https://www.w3.org/WAI/fundamentals/accessibility-intro/',
        folderId: 'work',
        tags: ['accessibility', 'reference'],
        metadata: MetadataState.ready,
        siteName: 'W3C',
      ),
      Bookmark(
        id: 'book-4',
        title: 'A quieter kind of notification',
        url: 'https://calmtech.example/notifications',
        folderId: 'essays',
        tags: ['calm', 'attention'],
        delivery: DeliveryState.localPending,
        metadata: MetadataState.pending,
        note: 'Saved offline from the Android share sheet.',
      ),
      Bookmark(
        id: 'book-5',
        title: 'Simple lemon pasta',
        url: 'https://recipes.example/lemon-pasta',
        folderId: 'recipes',
        tags: ['dinner', 'quick'],
        metadata: MetadataState.ready,
      ),
      Bookmark(
        id: 'book-6',
        title: 'Night train guide',
        url: 'https://rail.example/night-trains',
        folderId: 'travel',
        tags: ['rail', 'planning'],
        metadata: MetadataState.failed,
      ),
      Bookmark(
        id: 'book-removed',
        title: 'Removed reading note',
        url: 'https://notes.example/removed',
        folderId: 'reading',
        previousFolderId: 'reading',
        deletedAt: DateTime(2026, 1, 3, 12),
      ),
    ];
    _profiles = [
      BrowserProfile(
        id: 'chrome-work',
        name: 'Chrome · Work profile',
        roots: const ['Bookmarks bar', 'Work'],
        trackedNodes: 1248,
        pending: 1,
        lastSync: DateTime.now().subtract(const Duration(minutes: 8)),
        issues: const [
          BrowserIssue(
            id: 'issue-1',
            title: 'A moved folder needs your choice',
            message:
                'Both versions are retained. Choose which location to keep during reconciliation.',
            conflict: true,
            localVersion: 'Keeper · Reading / Essays',
            browserVersion: 'Chrome · Work / Research',
          ),
        ],
      ),
      BrowserProfile(
        id: 'chrome-personal',
        name: 'Chrome · Personal',
        roots: const ['Bookmarks bar'],
        trackedNodes: 384,
        lastSync: DateTime.now().subtract(const Duration(hours: 3)),
      ),
    ];
    _pending = [
      PendingChange(
        id: 'draft-pending-share',
        title: 'A quieter kind of notification',
        kind: PendingKind.shareDraft,
        draft: const QuickAddDraft(
          id: 'pending-share',
          url: 'https://calm.example/notifications',
          title: 'A quieter kind of notification',
        ),
        createdAt: DateTime.now().subtract(const Duration(minutes: 42)),
      ),
      PendingChange(
        id: 'pending-pin',
        title: 'Offline is a feature, not an error state',
        kind: PendingKind.pin,
        createdAt: DateTime.now().subtract(const Duration(hours: 2)),
      ),
    ];
  }

  @override
  Future<SyncSummary> open() async => _summary;

  @override
  Future<KeeperSnapshot> snapshot() async => KeeperSnapshot(
    summary: _summary,
    boards: _boards,
    sections: _sections,
    pins: _pins,
    attachments: _attachments,
    folders: _folders,
    bookmarks: _bookmarks,
    profiles: _profiles,
    pending: _projectedPending,
  );

  List<PendingChange> get _projectedPending {
    final drafts = _drafts.map(
      (draft) => PendingChange(
        id: 'draft-${draft.id}',
        title: draft.title.isEmpty
            ? 'Shared link awaiting confirmation'
            : draft.title,
        kind: PendingKind.shareDraft,
        createdAt: DateTime.fromMillisecondsSinceEpoch(0),
        draft: draft,
      ),
    );
    final ids = drafts.map((row) => row.id).toSet();
    return [
      ..._pending.where(
        (row) => row.kind != PendingKind.shareDraft || ids.contains(row.id),
      ),
      ...drafts,
    ];
  }

  void _notify() {
    _summary = SyncSummary(
      connection: ConnectionState.preview,
      kind: RepositoryKind.preview,
      server: _summary.server,
      workspace: _summary.workspace,
      pendingCount: _projectedPending.length,
      cacheBytes: _summary.cacheBytes,
      message: _summary.message,
    );
    _changes.add(null);
  }

  @override
  Future<List<KeeperSearchResult>> search(
    String query,
    SearchFilter filter, {
    int page = 0,
  }) async {
    final needle = query.trim().toLowerCase();
    bool matches(String title, String body, List<String> tags) =>
        needle.isEmpty ||
        '$title $body ${tags.join(' ')}'.toLowerCase().contains(needle);
    final results = <KeeperSearchResult>[
      if (filter.scope != SearchScope.boards)
        for (final bookmark in _bookmarks.where(
          (row) => !row.archived && row.deletedAt == null,
        ))
          if ((filter.folderId == null ||
                  bookmark.folderId == filter.folderId) &&
              (filter.tag == null || bookmark.tags.contains(filter.tag)) &&
              matches(
                bookmark.title,
                '${bookmark.url} ${bookmark.note}',
                bookmark.tags,
              ))
            KeeperSearchResult(
              id: bookmark.id,
              title: bookmark.title,
              subtitle: _folderName(bookmark.folderId),
              kind: SearchScope.bookmarks,
              containerId: bookmark.folderId ?? '',
              url: bookmark.url,
              tags: bookmark.tags,
            ),
      if (filter.scope != SearchScope.bookmarks)
        for (final pin in _pins.where(
          (row) => !row.archived && row.deletedAt == null,
        ))
          if ((filter.boardId == null || pin.boardId == filter.boardId) &&
              (filter.tag == null || pin.tags.contains(filter.tag)) &&
              matches(pin.title, '${pin.url ?? ''} ${pin.note}', pin.tags))
            KeeperSearchResult(
              id: pin.id,
              title: pin.title,
              subtitle: _boardName(pin.boardId),
              kind: SearchScope.boards,
              containerId: pin.boardId,
              url: pin.url,
              tags: pin.tags,
            ),
    ];
    results.sort((a, b) {
      if (needle.isNotEmpty) {
        final aTitle = a.title.toLowerCase().contains(needle);
        final bTitle = b.title.toLowerCase().contains(needle);
        if (aTitle != bTitle) return aTitle ? -1 : 1;
      }
      return a.title.toLowerCase().compareTo(b.title.toLowerCase());
    });
    return results.skip(page * 50).take(50).toList(growable: false);
  }

  String _folderName(String? id) =>
      _folders
          .where((folder) => folder.id == id)
          .map((folder) => folder.name)
          .firstOrNull ??
      'Unsorted';
  String _boardName(String id) =>
      _boards
          .where((board) => board.id == id)
          .map((board) => board.name)
          .firstOrNull ??
      'Board';

  @override
  Future<String> createBoard({
    required String name,
    String description = '',
    int color = 0x526f61,
  }) async {
    final id = stableLocalId('board');
    _boards = [
      ..._boards,
      Board(
        id: id,
        name: checkedBoardName(name),
        description: description,
        color: color,
        members: const [
          BoardMember(id: 'me', name: 'You', owner: true, self: true),
        ],
      ),
    ];
    _notify();
    return id;
  }

  @override
  Future<void> saveBoard(
    String id, {
    String? name,
    String? description,
    int? color,
  }) async {
    _boards = [
      for (final board in _boards)
        if (board.id == id)
          Board(
            id: board.id,
            name: name == null ? board.name : checkedBoardName(name),
            description: description ?? board.description,
            color: color ?? board.color,
            members: board.members,
            archived: board.archived,
            deletedAt: board.deletedAt,
          )
        else
          board,
    ];
    _notify();
  }

  @override
  Future<void> changeMembers(
    String boardId, {
    List<String> add = const [],
    List<String> remove = const [],
  }) async {
    _boards = [
      for (final board in _boards)
        if (board.id == boardId)
          Board(
            id: board.id,
            name: board.name,
            description: board.description,
            color: board.color,
            archived: board.archived,
            deletedAt: board.deletedAt,
            members: [
              ...board.members.where(
                (member) =>
                    !member.owner &&
                    !remove.contains(member.id) &&
                    !add.contains(member.id),
              ),
              for (final id in add) BoardMember(id: id, name: id),
            ],
          )
        else
          board,
    ];
    _notify();
  }

  @override
  Future<void> transferOwnership(String boardId, String memberId) async {
    _boards = [
      for (final board in _boards)
        if (board.id == boardId &&
            board.members.any((member) => member.id == memberId))
          Board(
            id: board.id,
            name: board.name,
            description: board.description,
            color: board.color,
            archived: board.archived,
            deletedAt: board.deletedAt,
            members: [
              for (final member in board.members)
                BoardMember(
                  id: member.id,
                  name: member.name,
                  self: member.self,
                  owner: member.id == memberId,
                ),
            ],
          )
        else
          board,
    ];
    _notify();
  }

  @override
  Future<void> archiveBoard(String id, bool archived) async {
    _boards = [
      for (final board in _boards)
        if (board.id == id)
          Board(
            id: board.id,
            name: board.name,
            description: board.description,
            color: board.color,
            members: board.members,
            archived: archived,
            deletedAt: board.deletedAt,
          )
        else
          board,
    ];
    _notify();
  }

  @override
  Future<String> createSection(String boardId, String name) async {
    final id = stableLocalId('section');
    _sections = [
      ..._sections,
      BoardSection(
        id: id,
        boardId: boardId,
        name: checkedTitle(name, 'section name'),
        position: _sections.where((row) => row.boardId == boardId).length,
      ),
    ];
    _notify();
    return id;
  }

  @override
  Future<String> createPin(QuickAddDraft draft) async {
    if (draft.boardId == null)
      throw const NativeFailure(
        'keeper.destination_required',
        'Choose a board for this pin.',
      );
    final id = stableLocalId('pin');
    _pins = [
      ..._pins,
      Pin(
        id: id,
        boardId: draft.boardId!,
        sectionId: draft.sectionId,
        title: draft.title.trim().isEmpty
            ? hostForTitle(draft.url)
            : checkedTitle(draft.title, 'Title'),
        url: draft.url.trim().isEmpty ? null : normalizeHttpUrl(draft.url),
        note: draft.note,
        tags: checkedTags(draft.tags),
        delivery: DeliveryState.localPending,
        metadata: draft.url.isEmpty
            ? MetadataState.unknown
            : MetadataState.pending,
        createdAt: DateTime.now(),
      ),
    ];
    _pending = [
      ..._pending.where((row) => row.id != id),
      PendingChange(
        id: id,
        title: draft.title.isEmpty ? hostForTitle(draft.url) : draft.title,
        kind: PendingKind.pin,
        createdAt: DateTime.now(),
      ),
    ];
    if (draft.id case final id?) _removeDraft(id);
    _notify();
    return id;
  }

  @override
  Future<void> savePin(
    String id, {
    String? title,
    String? url,
    bool changeUrl = false,
    String? note,
    List<String>? tags,
  }) async {
    _pins = [
      for (final pin in _pins)
        if (pin.id == id)
          Pin(
            id: pin.id,
            boardId: pin.boardId,
            sectionId: pin.sectionId,
            title: title ?? pin.title,
            url: changeUrl
                ? (url == null || url.trim().isEmpty
                      ? null
                      : normalizeHttpUrl(url))
                : pin.url,
            note: note ?? pin.note,
            tags: tags ?? pin.tags,
            createdAt: pin.createdAt,
            delivery: DeliveryState.localPending,
            metadata: changeUrl ? MetadataState.pending : pin.metadata,
            fetchedTitle: pin.fetchedTitle,
            fetchedDescription: pin.fetchedDescription,
            siteName: pin.siteName,
            archived: pin.archived,
            deletedAt: pin.deletedAt,
            previousSectionId: pin.previousSectionId,
          )
        else
          pin,
    ];
    _notify();
  }

  @override
  Future<void> moveOrCopyPin(
    String boardId,
    String pinId,
    String destinationBoardId,
    String? sectionId, {
    required bool move,
  }) async {
    final pin = _pins.firstWhere((row) => row.id == pinId);
    if (move) {
      _pins = [
        for (final row in _pins)
          if (row.id == pinId)
            Pin(
              id: row.id,
              boardId: destinationBoardId,
              sectionId: sectionId,
              title: row.title,
              url: row.url,
              note: row.note,
              tags: row.tags,
              delivery: DeliveryState.localPending,
              metadata: row.metadata,
            )
          else
            row,
      ];
    } else {
      _pins = [
        ..._pins,
        Pin(
          id: stableLocalId('pin'),
          boardId: destinationBoardId,
          sectionId: sectionId,
          title: pin.title,
          url: pin.url,
          note: pin.note,
          tags: pin.tags,
          delivery: DeliveryState.localPending,
          metadata: pin.metadata,
        ),
      ];
    }
    _notify();
  }

  @override
  Future<String> addPinAttachment(
    String boardId,
    String pinId, {
    required String id,
    required String path,
    required String name,
    required String kind,
  }) async {
    final bytes = await File(path).readAsBytes();
    _attachmentBytes[id] = bytes;
    _attachments = [
      ..._attachments,
      PinAttachment(
        id: id,
        boardId: boardId,
        pinId: pinId,
        name: name,
        kind: kind,
        size: bytes.length,
      ),
    ];
    _notify();
    return id;
  }

  @override
  Future<Uint8List> readPinAttachment(
    String boardId,
    String pinId,
    String id,
  ) async => _attachmentBytes[id] ?? Uint8List(0);

  @override
  Future<void> removePinAttachment(
    String boardId,
    String pinId,
    String id,
  ) async {
    _attachmentBytes.remove(id);
    _attachments = _attachments.where((row) => row.id != id).toList();
    _notify();
  }

  @override
  Future<void> archivePin(String boardId, String pinId, bool archived) async {
    _pins = [
      for (final pin in _pins)
        if (pin.id == pinId)
          Pin(
            id: pin.id,
            boardId: pin.boardId,
            sectionId: pin.sectionId,
            title: pin.title,
            url: pin.url,
            note: pin.note,
            tags: pin.tags,
            createdAt: pin.createdAt,
            delivery: pin.delivery,
            metadata: pin.metadata,
            fetchedTitle: pin.fetchedTitle,
            fetchedDescription: pin.fetchedDescription,
            siteName: pin.siteName,
            archived: archived,
            deletedAt: pin.deletedAt,
            previousSectionId: pin.previousSectionId,
          )
        else
          pin,
    ];
    _notify();
  }

  @override
  Future<String> createFolder({required String name, String? parentId}) async {
    final id = stableLocalId('folder');
    _folders = [
      ..._folders,
      BookmarkFolder(
        id: id,
        name: checkedTitle(name, 'Folder name'),
        parentId: parentId,
        position: _folders.length,
      ),
    ];
    _notify();
    return id;
  }

  @override
  Future<void> moveFolder(String id, String? parentId) async {
    _folders = [
      for (final folder in _folders)
        if (folder.id == id)
          BookmarkFolder(
            id: folder.id,
            name: folder.name,
            parentId: parentId,
            position: folder.position,
            archived: folder.archived,
            deletedAt: folder.deletedAt,
            previousParentId: folder.previousParentId,
          )
        else
          folder,
    ];
    _notify();
  }

  @override
  Future<String> createBookmark(QuickAddDraft draft) async {
    final id = stableLocalId('bookmark');
    _bookmarks = [
      ..._bookmarks,
      Bookmark(
        id: id,
        folderId: draft.folderId,
        title: draft.title.trim().isEmpty
            ? hostForTitle(draft.url)
            : checkedTitle(draft.title, 'Title'),
        url: normalizeHttpUrl(draft.url),
        note: draft.note,
        tags: checkedTags(draft.tags),
        delivery: DeliveryState.localPending,
        metadata: MetadataState.pending,
        position: _bookmarks.length,
      ),
    ];
    _pending = [
      ..._pending.where((row) => row.id != id),
      PendingChange(
        id: id,
        title: draft.title.isEmpty ? hostForTitle(draft.url) : draft.title,
        kind: PendingKind.bookmark,
        createdAt: DateTime.now(),
      ),
    ];
    if (draft.id case final id?) _removeDraft(id);
    _notify();
    return id;
  }

  @override
  Future<void> saveBookmark(
    String id, {
    String? title,
    String? url,
    String? note,
    List<String>? tags,
    String? folderId,
    bool moveFolder = false,
  }) async {
    _bookmarks = [
      for (final bookmark in _bookmarks)
        if (bookmark.id == id)
          Bookmark(
            id: bookmark.id,
            folderId: moveFolder ? folderId : bookmark.folderId,
            title: title ?? bookmark.title,
            url: url == null ? bookmark.url : normalizeHttpUrl(url),
            note: note ?? bookmark.note,
            tags: tags ?? bookmark.tags,
            source: bookmark.source,
            position: bookmark.position,
            delivery: DeliveryState.localPending,
            metadata: url == null ? bookmark.metadata : MetadataState.pending,
            fetchedTitle: bookmark.fetchedTitle,
            fetchedDescription: bookmark.fetchedDescription,
            siteName: bookmark.siteName,
            archived: bookmark.archived,
            deletedAt: bookmark.deletedAt,
            previousFolderId: bookmark.previousFolderId,
          )
        else
          bookmark,
    ];
    _notify();
  }

  @override
  Future<void> moveBookmark(String id, String? folderId, int position) =>
      saveBookmark(id, folderId: folderId, moveFolder: true);

  @override
  Future<void> archiveBookmark(String id, bool archived) async {
    _bookmarks = [
      for (final bookmark in _bookmarks)
        if (bookmark.id == id)
          Bookmark(
            id: bookmark.id,
            folderId: bookmark.folderId,
            title: bookmark.title,
            url: bookmark.url,
            note: bookmark.note,
            tags: bookmark.tags,
            source: bookmark.source,
            position: bookmark.position,
            delivery: bookmark.delivery,
            metadata: bookmark.metadata,
            fetchedTitle: bookmark.fetchedTitle,
            fetchedDescription: bookmark.fetchedDescription,
            siteName: bookmark.siteName,
            archived: archived,
            deletedAt: bookmark.deletedAt,
            previousFolderId: bookmark.previousFolderId,
          )
        else
          bookmark,
    ];
    _notify();
  }

  @override
  Future<void> archiveFolderSubtree(String id, bool archived) async {
    final descendants = <String>{id};
    var changed = true;
    while (changed) {
      changed = false;
      for (final folder in _folders) {
        if (folder.parentId != null &&
            descendants.contains(folder.parentId) &&
            descendants.add(folder.id))
          changed = true;
      }
    }
    _folders = [
      for (final folder in _folders)
        if (descendants.contains(folder.id))
          BookmarkFolder(
            id: folder.id,
            name: folder.name,
            parentId: folder.parentId,
            position: folder.position,
            archived: archived,
            deletedAt: folder.deletedAt,
            previousParentId: folder.previousParentId,
          )
        else
          folder,
    ];
    _notify();
  }

  @override
  Future<void> deleteBookmark(String id) async {
    _bookmarks = [
      for (final bookmark in _bookmarks)
        if (bookmark.id == id)
          Bookmark(
            id: bookmark.id,
            folderId: bookmark.folderId,
            title: bookmark.title,
            url: bookmark.url,
            note: bookmark.note,
            tags: bookmark.tags,
            source: bookmark.source,
            position: bookmark.position,
            delivery: bookmark.delivery,
            metadata: bookmark.metadata,
            deletedAt: DateTime.now(),
            previousFolderId: bookmark.folderId,
          )
        else
          bookmark,
    ];
    _notify();
  }

  @override
  Future<void> deletePin(String boardId, String pinId) async {
    _pins = [
      for (final pin in _pins)
        if (pin.id == pinId)
          Pin(
            id: pin.id,
            boardId: pin.boardId,
            sectionId: pin.sectionId,
            title: pin.title,
            url: pin.url,
            note: pin.note,
            tags: pin.tags,
            createdAt: pin.createdAt,
            delivery: pin.delivery,
            metadata: pin.metadata,
            deletedAt: DateTime.now(),
            previousSectionId: pin.sectionId,
          )
        else
          pin,
    ];
    _notify();
  }

  @override
  Future<void> restoreDeleted(
    DeletedKind kind,
    String id, {
    String? destinationId,
  }) async {
    if (kind == DeletedKind.bookmark) {
      _bookmarks = [
        for (final bookmark in _bookmarks)
          if (bookmark.id == id)
            Bookmark(
              id: bookmark.id,
              folderId: destinationId == '__unsorted__'
                  ? null
                  : destinationId ?? bookmark.previousFolderId,
              title: bookmark.title,
              url: bookmark.url,
              note: bookmark.note,
              tags: bookmark.tags,
              source: bookmark.source,
              delivery: DeliveryState.localPending,
              metadata: bookmark.metadata,
            )
          else
            bookmark,
      ];
    } else if (kind == DeletedKind.pin) {
      _pins = [
        for (final pin in _pins)
          if (pin.id == id)
            Pin(
              id: pin.id,
              boardId: destinationId ?? pin.boardId,
              sectionId: pin.previousSectionId,
              title: pin.title,
              url: pin.url,
              note: pin.note,
              tags: pin.tags,
              delivery: DeliveryState.localPending,
              metadata: pin.metadata,
            )
          else
            pin,
      ];
    } else if (kind == DeletedKind.folder) {
      _folders = [
        for (final folder in _folders)
          if (folder.id == id)
            BookmarkFolder(
              id: folder.id,
              name: folder.name,
              parentId: destinationId ?? folder.previousParentId,
              position: folder.position,
            )
          else
            folder,
      ];
    }
    _notify();
  }

  @override
  Future<void> syncNow() async => _notify();

  @override
  Future<void> retryPending(String id) async {
    _pending = [
      for (final pending in _pending)
        if (pending.id == id)
          PendingChange(
            id: pending.id,
            title: pending.title,
            kind: pending.kind,
            createdAt: pending.createdAt,
            attempts: pending.attempts + 1,
            error: 'Preview only: there is no sync connection.',
            workspaceBound: pending.workspaceBound,
          )
        else
          pending,
    ];
    _notify();
  }

  @override
  Future<void> discardPending(String id) async {
    _pending = _pending.where((row) => row.id != id).toList();
    _notify();
  }

  @override
  Future<void> retryBrowserIssue(String issueId) async {
    throw const NativeFailure(
      'preview.offline',
      'This is a volatile UI preview. Retry browser issues from the Chrome extension in a connected workspace.',
    );
  }

  @override
  Future<void> requestOnlineRefresh(String targetId) async {}

  @override
  Future<void> clearAssetCache() async {
    _summary = SyncSummary(
      connection: ConnectionState.preview,
      kind: RepositoryKind.preview,
      server: _summary.server,
      workspace: _summary.workspace,
      pendingCount: _projectedPending.length,
      cacheBytes: 0,
      message: _summary.message,
    );
    _notify();
  }

  @override
  Future<QuickAddDraft> saveIntake(NativeIntake intake) async {
    if (intake.text == null && intake.link == null)
      return const QuickAddDraft();
    final saved = await saveDraft(draftFromIntake(intake));
    return saved;
  }

  @override
  Future<List<QuickAddDraft>> intakeDrafts() async =>
      List.unmodifiable(_drafts);

  @override
  Future<void> discardIntake(String? id) async {
    if (id != null) {
      _removeDraft(id);
      _notify();
    }
  }

  @override
  Future<QuickAddDraft> saveDraft(QuickAddDraft draft) async {
    final id = draft.id ?? stableLocalId('share');
    final saved = QuickAddDraft(
      id: id,
      url: draft.url,
      title: draft.title,
      note: draft.note,
      tags: draft.tags,
      destination: draft.destination,
      folderId: draft.folderId,
      boardId: draft.boardId,
      sectionId: draft.sectionId,
    );
    if (_drafts.any((row) => row.id == id)) return saved;
    _drafts.add(saved);
    _pending = [
      ..._pending,
      PendingChange(
        id: 'draft-$id',
        title: saved.title.isEmpty
            ? 'Shared link awaiting confirmation'
            : saved.title,
        kind: PendingKind.shareDraft,
        createdAt: DateTime.now(),
        draft: saved,
      ),
    ];
    _notify();
    return saved;
  }

  void _removeDraft(String id) {
    _drafts.removeWhere((row) => row.id == id);
    _pending = _pending.where((row) => row.id != 'draft-$id').toList();
  }

  @override
  Future<Uint8List?> asset(
    String targetId, {
    required bool image,
    bool online = false,
  }) async => null;

  @override
  Future<void> close() async => _changes.close();
}
