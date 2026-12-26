import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:keeper/models.dart';
import 'package:keeper/native_bridge.dart';
import 'package:keeper/workspace_session.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('io.twodb.keeper/native');

  tearDown(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, null);
  });

  test('browser sign-in decodes the nested Keeper connection summary', () async {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
          expect(call.method, 'finishSignIn');
          return '{"ok":true,"value":{"summary":{"connection":"offline","kind":"native","workspace":"Private","contractVersion":"keeper.v1","pendingCount":0},"open":"home-1","homes":["home-1"]}}';
        });
    final bridge = NativeBridge(channel: channel);
    addTearDown(bridge.close);
    final summary = await WorkspaceSession(
      bridge,
    ).finishSignIn('keeper://signed-in?code=one&state=two');
    expect(summary.workspace, 'Private');
    expect(summary.connection, ConnectionState.offline);
    expect(summary.contractVersion, 'keeper.v1');
  });

  test('saved workspace choices use native home ids', () async {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
          if (call.method == 'homes') {
            return '{"ok":true,"value":[{"id":"home-1","server":"https://app.twodb.io","workspace":"Private","user":"user-1","active":true},{"id":"home-2","server":"https://app.twodb.io","workspace":"Team","user":"user-1","active":false}]}';
          }
          expect(call.method, 'openWorkspace');
          expect(call.arguments, {'id': 'home-2'});
          return '{"ok":true,"value":{"connection":"connected","kind":"native","workspace":"Team","contractVersion":"keeper.v1"}}';
        });
    final bridge = NativeBridge(channel: channel);
    addTearDown(bridge.close);
    final session = WorkspaceSession(bridge);
    final homes = await session.listWorkspaces();
    expect(homes.map((home) => home.id), ['home-1', 'home-2']);
    expect((await session.openWorkspace(homes[1].id)).workspace, 'Team');
  });
}
