import 'dart:convert';

import 'package:flutter/foundation.dart';

/// Kept in sync with the generated keeper-client contract. Flutter never sends SQL.
const keeperContractVersion = 'keeper.v1';

String stringValue(Object? value, [String fallback = '']) =>
    value is String ? value : fallback;
int intValue(Object? value, [int fallback = 0]) =>
    value is num ? value.toInt() : fallback;
bool boolValue(Object? value) => value == true;
DateTime? dateValue(Object? value) {
  if (value is num) return DateTime.fromMillisecondsSinceEpoch(value.toInt());
  if (value is String && value.isNotEmpty) return DateTime.tryParse(value);
  return null;
}

List<String> stringsValue(Object? value) => value is List
    ? value.whereType<String>().toList(growable: false)
    : const [];
Map<String, dynamic> mapValue(Object? value) =>
    value is Map ? Map<String, dynamic>.from(value) : <String, dynamic>{};

/// Durable delivery and link resolution are deliberately independent states.
enum DeliveryState { synced, localPending, refused, conflict }

enum MetadataState { unknown, pending, ready, failed }

enum RepositoryKind { native, preview }

enum ConnectionState {
  connecting,
  connected,
  offline,
  unpaired,
  unavailable,
  incompatible,
  preview,
}

enum SearchScope { all, bookmarks, boards }

enum DeletedKind { bookmark, folder, pin, board }

enum PendingKind { bookmark, pin, edit, shareDraft, browser }

enum QuickDestination { bookmark, pin }

@immutable
class SyncSummary {
  const SyncSummary({
    required this.connection,
    this.kind = RepositoryKind.native,
    this.server,
    this.workspace,
    this.lastSync,
    this.pendingCount = 0,
    this.cacheBytes = 0,
    this.contractVersion = keeperContractVersion,
    this.message,
  });
  final ConnectionState connection;
  final RepositoryKind kind;
  final String? server;
  final String? workspace;
  final DateTime? lastSync;
  final int pendingCount;
  final int cacheBytes;
  final String contractVersion;
  final String? message;

  bool get canEdit =>
      connection == ConnectionState.connected ||
      connection == ConnectionState.offline ||
      connection == ConnectionState.preview;
  bool get isPreview => kind == RepositoryKind.preview;

  factory SyncSummary.fromJson(Map<String, dynamic> json) => SyncSummary(
    connection:
        ConnectionState.values.asNameMap()[stringValue(json['connection'])] ??
        ConnectionState.unavailable,
    kind:
        RepositoryKind.values.asNameMap()[stringValue(json['kind'])] ??
        RepositoryKind.native,
    server: json['server'] as String?,
    workspace: json['workspace'] as String?,
    lastSync: dateValue(json['lastSync']),
    pendingCount: intValue(json['pendingCount']),
    cacheBytes: intValue(json['cacheBytes']),
    contractVersion: stringValue(
      json['contractVersion'],
      keeperContractVersion,
    ),
    message: json['message'] as String?,
  );
}

@immutable
class BoardMember {
  const BoardMember({
    required this.id,
    required this.name,
    this.owner = false,
    this.self = false,
  });
  final String id;
  final String name;
  final bool owner;
  final bool self;
  factory BoardMember.fromJson(Map<String, dynamic> json) => BoardMember(
    id: stringValue(json['id']),
    name: stringValue(json['name']),
    owner: boolValue(json['owner']),
    self: boolValue(json['self']),
  );
}

@immutable
class Board {
  const Board({
    required this.id,
    required this.name,
    required this.members,
    this.description = '',
    this.color = 0x526f61,
    this.archived = false,
    this.deletedAt,
  });
  final String id;
  final String name;
  final String description;
  final int color;
  final List<BoardMember> members;
  final bool archived;
  final DateTime? deletedAt;
  bool get isShared => members.length > 1;
  bool get isOwner => members.any((member) => member.self && member.owner);

  factory Board.fromJson(Map<String, dynamic> json) => Board(
    id: stringValue(json['id']),
    name: stringValue(json['name'], 'Untitled board'),
    description: stringValue(json['description']),
    color: intValue(json['color'], 0x526f61),
    members: (json['members'] as List? ?? const [])
        .whereType<Map>()
        .map((row) => BoardMember.fromJson(Map<String, dynamic>.from(row)))
        .toList(),
    archived: boolValue(json['archived']),
    deletedAt: dateValue(json['deletedAt']),
  );
}

@immutable
class BoardSection {
  const BoardSection({
    required this.id,
    required this.boardId,
    required this.name,
    this.position = 0,
  });
  final String id;
  final String boardId;
  final String name;
  final int position;
  factory BoardSection.fromJson(Map<String, dynamic> json) => BoardSection(
    id: stringValue(json['id']),
    boardId: stringValue(json['boardId']),
    name: stringValue(json['name']),
    position: intValue(json['position']),
  );
}

@immutable
class Pin {
  const Pin({
    required this.id,
    required this.boardId,
    required this.title,
    this.sectionId,
    this.url,
    this.note = '',
    this.tags = const [],
    this.createdAt,
    this.delivery = DeliveryState.synced,
    this.metadata = MetadataState.unknown,
    this.fetchedTitle,
    this.fetchedDescription,
    this.siteName,
    this.archived = false,
    this.deletedAt,
    this.previousSectionId,
    this.hasFavicon = false,
    this.hasImage = false,
  });
  final String id;
  final String boardId;
  final String? sectionId;
  final String title;
  final String? url;
  final String note;
  final List<String> tags;
  final DateTime? createdAt;
  final DeliveryState delivery;
  final MetadataState metadata;
  final String? fetchedTitle;
  final String? fetchedDescription;
  final String? siteName;
  final bool archived;
  final DateTime? deletedAt;
  final String? previousSectionId;
  final bool hasFavicon;
  final bool hasImage;
  bool get isNote => url == null || url!.isEmpty;

  factory Pin.fromJson(Map<String, dynamic> json) => Pin(
    id: stringValue(json['id']),
    boardId: stringValue(json['boardId']),
    sectionId: json['sectionId'] as String?,
    title: stringValue(json['title'], 'Untitled pin'),
    url: json['url'] as String?,
    note: stringValue(json['note']),
    tags: stringsValue(json['tags']),
    createdAt: dateValue(json['createdAt']),
    delivery:
        DeliveryState.values.asNameMap()[stringValue(json['delivery'])] ??
        DeliveryState.synced,
    metadata:
        MetadataState.values.asNameMap()[stringValue(json['metadata'])] ??
        MetadataState.unknown,
    fetchedTitle: json['fetchedTitle'] as String?,
    fetchedDescription: json['fetchedDescription'] as String?,
    siteName: json['siteName'] as String?,
    archived: boolValue(json['archived']),
    deletedAt: dateValue(json['deletedAt']),
    previousSectionId: json['previousSectionId'] as String?,
    hasFavicon: boolValue(json['hasFavicon']),
    hasImage: boolValue(json['hasImage']),
  );
}

@immutable
class BookmarkFolder {
  const BookmarkFolder({
    required this.id,
    required this.name,
    this.parentId,
    this.position = 0,
    this.archived = false,
    this.deletedAt,
    this.previousParentId,
  });
  final String id;
  final String name;
  final String? parentId;
  final int position;
  final bool archived;
  final DateTime? deletedAt;
  final String? previousParentId;
  factory BookmarkFolder.fromJson(Map<String, dynamic> json) => BookmarkFolder(
    id: stringValue(json['id']),
    name: stringValue(json['name']),
    parentId: json['parentId'] as String?,
    position: intValue(json['position']),
    archived: boolValue(json['archived']),
    deletedAt: dateValue(json['deletedAt']),
    previousParentId: json['previousParentId'] as String?,
  );
}

@immutable
class Bookmark {
  const Bookmark({
    required this.id,
    required this.title,
    required this.url,
    this.folderId,
    this.note = '',
    this.tags = const [],
    this.source = 'keeper',
    this.position = 0,
    this.delivery = DeliveryState.synced,
    this.metadata = MetadataState.unknown,
    this.fetchedTitle,
    this.fetchedDescription,
    this.siteName,
    this.archived = false,
    this.deletedAt,
    this.previousFolderId,
    this.hasFavicon = false,
    this.hasImage = false,
  });
  final String id;
  final String? folderId;
  final String title;
  final String url;
  final String note;
  final List<String> tags;
  final String source;
  final int position;
  final DeliveryState delivery;
  final MetadataState metadata;
  final String? fetchedTitle;
  final String? fetchedDescription;
  final String? siteName;
  final bool archived;
  final DateTime? deletedAt;
  final String? previousFolderId;
  final bool hasFavicon;
  final bool hasImage;

  factory Bookmark.fromJson(Map<String, dynamic> json) => Bookmark(
    id: stringValue(json['id']),
    folderId: json['folderId'] as String?,
    title: stringValue(json['title'], 'Untitled bookmark'),
    url: stringValue(json['url']),
    note: stringValue(json['note']),
    tags: stringsValue(json['tags']),
    source: stringValue(json['source'], 'keeper'),
    position: intValue(json['position']),
    delivery:
        DeliveryState.values.asNameMap()[stringValue(json['delivery'])] ??
        DeliveryState.synced,
    metadata:
        MetadataState.values.asNameMap()[stringValue(json['metadata'])] ??
        MetadataState.unknown,
    fetchedTitle: json['fetchedTitle'] as String?,
    fetchedDescription: json['fetchedDescription'] as String?,
    siteName: json['siteName'] as String?,
    archived: boolValue(json['archived']),
    deletedAt: dateValue(json['deletedAt']),
    previousFolderId: json['previousFolderId'] as String?,
    hasFavicon: boolValue(json['hasFavicon']),
    hasImage: boolValue(json['hasImage']),
  );
}

@immutable
class BrowserIssue {
  const BrowserIssue({
    required this.id,
    required this.title,
    required this.message,
    this.conflict = false,
    this.localVersion,
    this.browserVersion,
  });
  final String id;
  final String title;
  final String message;
  final bool conflict;
  final String? localVersion;
  final String? browserVersion;
  factory BrowserIssue.fromJson(Map<String, dynamic> json) => BrowserIssue(
    id: stringValue(json['id']),
    title: stringValue(json['title']),
    message: stringValue(json['message']),
    conflict: boolValue(json['conflict']),
    localVersion: json['localVersion'] as String?,
    browserVersion: json['browserVersion'] as String?,
  );
}

@immutable
class BrowserProfile {
  const BrowserProfile({
    required this.id,
    required this.name,
    this.paired = true,
    this.roots = const [],
    this.trackedNodes = 0,
    this.lastSync,
    this.pending = 0,
    this.issues = const [],
    this.lastError,
  });
  final String id;
  final String name;
  final bool paired;
  final List<String> roots;
  final int trackedNodes;
  final DateTime? lastSync;
  final int pending;
  final List<BrowserIssue> issues;
  final String? lastError;
  factory BrowserProfile.fromJson(Map<String, dynamic> json) => BrowserProfile(
    id: stringValue(json['id']),
    name: stringValue(json['name']),
    paired: boolValue(json['paired']),
    roots: stringsValue(json['roots']),
    trackedNodes: intValue(json['trackedNodes']),
    lastSync: dateValue(json['lastSync']),
    pending: intValue(json['pending']),
    issues: (json['issues'] as List? ?? const [])
        .whereType<Map>()
        .map((row) => BrowserIssue.fromJson(Map<String, dynamic>.from(row)))
        .toList(),
    lastError: json['lastError'] as String?,
  );
}

@immutable
class PendingChange {
  const PendingChange({
    required this.id,
    required this.title,
    required this.kind,
    required this.createdAt,
    this.attempts = 0,
    this.error,
    this.workspaceBound = true,
    this.draft,
    this.canDismiss = false,
  });
  final String id;
  final String title;
  final PendingKind kind;
  final DateTime createdAt;
  final int attempts;
  final String? error;
  final bool workspaceBound;
  final QuickAddDraft? draft;
  final bool canDismiss;
  factory PendingChange.fromJson(Map<String, dynamic> json) => PendingChange(
    id: stringValue(json['id']),
    title: stringValue(json['title']),
    kind:
        PendingKind.values.asNameMap()[stringValue(json['kind'])] ??
        PendingKind.edit,
    createdAt:
        dateValue(json['createdAt']) ?? DateTime.fromMillisecondsSinceEpoch(0),
    attempts: intValue(json['attempts']),
    error: json['error'] as String?,
    workspaceBound: json['workspaceBound'] != false,
    draft: json['draft'] is Map
        ? QuickAddDraft.fromJson(mapValue(json['draft']))
        : null,
    canDismiss:
        json['kind'] == 'edit' &&
        stringValue(json['id']).startsWith('refused-'),
  );
}

@immutable
class PinAttachment {
  const PinAttachment({
    required this.id,
    required this.boardId,
    required this.pinId,
    required this.name,
    required this.kind,
    required this.size,
    this.createdAt,
    this.addedBy,
    this.delivery = DeliveryState.synced,
    this.problem,
  });
  final String id;
  final String boardId;
  final String pinId;
  final String name;
  final String kind;
  final int size;
  final DateTime? createdAt;
  final String? addedBy;
  final DeliveryState delivery;
  final String? problem;

  factory PinAttachment.fromJson(Map<String, dynamic> json) => PinAttachment(
    id: stringValue(json['id']),
    boardId: stringValue(json['boardId']),
    pinId: stringValue(json['pinId']),
    name: stringValue(json['name'], 'Attachment'),
    kind: stringValue(json['kind'], 'application/octet-stream'),
    size: intValue(json['size']),
    createdAt: dateValue(json['createdAt']),
    addedBy: json['addedBy'] as String?,
    delivery:
        DeliveryState.values.asNameMap()[stringValue(json['delivery'])] ??
        (json['problem'] is String ? DeliveryState.refused : DeliveryState.synced),
    problem: json['problem'] as String?,
  );
}

@immutable
class KeeperSnapshot {
  const KeeperSnapshot({
    required this.summary,
    this.boards = const [],
    this.sections = const [],
    this.pins = const [],
    this.attachments = const [],
    this.folders = const [],
    this.bookmarks = const [],
    this.profiles = const [],
    this.pending = const [],
  });
  final SyncSummary summary;
  final List<Board> boards;
  final List<BoardSection> sections;
  final List<Pin> pins;
  final List<PinAttachment> attachments;
  final List<BookmarkFolder> folders;
  final List<Bookmark> bookmarks;
  final List<BrowserProfile> profiles;
  final List<PendingChange> pending;

  static List<T> rows<T>(
    Object? value,
    T Function(Map<String, dynamic>) decode,
  ) => (value as List? ?? const [])
      .whereType<Map>()
      .map((row) => decode(Map<String, dynamic>.from(row)))
      .toList(growable: false);

  factory KeeperSnapshot.fromJson(Map<String, dynamic> json) => KeeperSnapshot(
    summary: SyncSummary.fromJson(mapValue(json['summary'])),
    boards: rows(json['boards'], Board.fromJson),
    sections: rows(json['sections'], BoardSection.fromJson),
    pins: rows(json['pins'], Pin.fromJson),
    attachments: rows(json['attachments'], PinAttachment.fromJson),
    folders: rows(json['folders'], BookmarkFolder.fromJson),
    bookmarks: rows(json['bookmarks'], Bookmark.fromJson),
    profiles: rows(json['profiles'], BrowserProfile.fromJson),
    pending: rows(json['pending'], PendingChange.fromJson),
  );

  factory KeeperSnapshot.empty(SyncSummary summary) =>
      KeeperSnapshot(summary: summary);
}

@immutable
class QuickAddDraft {
  const QuickAddDraft({
    this.id,
    this.url = '',
    this.title = '',
    this.note = '',
    this.tags = const [],
    this.destination = QuickDestination.bookmark,
    this.folderId,
    this.boardId,
    this.sectionId,
  });
  final String? id;
  final String url;
  final String title;
  final String note;
  final List<String> tags;
  final QuickDestination destination;
  final String? folderId;
  final String? boardId;
  final String? sectionId;

  factory QuickAddDraft.fromJson(Map<String, dynamic> json) => QuickAddDraft(
    id: json['id'] as String?,
    url: stringValue(json['url']),
    title: stringValue(json['title']),
    note: stringValue(json['note']),
    destination: json['destination'] == 'pin'
        ? QuickDestination.pin
        : QuickDestination.bookmark,
    folderId: json['folder_id'] ?? json['folderId'],
    boardId: json['board_id'] ?? json['boardId'],
    sectionId: json['section_id'] ?? json['sectionId'],
  );

  QuickAddDraft copyWith({
    String? url,
    String? title,
    String? note,
    List<String>? tags,
    QuickDestination? destination,
    String? folderId,
    String? boardId,
    String? sectionId,
  }) => QuickAddDraft(
    id: id,
    url: url ?? this.url,
    title: title ?? this.title,
    note: note ?? this.note,
    tags: tags ?? this.tags,
    destination: destination ?? this.destination,
    folderId: folderId ?? this.folderId,
    boardId: boardId ?? this.boardId,
    sectionId: sectionId ?? this.sectionId,
  );
}

@immutable
class SearchFilter {
  const SearchFilter({
    this.scope = SearchScope.all,
    this.boardId,
    this.folderId,
    this.tag,
  });
  final SearchScope scope;
  final String? boardId;
  final String? folderId;
  final String? tag;
}

@immutable
class KeeperSearchResult {
  const KeeperSearchResult({
    required this.id,
    required this.title,
    required this.subtitle,
    required this.kind,
    required this.containerId,
    this.url,
    this.tags = const [],
  });
  final String id;
  final String title;
  final String subtitle;
  final SearchScope kind;
  final String containerId;
  final String? url;
  final List<String> tags;
  factory KeeperSearchResult.fromJson(Map<String, dynamic> json) =>
      KeeperSearchResult(
        id: stringValue(json['id']),
        title: stringValue(json['title']),
        subtitle: stringValue(json['subtitle']),
        kind:
            SearchScope.values.asNameMap()[stringValue(json['kind'])] ??
            SearchScope.bookmarks,
        containerId: stringValue(json['containerId']),
        url: json['url'] as String?,
        tags: stringsValue(json['tags']),
      );
}

@immutable
class NativeIntake {
  const NativeIntake.share(this.text) : link = null;
  const NativeIntake.deepLink(this.link) : text = null;
  const NativeIntake.quickAdd() : text = null, link = null;
  final String? text;
  final Uri? link;
  factory NativeIntake.fromJson(Map<String, dynamic> json) {
    if (json['kind'] == 'share')
      return NativeIntake.share(stringValue(json['text']));
    return NativeIntake.deepLink(Uri.tryParse(stringValue(json['url'])));
  }
}

String stableLocalId(String prefix) {
  final now = DateTime.now().microsecondsSinceEpoch.toRadixString(36);
  final random = identityHashCode(Object()).toRadixString(36);
  return '$prefix-$now-$random';
}

String encodeForLog(Object? value) => jsonEncode(
  value,
); // Only for tests; native hosts never log private arguments.
