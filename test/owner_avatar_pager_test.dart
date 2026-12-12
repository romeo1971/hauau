import 'dart:async';
import 'dart:convert';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sunriza26/services/owner_avatar_pager.dart';
import 'package:sunriza26/services/owner_list_projection.dart';

final _indexed = Expando<bool>();
OwnerListDocument row(
  int id, {
  bool ready = true,
  bool indexed = false,
  String? name,
  String city = '',
  String country = 'DE',
}) {
  final doc = OwnerListDocument.fromMap({
    'id': 'a$id',
    'userId': 'owner',
    'firstName': name ?? 'Name$id',
    'createdAt': id,
    'city': city,
    'country': country,
    'imageUrls': ready ? ['a.jpg'] : <String>[],
  });
  _indexed[doc] = indexed;
  return doc;
}

class Fixture {
  Fixture(
    this.all, {
    Stream<OwnerListRevision> Function()? revisions,
    Future<int> Function()? sourceCount,
    Stream<List<OwnerListDocument>?> Function()? head,
  }) {
    pager = OwnerAvatarPager(
      head: head ?? () => Stream.value(all.take(5).toList()),
      revisions: revisions,
      current: () => signedIn,
      guide: (id) async => id == null
          ? all
                .where((r) => _indexed[r] == true && r.avatar.needsMediaSetup)
                .firstOrNull
          : all.where((r) => r.avatar.id == id).firstOrNull,
      count: (indexed) async {
        counts++;
        if (!indexed && sourceCount != null) return sourceCount();
        return indexed
            ? all.where((r) => _indexed[r] == true).length
            : all.length;
      },
      live: (ids) {
        watches.add(ids);
        return Stream.value(
          all.where((r) => ids.contains(r.avatar.id)).toList(),
        );
      },
      read:
          ({
            required indexed,
            required unfinished,
            required search,
            required after,
            required limit,
          }) async {
            reads.add((indexed: indexed, limit: limit, after: after?.id));
            Iterable<OwnerListDocument> source = all;
            if (after != null) {
              source = source.where(
                (r) => (r.created as int) < (after.created as int),
              );
            }
            if (indexed) {
              final gram = String.fromCharCodes(search.runes.take(3));
              source = source.where(
                (r) =>
                    _indexed[r] == true &&
                    r.avatar.needsMediaSetup == unfinished &&
                    [
                      r.avatar.firstName,
                      '',
                      '',
                      r.avatar.city ?? '',
                      '',
                      r.avatar.country,
                    ].join(' ').toLowerCase().contains(gram),
              );
            }
            return source.take(limit).toList();
          },
    );
  }
  List<OwnerListDocument> all;
  late final OwnerAvatarPager pager;
  bool signedIn = true;
  int counts = 0;
  final reads = <({bool indexed, int limit, String? after})>[];
  final watches = <List<String>>[];
  Future<OwnerAvatarPage> page(
    int index, {
    String search = '',
    String? guide,
  }) => pager
      .watch(page: index, search: search, guideId: guide)
      .where((p) => p != null && (search.isNotEmpty || p.pages != null))
      .cast<OwnerAvatarPage>()
      .first;
}

void main() {
  test('a failed source aggregate can be retried on reopening', () async {
    var attempts = 0;
    final f = Fixture(
      [for (int i = 14; i > 0; i--) row(i)],
      sourceCount: () async {
        if (++attempts == 1) throw StateError('unavailable');
        return 14;
      },
    );
    await expectLater(f.page(0), throwsStateError);
    expect((await f.page(0)).pages, 4);
    expect(attempts, 2);
    expect(f.reads, isEmpty);
    f.pager.dispose();
  });
  test(
    'the visible head precedes the aggregate and a rename keeps the known total',
    () async {
      final firstTotal = Completer<int>();
      final head = StreamController<List<OwnerListDocument>?>();
      final revision = StreamController<OwnerListRevision>();
      final source = [for (int i = 14; i > 0; i--) row(i)];
      final f = Fixture(
        source,
        revisions: () => revision.stream,
        head: () => head.stream,
        sourceCount: () => firstTotal.future,
      );
      final seen = <OwnerAvatarPage?>[];
      final subscription = f.pager.watch(page: 0).listen(seen.add);
      head.add(source.take(5).toList());
      await Future<void>.delayed(Duration.zero);
      expect(seen.single?.rows.map((r) => r.id), ['a14', 'a13', 'a12', 'a11']);
      expect(seen.single?.hasNext, true);
      expect(seen.single?.pages, isNull);
      revision.add((content: 1, size: 1));
      firstTotal.complete(source.length);
      await Future<void>.delayed(Duration.zero);
      expect(seen.last?.pages, 4);
      source[0] = row(14, name: 'New Name');
      head.add(source.take(5).toList());
      revision.add((content: 2, size: 1));
      await Future<void>.delayed(Duration.zero);
      expect(f.counts, 1);
      expect(seen.last?.rows.first.firstName, 'New Name');
      await subscription.cancel();
      await head.close();
      await revision.close();
      f.pager.dispose();
    },
  );
  test(
    'owner revision includes an off-window newly matching row and removes deleted results',
    () async {
      final changes = StreamController<OwnerListRevision>();
      final source = [
        for (int i = 15; i > 1; i--) row(i, indexed: true),
        row(1, indexed: true, name: 'Needle'),
      ];
      final f = Fixture(source, revisions: () => changes.stream);
      final results = <OwnerAvatarPage?>[];
      final subscription = f.pager
          .watch(page: 0, search: 'needle')
          .listen(results.add);
      changes.add((content: 1, size: 1));
      await Future<void>.delayed(Duration.zero);
      expect(results.last?.rows.map((r) => r.id), ['a1']);
      source[source.length - 2] = row(2, indexed: true, name: 'Needle too');
      changes.add((content: 2, size: 1));
      await Future<void>.delayed(Duration.zero);
      expect(results.last?.rows.map((r) => r.id), ['a2', 'a1']);
      source.removeLast();
      changes.add((content: 3, size: 2));
      await Future<void>.delayed(Duration.zero);
      expect(results.last?.rows.map((r) => r.id), ['a2']);
      expect(f.watches.every((ids) => ids.length <= 4), true);
      await subscription.cancel();
      await changes.close();
      f.pager.dispose();
    },
  );
  test(
    'create honors the active guide and the newest incomplete source row in a partially indexed owner',
    () async {
      final f = Fixture([
        for (int i = 48; i > 0; i--)
          row(i, indexed: i != 24, ready: i != 24 && i != 4),
      ]);
      expect((await f.pager.findPendingGuide('a42'))?.id, 'a42');
      expect(f.reads, isEmpty);
      expect((await f.pager.findPendingGuide(null))?.id, 'a24');
      expect(f.reads.length, 2);
      expect(f.reads.every((r) => !r.indexed && r.limit <= 16), true);
      final missed = Fixture([
        for (int i = 32; i > 0; i--) row(i, ready: i != 1),
      ]);
      expect((await missed.pager.findPendingGuide('deleted'))?.id, 'a1');
      expect(missed.reads.length, 2);
      final finished = Fixture([row(4), row(3), row(2), row(1)]);
      expect(await finished.pager.findPendingGuide(null), isNull);
      expect(finished.reads.single.limit, 16);
    },
  );
  test(
    'legacy queries select only classification fields and preserve exact Firestore cursor precision',
    () {
      const root = 'projects/demo/databases/(default)/documents';
      const date = '2026-03-05T05:33:08.123456789Z';
      final response = jsonEncode([
        {
          'document': {
            'name': '$root/avatars/a1',
            'fields': {
              'createdAt': {'timestampValue': date},
            },
          },
        },
      ]);
      final created =
          OwnerListProjection.decode(response, root, 'u', 1).single['createdAt']
              as Timestamp;
      expect(created.nanoseconds, 123456789);
      for (final search in [false, true]) {
        final query = OwnerListProjection.request(
          'demo',
          '(default)',
          'u',
          search: search,
          limit: 16,
          created: created,
          id: 'a1',
        )['structuredQuery'];
        expect(
          query['select']['fields'].map((dynamic item) => item['fieldPath']),
          [
            'createdAt',
            'avatarImageUrl',
            'imageUrls',
            if (search) ...OwnerListProjection.names,
          ],
        );
        expect(query['where']['fieldFilter']['value']['stringValue'], 'u');
        expect(query['startAt']['values'], [
          {'timestampValue': date},
          {'referenceValue': '$root/avatars/a1'},
        ]);
      }
      expect(
        () => OwnerListProjection.decode(response, '$root/other', 'u', 1),
        throwsFormatException,
      );
    },
  );
  test(
    'three legacy rows need only their live window, with the named guide last',
    () async {
      final f = Fixture([row(3, ready: false), row(2), row(1)]);
      final page = await f.page(8, guide: 'a3');
      expect(page.page, 0);
      expect(page.pages, 1);
      expect(page.pending?.id, 'a3');
      expect(page.rows.map((r) => r.id), ['a2', 'a1', 'a3']);
      expect(f.reads, isEmpty);
      expect(f.counts, 0);
    },
  );
  test(
    'ordinary entry transfers five instead of the owner inventory and uses a stable next cursor',
    () async {
      final f = Fixture([for (int i = 10000; i > 0; i--) row(i)]);
      final first = await f.page(0);
      expect(first.rows.map((r) => r.id), [
        'a10000',
        'a9999',
        'a9998',
        'a9997',
      ]);
      expect(first.pages, 2500);
      expect(f.reads, isEmpty);
      final second = await f.page(1);
      expect(second.rows.first.id, 'a9996');
      expect(second.rows.last.id, 'a9993');
      expect(f.reads.single.after, 'a9997');
      expect(f.reads.single.limit, lessThanOrEqualTo(16));
      expect((await f.page(0)).rows.first.id, 'a10000');
    },
  );
  test(
    'all pages preserve ready order, followed by unfinished and the first implicit legacy guide',
    () async {
      final f = Fixture([
        for (int i = 49; i > 0; i--) row(i, ready: i >= 38 || i % 4 == 0),
      ]);
      final expected = [
        ...f.all.where((r) => !r.avatar.needsMediaSetup),
        ...f.all.where((r) => r.avatar.needsMediaSetup).skip(1),
        f.all.firstWhere((r) => r.avatar.needsMediaSetup),
      ].map((r) => r.avatar.id).toList();
      final actual = <String>[];
      for (int p = 0; p < 13; p++) {
        actual.addAll((await f.page(p)).rows.map((r) => r.id));
      }
      expect(actual, expected);
      expect((await f.page(7)).rows.map((r) => r.id), expected.sublist(28, 32));
      expect(f.watches.every((ids) => ids.length <= 4), isTrue);
    },
  );
  test(
    'mixed coverage includes an old substring match, rank and location across fields',
    () async {
      final f = Fixture([
        for (int i = 66; i > 1; i--) row(i, indexed: true),
        row(1, name: 'Needle', city: 'Hamburg'),
      ]);
      final result = await f.page(0, search: 'BURG  de');
      expect(result.rows.single.id, 'a1');
      expect(result.pages, 1);
      expect(f.reads.isNotEmpty, isTrue);
      expect(f.reads.every((t) => !t.indexed && t.limit <= 16), isTrue);
      expect((await f.page(0, search: 'does not exist')).pages, 0);
    },
  );
  test(
    'complete projection narrows arbitrary substring candidates and rejects false positives',
    () async {
      final f = Fixture([
        for (int i = 1000; i > 3; i--) row(i, indexed: true),
        row(3, indexed: true, name: 'Evergreen Bay'),
        row(2, indexed: true, name: 'GREASE'),
        row(1, indexed: true, name: 'GREENLAND', ready: false),
      ]);
      final result = await f.page(0, search: 'gReEn');
      expect(result.rows.map((r) => r.id), ['a3', 'a1']);
      expect(f.reads.length, 2);
      expect(f.reads.every((r) => r.indexed), isTrue);
      expect(result.pending?.id, 'a1');
    },
  );
  test(
    'cancelling an obsolete miss does not scan subsequent pages or report private rows',
    () async {
      final head = StreamController<List<OwnerListDocument>?>();
      final waiting = Completer<List<OwnerListDocument>>();
      int reads = 0;
      bool signedIn = true;
      final pager = OwnerAvatarPager(
        head: () => head.stream,
        current: () => signedIn,
        guide: (_) async => null,
        count: (_) async => 10000,
        live: (_) => const Stream.empty(),
        read:
            ({
              required indexed,
              required unfinished,
              required search,
              required after,
              required limit,
            }) {
              reads++;
              return waiting.future;
            },
      );
      final seen = <OwnerAvatarPage?>[];
      final sub = pager.watch(page: 0, search: 'missing').listen(seen.add);
      head.add([for (int i = 100; i > 95; i--) row(i)]);
      await Future<void>.delayed(Duration.zero);
      signedIn = false;
      await sub.cancel();
      waiting.complete([for (int i = 95; i > 78; i--) row(i)]);
      await Future<void>.delayed(Duration.zero);
      expect(reads, 1);
      expect(seen, isEmpty);
      await head.close();
      pager.dispose();
    },
  );
  test(
    'search and clear reuse one live complete head before a frame can paint',
    () async {
      int opens = 0;
      final head = StreamController<List<OwnerListDocument>?>.broadcast(
        sync: true,
      );
      final rows = [
        row(3, name: 'Struppi'),
        row(2, name: 'Omi', city: 'Latex'),
        row(1, name: 'Lümmelmann'),
      ];
      final f = Fixture(
        rows,
        head: () {
          opens++;
          return head.stream;
        },
      );
      final seen = <OwnerAvatarPage?>[];
      final sub = f.pager.watch(page: 0).listen(seen.add);
      head.add(rows);
      await Future<void>.delayed(Duration.zero);
      List<String>? visible() =>
          seen.last?.rows.map((r) => r.firstName).toList();
      expect(visible(), ['Struppi', 'Omi', 'Lümmelmann']);
      expect(f.pager.refilterCompleteHead(' LATEX '), isTrue);
      expect(visible(), ['Omi']); // same event turn
      expect(f.pager.refilterCompleteHead(''), isTrue);
      expect(visible(), ['Struppi', 'Omi', 'Lümmelmann']);
      expect(f.pager.refilterCompleteHead('Latex'), isTrue);
      final renamed = [rows[0], row(2, name: 'Omi', city: 'Berlin'), rows[2]];
      head.add(renamed);
      await Future<void>.delayed(Duration.zero);
      expect(visible(), isEmpty);
      head.add(rows);
      await Future<void>.delayed(Duration.zero);
      expect(visible(), ['Omi']);
      expect(opens, 1);
      expect(f.counts, 0);
      expect(f.reads, isEmpty);
      expect(f.watches, isEmpty);
      head.add(null);
      expect(f.pager.refilterCompleteHead(''), isFalse);
      await Future<void>.delayed(Duration.zero);
      expect(seen.last, isNull);
      head.add(rows);
      await Future<void>.delayed(Duration.zero);
      f.signedIn = false;
      expect(f.pager.refilterCompleteHead(''), isFalse);
      await sub.cancel();
      await head.close();
      f.pager.dispose();
    },
  );

  test(
    'a previously small head switches its current search to server paging as the collection grows',
    () async {
      final head = StreamController<List<OwnerListDocument>?>.broadcast(
        sync: true,
      );
      final rows = [row(3, name: 'Omi', city: 'Latex'), row(2), row(1)];
      final f = Fixture(rows, head: () => head.stream);
      final seen = <OwnerAvatarPage?>[];
      final sub = f.pager.watch(page: 0).listen(seen.add);
      head.add(rows);
      await Future<void>.delayed(Duration.zero);
      expect(f.pager.refilterCompleteHead('Latex'), true);
      expect(seen.last?.rows.single.id, 'a3');
      f.all = [row(6), row(5), row(4), rows[0], rows[1], row(1, city: 'Latex')];
      head.add(f.all.take(5).toList());
      expect(f.pager.refilterCompleteHead('other'), false);
      await Future<void>.delayed(Duration.zero);
      expect(seen.last?.rows.map((r) => r.id), ['a3', 'a1']);
      expect(f.reads, isNotEmpty);
      await sub.cancel();
      await head.close();
      f.pager.dispose();
    },
  );
}
