import 'dart:async';
import 'dart:convert';

import 'package:flutter/services.dart';

class NativeFailure implements Exception {
  const NativeFailure(this.code, this.message, {this.retriable = false, this.offline = false});
  final String code;
  final String message;
  final bool retriable;
  final bool offline;

  @override
  String toString() => message;
}

/// Thin JSON adapter. The Rust side owns screen validation, blocking work and secrets.
class NativeBridge {
  NativeBridge({MethodChannel? channel}) : _channel = channel ?? const MethodChannel('io.twodb.unpack/native');
  final MethodChannel _channel;

  Future<dynamic> open() => invoke('open');
  Future<dynamic> call(String method, [Map<String, dynamic> args = const {}]) => invoke(method, args);

  Future<dynamic> invoke(String method, [Map<String, dynamic> args = const {}]) async {
    try {
      final response = await _channel.invokeMethod<String>(method, args);
      if (response == null || response.isEmpty) {
        throw const NativeFailure('bridge.invalid', 'The native client returned no response.');
      }
      final decoded = _decode(response);
      if (decoded['ok'] != true) {
        final error = decoded['error'] as Map<String, dynamic>? ?? const {};
        throw NativeFailure(
          error['code'] as String? ?? 'internal',
          error['message'] as String? ?? 'The native operation failed.',
          retriable: error['retriable'] as bool? ?? false,
          offline: error['offline'] as bool? ?? false,
        );
      }
      return decoded['value'];
    } on PlatformException catch (error) {
      throw NativeFailure(error.code, error.message ?? 'The Android native host failed.');
    } on MissingPluginException {
      throw const NativeFailure('bridge.unavailable', 'The Unpack Rust bridge is unavailable in this host.');
    }
  }

  Map<String, dynamic> _decode(String value) {
    final decoded = _json(value);
    return decoded is Map ? Map<String, dynamic>.from(decoded) : throw const FormatException('Native response is not an object');
  }

  dynamic _json(String value) {
    try {
      // Avoid jsonDecode until after the channel call so host errors stay classified.
      return _decoder.convert(value);
    } on FormatException {
      throw const NativeFailure('bridge.invalid', 'The native response could not be decoded.');
    }
  }

  static const _decoder = JsonDecoder();
}
