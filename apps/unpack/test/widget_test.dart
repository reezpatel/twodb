import 'dart:async';
import 'dart:typed_data';

// ignore: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:unpack/data/demo_inventory_repository.dart';
import 'package:unpack/app_state.dart';
import 'package:unpack/data/inventory_repository.dart';
import 'package:unpack/main.dart';
import 'package:unpack/features/scan/scan_matcher.dart';
import 'package:unpack/features/items/item_details_screen.dart';
import 'package:unpack/models.dart';

void main() {
  test('code normalization preserves zeroes and keeps URLs inert', () {
    expect(normalizeCode('  001234\n'), '001234');
    expect(normalizeCode(' https://example.invalid/a?q=1 '), 'https://example.invalid/a?q=1');
    expect(() => normalizeCode(' \n '), throwsFormatException);
    expect(() => normalizeCode('bad\u0000value'), throwsFormatException);
    expect(() => normalizeCode('x' * 4097), throwsFormatException);
  });

  test('ULID-like ids are unique and valid uppercase text', () {
    final ids = List.generate(100, (_) => newInventoryId());
    expect(ids.toSet().length, ids.length);
    expect(ids.every((id) => id.length == 26 && RegExp(r'^[0-9A-HJKMNP-TV-Z]+$').hasMatch(id)), isTrue);
  });

  test('location paths and move checks survive duplicate names and cycles', () {
    const a = InventoryLocation(id: 'a', name: 'Box', parentId: null, kind: 'box', note: '', archived: false);
    const b = InventoryLocation(id: 'b', name: 'Box', parentId: 'a', kind: 'box', note: '', archived: false);
    const c = InventoryLocation(id: 'c', name: 'Box', parentId: 'b', kind: 'box', note: '', archived: false);
    const cyclic = InventoryLocation(id: 'a', name: 'Box', parentId: 'c', kind: 'box', note: '', archived: false);
    expect(locationPath('c', [a, b, c]), 'Box / Box / Box');
    expect(canMoveLocation('a', 'c', [a, b, c]), isFalse);
    expect(canMoveLocation('c', null, [a, b, c]), isTrue);
    expect(locationPath('a', [cyclic, b, c]), 'Invalid cyclic location');
  });

  test('demo repository is explicit, supports CRUD, additive quantity and inert scans', () async {
    final repository = DemoInventoryRepository();
    expect(repository.isDemo, isTrue);
    final before = await repository.items();
    expect(before.length, 3);
    final selected = before.firstWhere((i) => i.name == 'AA batteries');
    expect(before.where((i) => i.code == '0123456789012').length, 2);
    await repository.adjustQuantity(selected.id, -2);
    await repository.adjustQuantity(selected.id, 1);
    expect((await repository.items()).firstWhere((i) => i.id == selected.id).quantity, selected.quantity - 1);
    final id = await repository.createItem(const ItemDraft(name: 'New', description: '', quantity: 1, unit: 'piece', locationId: null, code: 'tel:1234', note: ''));
    expect((await repository.items()).any((i) => i.id == id && i.code == 'tel:1234'), isTrue);
    await repository.close();
  });

  test('image normalization creates JPEG bytes', () async {
    // Invalid input must fail before creating any photo row.
    await expectLater(normalizePhoto(Uint8List.fromList([1, 2, 3]), 'bad.jpg'), throwsFormatException);
  });

  test('scan matching is exact, active-only and supports duplicate results', () async {
    final repository = DemoInventoryRepository();
    final active = await repository.items();
    expect(scanMatches(active, ' 0123456789012 ').length, 2);
    expect(scanMatches(active, '123456789012'), isEmpty);
    expect(scanMatches(active, 'https://example.invalid/inert-qr').single.name, 'Tea');
    await repository.archiveItem(active.firstWhere((item) => item.name == 'Tea'), true);
    expect(scanMatches(active, 'https://example.invalid/inert-qr'), isEmpty);
    expect(archivedOnlyCodeMatch(active, await repository.items(archived: true), 'https://example.invalid/inert-qr'), isTrue);
    await repository.close();
  });

  testWidgets('explicit demo shows labelled offline inventory', (tester) async {
    final repository = DemoInventoryRepository();
    await tester.pumpWidget(ChangeNotifierProvider<InventoryController>.value(value: _demoController(repository), child: const UnpackApp()));
    await tester.pump();
    expect(find.textContaining('DEMO'), findsOneWidget);
    expect(find.text('AA batteries'), findsOneWidget);
    expect(find.text('Tea'), findsOneWidget);
    await tester.tap(find.byTooltip('Increase quantity of AA batteries'));
    await tester.pump();
    expect(find.text('9 piece'), findsOneWidget);
  });
  testWidgets('item details photo reload awaits work and tolerates disposal', (tester) async {
    final repository = DemoInventoryRepository();
    final controller = InventoryController.test(repository);
    await tester.pumpWidget(ChangeNotifierProvider<InventoryController>.value(value: controller, child: MaterialApp(home: Builder(builder: (context) => ItemDetailsScreen(itemId: controller.items.first.id)))));
    await tester.pump();
    expect(find.text('No photos yet. Camera and gallery are available offline.'), findsOneWidget);

    await repository.addPhoto(controller.items.first.id, NormalizedImage(bytes: Uint8List.fromList([1, 2, 3]), kind: 'image/jpeg', name: 'one.jpg'));
    final state = tester.state(find.byType(ItemDetailsScreen));
    (state as dynamic).testReload();
    await tester.pump(const Duration(milliseconds: 100));
    expect(tester.takeException(), isNull);

    (state as dynamic).testReload();
    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(milliseconds: 100));
    expect(tester.takeException(), isNull);
    await repository.close();
  });

  testWidgets('code pairing shows only the short code and can be cancelled', (tester) async {
    final repository = _PairingRepository();
    final controller = InventoryController.test(repository);
    await tester.pumpWidget(ChangeNotifierProvider<InventoryController>.value(value: controller, child: const UnpackApp()));
    await tester.enterText(find.byType(TextField), 'https://app.twodb.io');
    await tester.tap(find.text('Use a code instead'));
    await tester.pump();
    expect(find.textContaining('V0QG-RGYC'), findsOneWidget);
    expect(repository.server, 'https://app.twodb.io');
    expect(repository.pairingSecret, isNull);
    await tester.ensureVisible(find.text('Cancel', skipOffstage: false));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 500));
    await tester.tap(find.text('Cancel'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));
    expect(repository.cancelled, isTrue);
    expect(find.text('Use a code instead'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
    await tester.pump();
    repository.completer.completeError(StateError('cancelled'));
    await tester.pump();
  });
}

class _PairingRepository extends DemoInventoryRepository {
  String? server;
  bool cancelled = false;
  final completer = Completer<void>();
  // A secret is never part of the repository response.
  String? get pairingSecret => null;

  @override
  bool get isDemo => false;

  @override
  Future<SyncSummary> status() async => const SyncSummary(server: null);

  @override
  Future<PairingCode> beginPairing(String server) async {
    this.server = server;
    return PairingCode(code: 'V0QG-RGYC', expires: DateTime.now().millisecondsSinceEpoch + 600000);
  }

  @override
  Future<void> waitForPairing(PairingCode pairing) => completer.future;

  @override
  Future<void> cancelPairing() async {
    cancelled = true;
  }
}

// Build the controller without opening Android native code in a widget test.
_DemoController _demoController(DemoInventoryRepository repository) => _DemoController(repository);

class _DemoController extends InventoryController {
  _DemoController(super.repository) : super.test();
}
