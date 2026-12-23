import 'dart:async';
import 'dart:convert';
import 'dart:math';
import 'package:flutter_test/flutter_test.dart';
import 'package:sunriza26/models/avatar_data.dart';
import 'package:sunriza26/services/member_home_owner_pages.dart';
import 'package:sunriza26/services/private_favorite_access.dart';

void main() {
  test(
    'reload pins the entry, Home tab shuffles all cards, and preloading follows the deck',
    () async {
      final stream = StreamController<HomeOwnerPage?>(sync: true);
      final pages = MemberHomeOwnerPages((_, _) => stream.stream)..start();
      addTearDown(stream.close);
      addTearDown(pages.dispose);
      stream.add((privatePortraits: {'b': null}, next: null));
      AvatarData card(String id) =>
          AvatarData.fromMap({'id': id, 'isPublic': id != 'b'});
      final directory = [card('a'), card('c')];
      final deck = memberHomeCards(directory, ['b'], [], {'b': card('b')});
      final random = Random(87);
      final starts = <String>{}, seconds = <String>{};
      for (var i = 0; i < 80; i++) {
        final order = MemberHomeOrder(random: random);
        final rows = order.arrange(deck, (row) => row.id);
        starts.add(rows.first.id);
        expect(order.arrange(deck.reversed, (row) => row.id), rows);
        final reload = homeEntryFirst(rows, 'a', (row) => row.id);
        expect(reload.first.id, 'a');
        seconds.add(reload[1].id);
        final neighbors = memberHomeNeighborIds(
          directory,
          ['b'],
          [],
          'a',
          entry: 'a',
          order: order,
        );
        expect(neighbors, reload.skip(1).map((row) => row.id));
        expect(
          pages.firstStepPending(
            entry: 'a',
            directory: directory,
            favorites: [],
            watching: (id) => id == 'b',
            access: {},
            order: order,
          ),
          reload[1].id == 'b',
        );
        final before = homeEntryFirst(
          order.arrange(directory, (row) => row.id),
          'a',
          (row) => row.id,
        );
        order.reached(before, 1);
        final later = order.arrange([...deck, card('d')], (row) => row.id);
        expect(later.take(2).map((row) => row.id), ['a', 'c']);
        expect(later.skip(2).map((row) => row.id).toSet(), {'b', 'd'});
        expect(order.arrange(directory, (row) => row.id).map((row) => row.id), [
          'a',
          'c',
        ]);
      }
      expect(starts, {'a', 'b', 'c'});
      expect(seconds, {'b', 'c'});
    },
  );

  test('a gallery hint can start checks only for the current member login', () {
    const owner = (project: 'p', uid: 'u', login: 7);
    String hint(String project, String user, int login, String id) =>
        jsonEncode({
          'scope': jsonEncode([project, user, login, id, 'rev']),
          'generation': 'g',
          'key': 'k',
        });
    expect(privateHomeNeighborHint(hint('p', 'u', 7, 'b'), owner), 'b');
    for (final raw in [
      null,
      '{',
      '{}',
      hint('q', 'u', 7, 'b'),
      hint('p', 'v', 7, 'b'),
      hint('p', 'u', 8, 'b'),
      hint('p', 'u', 7, 'bad/id'),
    ]) {
      expect(privateHomeNeighborHint(raw, owner), isNull);
    }
  });

  test(
    'the first Home swipe waits for B between A and C only until decided',
    () async {
      final source = StreamController<HomeOwnerPage?>(sync: true);
      final pages = MemberHomeOwnerPages((_, _) => source.stream)..start();
      addTearDown(source.close);
      addTearDown(pages.dispose);
      AvatarData public(String id) =>
          AvatarData.fromMap({'id': id, 'isPublic': true});
      final directory = [public('a'), public('c')];
      final access = <String, String?>{};
      bool pending({String entry = 'a'}) => pages.firstStepPending(
        entry: entry,
        directory: directory,
        favorites: const ['z'],
        watching: (id) => pages.privateIds.contains(id) || id == 'z',
        access: access,
      );
      List<String> deck() => memberHomeCards(
        directory,
        pages.privateIds,
        const ['z'],
        {
          for (final id in pages.privateIds)
            if (access[id] == 'granted')
              id: AvatarData.fromMap({'id': id, 'isPublic': false}),
        },
      ).map((row) => row.id).toList();

      expect(deck(), ['a', 'c']);
      expect(pending(), isTrue);
      source.add(null);
      expect(pending(), isTrue);
      source.add((privatePortraits: {'b': null, 'd': null}, next: null));
      expect(deck(), ['a', 'c']);
      expect(pending(), isTrue);
      expect(pending(entry: 'c'), isFalse);
      access['b'] = 'granted';
      expect(pending(), isFalse);
      expect(deck(), ['a', 'b', 'c']);
      for (final state in ['denied', 'error']) {
        access['b'] = state;
        expect(pending(), isFalse);
        expect(deck(), ['a', 'c']);
      }
      source.add((privatePortraits: {}, next: null));
      expect(pending(), isFalse);
    },
  );

  test('a failed owner query releases the public neighbor', () async {
    final source = StreamController<HomeOwnerPage?>(sync: true);
    final pages = MemberHomeOwnerPages((_, _) => source.stream)..start();
    addTearDown(source.close);
    addTearDown(pages.dispose);
    source.addError(StateError('owner query failed'));
    expect(
      pages.firstStepPending(
        entry: 'a',
        directory: [
          for (final id in ['a', 'c'])
            AvatarData.fromMap({'id': id, 'isPublic': true}),
        ],
        favorites: const [],
        watching: (_) => false,
        access: const {},
      ),
      isFalse,
    );
  });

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
        ['f', 'c', 'z'],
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
