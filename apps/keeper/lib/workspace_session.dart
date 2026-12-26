import 'dart:async';

import 'package:url_launcher/url_launcher.dart';

import 'models.dart';
import 'native_bridge.dart';

/// A workspace already paired on this device. The home id is an opaque native
/// identifier, not a workspace name or user-controlled destination.
class SavedWorkspace {
  const SavedWorkspace({
    required this.id,
    required this.server,
    required this.workspace,
    required this.user,
    required this.active,
  });
  final String id;
  final String server;
  final String workspace;
  final String user;
  final bool active;

  factory SavedWorkspace.fromJson(Map<String, dynamic> json) => SavedWorkspace(
    id: stringValue(json['id']),
    server: stringValue(json['server']),
    workspace: stringValue(json['workspace']),
    user: stringValue(json['user']),
    active: boolValue(json['active']),
  );
}

/// Workspace authentication for the native app. Content remains behind KeeperRepository.
class WorkspaceSession {
  WorkspaceSession(this._bridge);
  final NativeBridge _bridge;

  Future<List<SavedWorkspace>> listWorkspaces() async =>
      ((await _bridge.call('homes')) as List? ?? const [])
          .whereType<Map>()
          .map((row) => SavedWorkspace.fromJson(Map<String, dynamic>.from(row)))
          .toList(growable: false);

  Future<SyncSummary> openWorkspace(String id) async => SyncSummary.fromJson(
    mapValue(await _bridge.call('openWorkspace', {'id': id})),
  );

  Future<String> startSignIn(String server, String deviceName) async {
    final result = await _bridge.call('startSignIn', {
      'server': _server(server),
      'deviceName': deviceName.trim().isEmpty ? 'Keeper' : deviceName.trim(),
    });
    final url = Uri.tryParse(stringValue(mapValue(result)['url']));
    if (url == null ||
        !await launchUrl(url, mode: LaunchMode.externalApplication)) {
      throw const NativeFailure(
        'sign_in.browser',
        'Open the returned sign-in URL in your browser to continue.',
      );
    }
    return url.toString();
  }

  Future<SyncSummary> finishSignIn(String link) async {
    final result = mapValue(await _bridge.call('finishSignIn', {'link': link}));
    return SyncSummary.fromJson(mapValue(result['summary']));
  }

  Future<String> startPairing(String server, String deviceName) async =>
      stringValue(
        mapValue(
          await _bridge.call('startPairing', {
            'server': _server(server),
            'deviceName': deviceName.trim().isEmpty
                ? 'Keeper'
                : deviceName.trim(),
          }),
        )['code'],
      );

  Future<SyncSummary?> waitForPairing(String code) async {
    final result = mapValue(
      await _bridge.call('waitForPairing', {'code': code}),
    );
    if (result['pending'] == true) return null;
    return SyncSummary.fromJson(result);
  }

  Future<void> cancelPairing() async {
    await _bridge.call('cancelPairing');
  }

  Future<void> signOut() async {
    await _bridge.call('signOut');
  }

  String _server(String value) {
    final uri = Uri.tryParse(value.trim());
    final local =
        uri != null && (uri.host == 'localhost' || uri.host == '127.0.0.1');
    if (uri == null ||
        uri.host.isEmpty ||
        (uri.scheme != 'https' && !(local && uri.scheme == 'http')) ||
        uri.path != '/' && uri.path.isNotEmpty ||
        uri.hasQuery ||
        uri.hasFragment ||
        uri.userInfo.isNotEmpty) {
      throw const NativeFailure(
        'server.invalid',
        'Enter your hub’s HTTPS origin, for example https://app.twodb.io.',
      );
    }
    return uri.origin;
  }
}
