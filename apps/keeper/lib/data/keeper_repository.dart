import 'dart:async';
import 'dart:typed_data';

import '../models.dart';

/// All durable Keeper behavior belongs to the Rust keeper-client/twodb-client.
/// PreviewKeeperRepository is an explicit UI-only implementation used by tests.
abstract interface class KeeperRepository {
  Stream<void> get changes;
  RepositoryKind get kind;
  SyncSummary get summary;

  Future<SyncSummary> open();
  Future<KeeperSnapshot> snapshot();
  Future<List<KeeperSearchResult>> search(
    String query,
    SearchFilter filter, {
    int page = 0,
  });

  Future<String> createBoard({
    required String name,
    String description = '',
    int color = 0x526f61,
  });
  Future<void> saveBoard(
    String id, {
    String? name,
    String? description,
    int? color,
  });
  Future<void> changeMembers(
    String boardId, {
    List<String> add = const [],
    List<String> remove = const [],
  });
  Future<void> transferOwnership(String boardId, String memberId);
  Future<void> archiveBoard(String id, bool archived);
  Future<String> createSection(String boardId, String name);
  Future<String> createPin(QuickAddDraft draft);
  Future<void> savePin(
    String id, {
    String? title,
    String? url,
    bool changeUrl = false,
    String? note,
    List<String>? tags,
  });
  Future<void> moveOrCopyPin(
    String boardId,
    String pinId,
    String destinationBoardId,
    String? sectionId, {
    required bool move,
  });
  Future<void> archivePin(String boardId, String pinId, bool archived);
  Future<String> addPinAttachment(
    String boardId,
    String pinId, {
    required String id,
    required String path,
    required String name,
    required String kind,
  });
  Future<Uint8List> readPinAttachment(String boardId, String pinId, String id);
  Future<void> removePinAttachment(String boardId, String pinId, String id);
  Future<String> createFolder({required String name, String? parentId});
  Future<void> moveFolder(String id, String? parentId);
  Future<String> createBookmark(QuickAddDraft draft);
  Future<void> saveBookmark(
    String id, {
    String? title,
    String? url,
    String? note,
    List<String>? tags,
    String? folderId,
    bool moveFolder = false,
  });
  Future<void> moveBookmark(String id, String? folderId, int position);
  Future<void> archiveBookmark(String id, bool archived);
  Future<void> archiveFolderSubtree(String id, bool archived);

  Future<void> deleteBookmark(String id);
  Future<void> deletePin(String boardId, String pinId);
  Future<void> restoreDeleted(
    DeletedKind kind,
    String id, {
    String? destinationId,
  });
  Future<void> syncNow();
  Future<void> retryPending(String id);
  Future<void> discardPending(String id);
  Future<void> requestOnlineRefresh(String targetId);
  Future<void> retryBrowserIssue(String issueId);
  Future<void> clearAssetCache();
  Future<QuickAddDraft> saveIntake(NativeIntake intake);
  Future<QuickAddDraft> saveDraft(QuickAddDraft draft);
  Future<List<QuickAddDraft>> intakeDrafts();
  Future<void> discardIntake(String? id);
  Future<Uint8List?> asset(
    String targetId, {
    required bool image,
    bool online = false,
  });
  Future<void> close();
}
