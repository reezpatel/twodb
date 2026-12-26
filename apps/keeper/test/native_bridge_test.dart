import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:keeper/models.dart';
import 'package:keeper/native_bridge.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('io.twodb.keeper/native');

  tearDown(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, null);
  });

  test('native envelope decodes typed values and errors', () async {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
          if (call.method == 'snapshot') {
            return '{"ok":true,"value":{"summary":{"connection":"connected","contractVersion":"keeper.v1"},"boards":[]}}';
          }
          return '{"ok":false,"error":{"code":"keeper.forbidden","message":"Not allowed","retriable":false}}';
        });
    final bridge = NativeBridge(channel: channel);
    final value = await bridge.call('snapshot') as Map;
    expect(value['summary']['connection'], 'connected');
    await expectLater(
      () => bridge.call('changeMembers'),
      throwsA(
        isA<NativeFailure>().having(
          (error) => error.authorization,
          'authorization',
          isTrue,
        ),
      ),
    );
    await bridge.close();
  });

  test('missing native plugin is explicit and never a save success', () async {
    final bridge = NativeBridge(channel: channel);
    await expectLater(
      () => bridge.call('createBookmark', {'url': 'https://example.com'}),
      throwsA(
        isA<NativeFailure>().having(
          (error) => error.code,
          'code',
          'bridge.unavailable',
        ),
      ),
    );
    await bridge.close();
  });

  test('malformed response is classified instead of trusted', () async {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (_) async => 'not-json');
    final bridge = NativeBridge(channel: channel);
    await expectLater(
      () => bridge.call('open'),
      throwsA(
        isA<NativeFailure>().having(
          (error) => error.code,
          'code',
          'bridge.invalid',
        ),
      ),
    );
    await bridge.close();
  });

  test('host intake produces confirmation-only typed event', () async {
    final bridge = NativeBridge(channel: channel);
    final events = bridge.intake;
    final future = events.first;
    await TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .handlePlatformMessage(
          channel.name,
          const StandardMethodCodec().encodeMethodCall(
            const MethodCall('intake', {
              'kind': 'deepLink',
              'url': 'keeper://add?url=https%3A%2F%2Fexample.com',
            }),
          ),
          (_) {},
        );
    final intake = await future;
    expect(intake.link?.host, 'add');
    expect(draftFromIntakeForTest(intake).url, 'https://example.com');
    await bridge.close();
  });
  test(
    'saveIntake acknowledges only after the durable handler completes',
    () async {
      final bridge = NativeBridge(channel: channel);
      var attempts = 0;
      bridge.onSaveIntake((intake) async {
        attempts++;
        expect(intake.text, 'https://example.com/shared');
        if (attempts == 1) {
          throw const NativeFailure('keeper.offline', 'Not saved yet');
        }
      });
      final codec = const StandardMethodCodec();
      Future<Object?> call() async {
        Object? response;
        await TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
            .handlePlatformMessage(
              channel.name,
              codec.encodeMethodCall(
                const MethodCall('saveIntake', {
                  'kind': 'share',
                  'text': 'https://example.com/shared',
                }),
              ),
              (bytes) {
                response = bytes == null ? null : codec.decodeEnvelope(bytes);
              },
            );
        return response;
      }

      await expectLater(call(), throwsA(isA<PlatformException>()));
      expect(await call(), isNull);
      expect(attempts, 2);
      await bridge.close();
    },
  );
}

// Avoid importing repository implementation details into the channel test's expectations.
QuickAddDraft draftFromIntakeForTest(NativeIntake intake) {
  final link = intake.link;
  if (link?.scheme == 'keeper' && link?.host == 'add')
    return QuickAddDraft(url: link?.queryParameters['url'] ?? '');
  return const QuickAddDraft();
}
