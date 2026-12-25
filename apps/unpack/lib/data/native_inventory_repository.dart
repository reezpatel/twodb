import 'dart:async';

import '../models.dart';
import '../native_bridge.dart';
import 'inventory_repository.dart';

const itemTable = 'unpack__item';
const locationTable = 'unpack__location';
const photoTable = 'unpack__item_photo';

/// Real offline repository. All durable rows and pending file bytes belong to Rust.
class NativeInventoryRepository implements InventoryRepository {
  NativeInventoryRepository(this._bridge) {
    _changes.stream.listen((_) {}, onError: (_) {});
  }
  final NativeBridge _bridge;
  final _changes = StreamController<void>.broadcast();
  int? _watchId;
  // Strong reference and explicit await keep the watch alive and make shutdown deterministic.
  Future<void>? _watching;
  bool _closed = false;
  SyncSummary? _status;
  StreamSubscription<void>? _appLinks;

  @override
  bool get isDemo => false;
  @override
  bool get contractConfigured => _status?.contractConfigured ?? false;

  Future<void> open(void Function(Uri link) onSignInLink) async {
    final opened = Map<String, dynamic>.from(await _bridge.open() as Map);
    _status = SyncSummary.fromJson(opened);
    if (opened['contractConfigured'] != true) {
      throw const NativeFailure(
        'contract.required',
        'The Unpack contract is not in this native build. Use the real contract-enabled build, or explicitly start the demo.',
      );
    }
    if (_status?.server != null) {
      await _startWatch();
    }
  }

  Future<void> _startWatch() async {
    if (_watchId != null || _closed) return;
    final id = (await _bridge.call('watch')) as num?;
    if (id == null) return;
    _watchId = id.toInt();
    _watching = _watchLoop(_watchId!);
  }

  Future<void> _watchLoop(int id) async {
    while (!_closed && _watchId == id) {
      try {
        final changed = await _bridge.call('watchNext', {'id': id});
        if (changed == null || _watchId != id) break;
        if (changed is List && changed.isNotEmpty) _changes.add(null);
      } on NativeFailure {
        break;
      }
    }
  }

  Future<void> _cancelWatch() async {
    final id = _watchId;
    _watchId = null;
    final running = _watching;
    _watching = null;
    if (id != null) {
      await _bridge.call('closeWatch', {'id': id});
      // If this is called from inside _watchLoop, do not await itself.
      if (running != null && _watchId != id) await running.catchError((_) {});
    }
  }

  @override
  Future<SyncSummary> status() async {
    if (_status?.server == null) {
      return _status ?? const SyncSummary(contractConfigured: true, contractVersion: 'unknown');
    }
    final status = await _bridge.call('status');
    _status = SyncSummary.fromJson(Map<String, dynamic>.from(status as Map));
    return _status!;
  }

  @override
  Future<List<InventoryItem>> items({bool archived = false}) => _items(archived);

  Future<List<InventoryItem>> _items(bool archived) async {
    final result = await _bridge.call('query', {
      'query': {
        'table': itemTable,
        'where': {'archived': archived},
        'order': ['name', 'id'],
      },
    });
    return (result as List).map((row) => InventoryItem.fromJson(Map<String, dynamic>.from(row as Map))).toList();
  }

  @override
  Future<List<InventoryLocation>> locations({bool archived = false}) async {
    final result = await _bridge.call('query', {
      'query': {
        'table': locationTable,
        'where': {'archived': archived},
        'order': ['name', 'id'],
      },
    });
    return (result as List).map((row) => InventoryLocation.fromJson(Map<String, dynamic>.from(row as Map))).toList();
  }

  @override
  Future<List<ItemPhoto>> photos(String itemId) async {
    final result = await _bridge.call('query', {
      'query': {
        'table': photoTable,
        'where': {'item_id': itemId},
        'order': ['position', 'id'],
      },
    });
    final rows = (result as List).map((row) => ItemPhoto.fromJson(Map<String, dynamic>.from(row as Map))).toList();
    final uploads = await _bridge.call('uploads') as List;
    final byFile = {
      for (final upload in uploads.whereType<Map>())
        upload['file'] as String: Map<String, dynamic>.from(upload),
    };
    return rows.map((photo) {
      final upload = byFile[photo.fileId];
      if (upload == null) return photo;
      final state = switch (upload['state']) {
        'uploading' => PhotoState.uploading,
        'no_space' => PhotoState.noSpace,
        'failed' => PhotoState.failed,
        _ => PhotoState.waiting,
      };
      return photo.withState(state, upload['error']?['message'] as String?);
    }).toList();
  }

  @override
  Future<String> createItem(ItemDraft draft) async {
    final id = newInventoryId();
    final now = DateTime.now().millisecondsSinceEpoch;
    await _edit([
      {
        'do': 'insert',
        'table': itemTable,
        'values': {
          'id': id,
          'name': checkedName(draft.name),
          'description': draft.description,
          'quantity': draft.quantity,
          'unit': checkedUnit(draft.unit),
          'location_id': draft.locationId,
          'code': draft.code == null || draft.code!.trim().isEmpty ? null : normalizeCode(draft.code!),
          'note': draft.note,
          'created_at': now,
          'edited_at': now,
          'archived': false,
        },
      },
    ]);
    return id;
  }

  @override
  Future<void> updateItem(InventoryItem before, ItemDraft draft) async {
    final values = <String, dynamic>{};
    void changed(String key, Object? old, Object? next) {
      if (old != next) values[key] = next;
    }

    changed('name', before.name, checkedName(draft.name));
    changed('description', before.description, draft.description);
    changed('unit', before.unit, checkedUnit(draft.unit));
    changed('location_id', before.locationId, draft.locationId);
    changed('code', before.code, draft.code == null || draft.code!.trim().isEmpty ? null : normalizeCode(draft.code!));
    changed('note', before.note, draft.note);
    if (draft.quantity != before.quantity) {
      // The separate Add edit makes offline adjustments additive instead of a stale total write.
      await _edit([
        {
          'do': 'add',
          'table': itemTable,
          'key': [before.id],
          'values': {'quantity': draft.quantity - before.quantity},
        },
      ]);
    }
    if (values.isNotEmpty) {
      values['edited_at'] = DateTime.now().millisecondsSinceEpoch;
      await _edit([
        {'do': 'update', 'table': itemTable, 'key': [before.id], 'values': values},
      ]);
    }
  }

  @override
  Future<void> adjustQuantity(String id, int delta) => _edit([
        {
          'do': 'add',
          'table': itemTable,
          'key': [id],
          'values': {'quantity': delta},
        },
      ]);

  @override
  Future<void> moveItem(String id, String? locationId) => _edit([
        {
          'do': 'update',
          'table': itemTable,
          'key': [id],
          'values': {'location_id': locationId, 'edited_at': DateTime.now().millisecondsSinceEpoch},
        },
      ]);

  @override
  Future<void> archiveItem(InventoryItem item, bool archived) => _edit([
        {
          'do': 'update',
          'table': itemTable,
          'key': [item.id],
          'values': {'archived': archived, 'edited_at': DateTime.now().millisecondsSinceEpoch},
        },
      ]);

  @override
  Future<String> createLocation({required String name, String? parentId, String kind = 'other', String note = ''}) async {
    final id = newInventoryId();
    await _edit([
      {
        'do': 'insert',
        'table': locationTable,
        'values': {
          'id': id,
          'name': checkedName(name),
          'parent_id': parentId,
          'kind': kind,
          'note': note,
          'archived': false,
        },
      },
    ]);
    return id;
  }

  @override
  Future<void> moveLocation(String id, String? parentId) => _edit([
        {
          'do': 'update',
          'table': locationTable,
          'key': [id],
          'values': {'parent_id': parentId},
        },
      ]);

  @override
  Future<void> archiveLocation(InventoryLocation location, bool archived) => _edit([
        {
          'do': 'update',
          'table': locationTable,
          'key': [location.id],
          'values': {'archived': archived},
        },
      ]);

  Future<void> _edit(List<Map<String, dynamic>> edits) async {
    await _bridge.call('edit', {'edits': edits});
    _changes.add(null);
  }

  @override
  Future<String> addPhoto(String itemId, NormalizedImage image) async {
    final file = await normalizedPhotoFile(image);
    final id = newInventoryId();
    try {
      await _bridge.call('addFile', {
        'source': file.path,
        'itemId': itemId,
        'photoId': id,
        'kind': image.kind,
        'name': image.name,
      });
    } finally {
      if (await file.exists()) await file.delete();
    }
    _changes.add(null);
    return id;
  }

  @override
  Future<void> removePhoto(ItemPhoto photo) async {
    await _edit([
      {
        'do': 'delete',
        'table': photoTable,
        'key': [photo.itemId, photo.id],
      },
    ]);
  }

  @override
  Future<void> retryPhoto(ItemPhoto photo) async {
    if (photo.fileId == null) throw const NativeFailure('file.no_storage', 'This photo has no file id.');
    await _bridge.call('retryUpload', {'file': photo.fileId});
    _changes.add(null);
  }

  @override
  Future<PhotoSource> openPhoto(ItemPhoto photo, {String version = 'large'}) async {
    if (photo.fileId == null) throw const NativeFailure('file.no_storage', 'This photo has no file id.');
    final cache = await photoCacheDirectory();
    final source = await _bridge.call('openFile', {
      'at': {
        'table': photoTable,
        'key': [photo.itemId, photo.id],
      },
      'file': photo.fileId,
      'version': version,
      'cache': cache.path,
    });
    return PhotoSource(path: source['path'] as String);
  }

  @override
  Future<SyncSummary> syncNow() async {
    final result = await _bridge.call('syncNow');
    _status = SyncSummary.fromJson(Map<String, dynamic>.from(result as Map));
    _changes.add(null);
    return _status!;
  }

  @override
  Future<String> beginSignIn(String server) async {
    final result = await _bridge.call('startSignIn', {'server': server, 'deviceName': 'Unpack Android'});
    return result['url'] as String;
  }

  @override
  Future<PairingCode> beginPairing(String server) async {
    final result = await _bridge.call('startPairing', {'server': server, 'deviceName': 'Unpack Android'});
    return PairingCode(code: result['code'] as String, expires: (result['expires'] as num).toInt());
  }

  @override
  Future<void> waitForPairing(PairingCode pairing) async {
    final status = await _bridge.call('waitForPairing', {'code': pairing.code});
    _status = SyncSummary.fromJson(Map<String, dynamic>.from(status as Map));
    await _startWatch();
    _changes.add(null);
  }

  @override
  Future<void> cancelPairing() => _bridge.call('cancelPairing');

  @override
  Future<void> finishSignIn(Uri link) async {
    await _bridge.call('finishSignIn', {'link': link.toString()});
    await status();
    await _startWatch();
    _changes.add(null);
  }

  @override
  Future<void> signOut({bool loseUnsent = false}) async {
    await _cancelWatch();
    await _bridge.call('signOut', {'loseUnsent': loseUnsent});
    _status = const SyncSummary(contractConfigured: true, contractVersion: 'unknown');
    _changes.add(null);
  }

  @override
  Future<void> setInFront(bool value) => _bridge.call(value ? 'networkChanged' : 'setInFront', value ? {} : {'inFront': false});

  @override
  Future<void> chooseWorkspace(String id) async {
    await _cancelWatch();
    final opened = await _bridge.call('openWorkspace', {'id': id});
    _status = SyncSummary.fromJson(Map<String, dynamic>.from(opened as Map));
    await _startWatch();
    _changes.add(null);
  }

  @override
  Stream<void> get changes => _changes.stream;

  @override
  Future<void> close() async {
    if (_closed) return;
    _closed = true;
    await _cancelWatch();
    await _appLinks?.cancel();
    await _changes.close();
    await _bridge.call('close');
  }
}
