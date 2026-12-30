import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:keeper/app_state.dart';
import 'package:keeper/data/preview_keeper_repository.dart';
import 'package:keeper/features/browser/browser_sync_screen.dart';
import 'package:keeper/features/details/item_details_screen.dart';
import 'package:keeper/features/details/pin_media_preview.dart';
import 'package:keeper/features/recovery/deleted_screen.dart';
import 'package:keeper/features/settings/settings_screen.dart';
import 'package:keeper/main.dart';
import 'package:keeper/models.dart';
import 'package:keeper/theme.dart';
import 'package:provider/provider.dart';

Future<KeeperController> controllerFor(WidgetTester tester) async {
  final controller = KeeperController.test(PreviewKeeperRepository());
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 30));
  addTearDown(controller.dispose);
  return controller;
}

Widget host(KeeperController controller, Widget child) =>
    ChangeNotifierProvider.value(
      value: controller,
      child: MaterialApp(theme: keeperTheme(Brightness.light), home: child),
    );

void main() {
  test('Android pin preview chooses a video first, then an image', () {
    PinAttachment file(String id, String kind) => PinAttachment(
      id: id,
      boardId: 'board',
      pinId: 'pin',
      name: id,
      kind: kind,
      size: 1,
    );
    final files = [
      file('document', 'application/pdf'),
      file('image', 'image/png'),
      file('video', 'video/webm'),
      file('later-image', 'image/jpeg'),
    ];
    expect(keeperPreviewAttachment(files)?.id, 'video');
    expect(
      keeperPreviewAttachment(
        files.where((row) => row.id != 'video').toList(),
      )?.id,
      'image',
    );
    expect(
      keeperPreviewAttachment([file('document', 'application/pdf')]),
      isNull,
    );
  });

  testWidgets('Android pin details use the drawer-style layout', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(430, 1200);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final repository = PreviewKeeperRepository();
    final controller = await controllerFor(tester);
    final snapshot = await repository.snapshot();
    expect(snapshot.bookmarks, isNotEmpty);
    expect(snapshot.attachments, isEmpty);

    await tester.pumpWidget(
      host(controller, const BookmarkDetailsScreen(bookmarkId: 'book-1')),
    );
    await tester.pumpAndSettle();
    expect(find.text('Bookmark details'), findsOneWidget);
    expect(find.byType(PinAttachmentsPanel), findsNothing);
    expect(find.text('Attachments'), findsNothing);
    expect(find.byTooltip('Add attachments'), findsNothing);
    expect(find.byTooltip('Edit bookmark'), findsOneWidget);

    await tester.pumpWidget(
      host(
        controller,
        const PinDetailsScreen(boardId: 'research', pinId: 'pin-1'),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('Designing calm software'), findsWidgets);
    expect(find.byType(PinAttachmentsPanel), findsOneWidget);
    expect(find.text('Attachments'), findsOneWidget);
    expect(find.byTooltip('Pin actions'), findsOneWidget);
    expect(find.text('Type'), findsOneWidget);
    expect(find.text('Link metadata'), findsOneWidget);
    expect(find.text('Note'), findsOneWidget);
    expect(find.text('Saved URL'), findsNothing);
    expect(find.byTooltip('Edit pin'), findsNothing);
    await tester.tap(find.byTooltip('Pin actions'));
    await tester.pumpAndSettle();
    expect(find.text('Edit pin'), findsOneWidget);
    expect(find.text('Open original link'), findsOneWidget);
    expect(find.text('Move pin'), findsOneWidget);
    expect(find.text('Copy pin'), findsOneWidget);
  });

  testWidgets('Deleted presents previous location and recovers a bookmark', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(430, 1000);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final controller = await controllerFor(tester);
    await controller.action(
      (repository) => repository.deleteBookmark('book-1'),
    );
    await tester.pumpWidget(host(controller, const DeletedScreen()));
    await tester.pumpAndSettle();
    expect(find.text('The Shape of Design'), findsOneWidget);
    expect(find.textContaining('Previous folder: Reading'), findsWidgets);
    await tester.tap(find.text('Recover').first);
    await tester.pumpAndSettle();
    expect(
      (await controller.repository.snapshot()).bookmarks
          .firstWhere((row) => row.id == 'book-1')
          .deletedAt,
      isNull,
    );
  });

  testWidgets('Settings shows independent pending and cache states', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(430, 1100);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final controller = await controllerFor(tester);
    await tester.pumpWidget(host(controller, const SettingsScreen()));
    await tester.pumpAndSettle();
    expect(find.text('Workspace and connection'), findsOneWidget);
    expect(find.text('Pending changes and recovery'), findsOneWidget);
    expect(find.textContaining('Local pending means'), findsOneWidget);
    expect(find.textContaining('Preview entries demonstrate'), findsOneWidget);
    await tester.scrollUntilVisible(
      find.text('Clear cached assets'),
      300,
      scrollable: find.byType(Scrollable).first,
    );
    expect(find.text('Clear cached assets'), findsOneWidget);
  });

  testWidgets('Browser sync retains and shows both conflict versions', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(430, 1100);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final controller = await controllerFor(tester);
    await tester.pumpWidget(host(controller, const BrowserSyncScreen()));
    await tester.pumpAndSettle();
    expect(find.text('Keeper version'), findsOneWidget);
    expect(find.text('Chrome version'), findsOneWidget);
    expect(find.textContaining('Both versions are retained'), findsWidgets);
    expect(
      find.text('Chrome sync is managed by the desktop extension'),
      findsOneWidget,
    );
    expect(find.text('Pair browser'), findsNothing);
  });

  testWidgets('Saved drafts offer review and explicit discard', (tester) async {
    tester.view.physicalSize = const Size(430, 1600);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final controller = await controllerFor(tester);
    await controller.repository.saveDraft(
      const QuickAddDraft(
        id: 'share-restore',
        url: 'https://example.com/restored',
        title: 'Restored shared link',
        note: 'Keep this draft until confirmed',
      ),
    );
    await tester.pumpWidget(host(controller, const SettingsScreen()));
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(
      find.text('Review and save').first,
      500,
      scrollable: find.byType(Scrollable).first,
    );
    expect(find.text('Review and save'), findsWidgets);
    await tester.scrollUntilVisible(
      find.widgetWithText(TextButton, 'Discard draft').first,
      500,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.tap(find.widgetWithText(TextButton, 'Discard draft').first);
    await tester.pumpAndSettle();
    expect(find.text('Discard this shared draft?'), findsOneWidget);
    await tester.tap(
      find.descendant(
        of: find.byType(AlertDialog),
        matching: find.widgetWithText(FilledButton, 'Discard draft'),
      ),
    );
    await tester.pumpAndSettle();
    expect(
      (await controller.repository.intakeDrafts()).any(
        (draft) => draft.id == 'share-restore',
      ),
      isFalse,
    );
  });

  testWidgets('Unavailable native startup never substitutes preview data', (
    tester,
  ) async {
    final controller = KeeperController.test(
      PreviewKeeperRepository(),
      open: false,
    );
    addTearDown(controller.dispose);
    controller.startupError = 'libkeeper_client is unavailable';
    await tester.pumpWidget(
      ChangeNotifierProvider.value(
        value: controller,
        child: const MaterialApp(home: KeeperRoot()),
      ),
    );
    await tester.pump();
    expect(find.text('Keeper needs its native client'), findsOneWidget);
    expect(
      find.textContaining('does not replace an unavailable Rust repository'),
      findsOneWidget,
    );
    expect(find.text('Preview UI with volatile sample data'), findsOneWidget);
    expect(find.text('Product research'), findsNothing);
  });
}
