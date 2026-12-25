import 'dart:convert';
import 'dart:math';

import 'package:flutter/foundation.dart';

@immutable
class InventoryItem {
  const InventoryItem({
    required this.id,
    required this.name,
    required this.description,
    required this.quantity,
    required this.unit,
    required this.locationId,
    required this.code,
    required this.note,
    required this.createdBy,
    required this.createdAt,
    required this.editedAt,
    required this.archived,
  });

  final String id;
  final String name;
  final String description;
  final int quantity;
  final String unit;
  final String? locationId;
  final String? code;
  final String note;
  final String? createdBy;
  final int createdAt;
  final int editedAt;
  final bool archived;

  factory InventoryItem.fromJson(Map<String, dynamic> json) => InventoryItem(
        id: json['id'] as String,
        name: json['name'] as String? ?? '',
        description: json['description'] as String? ?? '',
        quantity: (json['quantity'] as num?)?.toInt() ?? 0,
        unit: json['unit'] as String? ?? 'piece',
        locationId: json['location_id'] as String?,
        code: json['code'] as String?,
        note: json['note'] as String? ?? '',
        createdBy: json['created_by'] as String?,
        createdAt: (json['created_at'] as num?)?.toInt() ?? 0,
        editedAt: (json['edited_at'] as num?)?.toInt() ?? 0,
        archived: json['archived'] as bool? ?? false,
      );

  Map<String, dynamic> toJson() => {
        'id': id,
        'name': name,
        'description': description,
        'quantity': quantity,
        'unit': unit,
        'location_id': locationId,
        'code': code,
        'note': note,
        'created_by': createdBy,
        'created_at': createdAt,
        'edited_at': editedAt,
        'archived': archived,
      };

  InventoryItem copyWith({
    String? name,
    String? description,
    int? quantity,
    String? unit,
    Object? locationId = _unchanged,
    Object? code = _unchanged,
    String? note,
    int? editedAt,
    bool? archived,
  }) =>
      InventoryItem(
        id: id,
        name: name ?? this.name,
        description: description ?? this.description,
        quantity: quantity ?? this.quantity,
        unit: unit ?? this.unit,
        locationId: locationId == _unchanged ? this.locationId : locationId as String?,
        code: code == _unchanged ? this.code : code as String?,
        note: note ?? this.note,
        createdBy: createdBy,
        createdAt: createdAt,
        editedAt: editedAt ?? this.editedAt,
        archived: archived ?? this.archived,
      );
}

const _unchanged = Object();

@immutable
class InventoryLocation {
  const InventoryLocation({
    required this.id,
    required this.name,
    required this.parentId,
    required this.kind,
    required this.note,
    required this.archived,
  });

  final String id;
  final String name;
  final String? parentId;
  final String kind;
  final String note;
  final bool archived;

  factory InventoryLocation.fromJson(Map<String, dynamic> json) => InventoryLocation(
        id: json['id'] as String,
        name: json['name'] as String? ?? '',
        parentId: json['parent_id'] as String?,
        kind: json['kind'] as String? ?? 'other',
        note: json['note'] as String? ?? '',
        archived: json['archived'] as bool? ?? false,
      );

  Map<String, dynamic> toJson() => {
        'id': id,
        'name': name,
        'parent_id': parentId,
        'kind': kind,
        'note': note,
        'archived': archived,
      };
}

enum PhotoState { waiting, uploading, ready, noSpace, failed }

@immutable
class ItemPhoto {
  const ItemPhoto({
    required this.itemId,
    required this.id,
    required this.name,
    required this.kind,
    required this.size,
    required this.fileId,
    required this.position,
    this.state = PhotoState.ready,
    this.error,
  });

  final String itemId;
  final String id;
  final String name;
  final String kind;
  final int size;
  final String? fileId;
  final int position;
  final PhotoState state;
  final String? error;

  factory ItemPhoto.fromJson(Map<String, dynamic> json) => ItemPhoto(
        itemId: json['item_id'] as String,
        id: json['id'] as String,
        name: json['name'] as String? ?? 'photo',
        kind: json['kind'] as String? ?? 'image/jpeg',
        size: (json['size'] as num?)?.toInt() ?? 0,
        fileId: json['file'] as String?,
        position: (json['position'] as num?)?.toInt() ?? 0,
      );

  ItemPhoto withState(PhotoState value, [String? message]) => ItemPhoto(
        itemId: itemId,
        id: id,
        name: name,
        kind: kind,
        size: size,
        fileId: fileId,
        position: position,
        state: value,
        error: message,
      );

  Map<String, dynamic> toJson() => {
        'item_id': itemId,
        'id': id,
        'name': name,
        'kind': kind,
        'size': size,
        'file': fileId,
        'position': position,
      };
}

@immutable
class PhotoSource {
  const PhotoSource({this.path, this.bytes});
  final String? path;
  final Uint8List? bytes;
}

@immutable
class NormalizedImage {
  const NormalizedImage({required this.bytes, required this.kind, required this.name});
  final Uint8List bytes;
  final String kind;
  final String name;
}

@immutable
class PairingCode {
  const PairingCode({required this.code, required this.expires});
  final String code;
  final int expires;
}

@immutable
class SyncSummary {
  const SyncSummary({
    this.running = false,
    this.unsent = false,
    this.lastSync,
    this.problem,
    this.filesWaiting = 0,
    this.filesFailed = 0,
    this.contractConfigured = true,
    this.contractVersion = 'demo',
    this.server,
    this.workspaceName,
    this.homes = const [],
  });

  final bool running;
  final bool unsent;
  final int? lastSync;
  final String? problem;
  final int filesWaiting;
  final int filesFailed;
  final bool contractConfigured;
  final String contractVersion;
  final String? server;
  final String? workspaceName;
  final List<Map<String, dynamic>> homes;

  factory SyncSummary.fromJson(Map<String, dynamic> json) {
    final state = json['state'] as Map<String, dynamic>?;
    final home = json['home'] as Map<String, dynamic>?;
    final problem = state?['problem'] as Map<String, dynamic>?;
    return SyncSummary(
      running: state?['running'] as bool? ?? false,
      unsent: state?['unsent'] as bool? ?? false,
      lastSync: (state?['last_sync'] as num?)?.toInt(),
      problem: problem?['message'] as String?,
      filesWaiting: (state?['files_waiting'] as num?)?.toInt() ?? 0,
      filesFailed: (state?['files_failed'] as num?)?.toInt() ?? 0,
      contractConfigured: json['contractConfigured'] as bool? ?? true,
      contractVersion: json['contractVersion'] as String? ?? 'unknown',
      server: json['server'] as String? ?? home?['server'] as String?,
      workspaceName: json['workspaceName'] as String? ?? json['workspace'] as String? ?? home?['workspace'] as String?,
      homes: (json['homes'] as List?)?.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList() ?? const [],
    );
  }
}

@immutable
class ItemDraft {
  const ItemDraft({
    required this.name,
    required this.description,
    required this.quantity,
    required this.unit,
    required this.locationId,
    required this.code,
    required this.note,
  });
  final String name;
  final String description;
  final int quantity;
  final String unit;
  final String? locationId;
  final String? code;
  final String? note;

  factory ItemDraft.empty([String? code]) => ItemDraft(
        name: '',
        description: '',
        quantity: 1,
        unit: 'piece',
        locationId: null,
        code: code,
        note: '',
      );
}

/// Conservative checked ID generation; ids are identities, never barcode contents.
String newInventoryId() {
  const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  final random = Random.secure();
  final bytes = List<int>.generate(16, (_) => random.nextInt(256));
  final time = DateTime.now().millisecondsSinceEpoch;
  for (var i = 0; i < 6; i++) {
    bytes[i] = (time >> (40 - i * 8)) & 0xff;
  }
  var value = BigInt.zero;
  for (final byte in bytes) {
    value = (value << 8) | BigInt.from(byte);
  }
  final output = List<String>.filled(26, '0');
  for (var i = 25; i >= 0; i--) {
    output[i] = alphabet[(value & BigInt.from(31)).toInt()];
    value >>= 5;
  }
  return output.join();
}

/// Trim only surrounding whitespace, preserve leading zeroes, and keep URL/QR contents inert.
String normalizeCode(String input) {
  var value = input.replaceAll('\r\n', '\n').replaceAll('\r', '\n').trim();
  if (value.isEmpty) throw const FormatException('Enter a non-empty code.');
  if (utf8.encode(value).length > 4096) throw const FormatException('This code is too long.');
  if (value.codeUnits.any((unit) => unit < 32 && unit != 9 && unit != 10)) {
    throw const FormatException('This code contains unsupported control characters.');
  }
  return value;
}

String locationPath(String? id, Iterable<InventoryLocation> all) {
  if (id == null) return 'Unlocated';
  final byId = {for (final location in all) location.id: location};
  final parts = <String>[];
  final seen = <String>{};
  String? current = id;
  while (current != null && parts.length < 33) {
    if (!seen.add(current)) return 'Invalid cyclic location';
    final location = byId[current];
    if (location == null) return parts.isEmpty ? 'Unknown location' : parts.reversed.join(' / ');
    parts.add(location.name);
    current = location.parentId;
  }
  return parts.length > 32 ? 'Invalid deep location' : parts.reversed.join(' / ');
}

Set<String> locationSubtree(String id, Iterable<InventoryLocation> all) {
  final found = <String>{id};
  var changed = true;
  while (changed) {
    changed = false;
    for (final location in all) {
      if (location.parentId != null && found.contains(location.parentId) && found.add(location.id)) {
        changed = true;
      }
    }
  }
  return found;
}

bool canMoveLocation(String id, String? parentId, Iterable<InventoryLocation> all) {
  if (parentId == null) return true;
  if (id == parentId) return false;
  return !locationSubtree(id, all).contains(parentId);
}
