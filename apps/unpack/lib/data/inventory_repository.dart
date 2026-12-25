import 'dart:async';
import 'dart:io';
import 'dart:isolate';
import 'dart:math';
import 'dart:typed_data';

import 'package:image/image.dart' as img;
import 'package:path_provider/path_provider.dart';
import 'package:path/path.dart' as p;

import '../models.dart';
import '../native_bridge.dart';

abstract interface class InventoryRepository {
  bool get isDemo;
  bool get contractConfigured;
  Stream<void> get changes;

  Future<SyncSummary> status();
  Future<List<InventoryItem>> items({bool archived = false});
  Future<List<InventoryLocation>> locations({bool archived = false});
  Future<List<ItemPhoto>> photos(String itemId);
  Future<String> createItem(ItemDraft draft);
  Future<void> updateItem(InventoryItem before, ItemDraft draft);
  Future<void> adjustQuantity(String id, int delta);
  Future<void> moveItem(String id, String? locationId);
  Future<void> archiveItem(InventoryItem item, bool archived);
  Future<String> createLocation({required String name, String? parentId, String kind = 'other', String note = ''});
  Future<void> moveLocation(String id, String? parentId);
  Future<void> archiveLocation(InventoryLocation location, bool archived);
  Future<String> addPhoto(String itemId, NormalizedImage image);
  Future<void> removePhoto(ItemPhoto photo);
  Future<void> retryPhoto(ItemPhoto photo);
  Future<PhotoSource> openPhoto(ItemPhoto photo, {String version = 'large'});
  Future<SyncSummary> syncNow();
  Future<String> beginSignIn(String server);
  Future<PairingCode> beginPairing(String server);
  Future<void> waitForPairing(PairingCode pairing);
  Future<void> cancelPairing();
  Future<void> finishSignIn(Uri link);
  Future<void> signOut({bool loseUnsent = false});
  Future<void> setInFront(bool value);
  Future<void> chooseWorkspace(String id);
  Future<void> close();
}

/// Re-encoding always creates a new image: EXIF orientation is baked in and metadata is dropped.
Future<NormalizedImage> normalizePhoto(Uint8List source, String name) async {
  final normalized = await Isolate.run(() {
    final decoded = img.decodeImage(source);
    if (decoded == null) throw const FormatException('This image cannot be decoded.');
    final oriented = img.bakeOrientation(decoded);
    final resized = max(oriented.width, oriented.height) > 2560
        ? img.copyResize(oriented, width: oriented.width >= oriented.height ? 2560 : null, height: oriented.height > oriented.width ? 2560 : null)
        : oriented;
    final bytes = Uint8List.fromList(img.encodeJpg(resized, quality: 88));
    if (bytes.length > 20 * 1024 * 1024) throw const FormatException('The compressed photo is larger than 20 MB.');
    return bytes;
  });
  return NormalizedImage(bytes: normalized, kind: 'image/jpeg', name: '${p.basenameWithoutExtension(name)}.jpg');
}

Future<File> normalizedPhotoFile(NormalizedImage image) async {
  final folder = await getTemporaryDirectory();
  final pending = Directory(p.join(folder.path, 'normalized'));
  await pending.create(recursive: true);
  final file = File(p.join(pending.path, '${newInventoryId()}.jpg'));
  await file.writeAsBytes(image.bytes, flush: true);
  return file;
}

Future<Directory> photoCacheDirectory() async {
  // A cache, not durable encrypted storage. twodb-client remains the source of truth.
  final root = await getTemporaryDirectory();
  final folder = Directory(p.join(root.path, 'decrypted-photos'));
  await folder.create(recursive: true);
  return folder;
}

String checkedName(String name) {
  final result = name.trim();
  if (result.isEmpty) throw const NativeFailure('unpack.invalid', 'Enter a name.');
  if (result.runes.length > 200) throw const NativeFailure('unpack.invalid', 'Names can have at most 200 characters.');
  return result;
}

String checkedUnit(String unit) {
  final result = unit.trim();
  if (result.isEmpty || result.runes.length > 30 || result.runes.any((r) => r < 32)) {
    throw const NativeFailure('unpack.invalid', 'Enter a unit with 1–30 printable characters.');
  }
  return result;
}
