// The test doubles exercise the FlutterFire service boundary without network access.
// ignore_for_file: subtype_of_sealed_class
import 'dart:async';
import 'dart:typed_data';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:image/image.dart' as img;
import 'package:sunriza26/models/media_models.dart';
import 'package:sunriza26/models/playlist_media_links.dart';
import 'package:sunriza26/models/playlist_models.dart';
import 'package:sunriza26/screens/playlist_scheduler_screen.dart';
import 'package:sunriza26/services/playlist_cover_draft.dart';
import 'package:sunriza26/services/playlist_service.dart';
import 'package:sunriza26/theme/app_theme.dart';

typedef Row = Map<String, dynamic>;

class _Store extends Fake implements FirebaseFirestore {
  final rows = <String, Row>{};
  int transactions = 0;
  Completer<void>? beforeTransaction;
  int revisions = 0;
  bool loseNextAcknowledgement = false;
  @override
  CollectionReference<Row> collection(String path) => _Collection(this, path);
  @override
  Future<T> runTransaction<T>(
    TransactionHandler<T> transactionHandler, {
    Duration timeout = const Duration(seconds: 30),
    int maxAttempts = 5,
  }) async {
    transactions++;
    final gate = beforeTransaction;
    beforeTransaction = null;
    if (gate != null) await gate.future;
    final result = await transactionHandler(_Transaction());
    if (loseNextAcknowledgement) {
      loseNextAcknowledgement = false;
      throw StateError('commit acknowledgement lost');
    }
    return result;
  }
}

class _Collection extends Fake implements CollectionReference<Row> {
  final _Store db;
  final String pathName;
  _Collection(this.db, this.pathName);
  @override
  DocumentReference<Row> doc([String? path]) =>
      _Document(db, '$pathName/${path ?? 'revision-${++db.revisions}'}');
  @override
  Query<Row> limit(int limit) => this;
  @override
  Query<Row> orderBy(Object field, {bool descending = false}) => this;
  @override
  Future<QuerySnapshot<Row>> get([GetOptions? options]) async => _Rows([
    for (final row in db.rows.entries)
      if (row.key.startsWith('$pathName/'))
        _Snapshot(row.key.split('/').last, row.value),
  ]);
}

class _Document extends Fake implements DocumentReference<Row> {
  final _Store db;
  final String pathName;
  _Document(this.db, this.pathName);
  @override
  String get id => pathName.split('/').last;
  @override
  Future<void> delete() async => db.rows.remove(pathName);
  @override
  CollectionReference<Row> collection(String path) =>
      _Collection(db, '$pathName/$path');
  @override
  Future<DocumentSnapshot<Row>> get([GetOptions? options]) async {
    final data = db.rows[pathName];
    return data == null
        ? _Missing()
        : _Snapshot(pathName.split('/').last, data);
  }

  @override
  Future<void> update(Map<Object, Object?> data) async {
    final stored = db.rows[pathName];
    if (stored == null) throw StateError('missing document');
    for (final entry in data.entries) {
      final parts = (entry.key as String).split('.');
      final target = parts.length == 1 ? stored : stored[parts.first] as Row;
      if (entry.value is FieldValue) {
        target.remove(parts.last);
      } else {
        target[parts.last] = entry.value;
      }
    }
  }
}

class _Transaction extends Fake implements Transaction {
  @override
  Future<DocumentSnapshot<T>> get<T extends Object?>(
    DocumentReference<T> ref,
  ) => ref.get();
  @override
  Transaction update(DocumentReference ref, Map<Object, Object?> data) {
    ref.update(data);
    return this;
  }
}

class _Missing extends Fake implements DocumentSnapshot<Row> {
  @override
  bool get exists => false;
  @override
  Row? data() => null;
}

class _Snapshot extends Fake implements QueryDocumentSnapshot<Row> {
  @override
  final String id;
  final Row value;
  _Snapshot(this.id, this.value);
  @override
  bool get exists => true;
  @override
  Row data() => value;
}

class _Rows extends Fake implements QuerySnapshot<Row> {
  @override
  final List<QueryDocumentSnapshot<Row>> docs;
  _Rows(this.docs);
}

class _Files extends PlaylistCoverFiles {
  final objects = <String, Uint8List>{};
  @override
  Future<String> upload(
    String path,
    Uint8List bytes,
    String contentType,
  ) async {
    expect(
      objects.containsKey(path),
      isFalse,
      reason: 'revision must be fresh',
    );
    objects[path] = Uint8List.fromList(bytes);
    return path;
  }

  @override
  Future<void> discard(String path) async => objects.remove(path);
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const path = 'avatars/a/playlists/schedule';
  Future<List<Object?>> openScheduler(WidgetTester tester, _Store db) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(800, 1200);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetPhysicalSize);
    final service = PlaylistService(db);
    final results = <Object?>[];
    await tester.pumpWidget(
      MaterialApp(
        theme: ThemeData(extensions: [AppGradients.defaultDark()]),
        home: Builder(
          builder: (context) => Scaffold(
            body: TextButton(
              onPressed: () async {
                final playlist = await service.getOne('a', 'schedule');
                if (!context.mounted) return;
                results.add(
                  await Navigator.push(
                    context,
                    MaterialPageRoute<Object>(
                      builder: (_) => PlaylistSchedulerScreen(
                        playlist: playlist!,
                        service: service,
                      ),
                    ),
                  ),
                );
              },
              child: const Text('Open'),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('Open'));
    await tester.pumpAndSettle();
    return results;
  }

  testWidgets('remove an all-day legacy weekday, return and reopen', (
    tester,
  ) async {
    final db = _Store();
    final row = db.rows[path] = {
      'name': 'Legacy',
      'weeklySchedules': [
        {'weekday': 1},
        {'weekday': 2, 'timeSlots': []},
      ],
    };
    await openScheduler(tester, db);
    await tester.tap(find.text('Mo'));
    await tester.pumpAndSettle();
    await tester.tap(find.byIcon(Icons.remove_circle_outline).first);
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(row['weeklySchedules'], [
      {'weekday': 2, 'timeSlots': []},
    ]);
    await tester.tap(find.text('Open'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Di'));
    await tester.pumpAndSettle();
    await tester.tap(find.byIcon(Icons.remove_circle_outline).first);
    await tester.pump(const Duration(milliseconds: 650));
    await tester.pumpAndSettle();
    expect(row['weeklySchedules'], isEmpty);
  });

  test(
    'scheduler protects concurrent targeting edits, disable and deletion',
    () async {
      final db = _Store();
      final row = db.rows[path] = {
        'name': 'Initial',
        'targeting': <String, dynamic>{'gender': 'female'},
      };
      final service = PlaylistService(db);
      final playlist = (await service.getOne('a', 'schedule'))!;
      final old = {
        'targeting': {'gender': 'female'},
      };
      row['targeting'] = <String, dynamic>{
        'gender': 'other',
        'matchUserDob': true,
      };
      await expectLater(
        service.updateScheduler(playlist, old, {
          'targeting': {'gender': 'male'},
        }),
        throwsStateError,
      );
      await expectLater(
        service.updateScheduler(playlist, old, {'targeting': null}),
        throwsStateError,
      );
      await service.updateScheduler(playlist, old, {
        'targeting': {'gender': 'female', 'activeWithinDays': 5},
      });
      expect(row['targeting'], {
        'gender': 'other',
        'matchUserDob': true,
        'activeWithinDays': 5,
      });
      row.remove('targeting');
      await expectLater(
        service.updateScheduler(playlist, old, {
          'targeting': {'gender': 'male'},
        }),
        throwsStateError,
      );
      await service.updateScheduler(
        playlist,
        {'scheduleMode': 'weekly'},
        {'scheduleMode': 'special'},
        storedFields: {'scheduleMode': null},
      );
      row.remove('scheduleMode');
      await expectLater(
        service.updateScheduler(
          playlist,
          {'scheduleMode': 'special'},
          {'scheduleMode': 'weekly'},
          storedFields: {'scheduleMode': 'special'},
        ),
        throwsStateError,
      );
    },
  );

  test('scheduler rejects a concurrent rename', () async {
    final db = _Store();
    final row = db.rows[path] = {'name': 'Initial'};
    final service = PlaylistService(db);
    final playlist = (await service.getOne('a', 'schedule'))!;
    row['name'] = 'New';
    await expectLater(
      service.updateScheduler(playlist, {'name': 'Initial'}, {'name': 'Stale'}),
      throwsStateError,
    );
    expect(row['name'], 'New');
  });

  testWidgets(
    'shortening both dates trims a legacy range, including on immediate back and reopen',
    (tester) async {
      final db = _Store();
      int start(int day) => DateTime(2026, 3, day).millisecondsSinceEpoch;
      final row = db.rows[path] = {
        'name': 'Range',
        'scheduleMode': 'special',
        'specialSchedules': [
          {'startDate': start(27), 'endDate': start(28) - 1},
          {
            'startDate': start(28),
            'endDate': start(32) - 1,
            'timeSlots': [1],
            'legacy': true,
          },
        ],
      };
      final results = await openScheduler(tester, db);
      Future<void> pick(IconData icon, String day) async {
        await tester.tap(find.byIcon(icon));
        await tester.pumpAndSettle();
        await tester.tap(find.text(day));
        await tester.tap(find.text('OK'));
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 350));
      }

      await pick(Icons.calendar_today, '29');
      await tester.pumpAndSettle();
      await pick(Icons.event, '30');
      await tester.tap(find.byType(BackButton));
      await tester.pumpAndSettle();
      expect(results, [true]);
      expect(db.transactions, 2);
      expect(row['specialSchedules'], [
        {
          'startDate': start(29),
          'endDate': start(31) - 1,
          'timeSlots': [1],
          'legacy': true,
        },
      ]);
      await tester.tap(find.text('Open'));
      await tester.pumpAndSettle();
      expect(
        tester
            .widget<ElevatedButton>(find.widgetWithText(ElevatedButton, 'Mo'))
            .onPressed,
        isNotNull,
      );
      expect(
        tester
            .widget<ElevatedButton>(find.widgetWithText(ElevatedButton, 'Di'))
            .onPressed,
        isNull,
      );
      await tester.binding.handlePopRoute();
      await tester.pumpAndSettle();
      expect(results, [true, null]);
      expect(db.transactions, 2);

      await tester.tap(find.text('Open'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('6-11 Uhr'));
      await tester.pump();
      await tester.tap(find.text('Mo'));
      await tester.pump();
      await tester.tap(find.byIcon(Icons.remove_circle_outline));
      await tester.pump();
      await tester.tap(find.byTooltip('Speichern'));
      await tester.pumpAndSettle();
      expect(results, [true, null, true]);
      expect(db.transactions, 3);
      expect(row['specialSchedules'], isEmpty);
    },
  );

  testWidgets(
    'system back waits for a running autosave, retries a failure and leaves detail edits manual',
    (tester) async {
      final db = _Store();
      final row = db.rows[path] = {'name': 'Weekly'};
      final results = await openScheduler(tester, db);
      await tester.enterText(find.byType(TextField), 'Draft');
      await tester.tap(find.text('Mo'));
      await tester.pumpAndSettle();
      final gate = db.beforeTransaction = Completer<void>();
      await tester.tap(find.text('6-11 Uhr'));
      await tester.pump(const Duration(milliseconds: 610));
      await tester.binding.handlePopRoute();
      await tester.binding.handlePopRoute();
      await tester.pump();
      expect(db.transactions, 1);
      expect(results, isEmpty);
      gate.completeError(StateError('offline'));
      await tester.pumpAndSettle();
      expect(find.textContaining('Speichern fehlgeschlagen'), findsOneWidget);
      expect(results, isEmpty);
      await tester.binding.handlePopRoute();
      await tester.pumpAndSettle();
      expect(find.text('Ungespeicherte Änderungen'), findsOneWidget);
      expect(results, isEmpty);
      await tester.tap(find.text('Verwerfen'));
      await tester.pumpAndSettle();
      expect(results, [true]);
      expect(db.transactions, 2);
      expect(row['name'], 'Weekly');
      expect(row['weeklySchedules'], [
        {
          'weekday': 1,
          'timeSlots': [1],
        },
      ]);
    },
  );

  testWidgets(
    'completed autosave returns a change once and ignores an older acknowledgement',
    (tester) async {
      final db = _Store();
      final row = db.rows[path] = {'name': 'Weekly'};
      final results = await openScheduler(tester, db);
      await tester.tap(find.text('Mo'));
      await tester.pumpAndSettle();
      final gate = db.beforeTransaction = Completer<void>();
      await tester.tap(find.text('6-11 Uhr'));
      await tester.pump(const Duration(milliseconds: 610));
      await tester.tap(find.text('11-14 Uhr'));
      await tester.pump(const Duration(milliseconds: 610));
      expect(db.transactions, 1);
      gate.complete();
      await tester.pumpAndSettle();
      expect(row['weeklySchedules'], [
        {
          'weekday': 1,
          'timeSlots': [1, 2],
        },
      ]);
      await tester.tap(find.byType(BackButton));
      await tester.pumpAndSettle();
      expect(results, [true]);
      expect(db.transactions, 2);
    },
  );

  test(
    'a slow or failed cover save keeps the crop available for one retry',
    () async {
      final draft = PlaylistCoverDraft();
      final playlist = Playlist.fromMap({'avatarId': 'a', 'id': 'p'});
      final newer = Playlist.fromMap({
        ...playlist.toMap(),
        'coverRevision': 'new',
      });
      final crop = (bytes: Uint8List.fromList([1]), name: 'cover.png');
      final pending = Completer<Playlist>();
      final save = draft.save(playlist, crop, (_) => pending.future);
      expect(draft.saving, isTrue);
      expect(draft.crop, same(crop));
      expect(
        await draft.save(playlist, crop, (_) => fail('duplicate write')),
        isNull,
      );
      expect(draft.appliesTo(newer), isFalse);
      pending.completeError(StateError('connection lost'));
      await expectLater(save, throwsStateError);
      expect(draft.saving, isFalse);
      expect(draft.crop, same(crop));
      expect(
        await draft.save(playlist, draft.crop, (_) async => newer),
        same(newer),
      );
      expect(draft.crop, isNull);
      expect(draft.current(playlist), same(newer));
      final outstanding = Completer<Playlist>();
      final late = draft.save(newer, crop, (_) => outstanding.future);
      draft.dispose();
      outstanding.complete(newer);
      expect(await late, isNull);
      expect(draft.crop, isNull);
    },
  );
  test(
    'diagnosis, manual save, autosave and cover edits use the original document and preserve other fields',
    () async {
      final db = _Store();
      final files = _Files();
      final svc = PlaylistService(db, files);
      const base = 'avatars/a/playlists/';
      final original = db.rows['${base}x'] = {
        'id': 'neighbor',
        'avatarId': 'wrong',
        'name': '',
        'createdAt': 1,
        'updatedAt': 2,
        'timelineEnabled': false,
        'timelineLoop': true,
        'timelineSplitRatio': .7,
        'timelineShowAsDuration': true,
        'showAfterSec': 40,
        'future': {'revision': 7},
        'coverThumbUrl': 'thumb',
        'coverOriginalFileName': 'pic',
        'targeting': <String, dynamic>{'gender': 'female', 'future': 7},
        'weeklySchedules': [
          {
            'weekday': 1,
            'timeSlots': [1],
            'future': 42,
          },
          {
            'weekday': 2,
            'timeSlots': [2],
          },
        ],
        'specialSchedules': [
          {
            'startDate': 60,
            'endDate': 20,
            'timeSlots': [3],
            'origin': 'legacy',
          },
        ],
      };
      final neighbor = db.rows['${base}neighbor'] = {
        'id': 'neighbor',
        'avatarId': 'a',
        'name': 'Other',
      };
      final p = (await svc.getOne('a', 'x'))!;
      expect(p.id, 'x');
      expect(p.name, 'Untitled x');
      expect(p.coverThumbUrl, 'thumb');
      expect(p.coverOriginalFileName, 'pic');
      expect((await svc.list('a')).map((p) => p.id), ['x', 'neighbor']);
      final issue = (await svc.validate('a')).single;
      expect(issue['id'], 'neighbor');
      expect(issue['docId'], 'x');
      expect(issue['problems'], contains('idMismatch'));
      expect((await svc.repair('a', issue['docId']))['status'], 'fixed');
      expect(original['id'], 'x');
      expect(original['specialSchedules'].single['origin'], 'legacy');
      expect(original['specialSchedules'].single['startDate'], 20);
      final baseline = {
        'weeklySchedules': [
          {
            'weekday': 1,
            'timeSlots': [1],
          },
          {
            'weekday': 2,
            'timeSlots': [2],
          },
        ],
      };
      (original['weeklySchedules'] as List).add({
        'weekday': 3,
        'timeSlots': [3],
      });
      await svc.updateScheduler(p, baseline, {
        'weeklySchedules': [
          {
            'weekday': 1,
            'timeSlots': [4],
          },
          {
            'weekday': 2,
            'timeSlots': [2],
          },
        ],
      });
      expect(original['weeklySchedules'], [
        {
          'weekday': 1,
          'timeSlots': [4],
          'future': 42,
        },
        {
          'weekday': 2,
          'timeSlots': [2],
        },
        {
          'weekday': 3,
          'timeSlots': [3],
        },
      ]);
      await svc.updateScheduler(
        p,
        {
          'name': 'Untitled x',
          'targeting': {'gender': 'female'},
        },
        {
          'name': 'Changed',
          'targeting': {'gender': 'male'},
        },
      );
      expect(original['targeting'], {'gender': 'male', 'future': 7});
      final bytes = img.encodePng(img.Image(width: 9, height: 16));
      await svc.replaceCover(p, bytes, 'new.png');
      expect(files.objects[original['coverImageUrl']], bytes);
      await svc.removeCover((await svc.getOne('a', 'x'))!);
      expect(original, isNot(contains('coverThumbUrl')));
      expect(original['timelineEnabled'], false);
      expect(original['timelineLoop'], true);
      expect(original['timelineSplitRatio'], .7);
      expect(original['timelineShowAsDuration'], true);
      expect(original['showAfterSec'], 40);
      expect(original['future'], {'revision': 7});
      expect(neighbor, {'id': 'neighbor', 'avatarId': 'a', 'name': 'Other'});
      original['weeklySchedules'] = ['unrecognized'];
      expect((await svc.repair('a', 'x'))['status'], 'unresolved');
      expect(original['weeklySchedules'], ['unrecognized']);
    },
  );

  test(
    'editing one day retains both sides of a legacy range and rejects a stale change',
    () async {
      final db = _Store();
      final svc = PlaylistService(db);
      final stored = db.rows['avatars/a/playlists/range'] = {
        'specialSchedules': [
          {
            'startDate': 5,
            'endDate': 90,
            'timeSlots': [1],
            'legacy': true,
          },
        ],
      };
      final p = (await svc.getOne('a', 'range'))!;
      Row day(int slot) => {
        'startDate': 21,
        'endDate': 40,
        'timeSlots': [slot],
      };
      Row draft(int slot) => {
        'specialSchedules': [day(slot)],
      };
      await svc.updateScheduler(p, draft(1), draft(3));
      expect(stored['specialSchedules'], [
        {
          'startDate': 5,
          'endDate': 20,
          'timeSlots': [1],
          'legacy': true,
        },
        {...day(3), 'legacy': true},
        {
          'startDate': 41,
          'endDate': 90,
          'timeSlots': [1],
          'legacy': true,
        },
      ]);
      await expectLater(
        svc.updateScheduler(p, draft(1), draft(4)),
        throwsStateError,
      );
      expect((stored['specialSchedules'] as List)[1]['timeSlots'], [3]);
      db.rows.remove('avatars/a/playlists/range');
      await expectLater(svc.removeCover(p), throwsStateError);
      expect(await svc.repair('a', 'range'), {
        'status': 'missing',
        'docId': 'range',
      });
    },
  );

  test(
    'lost commit acknowledgements retain both published objects and an old empty snapshot cannot republish',
    () async {
      final db = _Store(), files = _Files();
      final service = PlaylistService(db, files);
      final doc = db.rows['avatars/a/playlists/p'] = <String, dynamic>{
        'timelineEnabled': false,
      };
      final initial = (await service.getOne('a', 'p'))!;
      final pixels = img.encodePng(img.Image(width: 9, height: 16));
      db.loseNextAcknowledgement = true;
      final published = await service.replaceCover(initial, pixels, 'new.png');
      expect(published.coverRevision, doc['coverRevision']);
      expect(files.objects[doc['coverImageUrl']], pixels);
      expect(img.decodeJpg(files.objects[doc['coverThumbUrl']]!)!.width, 360);
      await service.removeCover(published);
      expect(files.objects.length, 2);
      await expectLater(
        service.replaceCover(initial, pixels, 'outdated.png'),
        throwsStateError,
      );
      expect(doc['coverImageUrl'], isNull);
      expect(doc['coverRevision'], isNot(published.coverRevision));
      expect(files.objects.length, 2);
    },
  );

  test('historical types and conflicting aliases match the server lookup', () {
    AvatarMedia media(AvatarMediaType type) => AvatarMedia(
      id: 'same',
      avatarId: 'a',
      url: 'file',
      type: type,
      createdAt: 1,
    );
    final image = media(AvatarMediaType.image),
        video = media(AvatarMediaType.video);
    final links = PlaylistMediaLinks(
      [image, video],
      [
        {'id': 'key', 'mediaId': 'same', 'mediaType': 'video'},
        {'id': 'untyped', 'mediaId': 'same'},
        {
          'id': 'conflict',
          'type': 'image',
          'mediaType': 'video',
          'mediaId': 'same',
        },
      ],
    );
    expect(links.forAsset('key'), same(video));
    expect(links.forAsset('key', {'type': 'image'}), isNull);
    expect(links.forAsset('untyped', {'mediaType': 'image'}), same(image));
    expect(links.forAsset('untyped'), isNull);
    expect(links.forAsset('conflict'), isNull);
  });
}
