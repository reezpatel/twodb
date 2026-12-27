import 'package:flutter_test/flutter_test.dart';
import 'package:keeper/data/native_keeper_repository.dart';
import 'package:keeper/data/preview_keeper_repository.dart';
import 'package:keeper/models.dart';
import 'package:keeper/native_bridge.dart';

void main() {
  group('URL and intake validation', () {
    test('normalizes only http/https and preserves the saved URL identity', () {
      expect(
        normalizeHttpUrl('example.com/a?x=1#part'),
        'https://example.com/a?x=1#part',
      );
      expect(
        normalizeHttpUrl(' HTTP://Example.com:80/path '),
        'http://example.com/path',
      );
      expect(
        () => normalizeHttpUrl('javascript:alert(1)'),
        throwsA(isA<NativeFailure>()),
      );
      expect(
        () => normalizeHttpUrl('https://user:secret@example.com'),
        throwsA(isA<NativeFailure>()),
      );
      expect(
        () => normalizeHttpUrl('data:text/html,hello'),
        throwsA(isA<NativeFailure>()),
      );
    });

    test('shared text extracts a URL but deep link never creates content', () {
      final shared = draftFromIntake(
        const NativeIntake.share(
          'Read this https://example.com/story tomorrow',
        ),
      );
      expect(shared.url, 'https://example.com/story');
      expect(shared.note, contains('Read this'));
      final deep = draftFromIntake(
        NativeIntake.deepLink(
          Uri.parse(
            'keeper://add?url=https%3A%2F%2Fexample.com%2Fa&title=Saved%20title&destination=pin&board=research',
          ),
        ),
      );
      expect(deep.title, 'Saved title');
      expect(deep.destination, QuickDestination.pin);
      expect(deep.boardId, 'research');
      expect(draftFromIntake(const NativeIntake.quickAdd()).url, isEmpty);
      expect(
        draftFromIntake(
          NativeIntake.deepLink(Uri.parse('https://example.com')),
        ).url,
        isEmpty,
      );
    });
  });

  group('Preview repository uses repository semantics, not offline claims', () {
    test(
      'creates distinct bookmarks for the same URL and marks metadata independently',
      () async {
        final repository = PreviewKeeperRepository(seeded: false);
        await repository.createBookmark(
          const QuickAddDraft(url: 'https://example.com', title: 'One'),
        );
        await repository.createBookmark(
          const QuickAddDraft(url: 'https://example.com', title: 'Two'),
        );
        final snapshot = await repository.snapshot();
        expect(snapshot.bookmarks, hasLength(2));
        expect(snapshot.bookmarks.map((row) => row.id).toSet(), hasLength(2));
        expect(
          snapshot.bookmarks.every(
            (row) => row.delivery == DeliveryState.localPending,
          ),
          isTrue,
        );
        expect(
          snapshot.bookmarks.every(
            (row) => row.metadata == MetadataState.pending,
          ),
          isTrue,
        );
        expect(snapshot.summary.isPreview, isTrue);
        await repository.close();
      },
    );

    test('pin edits retain createdAt and have no manual position', () async {
      final repository = PreviewKeeperRepository();
      final before = (await repository.snapshot()).pins.firstWhere(
        (row) => row.id == 'pin-1',
      );
      expect(before.createdAt, isNotNull);
      await repository.savePin('pin-1', title: 'Changed without reordering');
      final after = (await repository.snapshot()).pins.firstWhere(
        (row) => row.id == 'pin-1',
      );
      expect(after.createdAt, before.createdAt);
      await repository.close();
    });

    test('pin edit can atomically clear URL into a note pin', () async {
      final repository = PreviewKeeperRepository();
      await repository.savePin(
        'pin-1',
        title: 'Changed',
        url: '',
        changeUrl: true,
        note: 'Only a note',
      );
      final pin = (await repository.snapshot()).pins.firstWhere(
        (row) => row.id == 'pin-1',
      );
      expect(pin.title, 'Changed');
      expect(pin.url, isNull);
      expect(pin.isNote, isTrue);
      await repository.close();
    });

    test('deleted bookmark recovers to Unsorted without URL merging', () async {
      final repository = PreviewKeeperRepository();
      await repository.deleteBookmark('book-1');
      expect(
        (await repository.snapshot()).bookmarks
            .firstWhere((row) => row.id == 'book-1')
            .deletedAt,
        isNotNull,
      );
      await repository.restoreDeleted(
        DeletedKind.bookmark,
        'book-1',
        destinationId: '__unsorted__',
      );
      final bookmark = (await repository.snapshot()).bookmarks.firstWhere(
        (row) => row.id == 'book-1',
      );
      expect(bookmark.deletedAt, isNull);
      expect(bookmark.folderId, isNull);
      expect(bookmark.delivery, DeliveryState.localPending);
      await repository.close();
    });

    test('search is bounded and scoped to visible bookmarks/pins', () async {
      final repository = PreviewKeeperRepository();
      final all = await repository.search('offline', const SearchFilter());
      expect(all, hasLength(3));
      final bookmarks = await repository.search(
        'offline',
        const SearchFilter(scope: SearchScope.bookmarks),
      );
      expect(bookmarks, isNotEmpty);
      expect(
        bookmarks.every((row) => row.kind == SearchScope.bookmarks),
        isTrue,
      );
      final board = await repository.search(
        '',
        const SearchFilter(scope: SearchScope.boards, boardId: 'research'),
      );
      expect(board.every((row) => row.containerId == 'research'), isTrue);
      await repository.close();
    });

    test('retry keeps stable pending id and increments attempts', () async {
      final repository = PreviewKeeperRepository();
      await repository.retryPending('pending-pin');
      final pending = (await repository.snapshot()).pending.firstWhere(
        (row) => row.id == 'pending-pin',
      );
      expect(pending.attempts, 1);
      expect(pending.error, contains('Preview only'));
      await repository.close();
    });
  });
}
