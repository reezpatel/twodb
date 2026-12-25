import 'dart:async';
import 'dart:collection';

import '../models.dart';
import 'inventory_repository.dart';

/// Volatile and opt-in only. It is never selected after a native bridge failure.
class DemoInventoryRepository implements InventoryRepository {
  DemoInventoryRepository() {
    final home = InventoryLocation(id: '01DEMO000000000000000000HOME', name: 'Home', parentId: null, kind: 'room', note: '', archived: false);
    final kitchen = InventoryLocation(id: '01DEMO000000000000000000KITCH', name: 'Kitchen', parentId: home.id, kind: 'room', note: '', archived: false);
    final shelf = InventoryLocation(id: '01DEMO000000000000000000SHELF', name: 'Pantry shelf', parentId: kitchen.id, kind: 'shelf', note: '', archived: false);
    _locations.addAll([home, kitchen, shelf]);
    _items.addAll([
      InventoryItem(id: '01DEMO000000000000000000AA', name: 'AA batteries', description: 'Rechargeable', quantity: 8, unit: 'piece', locationId: shelf.id, code: '0123456789012', note: 'Keep two charged', createdBy: null, createdAt: 1, editedAt: 1, archived: false),
      InventoryItem(id: '01DEMO000000000000000000TEA', name: 'Tea', description: 'Assam, loose leaf', quantity: 2, unit: 'pack', locationId: shelf.id, code: 'https://example.invalid/inert-qr', note: '', createdBy: null, createdAt: 2, editedAt: 2, archived: false),
      InventoryItem(id: '01DEMO000000000000000000DUPE', name: 'Second AA pack', description: '', quantity: 4, unit: 'pack', locationId: home.id, code: '0123456789012', note: '', createdBy: null, createdAt: 3, editedAt: 3, archived: false),
    ]);
  }

  final _items = <InventoryItem>[];
  final _locations = <InventoryLocation>[];
  final _photos = <String, List<ItemPhoto>>{};
  final _images = <String, PhotoSource>{};
  final _changes = StreamController<void>.broadcast();
  bool _syncing = false;

  @override
  bool get isDemo => true;
  @override
  bool get contractConfigured => true;
  @override
  Stream<void> get changes => _changes.stream;

  @override
  Future<SyncSummary> status() async => SyncSummary(
        running: _syncing,
        lastSync: 1,
        server: 'Demo only · no server',
        workspaceName: 'Volatile demo inventory',
      );

  @override
  Future<List<InventoryItem>> items({bool archived = false}) async => UnmodifiableListView(_items.where((i) => i.archived == archived));

  @override
  Future<List<InventoryLocation>> locations({bool archived = false}) async => UnmodifiableListView(_locations.where((l) => l.archived == archived));

  @override
  Future<List<ItemPhoto>> photos(String itemId) async => UnmodifiableListView<ItemPhoto>(_photos[itemId] ?? const <ItemPhoto>[]);

  @override
  Future<String> createItem(ItemDraft draft) async {
    final id = newInventoryId();
    final now = DateTime.now().millisecondsSinceEpoch;
    final normalizedCode = draft.code == null || draft.code!.trim().isEmpty ? null : normalizeCode(draft.code!);
    _items.add(InventoryItem(id: id, name: checkedName(draft.name), description: draft.description, quantity: draft.quantity, unit: checkedUnit(draft.unit), locationId: draft.locationId, code: normalizedCode, note: draft.note ?? '', createdBy: null, createdAt: now, editedAt: now, archived: false));
    _changes.add(null);
    return id;
  }

  @override
  Future<void> updateItem(InventoryItem before, ItemDraft draft) async {
    final index = _items.indexWhere((item) => item.id == before.id);
    if (index < 0) return;
    _items[index] = _items[index].copyWith(name: checkedName(draft.name), description: draft.description, quantity: draft.quantity, unit: checkedUnit(draft.unit), locationId: draft.locationId, code: draft.code?.trim().isEmpty == true ? null : draft.code, note: draft.note, editedAt: DateTime.now().millisecondsSinceEpoch);
    _changes.add(null);
  }

  @override
  Future<void> adjustQuantity(String id, int delta) async {
    final index = _items.indexWhere((item) => item.id == id);
    if (index >= 0) {
      _items[index] = _items[index].copyWith(quantity: _items[index].quantity + delta);
      _changes.add(null);
    }
  }

  @override
  Future<void> moveItem(String id, String? locationId) async {
    final index = _items.indexWhere((item) => item.id == id);
    if (index >= 0) {
      _items[index] = _items[index].copyWith(locationId: locationId);
      _changes.add(null);
    }
  }

  @override
  Future<void> archiveItem(InventoryItem item, bool archived) async {
    final index = _items.indexWhere((i) => i.id == item.id);
    if (index >= 0) {
      _items[index] = _items[index].copyWith(archived: archived);
      _changes.add(null);
    }
  }

  @override
  Future<String> createLocation({required String name, String? parentId, String kind = 'other', String note = ''}) async {
    final id = newInventoryId();
    _locations.add(InventoryLocation(id: id, name: checkedName(name), parentId: parentId, kind: kind, note: note, archived: false));
    _changes.add(null);
    return id;
  }

  @override
  Future<void> moveLocation(String id, String? parentId) async {
    if (!canMoveLocation(id, parentId, _locations)) throw Exception('A location cannot contain itself.');
    final index = _locations.indexWhere((l) => l.id == id);
    if (index >= 0) {
      final old = _locations[index];
      _locations[index] = InventoryLocation(id: old.id, name: old.name, parentId: parentId, kind: old.kind, note: old.note, archived: old.archived);
      _changes.add(null);
    }
  }

  @override
  Future<void> archiveLocation(InventoryLocation location, bool archived) async {
    final index = _locations.indexWhere((l) => l.id == location.id);
    if (index >= 0) {
      final old = _locations[index];
      _locations[index] = InventoryLocation(id: old.id, name: old.name, parentId: old.parentId, kind: old.kind, note: old.note, archived: archived);
      _changes.add(null);
    }
  }

  @override
  Future<String> addPhoto(String itemId, NormalizedImage image) async {
    final photo = ItemPhoto(itemId: itemId, id: newInventoryId(), name: image.name, kind: image.kind, size: image.bytes.length, fileId: newInventoryId(), position: DateTime.now().millisecondsSinceEpoch, state: PhotoState.ready);
    _photos.putIfAbsent(itemId, () => []).add(photo);
    _images[photo.id] = PhotoSource(bytes: image.bytes);
    _changes.add(null);
    return photo.id;
  }

  @override
  Future<void> removePhoto(ItemPhoto photo) async {
    _photos[photo.itemId]?.removeWhere((p) => p.id == photo.id);
    _images.remove(photo.id);
    _changes.add(null);
  }

  @override
  Future<void> retryPhoto(ItemPhoto photo) async {}
  @override
  Future<PhotoSource> openPhoto(ItemPhoto photo, {String version = 'large'}) async => _images[photo.id] ?? const PhotoSource();

  @override
  Future<SyncSummary> syncNow() async {
    _syncing = true;
    _changes.add(null);
    await Future<void>.delayed(const Duration(milliseconds: 200));
    _syncing = false;
    _changes.add(null);
    return status();
  }

  @override
  Future<String> beginSignIn(String server) async => throw UnsupportedError('Demo has no sign-in');
  @override
  Future<PairingCode> beginPairing(String server) async => throw UnsupportedError('Demo has no sign-in');
  @override
  Future<void> waitForPairing(PairingCode pairing) async => throw UnsupportedError('Demo has no sign-in');
  @override
  Future<void> cancelPairing() async {}
  @override
  Future<void> finishSignIn(Uri link) async => throw UnsupportedError('Demo has no sign-in');
  @override
  Future<void> signOut({bool loseUnsent = false}) async {}
  @override
  Future<void> setInFront(bool value) async {}
  @override
  Future<void> chooseWorkspace(String id) async {}
  @override
  Future<void> close() => _changes.close();
}
