import 'dart:async';
import 'dart:convert';

import 'package:flutter/services.dart';

import 'models.dart';

class NativeFailure implements Exception {
  const NativeFailure(
    this.code,
    this.message, {
    this.retriable = false,
    this.offline = false,
    this.authorization = false,
  });
  final String code;
  final String message;
  final bool retriable;
  final bool offline;
  final bool authorization;

  @override
  String toString() => message;
}

/// A thin, typed-envelope adapter. Rust owns rows, validation, SQLCipher and db-sync.
/// No network, SQLite or outbox protocol is implemented in Dart.
class NativeBridge {
  NativeBridge({MethodChannel? channel})
    : _channel = channel ?? const MethodChannel('io.twodb.keeper/native') {
    _channel.setMethodCallHandler(_hostCall);
  }

  final MethodChannel _channel;
  final _intake = StreamController<NativeIntake>.broadcast();
  final _nativeChanges = StreamController<void>.broadcast();
  Future<void> Function(NativeIntake)? _saveIntake;
  Stream<NativeIntake> get intake => _intake.stream;
  Stream<void> get nativeChanges => _nativeChanges.stream;

  void onSaveIntake(Future<void> Function(NativeIntake) handler) {
    _saveIntake = handler;
  }

  Future<dynamic> _hostCall(MethodCall call) async {
    try {
      if (call.method == 'saveIntake' && call.arguments is Map) {
        final save = _saveIntake;
        if (save == null) {
          throw const NativeFailure(
            'keeper.intake_pending',
            'Keeper is still opening. This share has not been saved.',
          );
        }
        await save(
          NativeIntake.fromJson(
            Map<String, dynamic>.from(call.arguments as Map),
          ),
        );
      } else if (call.method == 'intake' && call.arguments is Map) {
        _intake.add(
          NativeIntake.fromJson(
            Map<String, dynamic>.from(call.arguments as Map),
          ),
        );
      } else if (call.method == 'nativeChanged') {
        _nativeChanges.add(null);
      } else if (call.method == 'quickAdd') {
        _intake.add(const NativeIntake.quickAdd());
      }
      return null;
    } on Object catch (error) {
      throw PlatformException(
        code: 'intake.invalid',
        message: error.toString(),
      );
    }
  }

  Future<Map<String, dynamic>> open(Map<String, dynamic> arguments) async =>
      mapValue(await invoke('open', arguments));

  Future<dynamic> call(
    String method, [
    Map<String, dynamic> arguments = const {},
  ]) => invoke(method, arguments);

  Future<List<NativeIntake>> consumeIntake() async {
    final result = await invoke('takeIntake');
    return (result as List? ?? const [])
        .whereType<Map>()
        .map((row) => NativeIntake.fromJson(Map<String, dynamic>.from(row)))
        .toList(growable: false);
  }

  Future<dynamic> invoke(
    String method, [
    Map<String, dynamic> arguments = const {},
  ]) async {
    try {
      final response = await _channel.invokeMethod<dynamic>(method, arguments);
      if (method == 'takeIntake' && response == null) return const [];
      if (response == null || (response is String && response.isEmpty)) {
        throw const NativeFailure(
          'bridge.invalid',
          'The Keeper native client returned no response.',
        );
      }
      final decoded = _decode(response);
      if (decoded['ok'] != true) {
        final error = mapValue(decoded['error']);
        final code = stringValue(error['code'], 'internal');
        throw NativeFailure(
          code,
          stringValue(error['message'], 'The native operation failed.'),
          retriable: boolValue(error['retriable']),
          offline: boolValue(error['offline']),
          authorization:
              code.startsWith('keeper.forbidden') ||
              code == 'forbidden' ||
              code == 'access.denied',
        );
      }
      return decoded['value'];
    } on PlatformException catch (error) {
      throw NativeFailure(
        error.code,
        error.message ?? 'The Keeper native host failed.',
        retriable: error.code == 'NATIVE_HOST',
      );
    } on MissingPluginException {
      throw const NativeFailure(
        'bridge.unavailable',
        'The Keeper Rust bridge is unavailable in this host. Nothing has been saved.',
      );
    }
  }

  Map<String, dynamic> _decode(dynamic response) {
    if (response is Map) return Map<String, dynamic>.from(response);
    if (response is! String)
      throw const NativeFailure(
        'bridge.invalid',
        'The native response is not an object.',
      );
    try {
      final decoded = const JsonDecoder().convert(response);
      if (decoded is Map) return Map<String, dynamic>.from(decoded);
    } on FormatException {
      // The same public error is used for malformed data on every platform.
    }
    throw const NativeFailure(
      'bridge.invalid',
      'The Keeper native response could not be decoded.',
    );
  }

  Future<void> close() async {
    await _nativeChanges.close();
    await _intake.close();
    _channel.setMethodCallHandler(null);
  }
}
