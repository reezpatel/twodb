import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:path_provider/path_provider.dart';

import '../models.dart';
import '../native_bridge.dart';
import 'keeper_repository.dart';

/// Production repository backed by the shared Rust twodb-client ABI.
///
/// Every write resolves only after the native encrypted transaction/outbox write.
/// There is intentionally no Dart fallback for failed durable operations.
class NativeKeeperRepository implements KeeperRepository {
  NativeKeeperRepository(this._bridge) {
    _nativeChanges = _bridge.nativeChanges.listen((_) {
      if (!_closed && !_closing && !_changes.isClosed) _changes.add(null);
    });
  }

  final NativeBridge _bridge;
  final _changes = StreamController<void>.broadcast();
  SyncSummary _summary = const SyncSummary(
    connection: ConnectionState.connecting,
  );
  bool _opened = false;
  bool _closed = false;
  bool _closing = false;
  Future<void> _idle = Future<void>.value();
  StreamSubscription<void>? _nativeChanges;

  @override
  Stream<void> get changes => _changes.stream;
  @override
  RepositoryKind get kind => RepositoryKind.native;
  @override
  SyncSummary get summary => _summary;

  @override
  Future<SyncSummary> open() async {
    final support = await getApplicationSupportDirectory();
    final opened = await _bridge.open({
      'folder': '${support.path}/rust',
      'appLink': 'keeper://signed-in',
      'contractVersion': keeperContractVersion,
    });
    _summary = SyncSummary.fromJson(opened);
    _opened = true;
    if (_summary.contractVersion != keeperContractVersion) {
      throw const NativeFailure(
        'contract.incompatible',
        'Update needed: this Keeper app and the native client use different contracts. Unsent edits are retained.',
      );
    }
    if (!_summary.canEdit && _summary.connection != ConnectionState.unpaired) {
      throw NativeFailure(
        'keeper.unavailable',
        _summary.message ??
            'Keeper is not available. No data has been substituted.',
      );
    }
    if (_summary.canEdit) {
      // This is host-local signaling, not a repository mutation.
      unawaited(_bridge.call('repositoryReady').catchError((_) {}));
    }
    return _summary;
  }

  Future<T> _call<T>(
    String method, [
    Map<String, dynamic> arguments = const {},
  ]) async {
    if (!_opened || _closed || _closing)
      throw const NativeFailure(
        'keeper.closed',
        'The Keeper repository is not open.',
      );
    final previous = _idle;
    final done = Completer<void>();
    _idle = previous.then((_) => done.future);
    if (_closed || _closing) {
      done.complete();
      throw const NativeFailure(
        'keeper.closed',
        'The Keeper repository is closing.',
      );
    }
    try {
      final result = await _bridge.call(method, arguments);
      // A read is not a repository change. Emitting here for snapshot/search
      // creates an endless snapshot → change → snapshot loop in the controller.
      if (!_changes.isClosed &&
          !const {
            'snapshot',
            'searchLocal',
            'summary',
            'asset',
            'listIntakeDrafts',
          }.contains(method)) {
        _changes.add(null);
      }
      return result as T;
    } finally {
      done.complete();
    }
  }

  @override
  Future<KeeperSnapshot> snapshot() async {
    final result = await _call<dynamic>('snapshot');
    return KeeperSnapshot.fromJson(mapValue(result));
  }

  @override
  Future<List<KeeperSearchResult>> search(
    String query,
    SearchFilter filter, {
    int page = 0,
  }) async {
    final result = await _call<dynamic>('searchLocal', {
      'query': query,
      'page': page,
      'scope': filter.scope.name,
      if (filter.boardId != null) 'boardId': filter.boardId,
      if (filter.folderId != null) 'folderId': filter.folderId,
      if (filter.tag != null) 'tag': filter.tag,
    });
    return KeeperSnapshot.rows(result, KeeperSearchResult.fromJson);
  }

  @override
  Future<String> createBoard({
    required String name,
    String description = '',
    int color = 0x526f61,
  }) async => stringValue(
    await _call<dynamic>('createBoard', {
      'name': checkedBoardName(name),
      'description': description,
      'color': color,
      'ownerMembership': true,
    }),
  );

  @override
  Future<void> saveBoard(
    String id, {
    String? name,
    String? description,
    int? color,
  }) async {
    await _call<dynamic>('saveBoard', {
      'id': id,
      'changedFields': {
        if (name != null) 'name': checkedBoardName(name),
        if (description != null) 'description': description,
        if (color != null) 'color': color,
      },
    });
  }

  @override
  Future<void> changeMembers(
    String boardId, {
    List<String> add = const [],
    List<String> remove = const [],
  }) async {
    await _call<dynamic>('changeMembers', {
      'boardId': boardId,
      'add': add,
      'remove': remove,
    });
  }

  @override
  Future<void> transferOwnership(String boardId, String memberId) async {
    await _call<dynamic>('transferOwnership', {
      'boardId': boardId,
      'memberId': memberId,
    });
  }

  @override
  Future<void> archiveBoard(String id, bool archived) async {
    await _call<dynamic>('archiveBoard', {'id': id, 'archived': archived});
  }

  @override
  Future<String> createSection(String boardId, String name) async =>
      stringValue(
        await _call<dynamic>('createSection', {
          'boardId': boardId,
          'name': checkedTitle(name, 'Section name'),
        }),
      );

  @override
  Future<String> createPin(QuickAddDraft draft) async {
    if (draft.destination != QuickDestination.pin || draft.boardId == null) {
      throw const NativeFailure(
        'keeper.destination_required',
        'Choose a board for this pin.',
      );
    }
    return stringValue(
      await _call<dynamic>('createPin', {
        ..._quickAddArguments(draft),
        'draftId': draft.id,
      }),
    );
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
    await _call<dynamic>('savePin', {
      'id': id,
      'changedFields': {
        if (title != null) 'title': checkedTitle(title, 'Title'),
        if (changeUrl)
          'url': url == null || url.trim().isEmpty
              ? null
              : normalizeHttpUrl(url),
        if (note != null) 'note': note,
        if (tags != null) 'tags': checkedTags(tags),
      },
    });
  }

  @override
  Future<void> moveOrCopyPin(
    String boardId,
    String pinId,
    String destinationBoardId,
    String? sectionId, {
    required bool move,
  }) async {
    await _call<dynamic>('moveOrCopyPin', {
      'sourceKey': [boardId, pinId],
      'destinationBoard': destinationBoardId,
      'sectionId': sectionId,
      'move': move,
    });
  }

  @override
  Future<void> archivePin(String boardId, String pinId, bool archived) async {
    await _call<dynamic>('archivePin', {
      'key': [boardId, pinId],
      'archived': archived,
    });
  }

  @override
  Future<String> addPinAttachment(
    String boardId,
    String pinId, {
    required String id,
    required String path,
    required String name,
    required String kind,
  }) async => stringValue(
    await _call<dynamic>('addAttachment', {
      'boardId': boardId,
      'pinId': pinId,
      'id': id,
      'path': path,
      'name': name,
      'kind': kind,
    }),
  );

  @override
  Future<Uint8List> readPinAttachment(
    String boardId,
    String pinId,
    String id,
  ) async {
    final result = await _call<dynamic>('readAttachment', {
      'boardId': boardId,
      'pinId': pinId,
      'id': id,
    });
    return base64Decode(stringValue(mapValue(result)['data']));
  }

  @override
  Future<void> removePinAttachment(
    String boardId,
    String pinId,
    String id,
  ) async {
    await _call<dynamic>('removeAttachment', {
      'boardId': boardId,
      'pinId': pinId,
      'id': id,
    });
  }

  @override
  Future<String> createFolder({required String name, String? parentId}) async =>
      stringValue(
        await _call<dynamic>('createFolder', {
          'name': checkedTitle(name, 'Folder name'),
          'parentId': parentId,
        }),
      );

  @override
  Future<void> moveFolder(String id, String? parentId) async {
    await _call<dynamic>('moveFolder', {'id': id, 'newParent': parentId});
  }

  @override
  Future<String> createBookmark(QuickAddDraft draft) async => stringValue(
    await _call<dynamic>('createBookmark', {
      ..._quickAddArguments(draft),
      'draftId': draft.id,
    }),
  );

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
    await _call<dynamic>('saveBookmark', {
      'id': id,
      'changedFields': {
        if (title != null) 'title': checkedTitle(title, 'Title'),
        if (url != null) 'url': normalizeHttpUrl(url),
        if (note != null) 'note': note,
        if (tags != null) 'tags': checkedTags(tags),
        if (moveFolder) 'folderId': folderId,
      },
    });
  }

  @override
  Future<void> moveBookmark(String id, String? folderId, int position) async {
    await _call<dynamic>('moveBookmark', {
      'id': id,
      'folderId': folderId,
      'place': {'position': position},
    });
  }

  @override
  Future<void> archiveBookmark(String id, bool archived) async {
    await _call<dynamic>('archiveBookmark', {'id': id, 'archived': archived});
  }

  @override
  Future<void> archiveFolderSubtree(String id, bool archived) async {
    await _call<dynamic>('archiveFolderSubtree', {
      'id': id,
      'archived': archived,
    });
  }

  @override
  Future<void> deleteBookmark(String id) async {
    await _call<dynamic>('deleteBookmark', {'id': id});
  }

  @override
  Future<void> deletePin(String boardId, String pinId) async {
    await _call<dynamic>('deletePin', {
      'key': [boardId, pinId],
    });
  }

  @override
  Future<void> restoreDeleted(
    DeletedKind kind,
    String id, {
    String? destinationId,
  }) async {
    await _call<dynamic>('restoreDeleted', {
      'kind': kind.name,
      'id': id,
      if (destinationId != null)
        'destinationId': destinationId == '__unsorted__' ? null : destinationId,
    });
  }

  @override
  Future<void> syncNow() async {
    final result = await _call<dynamic>('syncNow');
    _summary = SyncSummary.fromJson(mapValue(result));
  }

  @override
  Future<void> retryPending(String id) async {
    await _call<dynamic>('retryPending', {'id': id});
  }

  @override
  Future<void> discardPending(String id) async {
    await _call<dynamic>('discardPending', {'id': id, 'confirmed': true});
  }

  @override
  Future<void> retryBrowserIssue(String issueId) async {
    await _call<dynamic>('retryBrowser', {'id': issueId});
  }

  @override
  Future<void> requestOnlineRefresh(String targetId) async {
    await _call<dynamic>('requestOnlineRefresh', {'target': targetId});
  }

  @override
  Future<void> clearAssetCache() async {
    await _call<dynamic>('clearAssetCache');
  }

  @override
  Future<QuickAddDraft> saveIntake(NativeIntake intake) async {
    if (intake.text == null && intake.link == null) {
      return const QuickAddDraft();
    }
    final draft = draftFromIntake(intake);
    // Saving a draft is separate from creating a bookmark/pin. Rust binds it to the
    // current server+user+workspace, or leaves it explicitly unpaired.
    final arguments = <String, dynamic>{
      'url': draft.url,
      'title': draft.title,
      'note': draft.note,
      'destination': draft.destination.name,
      if (draft.folderId != null) 'folderId': draft.folderId,
      if (draft.boardId != null) 'boardId': draft.boardId,
      if (draft.sectionId != null) 'sectionId': draft.sectionId,
      if (draft.id != null) 'stableId': draft.id,
    };
    final id = stringValue(await _call<dynamic>('saveIntakeDraft', arguments));
    return QuickAddDraft(
      id: id,
      url: draft.url,
      title: draft.title,
      note: draft.note,
      destination: draft.destination,
      folderId: draft.folderId,
      boardId: draft.boardId,
      sectionId: draft.sectionId,
    );
  }

  @override
  Future<QuickAddDraft> saveDraft(QuickAddDraft draft) async {
    final id = stringValue(
      await _call<dynamic>('saveIntakeDraft', {
        'stableId': draft.id,
        'url': draft.url,
        'title': draft.title,
        'note': draft.note,
        'destination': draft.destination.name,
        'folderId': draft.folderId,
        'boardId': draft.boardId,
        'sectionId': draft.sectionId,
      }),
    );
    return QuickAddDraft(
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
  }

  Map<String, dynamic> _quickAddArguments(QuickAddDraft draft) => {
    'id': draft.id,
    'url': normalizeHttpUrl(draft.url),
    'title': draft.title.trim().isEmpty
        ? hostForTitle(draft.url)
        : checkedTitle(draft.title, 'Title'),
    'note': draft.note,
    'tags': checkedTags(draft.tags),
    'destination': draft.destination.name,
    'folderId': draft.folderId,
    'boardId': draft.boardId,
    'sectionId': draft.sectionId,
  };

  @override
  Future<List<QuickAddDraft>> intakeDrafts() async => KeeperSnapshot.rows(
    await _call<dynamic>('listIntakeDrafts'),
    QuickAddDraft.fromJson,
  );

  @override
  Future<void> discardIntake(String? id) async {
    if (id != null) {
      await _call<dynamic>('discardIntakeDraft', {'id': id, 'confirmed': true});
    }
  }

  @override
  Future<Uint8List?> asset(
    String targetId, {
    required bool image,
    bool online = false,
  }) async {
    final result = await _call<dynamic>('asset', {
      'target': targetId,
      'kind': image ? 'og_image' : 'favicon',
      'online': online,
    });
    if (result == null) return null;
    final data = mapValue(result)['data'];
    if (data is! String || data.isEmpty) return null;
    return base64Decode(data);
  }

  @override
  Future<void> close() async {
    if (_closed || _closing) return;
    _closing = true;
    await _idle;
    _closed = true;
    await _nativeChanges?.cancel();
    await _changes.close();
    await _bridge.call('close');
  }
}

String normalizeHttpUrl(String input) {
  var value = input.trim();
  if (value.isEmpty)
    throw const NativeFailure('keeper.url_required', 'Enter a URL.');
  if (value.length > 8192)
    throw const NativeFailure(
      'keeper.url_too_long',
      'URLs can have at most 8,192 characters.',
    );
  if (!value.contains('://')) value = 'https://$value';
  final uri = Uri.tryParse(value);
  if (uri == null ||
      !(uri.scheme == 'http' || uri.scheme == 'https') ||
      uri.host.isEmpty ||
      uri.userInfo.isNotEmpty) {
    throw const NativeFailure(
      'keeper.invalid_url',
      'Enter a valid http:// or https:// URL.',
    );
  }
  return uri.toString();
}

String hostForTitle(String input) {
  try {
    final url = normalizeHttpUrl(input);
    return Uri.parse(url).host;
  } on Object {
    return input.trim().isEmpty ? 'New link' : input.trim();
  }
}

String checkedTitle(String input, String label) {
  final value = input.trim();
  if (value.isEmpty)
    throw NativeFailure('keeper.title_required', 'Enter a $label.');
  if (value.runes.length > 500)
    throw NativeFailure(
      'keeper.title_too_long',
      '$label can have at most 500 characters.',
    );
  return value;
}

String checkedBoardName(String input) => checkedTitle(input, 'board name');

List<String> checkedTags(List<String> input) {
  if (input.length > 50)
    throw const NativeFailure('keeper.too_many_tags', 'Use at most 50 tags.');
  final result = input
      .map((tag) => tag.trim())
      .where((tag) => tag.isNotEmpty)
      .toSet()
      .toList(growable: false);
  if (result.any((tag) => tag.runes.length > 80))
    throw const NativeFailure(
      'keeper.tag_too_long',
      'Tags can have at most 80 characters.',
    );
  return result;
}

QuickAddDraft draftFromIntake(NativeIntake intake) {
  if (intake.text != null) {
    final text = intake.text!.trim();
    final url = text.length <= 8192 ? extractSharedUrl(text) : '';
    return QuickAddDraft(
      url: url ?? '',
      title: url == null && text.length <= 500 ? text : '',
      note: url == null
          ? text
          : text == url
          ? ''
          : text,
    );
  }
  final link = intake.link;
  if (link == null) return const QuickAddDraft();
  if (link.scheme != 'keeper') return const QuickAddDraft();
  if (link.host == 'add') {
    final query = link.queryParameters;
    final rawUrl = query['url'] ?? '';
    return QuickAddDraft(
      url: rawUrl.length <= 8192 ? rawUrl : '',
      title: (query['title'] ?? '').length <= 500 ? query['title'] ?? '' : '',
      note: (query['note'] ?? '').length <= 20000 ? query['note'] ?? '' : '',
      destination: query['destination'] == 'pin'
          ? QuickDestination.pin
          : QuickDestination.bookmark,
      boardId: query['board'],
      sectionId: query['section'],
      folderId: query['folder'],
    );
  }
  return const QuickAddDraft();
}

String? extractSharedUrl(String text) {
  final match = RegExp(
    r'https?://[^\s<>]+',
    caseSensitive: false,
  ).firstMatch(text);
  if (match != null) return match.group(0);
  final value = text.trim();
  return Uri.tryParse(value)?.host.isNotEmpty == true &&
          !value.contains(RegExp(r'\s'))
      ? value
      : null;
}
