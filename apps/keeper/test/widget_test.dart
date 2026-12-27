import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:keeper/app_state.dart';
import 'package:keeper/data/preview_keeper_repository.dart';
import 'package:keeper/features/quick_add/quick_add_screen.dart';
import 'package:keeper/main.dart';
import 'package:keeper/models.dart';
import 'package:provider/provider.dart';

Widget testApp(KeeperController controller, {Widget? home}) =>
    ChangeNotifierProvider.value(
      value: controller,
      child: MaterialApp(home: home ?? const KeeperHome()),
    );

Future<KeeperController> readyController(
  WidgetTester tester, {
  PreviewKeeperRepository? repository,
}) async {
  final controller = KeeperController.test(
    repository ?? PreviewKeeperRepository(),
  );
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 50));
  return controller;
}

void main() {
  testWidgets(
    'wide layout shows newest-first boards and list/detail navigation',
    (tester) async {
      tester.view.physicalSize = const Size(1440, 1000);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final controller = await readyController(tester);
      addTearDown(controller.dispose);
      await tester.pumpWidget(testApp(controller));
      await tester.pumpAndSettle();
      expect(find.text('Product research'), findsWidgets);
      expect(find.text('Read next'), findsOneWidget);
      expect(
        find.text('Newest pins first · grouped by section'),
        findsOneWidget,
      );
      expect(find.text('Grid'), findsNothing);
      expect(find.byType(NavigationRail), findsOneWidget);
      expect(
        find.text('PREVIEW · volatile UI data · no persistence or sync'),
        findsOneWidget,
      );
    },
  );

  testWidgets(
    'phone layout uses bottom navigation and opens board from directory',
    (tester) async {
      tester.view.physicalSize = const Size(430, 900);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final controller = await readyController(tester);
      addTearDown(controller.dispose);
      await tester.pumpWidget(testApp(controller));
      await tester.pumpAndSettle();
      expect(find.byType(NavigationBar), findsOneWidget);
      expect(find.byType(NavigationRail), findsNothing);
      await tester.tap(find.text('Product research').first);
      await tester.pumpAndSettle();
      expect(find.text('Read next'), findsOneWidget);
      expect(find.text('Designing calm software'), findsOneWidget);
      expect(find.byTooltip('Back to boards'), findsOneWidget);
    },
  );

  testWidgets(
    'quick add preserves confirmation and creates pending preview bookmark',
    (tester) async {
      tester.view.physicalSize = const Size(900, 1100);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final repository = PreviewKeeperRepository();
      final controller = await readyController(tester, repository: repository);
      addTearDown(controller.dispose);
      await tester.pumpWidget(
        testApp(
          controller,
          home: const QuickAddScreen(
            initial: QuickAddDraft(url: 'example.com/story'),
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('Save bookmark'));
      await tester.pumpAndSettle();
      final snapshot = await repository.snapshot();
      expect(
        snapshot.bookmarks.where(
          (row) => row.url == 'https://example.com/story',
        ),
        hasLength(1),
      );
      expect(snapshot.bookmarks.last.delivery, DeliveryState.localPending);
      expect(snapshot.summary.isPreview, isTrue);
    },
  );

  testWidgets('unified search finds private bookmarks and board pins', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(1280, 1000);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final controller = await readyController(tester);
    addTearDown(controller.dispose);
    await tester.pumpWidget(testApp(controller));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Search').first);
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField).first, 'offline');
    await tester.pump(const Duration(milliseconds: 300));
    await tester.pumpAndSettle();
    expect(find.text('Local-first software'), findsOneWidget);
    expect(
      find.text('Offline is a feature, not an error state'),
      findsOneWidget,
    );
  });
}
