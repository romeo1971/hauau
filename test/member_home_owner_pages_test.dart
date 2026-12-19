import 'dart:async';
import 'package:flutter_test/flutter_test.dart';
import 'package:sunriza26/models/avatar_data.dart';
import 'package:sunriza26/services/member_home_owner_pages.dart';
import 'package:sunriza26/services/private_favorite_access.dart';

void main() {
  test(
    'warming another gallery key leaves one check for the selected file',
    () {
      final check = PrivateGalleryFileCheck('video', 'g1');
      expect(check.take('photo', 'g1'), isFalse);
      expect(check.take('video', 'g1'), isTrue);
      expect(check.take('video', 'g1'), isFalse);
      final replaced = PrivateGalleryFileCheck('video', 'g1');
      expect(replaced.take('video', 'g2'), isFalse);
      expect(replaced.take('video', 'g1'), isFalse);
    },
  );

  test(
    'a different gallery key cannot extend the two-second file check',
    () async {
      final check = PrivateGalleryFileCheck('video', 'g1');
      await Future<void>.delayed(const Duration(seconds: 2));
      expect(check.take('photo', 'g2'), isFalse);
      expect(check.take('video', 'g1'), isFalse);
    },
  );

  test(
    'Home uses the media window for private gallery details and reuses them on reverse swipes',
    () async {
      AvatarData public(String id) =>
          AvatarData.fromMap({'id': id, 'isPublic': true});
      final directory = [public('a'), public('d'), public('f')];
      final owned = ['b', 'c', 'z'];
      final favorites = ['c', 'favorite-outside-window'];
      final window = PrivateHomeNeighbor();
      final next = memberHomeNeighborIds(directory, owned, favorites, 'a');
      // The visible card a occupies the first of five media slots.
      expect(next, ['b', 'c', 'd', 'f']);
      expect(
        memberHomeNeighborIds(
          directory,
          owned,
          favorites,
          'd',
          preferPrevious: true,
        ),
        ['f', 'c', 'z', 'favorite-outside-window'],
      );
      window.select(next, visible: 'a');
      final calls = <String, bool>{};
      final token = Object();
      for (final id in [...owned, 'favorite-outside-window']) {
        await PrivateHomeNeighbor.check([window], id, token, () => true, (
          statusOnly,
        ) async {
          calls[id] = statusOnly;
          return {
            'state': 'granted',
            if (!statusOnly) 'media': ['hero'],
          };
        });
      }
      expect(calls, {
        'b': false,
        'c': false,
        'z': true,
        'favorite-outside-window': true,
      });
      expect(window.gallery('b', Object()), isNull);
      final small = [public('a')], two = ['b', 'c'];
      for (final selected in ['b', 'c', 'b', 'a']) {
        final neighbors = memberHomeNeighborIds(small, two, [], selected);
        if (selected == 'c') expect(neighbors, ['b', 'a']);
        window.select(neighbors, visible: selected);
        expect(window.gallery('b', token)?['media'], ['hero']);
        expect(window.gallery('c', token)?['media'], ['hero']);
        expect(window.gallery('z', token), isNull);
      }
      window.select(
        memberHomeNeighborIds(directory, owned, favorites, 'unlisted'),
      );
      expect(window.gallery('b', token), isNull);
    },
  );

  test(
    'a late private gallery response cannot cross a grant, view, or listener change',
    () async {
      for (final change in ['grant', 'view', 'unsubscribe', 'blocked']) {
        final window = PrivateHomeNeighbor()..select(['next']);
        final active = [window];
        final response = Completer<Map<String, dynamic>>();
        final grant = Object();
        var current = true;
        final check = PrivateHomeNeighbor.check(
          active,
          'next',
          grant,
          () => current,
          (statusOnly) {
            expect(statusOnly, isFalse);
            return response.future;
          },
        );
        if (change == 'grant') current = false;
        if (change == 'view') window.select([]);
        if (change == 'unsubscribe') active.clear();
        response.complete({
          'state': change == 'blocked' ? 'blocked' : 'granted',
          'media': [],
        });
        await check;
        expect(window.gallery('next', grant), isNull, reason: change);
      }
    },
  );

  test(
    'owner windows seek past 10,000 rows, stay bounded in both directions and follow creations',
    () async {
      final ids = [
        for (var i = 0; i < 10000; i++) 'a${i.toString().padLeft(5, '0')}',
        'z',
      ];
      final windows = <(String?, bool), StreamController<HomeOwnerPage?>>{};
      final reads = <(String?, bool)>[];
      var peak = 0, active = 0;
      final pages = MemberHomeOwnerPages((anchor, before) {
        final key = (anchor, before);
        reads.add(key);
        final center = anchor == null
            ? 0
            : ids.indexWhere((id) => id.compareTo(anchor) >= 0);
        final at = center < 0 ? ids.length : center;
        final rows = before
            ? ids.sublist((at - 5).clamp(0, at), at)
            : ids.skip(at).take(5).toList();
        final stream = StreamController<HomeOwnerPage?>.broadcast(
          sync: true,
          onListen: () {
            active++;
            if (peak < active) peak = active;
          },
          onCancel: () {
            active--;
          },
        );
        windows[key] = stream;
        scheduleMicrotask(
          () => stream.add((
            privatePortraits: {for (final row in rows) row: null},
            next: rows.length < 5
                ? null
                : before
                ? rows.first
                : rows.last,
          )),
        );
        return stream.stream;
      })..start();
      Future<void> settled() => Future<void>.delayed(Duration.zero);
      await settled();
      expect(pages.privateIds, ids.take(5));
      // The last public card is beyond 10,000 private documents. Its successor
      // is found with a forward cursor, its predecessors with a backward cursor.
      pages.prepare('m', publicEnd: null, lookahead: 5);
      await settled();
      expect(reads, [(null, false), ('m', true), ('m', false)]);
      expect(pages.privateIds, contains('z'));
      expect(pages.privateIds, contains('a09999'));
      for (final i in [
        8000,
        5000,
        100,
        10,
        5,
        0,
        4,
        8,
        12,
        16,
        20,
        24,
        28,
        32,
        28,
        24,
      ]) {
        final id = ids[i];
        pages.prepare(id, publicEnd: null, lookahead: 5);
        await settled();
        expect(pages.privateIds, contains(id));
        expect(pages.privateIds, contains(ids[i + 1]));
      }
      expect(peak, lessThanOrEqualTo(5));
      expect(active, lessThanOrEqualTo(3));
      final first = windows[(null, false)]!;
      first.add((
        privatePortraits: {
          for (final id in ['a-new', ...ids.take(4)]) id: null,
        },
        next: ids[3],
      ));
      expect(pages.privateIds, contains('a-new'));
      pages.dispose();
      expect(active, 0);
      for (final range in windows.values) {
        await range.close();
      }
    },
  );

  test(
    'a distant private selection waits for an exact live ownership confirmation and disappears on withdrawal',
    () async {
      final source = StreamController<HomeOwnerPage?>.broadcast(sync: true);
      final updates = <HomeOwnerPage?>[];
      final pages =
          MemberHomeOwnerPages(
              (_, _) =>
                  Stream.value((privatePortraits: {'a': null}, next: null)),
            )
            ..watchSelection(source.stream, onUpdate: updates.add)
            ..start();
      await Future<void>.delayed(Duration.zero);
      source.add(null);
      expect(pages.waiting, isTrue);
      expect(pages.privateIds, ['a']);
      expect(updates.last, isNull);
      source.add((privatePortraits: {'z': 'portrait-z'}, next: null));
      expect(pages.portrait('z'), 'portrait-z');
      source.add((privatePortraits: {'z': 'new-portrait'}, next: null));
      expect(pages.portrait('z'), 'new-portrait');
      expect(pages.waiting, isFalse);
      expect(pages.privateIds, ['a', 'z']);
      source.add((privatePortraits: {}, next: null));
      expect(pages.portrait('z'), isNull);
      expect(pages.privateIds, ['a']);
      expect(updates.map((page) => page?.privatePortraits['z']), [
        null,
        'portrait-z',
        'new-portrait',
        null,
      ]);
      pages.dispose();
      await source.close();
    },
  );

  test(
    'a large directory keeps both orders, shows private owners without a favorite, and omits unconfirmed entries',
    () {
      AvatarData card(String id, {bool public = false}) =>
          AvatarData.fromMap({'id': id, 'isPublic': public});
      final directory = [
        for (var i = 0; i < 10000; i++)
          card('p${i.toString().padLeft(5, '0')}', public: true),
      ];
      final before = card('o'),
          middle = card('p00001a'),
          last = card('q'),
          joined = card('f'),
          stranger = card('x');
      final confirmed = {
        for (final row in [before, middle, last, joined, stranger]) row.id: row,
      };
      final result = memberHomeCards(
        directory,
        [before.id, middle.id, last.id, 'unknown'],
        [joined.id, middle.id],
        confirmed,
      );
      expect(result.take(5), [
        before,
        directory[0],
        directory[1],
        middle,
        directory[2],
      ]);
      expect(result.skip(result.length - 3), [directory.last, last, joined]);
      expect(result.length, 10004);
      expect(result, isNot(contains(stranger)));
      expect(memberHomeCards([], [middle.id], [], confirmed), [middle]);
      expect(memberHomeCards(directory, [], [], {}), same(directory));
    },
  );
}
