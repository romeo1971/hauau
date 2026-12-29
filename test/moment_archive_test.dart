// Local test doubles implement the Firestore plugin's sealed snapshot interfaces.
// ignore_for_file: subtype_of_sealed_class

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'package:sunriza26/screens/moments_screen.dart';
import 'package:sunriza26/services/localization_service.dart';
import 'package:sunriza26/services/moments_service.dart';

typedef Row = Map<String, dynamic>;

class _Store extends Fake implements FirebaseFirestore {
  final data = <String, List<_Doc>>{};
  final reads = <int>[];
  @override
  CollectionReference<Row> collection(String path) => _Query(this, path);
}

class _User extends Fake implements DocumentReference<Row> {
  final _Store store;
  @override
  final String path;
  @override
  final String id;
  _User(this.store, this.path, this.id);
  @override
  Future<DocumentSnapshot<Row>> get([GetOptions? options]) async {
    store.reads.add(1);
    return store.data[path]!.singleWhere((doc) => doc.id == id);
  }

  @override
  CollectionReference<Row> collection(String path) => _Query(store, path);
}

class _Doc extends Fake implements QueryDocumentSnapshot<Row> {
  @override
  final String id;
  final Row values;
  _Doc(this.id, this.values);
  @override
  Row data() => Map.of(values);
}

class _Page extends Fake implements QuerySnapshot<Row> {
  @override
  final List<_Doc> docs;
  _Page(this.docs);
}

class _Query extends Fake implements CollectionReference<Row> {
  final _Store store;
  @override
  final String path;
  final bool? timestamps;
  final String? field;
  final DocumentSnapshot? cursor;
  final int? size;
  _Query(
    this.store,
    this.path, {
    this.timestamps,
    this.field,
    this.cursor,
    this.size,
  });
  @override
  DocumentReference<Row> doc([String? id]) => _User(store, path, id!);
  @override
  dynamic noSuchMethod(Invocation invocation) {
    final args = invocation.positionalArguments;
    switch (invocation.memberName) {
      case #where:
        final value =
            invocation.namedArguments[#isGreaterThanOrEqualTo] ??
            invocation.namedArguments[#isLessThanOrEqualTo];
        return _Query(
          store,
          path,
          timestamps: value is Timestamp,
          field: args.first as String,
        );
      case #orderBy:
        return this;
      case #startAfterDocument:
        return _Query(
          store,
          path,
          timestamps: timestamps,
          field: field,
          cursor: args.single as DocumentSnapshot,
        );
      case #limit:
        return _Query(
          store,
          path,
          timestamps: timestamps,
          field: field,
          cursor: cursor,
          size: args.single as int,
        );
      case #get:
        final rows = store.data[path]!
            .where((r) => (r.values[field] is Timestamp) == timestamps)
            .toList();
        int time(_Doc d) {
          final v = d.values[field];
          return v is Timestamp ? v.millisecondsSinceEpoch : v as int;
        }
        rows.sort((a, b) {
          final t = time(b).compareTo(time(a));
          return t != 0 ? t : b.id.compareTo(a.id);
        });
        final start = cursor == null
            ? 0
            : rows.indexWhere((r) => r.id == cursor!.id) + 1;
        final next = rows.skip(start).take(size!).toList();
        store.reads.add(next.length);
        return Future<QuerySnapshot<Row>>.value(_Page(next));
      default:
        return super.noSuchMethod(invocation);
    }
  }
}

void main() {
  test(
    'a delivered retry and simultaneous card signals preserve older pages and the avatar filter',
    () async {
      final store = _Store();
      store.data['moments'] = [
        for (var i = 1; i <= 38; i++)
          _Doc('old$i', {'acquiredAt': i, 'avatarId': 'a', 'type': 'audio'}),
      ];
      store.data['purchased_media'] = [];
      final archive = MomentArchive(
        store,
        'buyer',
        'a',
        authorized: () => true,
      );
      await archive.advance();
      await archive.advance();
      final before = archive.rows.map((r) => r['id']).toList();
      expect(before.length, greaterThan(16));
      store.reads.clear();
      store.data['moments']!.addAll([
        _Doc('new', {'acquiredAt': 42, 'type': 'audio', 'avatarId': 'a'}),
        _Doc('other', {'acquiredAt': 43, 'type': 'audio', 'avatarId': 'b'}),
      ]);
      final pending = <Future<void>>[];
      void receive() =>
          pending.add(archive.refreshPurchases(MomentsService.addedMoment));
      MomentsService.refreshTicker.addListener(receive);
      addTearDown(() => MomentsService.refreshTicker.removeListener(receive));
      MomentsService.notifyDelivery({
        'momentCreated': false,
        'momentId': 'new',
      });
      expect(pending, hasLength(1));
      MomentsService.notifyPurchase('new');
      await Future.wait(pending);
      await archive.refreshPurchases('new');
      expect(store.reads, [1]);
      await archive.refreshPurchases('other');
      expect(archive.rows.map((r) => r['id']), ['new', ...before]);
      expect(archive.hasMore, isTrue);
      await archive.advance();
      expect(archive.rows.length, 39);
      expect(archive.rows.last['id'], 'old1');
    },
  );
  test(
    'a paid Moment updates an exhausted archive with just one read and no cursor reset',
    () async {
      final store = _Store();
      store.data['moments'] = [];
      store.data['purchased_media'] = [];
      var mine = true;
      final archive = MomentArchive(
        store,
        'buyer',
        null,
        authorized: () => mine,
      );
      await archive.advance();
      expect(archive.hasMore, isFalse);
      store.reads.clear();
      store.data['moments']!.add(
        _Doc('new', {'acquiredAt': 10, 'type': 'audio', 'avatarId': 'a'}),
      );
      await archive.refreshPurchases('new');
      expect(archive.rows.single['id'], 'new');
      expect(archive.hasMore, isFalse);
      mine = false;
      await archive.refreshPurchases('other');
      expect(store.reads, [1]);
    },
  );

  testWidgets(
    'filtered Moment list distinguishes loading, resumable search and an exhausted archive',
    (tester) async {
      final loc = LocalizationService();
      await tester.runAsync(() => loc.useLanguageCode('de'));
      var resumed = 0;
      Future<void> show(bool searching, bool more) => tester.pumpWidget(
        ChangeNotifierProvider.value(
          value: loc,
          child: MaterialApp(
            home: Scaffold(
              body: MomentFilterStatus(
                searching: searching,
                onContinue: more ? () => resumed++ : null,
              ),
            ),
          ),
        ),
      );
      await show(true, true);
      expect(find.byType(CircularProgressIndicator), findsOneWidget);
      expect(find.text('Weitersuchen'), findsNothing);
      await show(false, true);
      expect(find.text('Hier gibt es bisher keine Treffer.'), findsOneWidget);
      await tester.tap(find.text('Weitersuchen'));
      expect(resumed, 1);
      await show(false, false);
      expect(
        find.text('Keine Momente passen zu diesen Filtern.'),
        findsOneWidget,
      );
      expect(find.byType(FilledButton), findsNothing);
    },
  );

  test(
    'an archive filter stops after two batches and resumes from its saved cursor',
    () async {
      final store = _Store();
      store.data['moments'] = [
        for (var i = 0; i < 86; i++)
          _Doc('i-$i', {
            'acquiredAt': i + 1,
            'type': i == 1 ? 'audio' : 'image',
            'avatarId': 'a',
            'originalFileName': 'item $i',
          }),
      ];
      store.data['purchased_media'] = [];
      final archive = MomentArchive(
        store,
        'buyer',
        null,
        authorized: () => true,
      );
      var batches = 0;
      bool missing() => !archive.rows.any((r) => r['type'] == 'audio');
      Future<void> step() => archive.scanPage(
        current: () => true,
        needsMore: missing,
        onBatch: () => batches++,
      );
      await step();
      expect(batches, 2);
      expect(archive.hasMore, isTrue);
      expect(missing(), isTrue);
      final first = archive.rows.first['id'];
      await step();
      expect(batches, 4);
      expect(archive.rows.first['id'], first);
      expect(missing(), isTrue);
      await step();
      expect(batches, 6);
      expect(missing(), isFalse);
      expect(archive.hasMore, isFalse);
      final reads = store.reads.length;
      await step();
      expect(store.reads.length, reads);
    },
  );
  test(
    'both acquisition sources and both timestamp formats page in stable chronological order beyond 500 rows',
    () async {
      final store = _Store();
      for (final receipts in [false, true]) {
        final path = receipts ? 'purchased_media' : 'moments';
        final field = receipts ? 'purchasedAt' : 'acquiredAt';
        store.data[path] = [
          for (var i = 0; i < 270; i++)
            _Doc('${receipts ? 'r' : 's'}-$i', {
              field: i.isEven
                  ? Timestamp.fromMillisecondsSinceEpoch(i ~/ 3 + 1)
                  : i ~/ 3 + 1,
              'mediaId': '${receipts ? 'r' : 's'}-$i',
              'type': 'image',
              'avatarId': 'avatar',
              'originalFileName': i == 0 ? 'erstes' : 'Bild',
            }),
        ];
      }
      var authorized = true;
      final archive = MomentArchive(
        store,
        'buyer',
        null,
        authorized: () => authorized,
      );
      await archive.advance();
      expect(archive.rows.length, lessThan(70));
      expect(store.reads.length, 4);
      final first = archive.rows.take(10).map((r) => r['id']).toList();
      authorized = false;
      await archive.advance();
      expect(store.reads.length, 4);
      authorized = true;
      while (archive.hasMore) {
        await archive.advance();
      }
      expect(store.reads.every((n) => n <= 16), isTrue);
      expect(archive.rows.length, 540);
      expect(archive.rows.map((r) => r['id']).toSet(), hasLength(540));
      expect(archive.rows.take(10).map((r) => r['id']), first);
      expect(archive.rows.last['acquiredAt'], 1);
      final times = archive.rows.map((r) => r['acquiredAt'] as int).toList();
      expect(times, [...times]..sort((a, b) => b.compareTo(a)));
    },
  );
}
