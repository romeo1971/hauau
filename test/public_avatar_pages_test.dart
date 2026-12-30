import 'dart:async';

import 'package:cloud_firestore/cloud_firestore.dart' show Timestamp;
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sunriza26/models/avatar_data.dart';
import 'package:sunriza26/screens/deferred_avatar_chat.dart';
import 'package:sunriza26/screens/explore_screen.dart';
import 'package:sunriza26/screens/favorites_screen.dart';
import 'package:sunriza26/services/public_avatar_service.dart';
import 'package:sunriza26/widgets/chat_hero_video.dart';

Map<String, dynamic> profile(String id) => {'id': id, 'firstName': id};

PublicAvatarPage page(List<String> ids, [String? next]) => (
  items: ids.map((id) => AvatarData.fromMap(profile(id))).toList(),
  next: next,
);

Future<void> drain() => Future<void>.delayed(Duration.zero);

void main() {
  test(
    'only contiguous public edits can skip unrelated profile and favorite reads',
    () {
      PublicAvatarRevision marker(
        int revision, {
        int? prior,
        int? group,
        int? scoped,
      }) => PublicAvatarRevision({
        'revision': Timestamp(revision, 0),
        if (prior != null) 'previousRevision': Timestamp(prior, 0),
        'profileGroup': ?group,
        if (group != null) 'profileRevision': Timestamp(scoped ?? revision, 0),
      });
      const ids = ['legacy-000', 'legacy-001'];
      final first = marker(1);
      final other = marker(2, prior: 1, group: 46);
      final own = marker(3, prior: 2, group: 44);
      expect(first.affects(null, ids), isTrue);
      expect(other.affects(first, ids), isFalse);
      expect(own.affects(other, ids), isTrue);
      expect(own.affects(other, ['legacy-001']), isFalse);
      expect(own.affects(first, ['legacy-001']), isTrue);
      expect(marker(4).affects(own, ids), isTrue);
      expect(
        marker(4, prior: 2, group: 46, scoped: 3).affects(other, ids),
        isTrue,
      );
      expect(PublicAvatarRevision(null).affects(own, ids), isTrue);
    },
  );

  test(
    'a scoped favorite edit preserves only unaffected public rows',
    () async {
      final old = PublicAvatarRevision({'revision': Timestamp(20, 0)});
      final edit = PublicAvatarRevision({
        'revision': Timestamp(21, 0),
        'profileRevision': Timestamp(21, 0),
        'previousRevision': Timestamp(20, 0),
        'profileGroup': 65,
      });
      final rows = [
        for (final id in ['A', 'B', 'C', 'D', 'Ł'])
          AvatarData.fromMap({...profile(id), 'isPublic': id != 'C'}),
      ];
      const ids = ['A', 'B', 'C', 'Ł'];
      final kept = edit.unchangedFavorites(old, rows, ids);
      expect(kept.keys, ['B']);
      final reads = <String>[];
      final updated = await PublicAvatarService.favoriteProfiles(ids, (
        id,
      ) async {
        reads.add(id);
        return id == 'A' ? profile(id) : null;
      }, unchanged: kept);
      // Ł shares the UTF-16 group with A. Private C always needs fresh access.
      expect(reads, ['A', 'C', 'Ł']);
      expect(updated.map((row) => row.id), ['A', 'B']);
      expect(updated.last, same(rows[1]));
      expect(edit.unchangedFavorites(null, rows, ids), isEmpty);
      expect(
        edit.unchangedFavorites(
          PublicAvatarRevision({'revision': Timestamp(19, 0)}),
          rows,
          ids,
        ),
        isEmpty,
      );
      expect(
        PublicAvatarRevision({
          'revision': Timestamp(21, 0),
        }).unchangedFavorites(old, rows, ids),
        isEmpty,
      );
    },
  );

  test(
    'a failed feed clip is retried once on return while confirmed absence stays cached',
    () async {
      final clip = PublicFeedClip();
      var reads = 0;
      Future<String?> load() async {
        if (++reads == 1) throw StateError('offline');
        return 'https://example.test/park.mp4';
      }

      final first = clip.resolve(load);
      await expectLater(first, throwsStateError);
      expect(clip.failed, isTrue);
      expect(clip.resolve(load), same(first));
      clip.retryFailure();
      expect(clip.failed, isFalse);
      final recovered = clip.resolve(load);
      expect(clip.resolve(load), same(recovered));
      expect(await recovered, 'https://example.test/park.mp4');
      clip.retryFailure();
      expect(clip.resolve(load), same(recovered));
      expect(reads, 2);

      final missing = PublicFeedClip();
      final absent = missing.resolve(() async => null);
      expect(await absent, isNull);
      missing.retryFailure();
      expect(missing.resolve(load), same(absent));
      expect(reads, 2);
    },
  );

  test(
    'a late error cannot displace the public clip confirmed by lookahead',
    () async {
      final clip = PublicFeedClip();
      final waiting = Completer<String?>();
      final previous = clip.resolve(() => waiting.future);
      const url = 'https://example.test/confirmed.mp4';
      clip.remember(url);
      final confirmed = clip.request;
      waiting.completeError(StateError('stale'));
      expect(await previous, url);
      expect(clip.failed, isFalse);
      clip.retryFailure();
      expect(clip.request, same(confirmed));
      expect(clip.source, url);
    },
  );

  late StreamController<bool> changes;
  late List<String?> cursors;
  late List<Completer<PublicAvatarPage>> requests;
  late List<List<String>?> output;
  late List<Object> errors;
  late PublicAvatarPages feed;
  late StreamSubscription<List<AvatarData>?> subscription;
  void listen({
    bool complete = false,
    bool oneRequestPerPage = false,
    PublicDirectoryEmptyHint? hint,
    List<AvatarData>? Function()? startupPage,
  }) {
    feed = PublicAvatarPages(
      () => changes.stream,
      (after) {
        cursors.add(after);
        requests.add(Completer<PublicAvatarPage>());
        return requests.last.future;
      },
      complete: complete,
      oneRequestPerPage: oneRequestPerPage,
      emptyHint: hint,
      startupPage: startupPage,
    );
    subscription = feed.results.listen(
      (rows) => output.add(rows?.map((p) => p.id).toList()),
      onError: errors.add,
    );
  }

  setUp(() {
    changes = StreamController<bool>.broadcast(sync: true);
    cursors = [];
    requests = [];
    output = [];
    errors = [];
  });
  tearDown(() => changes.close());

  testWidgets(
    'favorites show current feed rows on first paint and after returning, fetching only missing IDs',
    (tester) async {
      var feedReads = 0;
      var feedIds = ['a', 'b'];
      final directory = PublicAvatarPages(() => changes.stream, (_) async {
        feedReads++;
        return page(feedIds);
      });
      final home = directory.results.listen((_) {});
      addTearDown(home.cancel);
      await tester.pump();
      changes.add(true);
      await tester.pump();
      final requests = <List<String>>[];
      final results = <Completer<PublicAvatarPage>>[];
      PublicAvatarPages lookup(Iterable<String> ids) =>
          PublicAvatarPages(() => Stream.value(true), (_) {
            requests.add(ids.toList());
            results.add(Completer<PublicAvatarPage>());
            return results.last.future;
          });
      Widget favorites(List<String> ids) => Directionality(
        textDirection: TextDirection.ltr,
        child: FavoriteAvatarProfiles(
          ids: ids,
          directory: directory,
          lookup: lookup,
          builder: (_, state, _) =>
              Text(state.data?.map((row) => row.id).join(',') ?? 'loading'),
        ),
      );
      for (var visit = 0; visit < 3; visit++) {
        await tester.pumpWidget(favorites(['b', 'a']));
        expect(find.text('a,b'), findsOneWidget);
        expect(requests, isEmpty);
        await tester.pumpWidget(const SizedBox());
      }
      await tester.pumpWidget(favorites(['a', 'c']));
      expect(find.text('a'), findsOneWidget);
      await tester.pump();
      expect(requests, [
        ['c'],
      ]);
      results.single.complete(page(['c']));
      await tester.pumpAndSettle();
      expect(find.text('a,c'), findsOneWidget);
      await tester.pumpWidget(favorites(['c', 'b']));
      expect(find.text('b,c'), findsOneWidget);
      expect(requests, hasLength(1));
      await tester.pumpWidget(favorites(['b']));
      expect(find.text('b'), findsOneWidget);
      feedIds = [];
      changes.add(true);
      await tester.pump();
      await tester.pump();
      expect(find.text('b'), findsNothing);
      expect(requests.last, ['b']);
      results.last.complete(page([]));
      await tester.pumpAndSettle();
      expect(find.text(''), findsOneWidget);
      expect(feedReads, 2);
    },
  );

  test(
    'worker confirmation between mount and first revision skips a null frame',
    () async {
      List<AvatarData>? current;
      listen(startupPage: () => current);
      current = page(['B']).items;
      changes.add(true);
      await drain();
      expect(output, [
        ['B'],
      ]);
      expect(requests, hasLength(1));
      current = null;
      changes.add(true);
      await drain();
      expect(output.last, isNull);
      requests.first.complete(page(['B']));
      await drain();
      expect(output.last, isNull);
      requests.last.complete(page(['C']));
      await drain();
      expect(output.last, ['C']);
      await subscription.cancel();
    },
  );

  test(
    'favorite detail can uncover the existing list without waiting for a reverse transition',
    () {
      final settings = RouteSettings(name: publicFeedPath('a'));
      final route = publicFeedRoute(settings, 'a') as PageRoute<void>;
      expect(route.settings, same(settings));
      expect(route.transitionDuration, Duration.zero);
      expect(route.reverseTransitionDuration, Duration.zero);
    },
  );

  testWidgets(
    'direct avatar after refresh hands its live public row to Favorites on the first frame',
    (tester) async {
      const owner = (project: 'local', uid: 'reader', login: 1);
      var reads = 0;
      var favoriteReads = 0;
      var sourceRows = ['shown'];
      final direct = PublicAvatarPages(() => changes.stream, (_) async {
        reads++;
        return page(sourceRows);
      });
      final outgoing = direct.results.listen((_) {});
      await tester.pump();
      changes.add(true);
      await tester.pump();
      final source = FavoriteAvatarReturn(owner, 'shown', direct);
      unawaited(outgoing.cancel());
      await tester.pump();
      Widget list({int login = 1, List<String> ids = const ['shown']}) =>
          Directionality(
            textDirection: TextDirection.ltr,
            child: FavoriteAvatarProfiles(
              ids: ids,
              directory: null,
              returningAvatar: source,
              owner: (project: 'local', uid: 'reader', login: login),
              lookup: (ids) =>
                  PublicAvatarPages(() => Stream.value(true), (_) async {
                    favoriteReads++;
                    return page([]);
                  }),
              builder: (_, state, _) =>
                  Text(state.data?.map((row) => row.id).join(',') ?? 'loading'),
            ),
          );
      await tester.pumpWidget(list());
      expect(find.text('shown'), findsOneWidget);
      source.release();
      expect(reads, 1);
      expect(favoriteReads, 0);
      sourceRows = [];
      changes.add(true);
      await tester.pumpAndSettle();
      expect(find.text('shown'), findsNothing);
      // The public row disappeared. The authenticated favorites endpoint now
      // checks whether this member has a private favorite under the same ID.
      expect(favoriteReads, 1);
      sourceRows = ['shown'];
      changes.add(true);
      await tester.pumpAndSettle();
      expect(find.text('shown'), findsOneWidget);
      expect(favoriteReads, 1);
      await tester.pumpWidget(list(ids: []));
      expect(find.text('shown'), findsNothing);
      await tester.pumpWidget(list(login: 2));
      expect(find.text('shown'), findsNothing);
      await tester.pumpAndSettle();
      expect(favoriteReads, 2);
    },
  );

  testWidgets(
    'the first Favorites frame reuses the visible private owner profile only while its grant is current',
    (tester) async {
      const owner = (project: 'local', uid: 'owner', login: 1);
      const switched = (project: 'local', uid: 'owner', login: 2);
      final changes = StreamController<String?>.broadcast(sync: true);
      Object? proof = 1;
      final row = AvatarData.fromMap({
        'id': 'private',
        'isPublic': false,
        'userId': owner.uid,
        'firstName': 'Owner name',
        'avatarImageUrl': 'confirmed portrait',
      });
      final source = FavoriteAvatarReturn.ownerRow(
        owner,
        row,
        grant: proof,
        currentGrant: () => proof,
        changes: changes.stream,
      );
      final fallback = PublicAvatarPages(
        () => const Stream.empty(),
        (_) async => page(const []),
      );
      Widget list({
        ({String project, String uid, int? login}) viewer = owner,
        List<String> ids = const ['private'],
      }) => Directionality(
        textDirection: TextDirection.ltr,
        child: FavoriteAvatarProfiles(
          owner: viewer,
          ids: ids,
          directory: null,
          publishedRowsOnly: true,
          returningAvatar: source,
          lookup: (_) => fallback,
          builder: (_, state, _) {
            final first = state.data?.firstOrNull;
            return Text(
              first == null
                  ? 'waiting'
                  : '${first.displayName}|${first.avatarImageUrl}',
            );
          },
        ),
      );
      await tester.pumpWidget(list());
      expect(find.text('Owner name|confirmed portrait'), findsOneWidget);
      await tester.pumpWidget(list(viewer: switched));
      expect(find.text('Owner name|confirmed portrait'), findsNothing);
      await tester.pumpWidget(list(ids: []));
      expect(find.text('Owner name|confirmed portrait'), findsNothing);
      await tester.pumpWidget(list());
      expect(find.text('Owner name|confirmed portrait'), findsOneWidget);
      proof = null;
      changes.add(null);
      await tester.pump();
      expect(find.text('Owner name|confirmed portrait'), findsNothing);
      proof = 2;
      changes.add('granted');
      await tester.pump();
      expect(find.text('Owner name|confirmed portrait'), findsNothing);
      source.release();
      await tester.pumpWidget(const SizedBox());
      await changes.close();
    },
  );

  testWidgets(
    'early Favorites tap shares the outstanding direct avatar request',
    (tester) async {
      const owner = (project: 'local', uid: 'reader', login: 1);
      final response = Completer<PublicAvatarPage>();
      var reads = 0;
      final pages = PublicAvatarPages(() => changes.stream, (_) {
        reads++;
        return response.future;
      });
      final detail = pages.results.listen((_) {});
      await tester.pump();
      changes.add(true);
      await tester.pump();
      final handoff = FavoriteAvatarReturn(owner, 'shown', pages);
      unawaited(detail.cancel());
      await tester.pumpWidget(
        Directionality(
          textDirection: TextDirection.ltr,
          child: FavoriteAvatarProfiles(
            owner: owner,
            ids: ['shown'],
            directory: null,
            returningAvatar: handoff,
            lookup: (_) => throw StateError('duplicated the active request'),
            builder: (_, state, _) =>
                Text(state.data?.firstOrNull?.id ?? 'loading'),
          ),
        ),
      );
      handoff.release();
      response.complete(page(['shown']));
      await tester.pumpAndSettle();
      expect(find.text('shown'), findsOneWidget);
      expect(reads, 1);
    },
  );

  testWidgets(
    'confirmed owner card renders on first frame and reopens without a directory read',
    (tester) async {
      final revision = ValueNotifier(0);
      addTearDown(revision.dispose);
      final source = {
        'id': 'dog',
        'userId': 'owner',
        'isPublic': true,
        'firstName': 'hidden',
        'nickname': 'Struppi',
        'nicknamePublic': true,
        'avatarImageUrl': 'cover',
        'imageUrls': ['cover', 'public-photo', 'private-photo'],
        'imageTimeline': {
          'explorerVisible': {'public-photo': true},
        },
        'training': {'heroVideoUrl': 'clip', 'secret': 'private-setting'},
      };
      AvatarData owned(Map<String, dynamic> fields) =>
          AvatarData.fromMap(fields, confirmedOwnerRow: true);
      var row = owned(source);
      expect(AvatarData.fromMap(source).ownerFeed('owner', 0), isNull);
      expect(row.ownerFeed('someone-else', 0), isNull);
      expect(
        owned({...source, 'deleting': true}).ownerFeed('owner', 0),
        isEmpty,
      );
      final private = owned({...source, 'isPublic': false});
      expect(private.ownerFeed('owner', 0), isEmpty);
      expect(
        private.ownerFeed('someone-else', 0, includePrivate: true),
        isNull,
      );
      final preview = private
          .ownerFeed('owner', 4321, includePrivate: true)!
          .single;
      expect(preview.id, 'dog');
      expect(preview.isPublic, isFalse);
      expect(preview.displayName, 'Struppi');
      expect(preview.hasFeedVideo, isTrue);
      expect(preview.training, {'heroVideoUrl': 'clip'});
      expect(Uri.parse(ownerFeedPath('dog')).path, publicFeedPath('dog'));
      final projected = row.ownerFeed('owner', 4321)!.single;
      expect(projected.privateChatUntilMs, 4321);
      expect(projected.firstName, 'Avatar');
      expect(projected.imageUrls, ['cover', 'public-photo']);
      expect(projected.training, {'heroVideoUrl': 'clip'});

      final card = (
        owner: (project: 'dev', uid: 'owner', login: 1),
        id: 'dog',
        portrait: null,
        changes: revision,
        stillVisible: () => true,
        profiles: () => row.ownerFeed('owner', 0),
        mediaPosition: HeroMediaPosition(),
      );
      var reads = 0, subscriptions = 0;
      final fallback = PublicAvatarPages(
        () {
          subscriptions++;
          return changes.stream;
        },
        (_) async {
          reads++;
          return page(['public']);
        },
      );
      Widget detail(OwnerCardVisit? visit) => Directionality(
        textDirection: TextDirection.ltr,
        child: AvatarFeedProfiles(
          pages: fallback,
          ownerCard: visit,
          builder: (_, state) => Text(
            state.data == null
                ? 'Loading'
                : state.data!.firstOrNull?.displayName ?? 'Empty',
          ),
        ),
      );
      for (var visit = 0; visit < 3; visit++) {
        await tester.pumpWidget(detail(card));
        expect(find.text('Struppi'), findsOneWidget);
        expect(subscriptions, 0);
        expect(reads, 0);
        await tester.pumpWidget(const SizedBox());
      }
      await tester.pumpWidget(detail(card));
      row = owned({...source, 'isPublic': false});
      revision.value++;
      await tester.pump();
      expect(find.text('Empty'), findsOneWidget);
      expect(subscriptions, 0);
      await tester.pumpWidget(detail(null));
      expect(find.text('Loading'), findsOneWidget);
      changes.add(true);
      await tester.pump();
      expect(reads, 1);
    },
  );

  testWidgets(
    'only a confirmed private owner sees the private name and owner hero',
    (tester) async {
      const viewer = (project: 'demo', uid: 'owner', login: 1);
      final fields = {
        'id': 'favorite',
        'userId': 'owner',
        'isPublic': false,
        'firstName': 'hidden',
        'nickname': 'hidden nickname',
        'training': {'heroVideoUrl': 'gs://bucket/clip'},
        'avatarImageUrl': 'cover',
      };
      AvatarData? listed = AvatarData.fromMap(fields, confirmedOwnerRow: true);
      final FavoriteFeedOpening opening = (
        owner: viewer,
        id: 'favorite',
        visibleRow: (_) => listed,
      );
      final initial = opening.privateOwnerRows('favorite', viewer);
      expect(initial!.single.displayName, 'hidden nickname');
      expect(listed.ownerFeed('other', 0, includePrivate: true), isNull);
      final public = AvatarData.fromMap({
        ...fields,
        'isPublic': true,
      }, confirmedOwnerRow: true);
      expect(public.ownerFeed('owner', 0)!.single.displayName, 'Avatar');
      expect(initial.single.training, {'heroVideoUrl': 'gs://bucket/clip'});
      expect(opening.privateOwnerRows('different', viewer), isNull);
      expect(
        opening.privateOwnerRows('favorite', (
          project: 'demo',
          uid: 'owner',
          login: 2,
        )),
        isNull,
      );
      listed = AvatarData.fromMap(fields);
      expect(opening.privateOwnerRows('favorite', viewer), isNull);
      final updates = StreamController<List<AvatarData>?>(sync: true);
      addTearDown(updates.close);
      var publicReads = 0;
      await tester.pumpWidget(
        Directionality(
          textDirection: TextDirection.ltr,
          child: AvatarFeedProfiles(
            ownerCard: null,
            pages: PublicAvatarPages(() => const Stream.empty(), (_) async {
              publicReads++;
              return page([]);
            }),
            restoredOwnerRows: updates.stream,
            initialOwnerRows: initial,
            builder: (_, snap) => Text(
              snap.data?.singleOrNull?.training?['heroVideoUrl'] ?? 'checking',
            ),
          ),
        ),
      );
      expect(find.text('gs://bucket/clip'), findsOneWidget);
      expect(publicReads, 0);
      updates.add(null);
      await tester.pump();
      expect(find.text('checking'), findsOneWidget);
      expect(find.text('gs://bucket/clip'), findsNothing);
    },
  );

  test(
    'a renewed embed shares its fresh profile with the card after prior denial',
    () async {
      final stream = StreamController<AvatarData?>.broadcast();
      addTearDown(stream.close);
      var reads = 0;
      final pages = PublicAvatarPages(
        () => const Stream.empty(),
        (_) async => fail('An embed must not open the public directory'),
        liveProfile: () {
          reads++;
          return stream.stream;
        },
      );
      final denied = <Object>[];
      final gate = pages.results.listen((_) {}, onError: denied.add);
      addTearDown(gate.cancel);
      stream.addError(const PrivateChatUnavailable());
      await drain();
      expect(denied.single, isA<PrivateChatUnavailable>());
      final live = AvatarData.fromMap({
        'id': 'live',
        'isPublic': true,
        'privateChatUntilMs': DateTime.now().millisecondsSinceEpoch + 60000,
      });
      stream.add(live);
      await drain();
      expect((await pages.results.first)?.single, same(live));
      expect(reads, 1);
    },
  );

  test('private chat belongs to the public projection and is never saved', () {
    final now = DateTime.now().millisecondsSinceEpoch;
    AvatarData avatar([int? until]) => AvatarData.fromMap({
      'id': 'live',
      'isPublic': true,
      'privateChatUntilMs': ?until,
    });
    expect(avatar().offersPrivateChat, isFalse);
    expect(avatar(now - 1).offersPrivateChat, isFalse);
    expect(avatar(now + 60000).copyWith().offersPrivateChat, isTrue);
    expect(avatar(now + 60000).toMap(), isNot(contains('privateChatUntilMs')));
  });

  test(
    'playback survives directory checks but a revoked profile is cleared',
    () async {
      final reads = <Completer<Map<String, dynamic>?>>[];
      final seen = <String?>[];
      final active = {
        'id': 'live',
        'privateChatUntilMs': DateTime.now().millisecondsSinceEpoch + 60000,
      };
      final listener = PublicAvatarService.watchPublicProfile(
        changes.stream,
        () {
          reads.add(Completer<Map<String, dynamic>?>());
          return reads.last.future;
        },
        playback: true,
      ).listen((data) => seen.add(data?['id'] as String?), onError: errors.add);
      addTearDown(listener.cancel);
      changes.add(true);
      reads.single.complete(active);
      await drain();
      changes.add(true);
      changes.add(true);
      expect(reads, hasLength(2));
      expect(seen, ['live']);
      reads.last.complete(null);
      await drain();
      expect(reads, hasLength(3));
      expect(errors, isEmpty);
      reads.last.complete(active);
      await drain();
      expect(seen, ['live', 'live']);
      changes.add(true);
      reads.last.complete(null);
      await drain();
      expect(seen, ['live', 'live', null]);
      expect(errors.single, isA<PrivateChatUnavailable>());
    },
  );

  test(
    'expired playback is hidden before checking renewal or returning to the feed',
    () async {
      final first = Completer<void>();
      final refreshing = Completer<void>();
      final denied = Completer<Object>();
      final renewal = Completer<Map<String, dynamic>?>();
      final seen = <String?>[];
      var reads = 0;
      final listener =
          PublicAvatarService.watchPublicProfile(changes.stream, () async {
            if (++reads == 1) {
              return {
                'id': 'live',
                'privateChatUntilMs':
                    DateTime.now().millisecondsSinceEpoch + 100,
              };
            }
            if (reads == 2) {
              refreshing.complete();
              return renewal.future;
            }
            return null;
          }, playback: true).listen((data) {
            seen.add(data?['id'] as String?);
            if (seen.length == 1) first.complete();
          }, onError: denied.complete);
      addTearDown(listener.cancel);
      changes.add(true);
      await first.future;
      await refreshing.future;
      expect(seen, ['live', null]);
      renewal.complete({
        'id': 'live',
        'privateChatUntilMs': DateTime.now().millisecondsSinceEpoch + 60000,
      });
      await drain();
      expect(seen, ['live', null, 'live']);
      changes.add(true);
      expect(await denied.future, isA<PrivateChatUnavailable>());
      expect(seen, ['live', null, 'live', null]);
    },
  );

  test(
    'one live profile supplies the initial avatar and drops revoked viewer data',
    () async {
      final accounts = StreamController<String?>.broadcast(sync: true);
      final a = StreamController<Map<String, dynamic>?>.broadcast(sync: true);
      final b = StreamController<Map<String, dynamic>?>.broadcast(sync: true);
      String? viewer = 'a';
      final opened = <String?>[];
      final seen = <String?>[];
      final listener = PublicAvatarService.forViewer(
        accounts.stream,
        () => viewer,
        (uid) {
          opened.add(uid);
          return uid == 'a' ? a.stream : b.stream;
        },
      ).listen((row) => seen.add(row?['name'] as String?), onError: errors.add);
      accounts.add('a');
      a.add({'name': 'first'});
      a.add({'name': 'updated'});
      viewer = 'b';
      a.add({'name': 'late private data'});
      accounts.add('b');
      expect(a.hasListener, isFalse);
      b.add({'name': 'second'});
      expect(opened, ['a', 'b']);
      expect(seen, ['first', 'updated', null, 'second']);
      accounts.addError(StateError('auth unavailable'));
      expect(b.hasListener, isFalse);
      b.add({'name': 'late after loss of auth'});
      expect(errors, hasLength(1));
      expect(seen.last, 'second');
      await listener.cancel();
      expect(b.hasListener, isFalse);
      await Future.wait([accounts.close(), a.close(), b.close()]);
    },
  );

  test(
    'public playback discards outdated or denied reads and clears revoked data',
    () async {
      final reads = <Completer<Map<String, dynamic>?>>[];
      final seen = <String?>[];
      final listener = PublicAvatarService.watchPublicProfile(
        changes.stream,
        () {
          reads.add(Completer<Map<String, dynamic>?>());
          return reads.last.future;
        },
      ).listen((row) => seen.add(row?['id'] as String?), onError: errors.add);
      changes.add(false);
      changes.add(true);
      changes.add(true);
      expect(reads, hasLength(1));
      reads.single.complete(profile('revoked-during-read'));
      await drain();
      expect(seen, isEmpty);
      expect(reads, hasLength(2));
      reads.last.complete(profile('allowed'));
      await drain();
      expect(seen, ['allowed']);
      changes.add(true);
      expect(seen, ['allowed', null]);
      changes.addError(StateError('read permission denied'));
      reads.last.complete(profile('stale'));
      await drain();
      expect(errors, hasLength(1));
      expect(seen, ['allowed', null]);
      changes.add(true);
      reads.last.complete(null);
      await drain();
      expect(seen, ['allowed', null, null]);
      await listener.cancel();
      expect(changes.hasListener, isFalse);
    },
  );

  test(
    'Home reads a single first page and discards a read racing a publication change',
    () async {
      listen();
      expect(requests, isEmpty);
      changes.add(true);
      expect(requests, hasLength(1));
      changes.add(true);
      requests.single.complete(page(['revoked']));
      await drain();
      expect(requests, hasLength(2));
      requests.last.complete(page(['live']));
      await drain();
      expect(output.whereType<List<String>>(), [
        ['live'],
      ]);
      await subscription.cancel();
    },
  );

  testWidgets('closing the last listener retires a stalled page timeout', (
    tester,
  ) async {
    listen();
    changes.add(true);
    final other = feed.results.listen((_) {});
    unawaited(subscription.cancel());
    await tester.pump();
    expect(changes.hasListener, isTrue);
    expect(requests, hasLength(1));
    unawaited(other.cancel());
    await tester.pump();
    expect(changes.hasListener, isFalse);
    // Leave the transport unsettled. The widget binding checks for timers.
  });

  testWidgets('reopening does not wait for or reuse a cancelled request', (
    tester,
  ) async {
    listen();
    changes.add(true);
    unawaited(subscription.cancel());
    await tester.pump();
    subscription = feed.results.listen(
      (rows) => output.add(rows?.map((row) => row.id).toList()),
      onError: errors.add,
    );
    changes.add(true);
    await tester.pump();
    expect(requests, hasLength(2));
    requests.last.complete(page(['fresh']));
    await tester.pump();
    requests.first.completeError(StateError('late failure'));
    await tester.pump();
    expect(errors, isEmpty);
    expect(output.last, ['fresh']);
    unawaited(subscription.cancel());
    await tester.pump();
  });

  testWidgets('an active page retains its full 30 second timeout', (
    tester,
  ) async {
    listen();
    changes.add(true);
    await tester.pump(const Duration(seconds: 29));
    expect(errors, isEmpty);
    await tester.pump(const Duration(seconds: 1));
    expect(errors.single, isA<TimeoutException>());
    requests.single.complete(page(['late']));
    await tester.pump();
    expect(output.whereType<List<String>>(), isEmpty);
    unawaited(subscription.cancel());
    await tester.pump();
  });

  test(
    'search pauses at empty intermediate pages and discards old in-flight pages',
    () async {
      listen(oneRequestPerPage: true);
      changes.add(true);
      requests.single.complete(page([], 'continue-here'));
      await drain();
      expect(requests, hasLength(1));
      expect(output.last, isEmpty);
      expect(feed.hasMore, isTrue);
      feed.loadMore();
      expect(cursors, [null, 'continue-here']);
      requests.last.complete(page(['match'], 'next'));
      await drain();
      expect(output.last, ['match']);
      feed.loadMore();
      await subscription.cancel();
      requests.last.complete(page(['obsolete']));
      await drain();
      expect(output.last, ['match']);
      expect(feed.hasMore, isFalse);
      expect(requests, hasLength(3));
    },
  );

  test(
    'overlapping subscribers reuse only a live validated page and drop it on revocation or exit',
    () async {
      listen();
      changes.add(true);
      requests.single.complete(page(['live']));
      await drain();
      final copy = <List<String>?>[];
      final second = feed.results.listen(
        (rows) => copy.add(rows?.map((row) => row.id).toList()),
      );
      await drain();
      expect(copy.single, ['live']);
      expect(requests, hasLength(1));
      await subscription.cancel();
      changes.add(true);
      expect(feed.initialData, isNull);
      await drain();
      expect(copy.last, isNull);
      requests.last.complete(page(['new']));
      await drain();
      expect(copy.last, ['new']);
      await second.cancel();
      expect(feed.initialData, isNull);
    },
  );

  test(
    'confirmed empty survives the first revision on reload, until fresh data arrives',
    () async {
      String? stamp;
      final hint = PublicDirectoryEmptyHint(
        () => stamp,
        (value) => stamp = value,
      );
      listen(hint: hint);
      expect(feed.initialData, isNull);
      changes.add(true);
      requests[0].complete(page([], 'deleted'));
      await drain();
      expect(hint.hasConfirmedEmpty, isFalse);
      requests[1].complete(page([]));
      await drain();
      expect(hint.hasConfirmedEmpty, isTrue);
      await subscription.cancel();

      output.clear();
      listen(hint: hint);
      expect(feed.initialData, isEmpty);
      changes.add(true);
      await drain();
      expect(output, [
        <String>[],
      ]); // No spinner during mandatory first revalidation.
      requests[2].complete(page(['first']));
      await drain();
      expect(output.last, ['first']);
      expect(hint.hasConfirmedEmpty, isFalse);

      changes.add(true);
      await drain();
      expect(output.last, isNull);
      requests[3].complete(page([]));
      await drain();
      expect(hint.hasConfirmedEmpty, isTrue);
      changes.add(true);
      expect(hint.hasConfirmedEmpty, isFalse);
      requests[4].completeError(StateError('offline'));
      await drain();
      expect(errors, hasLength(1));
      await subscription.cancel();

      hint.confirm();
      listen(hint: hint);
      changes.add(true);
      requests[5].completeError(StateError('offline'));
      await drain();
      expect(hint.hasConfirmedEmpty, isFalse);
      expect(errors, hasLength(2));
      await subscription.cancel();
    },
  );

  test(
    'confirmed empty survives a ten-minute absence and rejects invalid timestamps',
    () {
      var now = DateTime.utc(2026, 1, 1);
      String? stamp;
      final hint = PublicDirectoryEmptyHint(
        () => stamp,
        (value) => stamp = value,
        now: () => now,
      );
      hint.confirm();
      now = now.add(const Duration(minutes: 10));
      expect(hint.hasConfirmedEmpty, isTrue);
      for (final value in [
        'invalid',
        now.add(const Duration(seconds: 1)).millisecondsSinceEpoch.toString(),
      ]) {
        stamp = value;
        expect(hint.hasConfirmedEmpty, isFalse);
        expect(stamp, isNull);
      }
    },
  );

  test(
    'first page is visible before demand and repeated scrolls share one request',
    () async {
      listen();
      changes.add(true);
      requests[0].complete(page(['a', 'b'], 'b'));
      await drain();
      expect(output.last, ['a', 'b']);
      expect(cursors, [null]);
      feed.loadMore();
      feed.loadMore();
      expect(cursors, [null, 'b']);
      requests[1].complete(page([], 'd')); // Both records are being deleted.
      await drain();
      expect(cursors, [null, 'b', 'd']);
      requests[2].complete(page(['e']));
      await drain();
      expect(output.last, ['a', 'b', 'e']);
      feed.loadMore();
      expect(requests, hasLength(3));
      await subscription.cancel();
    },
  );

  test(
    'revision hides revoked rows immediately and rejects queued stale pages',
    () async {
      listen();
      changes.add(true);
      requests[0].complete(page(['old'], 'old'));
      await drain();
      feed.loadMore();
      changes.add(true);
      changes.add(true);
      await drain();
      expect(output.last, isNull);
      expect(cursors, [null, 'old']);
      requests[1].complete(page(['stale']));
      await drain();
      expect(cursors, [null, 'old', null]);
      requests[2].complete(page(['current']));
      await drain();
      expect(output.last, ['current']);
      expect(
        output.whereType<List<String>>().expand((rows) => rows),
        isNot(contains('stale')),
      );
      await subscription.cancel();
    },
  );

  test(
    'search reads all pages only while subscribed; error permits a fresh retry',
    () async {
      listen(complete: true);
      changes.add(true);
      requests[0].complete(page(['a'], 'a'));
      await drain();
      expect(cursors, [null, 'a']);
      requests[1].completeError(StateError('offline'));
      await drain();
      expect(errors, hasLength(1));
      feed.retry();
      changes.add(true);
      requests[2].complete(page(['c'], 'c'));
      await drain();
      requests[3].complete(page(['z']));
      await drain();
      expect(output.last, ['c', 'z']);
      changes.add(true);
      await subscription.cancel();
      requests[4].complete(page(['obsolete'], 'obsolete'));
      await drain();
      expect(cursors.last, isNull);
      expect(requests, hasLength(5));
    },
  );

  test(
    'favorites resolve at most the first ten IDs, using directory order and public rows',
    () async {
      final requested = <String>[];
      Future<Map<String, dynamic>?> lookup(String id) async {
        requested.add(id);
        return id == 'private' ? null : profile(id);
      }

      expect(await PublicAvatarService.favoriteProfiles([], lookup), isEmpty);
      expect(requested, isEmpty);
      final rows = await PublicAvatarService.favoriteProfiles([
        'z',
        'a',
        'z',
        'private',
        'bad/id',
        '',
        '𐀀',
        '\uE000',
        'c',
        'd',
        'eleventh',
      ], lookup);
      expect(requested, ['a', 'c', 'd', 'private', 'z', '\uE000', '𐀀']);
      expect(rows.map((r) => r.id), ['a', 'c', 'd', 'z', '\uE000', '𐀀']);
    },
  );
}
