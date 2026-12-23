// Firebase platform fakes count actual listeners and callable requests.
// ignore_for_file: depend_on_referenced_packages
import 'dart:async';
import 'dart:convert';
import 'package:cloud_firestore_platform_interface/cloud_firestore_platform_interface.dart'
    as store;
import 'package:cloud_functions_platform_interface/cloud_functions_platform_interface.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_auth_platform_interface/firebase_auth_platform_interface.dart'
    as auth_platform;
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_core_platform_interface/test.dart';
import 'package:flutter/gestures.dart' show PointerScrollEvent;
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:plugin_platform_interface/plugin_platform_interface.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:video_player_platform_interface/video_player_platform_interface.dart';
import 'package:sunriza26/models/avatar_data.dart';
import 'package:sunriza26/widgets/avatar_bookmark.dart';
import 'package:sunriza26/widgets/hero_sound_button.dart';
import 'package:sunriza26/widgets/vertical_media_feed.dart';
import 'package:sunriza26/screens/private_avatar_screen.dart';
import 'package:sunriza26/screens/explore_screen.dart' show ExploreScreen;
import 'package:sunriza26/widgets/timeline_items_sheet.dart';
import 'package:sunriza26/theme/app_theme.dart';
import 'package:sunriza26/screens/favorites_screen.dart'
    show FavoriteAvatarReturn;
import 'package:sunriza26/services/public_avatar_service.dart'
    show PublicAvatarPages;
import 'package:sunriza26/services/feed_count_window.dart';
import 'package:sunriza26/services/feed_hero_lookahead.dart';
import 'package:sunriza26/services/localization_service.dart';
import 'package:sunriza26/services/owner_start_session.dart';
import 'package:sunriza26/services/private_favorite_access.dart';

class _GalleryVideo extends VideoPlayerPlatform {
  int players = 0;
  bool playing = false;
  Duration position = Duration.zero;
  @override
  Future<void> init() async {}
  @override
  Future<int?> createWithOptions(VideoCreationOptions options) async =>
      ++players;
  @override
  Stream<VideoEvent> videoEventsFor(int playerId) => Stream.value(
    VideoEvent(
      eventType: VideoEventType.initialized,
      duration: const Duration(seconds: 10),
      size: const Size(32, 32),
    ),
  );
  @override
  Future<void> play(int playerId) async => playing = true;
  @override
  Future<void> pause(int playerId) async => playing = false;
  @override
  Future<void> setLooping(int playerId, bool looping) async {}
  double? lastVolume;
  @override
  Future<void> setVolume(int playerId, double volume) async {
    lastVolume = volume;
  }

  @override
  Future<void> setPlaybackSpeed(int playerId, double speed) async {}
  @override
  Future<Duration> getPosition(int playerId) async => position;
  @override
  Future<void> seekTo(int playerId, Duration to) async => position = to;
  @override
  Widget buildViewWithOptions(VideoViewOptions options) =>
      const SizedBox.expand();
  @override
  Future<void> dispose(int playerId) async {}
}

class _LoginMetadata extends Fake implements UserMetadata {
  @override
  final DateTime lastSignInTime = DateTime.utc(2026, 12, 10);
}

class _HomeUser extends Fake
    with MockPlatformInterfaceMixin
    implements auth_platform.UserPlatform {
  @override
  String get uid => 'new-profile-owner';
  @override
  bool get isAnonymous => false;
  @override
  String get email => 'new@example.test';
  @override
  String? get displayName => null;
  @override
  String? get photoURL => null;
  @override
  bool get isEmailVerified => true;
  @override
  auth_platform.UserMetadata get metadata => _LoginMetadata();
}

class _HomeAuth extends auth_platform.FirebaseAuthPlatform {
  _HomeAuth({bool signedIn = true}) {
    _user = signedIn ? _HomeUser() : null;
  }
  static _HomeUser? _user;
  @override
  _HomeUser? get currentUser => _user;
  @override
  auth_platform.FirebaseAuthPlatform delegateFor({required FirebaseApp app}) =>
      this;
  @override
  auth_platform.FirebaseAuthPlatform setInitialValues({
    auth_platform.InternalUserDetails? currentUser,
    String? languageCode,
  }) => this;
  @override
  Stream<auth_platform.UserPlatform?> authStateChanges() =>
      Stream.value(currentUser);
  @override
  Stream<auth_platform.UserPlatform?> userChanges() =>
      Stream.value(currentUser);
}

class _GalleryFunctions extends FirebaseFunctionsPlatform {
  _GalleryFunctions() : super(null, 'us-central1');
  int opens = 0;
  final calls = <String, dynamic Function(dynamic)>{};
  Future<Map<String, dynamic>> Function(String)? media;
  final data = <String, dynamic>{
    'state': 'granted',
    'version': 'v1',
    'isOwner': true,
    'name': 'Verified gallery',
    'media': [
      {'key': 'photo', 'type': 'image'},
    ],
  };
  @override
  FirebaseFunctionsPlatform delegateFor({
    FirebaseApp? app,
    required String region,
  }) => this;
  @override
  HttpsCallablePlatform httpsCallable(
    String? origin,
    String name,
    HttpsCallableOptions options,
  ) {
    if (!calls.containsKey(name)) expectSync(name, 'avatarAccess');
    return _GalleryCall(this, name, options);
  }
}

class _GalleryCall extends HttpsCallablePlatform {
  _GalleryCall(this.backend, String name, HttpsCallableOptions options)
    : super(backend, null, name, options, null);
  final _GalleryFunctions backend;
  @override
  Future<dynamic> call([dynamic parameters]) async {
    if (backend.calls[name] case final answer?) return answer(parameters);
    if (parameters['action'] == 'media') {
      return backend.media!(parameters['key'] as String);
    }
    expectSync(parameters['action'], 'open');
    backend.opens++;
    return Map.of(backend.data);
  }
}

class _SwipeFrame extends Fake implements PrivateFeedPreview {
  _SwipeFrame(this.owner, this.id, this.grant);
  @override
  final OwnerLogin owner;
  @override
  final String id;
  @override
  final Map<String, dynamic> grant;
  @override
  String get key => 'photo';
  @override
  String get scope =>
      jsonEncode([owner.project, owner.uid, owner.login, id, grant['version']]);
  @override
  bool available = true;
  @override
  void finishSwipe() => available = false;
  @override
  void rememberHomeSelection(BuildContext context) => reloadSelections++;
  int reloadSelections = 0;
}

class _HomeData extends store.FirebaseFirestorePlatform {
  final accessDocuments = <String, Map<String, dynamic>?>{};
  final delayFirst = <String>{};
  final accessReads = <String, int>{};
  final accessChanges = StreamController<String>.broadcast();
  @override
  store.FirebaseFirestorePlatform delegateFor({
    required FirebaseApp app,
    required String databaseId,
  }) => this;
  @override
  store.DocumentReferencePlatform doc(String path) => _Document(this, path);
  @override
  store.CollectionReferencePlatform collection(String path) =>
      _Collection(this, path);
}

class _Collection extends store.CollectionReferencePlatform {
  _Collection(this.backend, String path) : super(backend, path);
  final _HomeData backend;
  @override
  store.DocumentReferencePlatform doc([String? id]) =>
      _Document(backend, '$path/$id');

  @override
  Stream<store.QuerySnapshotPlatform> snapshots({
    bool includeMetadataChanges = false,
    required store.ListenSource listenSource,
  }) => const Stream.empty();
}

class _Document extends store.DocumentReferencePlatform {
  _Document(this.backend, String path) : super(backend, path);
  final _HomeData backend;
  @override
  Stream<store.DocumentSnapshotPlatform> snapshots({
    bool includeMetadataChanges = false,
    required store.ListenSource listenSource,
  }) {
    if (backend.accessDocuments.containsKey(path)) {
      backend.accessReads.update(path, (n) => n + 1, ifAbsent: () => 1);
      store.DocumentSnapshotPlatform current() =>
          store.DocumentSnapshotPlatform(
            backend,
            path,
            backend.accessDocuments[path],
            store.InternalSnapshotMetadata(
              hasPendingWrites: false,
              isFromCache: false,
            ),
          );
      return Stream.multi((sink) {
        final sub = backend.accessChanges.stream
            .where((id) => id == path)
            .listen((_) => sink.addSync(current()));
        sink.onCancel = sub.cancel;
        if (!backend.delayFirst.contains(path)) sink.addSync(current());
      });
    }

    return const Stream.empty();
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final homeBackend = _HomeData();
  final server = _GalleryFunctions();
  setUp(() {
    server.opens = 0;
    server.calls.clear();
    server.media = null;
    server.data.addAll({
      'state': 'granted',
      'name': 'Verified gallery',
      'media': [
        {'key': 'photo', 'type': 'image'},
      ],
    });
    homeBackend.accessDocuments.clear();
    homeBackend.accessReads.clear();
    homeBackend.delayFirst.clear();
  });
  testWidgets(
    'a queued private favorite startup action cannot replace a newer photo or video choice',
    (tester) async {
      const id = 'private-favorite',
          scope = 'current-login-and-gallery-version';
      for (final photos in [true, false]) {
        final selections = <bool>[];
        final gallery = PrivateAvatarFeed(
          AvatarData.fromMap({'id': id, 'firstName': 'Private'}),
          photos,
          () => selections.add(!photos),
          (_) => const SizedBox.shrink(),
          AvatarFavoriteButton(
            id: id,
            favorites: AvatarFavorites(),
            onPressed: () async {},
            signedIn: true,
          ),
          accessScope: scope,
        );
        bool? pending = !photos;
        bool? read(String key) {
          expect(key, scope);
          return pending;
        }

        WidgetsBinding.instance.addPostFrameCallback((_) {
          gallery.applyStartupMode(!photos, pendingMode: read);
        });
        // The newer click reaches the authorized browser cover after Flutter
        // read its old startup action, but before the callback runs.
        pending = photos;
        await tester.pump();
        expect(selections, isEmpty);
        gallery.applyStartupMode(photos, pendingMode: read);
        expect(selections, isEmpty);
        pending = !photos;
        gallery.applyStartupMode(!photos, pendingMode: read);
        expect(selections, [!photos]);
        pending = null;
        gallery.applyStartupMode(!photos, pendingMode: read);
        expect(selections, [!photos, !photos]);
      }
    },
  );

  testWidgets(
    'a private owner-list card hands its confirmed zero and unliked heart to the first detail rail',
    (tester) async {
      setupFirebaseCoreMocks();
      await Firebase.initializeApp();
      auth_platform.FirebaseAuthPlatform.instance = _HomeAuth();
      store.FirebaseFirestorePlatform.instance = homeBackend;
      FirebaseFunctionsPlatform.instance = server;
      final owner = currentOwnerLogin()!;
      const id = 'owner-list-video';
      const totals = 'avatars/$id/community/feed';
      final heart = '$totals/viewers/${owner.uid}/hearts/entry';
      const signal = 'avatars/$id/accessState/current';
      final member = 'avatars/$id/avatarMembers/${owner.uid}';
      OwnerAvatarRow row(
        String key, {
        String? uid,
        bool confirmed = true,
        bool deleting = false,
      }) => OwnerAvatarRow.live(
        AvatarData.fromMap({
          'id': key,
          'userId': uid ?? owner.uid,
          'isPublic': false,
          'avatarImageUrl': 'https://example.test/portrait',
          'deleting': deleting,
        }, confirmedOwnerRow: confirmed),
      );
      final cards = [
        row(id),
        row('other', uid: 'somebody-else'),
        row('deleted', deleting: true),
        row('cached', confirmed: false),
      ];
      homeBackend.accessDocuments.addAll({
        signal: {'revision': 'v1'},
        member: null,
        totals: {'hearts': 0, 'comments': 0},
        heart: null,
      });
      homeBackend.delayFirst.add(heart);
      for (final excluded in ['other', 'deleted', 'cached']) {
        homeBackend.accessDocuments['avatars/$excluded/accessState/current'] = {
          'revision': 'v1',
        };
        homeBackend
                .accessDocuments['avatars/$excluded/avatarMembers/${owner.uid}'] =
            null;
      }
      final page = AvatarPageFeedCounts()..updateOwnerPage(owner, cards);
      addTearDown(page.clear);
      expect(FeedCountWindow.confirmed(id, private: true), isNull);
      await tester.pump();
      await tester.pump();
      final rail = FeedCountWindow.confirmed(id, private: true)!;
      expect(rail.counts, (hearts: 0, comments: 0));
      expect(rail.liked, isNull);
      final destination = FeedCountWindow()..update([id], private: (_) => true);
      expect(FeedCountWindow.confirmed(id, private: true), same(rail));
      homeBackend.accessChanges.add(heart);
      await tester.pump();
      expect(rail.liked, isFalse);
      expect(homeBackend.accessReads, {
        signal: 1,
        member: 1,
        totals: 1,
        heart: 1,
      });
      expect(server.opens, 1);
      expect(PrivateFavoriteAccess.confirmedGrant(owner, 'deleted'), isNull);
      final tap = FavoriteGrantHandoff.forTap(owner, id);
      page.clear();
      await tester.pump();
      expect(FeedCountWindow.confirmed(id, private: true), same(rail));
      expect(homeBackend.accessReads, {
        signal: 1,
        member: 1,
        totals: 1,
        heart: 1,
      });
      homeBackend.accessDocuments[member] = {'blocked': true};
      server.data['state'] = 'blocked';
      homeBackend.accessChanges.add(member);
      await tester.pump();
      await tester.pump();
      expect(FeedCountWindow.confirmed(id, private: true), isNull);
      tap.release();
      destination.clear();
      await tester.pump();
    },
  );
  testWidgets(
    'a granted private favorite shares its confirmed heart with the first detail, then releases it on withdrawal or logout',
    (tester) async {
      setupFirebaseCoreMocks();
      await Firebase.initializeApp();
      auth_platform.FirebaseAuthPlatform.instance = _HomeAuth();
      store.FirebaseFirestorePlatform.instance = homeBackend;
      FirebaseFunctionsPlatform.instance = server;
      final owner = currentOwnerLogin()!;
      final previousOwner = server.data['isOwner'];
      server.data['isOwner'] = false;
      addTearDown(() => server.data['isOwner'] = previousOwner);
      const id = 'another-members-favorite';
      const totals = 'avatars/$id/community/feed';
      final heart = '$totals/viewers/${owner.uid}/hearts/entry';
      const signal = 'avatars/$id/accessState/current';
      final member = 'avatars/$id/avatarMembers/${owner.uid}';
      homeBackend.accessDocuments.addAll({
        signal: {'revision': 'v1'},
        member: {'version': 'v1', 'joined': true},
        totals: {'hearts': 3, 'comments': 2},
        heart: {'liked': true},
      });
      homeBackend.delayFirst.addAll([signal, heart]);
      // The visible favorite row already listens to the access status.
      final row = PrivateFavoriteAccess.watch(owner, id).listen((_) {});
      final page = AvatarPageFeedCounts()..updatePrivateFavorites(owner, [id]);
      addTearDown(page.clear);
      await tester.pump();
      expect(homeBackend.accessReads, {signal: 1, member: 1});
      expect(FeedCountWindow.confirmed(id, private: true), isNull);

      homeBackend.accessChanges.add(signal);
      await tester.pump();
      await tester.pump();
      final rail = FeedCountWindow.confirmed(id, private: true)!;
      expect(rail.counts, (hearts: 3, comments: 2));
      expect(rail.liked, isNull);
      homeBackend.accessChanges.add(heart);
      await tester.pump();
      expect(rail.liked, isTrue);

      // A photo-only detail also receives the list's grant before it opens.
      final transfer = FavoriteGrantHandoff(owner, id, []);
      final destination = FeedCountWindow()..update([id], private: (_) => true);
      addTearDown(destination.clear);
      page.clear();
      unawaited(row.cancel());
      await tester.pump();
      expect(FeedCountWindow.confirmed(id, private: true), same(rail));
      expect(rail.liked, isTrue);
      expect(homeBackend.accessReads, {
        signal: 1,
        member: 1,
        totals: 1,
        heart: 1,
      });
      expect(server.opens, 1);

      page.updatePrivateFavorites(owner, [id]);
      transfer.release();
      destination.clear();
      server.data['state'] = 'blocked';
      homeBackend.accessDocuments[member] = {'blocked': true};
      homeBackend.accessChanges.add(member);
      await tester.pump();
      await tester.pump();
      expect(FeedCountWindow.confirmed(id, private: true), isNull);
      expect(homeBackend.accessReads[heart], 1);

      server.data['state'] = 'granted';
      homeBackend.accessDocuments[member] = {'version': 'v1', 'joined': true};
      homeBackend.accessChanges.add(member);
      await tester.pump();
      await tester.pump();
      expect(PrivateFavoriteAccess.confirmedGrant(owner, id), isNotNull);
      page.clear(); // The page closes or the app is suspended.
      await tester.runAsync(() => Future<void>.delayed(Duration.zero));
      await tester.pump();
      expect(PrivateFavoriteAccess.confirmedGrant(owner, id), isNull);

      homeBackend.delayFirst.clear();
      page.updatePrivateFavorites(owner, [id]);
      await tester.pump();
      await tester.pump();
      expect(FeedCountWindow.confirmed(id, private: true)!.liked, isTrue);
      final previousReads = Map.of(homeBackend.accessReads);
      final displayed = AvatarFavorites()
        ..bind(FirebaseAuth.instance.currentUser)
        ..accept({id});
      addTearDown(displayed.dispose);
      expect(displayed.selection(id), (
        selected: true,
        confirmed: true,
        saving: false,
      ));
      auth_platform.FirebaseAuthPlatform.instance = _HomeAuth(signedIn: false);
      expect(currentOwnerLogin(), isNull);
      expect(displayed.selection(id, previousCard: true), (
        selected: null,
        confirmed: false,
        saving: false,
      ));
      expect(displayed.ready, isFalse);
      page.updatePrivateFavorites(owner, [id]);
      await tester.runAsync(() => Future<void>.delayed(Duration.zero));
      await tester.pump();
      expect(PrivateFavoriteAccess.confirmedGrant(owner, id), isNull);
      expect(homeBackend.accessReads, previousReads);
    },
  );
  testWidgets(
    'a list tap pins only the chosen private gallery and releases its proof on withdrawal',
    (tester) async {
      setupFirebaseCoreMocks();
      await Firebase.initializeApp();
      auth_platform.FirebaseAuthPlatform.instance = _HomeAuth();
      store.FirebaseFirestorePlatform.instance = homeBackend;
      FirebaseFunctionsPlatform.instance = server;
      final owner = currentOwnerLogin()!;
      const id = 'private-video';
      const signal = 'avatars/$id/accessState/current';
      final member = 'avatars/$id/avatarMembers/${owner.uid}';
      homeBackend.accessDocuments[signal] = {'revision': 'v1'};
      homeBackend.accessDocuments[member] = {'version': 'v1', 'joined': true};
      server.data['media'] = [
        {'key': 'clip', 'type': 'video'},
      ];
      final tap = FavoriteGrantHandoff.forTap(owner, id);
      await tester.pump();
      await tester.pump();
      expect(await tap.tapStatus, 'granted');
      expect(
        PrivateFavoriteAccess.confirmedGallery(owner, id)?['media'],
        server.data['media'],
      );
      final next = FavoriteGrantHandoff(owner, id, []);
      tap.release(transfer: true);
      expect(homeBackend.accessReads, {signal: 1, member: 1});
      expect(server.opens, 1);
      expect(PrivateFavoriteAccess.confirmedGrant(owner, id), isNotNull);
      server.data['state'] = 'blocked';
      homeBackend.accessDocuments[member]!['blocked'] = true;
      homeBackend.accessChanges.add(member);
      await tester.pump();
      await tester.pump();
      expect(PrivateFavoriteAccess.confirmedGallery(owner, id), isNull);
      expect(PrivateFavoriteAccess.mediaProof(owner, id), isNull);
      next.release();
    },
  );

  for (final direct in [true, false]) {
    testWidgets(
      'a passwordless guest can open the scoped timeline until the gallery is protected (direct=$direct)',
      (tester) async {
        setupFirebaseCoreMocks();
        await Firebase.initializeApp();
        SharedPreferences.setMockInitialValues({});
        auth_platform.FirebaseAuthPlatform.instance = _HomeAuth(
          signedIn: false,
        );
        store.FirebaseFirestorePlatform.instance = homeBackend;
        FirebaseFunctionsPlatform.instance = server;
        const id = 'guest-timeline';
        const signal = 'avatars/$id/accessState/current';
        homeBackend.accessDocuments['publicAvatarDirectory/changes'] = {
          'revision': 'one',
        };
        homeBackend.accessDocuments[signal] = {'revision': 'v1'};
        server.data.addAll({
          'guest': true,
          'isOwner': false,
          'version': 'v1',
          'media': [],
        });
        addTearDown(() => server.data.remove('guest'));
        server.calls['getPublicAvatars'] = (_) => {
          'items': [
            if (!direct) {'id': id, 'isPublic': false},
          ],
        };
        final reads = <String>[];
        server.calls['getMediaTimelineOffers'] = (params) {
          reads.add(params['avatarId'] as String);
          return {'items': []};
        };
        server.calls['campaignMediaCheckout'] = (_) => {'items': []};
        server.calls['timelineAdAction'] = (_) => {'next': null};

        await tester.pumpWidget(
          ChangeNotifierProvider<LocalizationService>(
            create: (_) => LocalizationService(),
            child: MaterialApp(
              theme: ThemeData(extensions: [AppGradients.defaultDark()]),
              home: ExploreScreen(
                publicEntry: direct,
                initialAvatarId: direct ? id : null,
              ),
            ),
          ),
        );
        await tester.pump();
        await tester.pump();
        if (!direct) {
          // Private entries must not appear in random discovery. A visitor can
          // still open a shared link from that screen.
          await tester.pumpAndSettle();
          expect(find.byIcon(Icons.timeline), findsNothing);
          expect(reads, isEmpty);
          Navigator.of(tester.element(find.byType(ExploreScreen))).push(
            MaterialPageRoute<void>(
              builder: (_) =>
                  const ExploreScreen(publicEntry: true, initialAvatarId: id),
            ),
          );
          await tester.pumpAndSettle();
        }
        await tester.tap(find.byIcon(Icons.timeline));
        await tester.pumpAndSettle();
        final sheet = tester.widget<TimelineItemsSheet>(
          find.byType(TimelineItemsSheet),
        );
        expect(sheet.avatarId, id);
        expect(jsonDecode(sheet.view!.version), [
          Firebase.app().options.projectId,
          null,
          null,
          id,
          'v1',
        ]);
        expect(reads, [id]);

        server.data['version'] = 'v2';
        homeBackend.accessDocuments[signal] = {'revision': 'v2'};
        homeBackend.accessChanges.add(signal);
        await tester.pump();
        await tester.pumpAndSettle();
        expect(find.byType(TimelineItemsSheet), findsNothing);
        await tester.tap(find.byIcon(Icons.timeline));
        await tester.pumpAndSettle();
        expect(
          tester
              .widget<TimelineItemsSheet>(find.byType(TimelineItemsSheet))
              .view!
              .version,
          contains('v2'),
        );

        server.data['state'] = 'guest';
        homeBackend.accessDocuments[signal] = {'revision': 'protected'};
        homeBackend.accessChanges.add(signal);
        await tester.pump();
        await tester.pumpAndSettle();
        expect(find.byType(TimelineItemsSheet), findsNothing);
        expect(find.byIcon(Icons.timeline), findsNothing);
        expect(reads, [id, id]);
        await tester.pumpWidget(const SizedBox());
      },
    );
  }
  testWidgets(
    'a passwordless nonmember gallery is granted without joining and closes when a password is set',
    (tester) async {
      setupFirebaseCoreMocks();
      await Firebase.initializeApp();
      auth_platform.FirebaseAuthPlatform.instance = _HomeAuth();
      store.FirebaseFirestorePlatform.instance = homeBackend;
      FirebaseFunctionsPlatform.instance = server;
      const id = 'passwordless-home';
      final owner = currentOwnerLogin()!;
      final signal = 'avatars/$id/accessState/current';
      final member = 'avatars/$id/avatarMembers/${owner.uid}';
      homeBackend.accessDocuments[signal] = {'revision': 'v1'};
      homeBackend.accessDocuments[member] = {};
      server.data.addAll({
        'version': 'v1',
        'isOwner': false,
        'passwordless': true,
      });
      final window = PrivateHomeNeighbor()..select([], visible: id);
      final reader = PrivateFavoriteAccess.watch(
        owner,
        id,
        neighbor: window,
      ).listen((_) {});
      await tester.pump();
      await tester.pump();
      await tester.pumpWidget(
        ChangeNotifierProvider<LocalizationService>.value(
          value: LocalizationService(),
          child: MaterialApp(
            home: PrivateAvatarScreen(
              id: id,
              inHomeNavigation: true,
              feedBuilder: (grant) => Text(grant.avatar.firstName),
            ),
          ),
        ),
      );
      await tester.pump();
      expect(find.text('Verified gallery'), findsOneWidget);
      expect(server.opens, 1);
      expect(
        PrivateFavoriteAccess.confirmedGallery(owner, id)?['passwordless'],
        true,
      );
      expect(homeBackend.accessDocuments[member], isEmpty);

      server.data.remove('passwordless');
      server.data['state'] = 'password';
      homeBackend.accessDocuments[signal] = {'revision': 'v2'};
      homeBackend.accessChanges.add(signal);
      await tester.pump();
      await tester.pump();
      expect(PrivateFavoriteAccess.mediaProof(owner, id), isNull);
      expect(find.text('Verified gallery'), findsNothing);
      expect(find.byType(TextField), findsOneWidget);
      await tester.pumpWidget(const SizedBox.shrink());
      unawaited(reader.cancel());
      await tester.pump();
    },
  );

  for (final (source, fromSwipe) in [
    ('Home', false),
    ('Home', true),
    ('Favorites', true),
    ('Favorites', false),
  ]) {
    testWidgets(
      '$source ${fromSwipe ? "swipe" : "refresh"} reuses the visible grant until its source or membership changes',
      (tester) async {
        setupFirebaseCoreMocks();
        await Firebase.initializeApp();
        auth_platform.FirebaseAuthPlatform.instance = _HomeAuth();
        store.FirebaseFirestorePlatform.instance = homeBackend;
        FirebaseFunctionsPlatform.instance = server;
        final owned = source == 'Home' || fromSwipe;
        server.data['isOwner'] = owned;
        const id = 'private-neighbor';
        final owner = currentOwnerLogin()!;
        const signal = 'avatars/$id/accessState/current';
        final member = 'avatars/$id/avatarMembers/${owner.uid}';
        homeBackend.accessDocuments[signal] = {
          'revision': 'v1',
          'sourceRevision': 'old',
        };
        homeBackend.accessDocuments[member] = {'joined': true, 'version': 'v1'};
        final window = PrivateHomeNeighbor()
          ..select(fromSwipe ? [id] : [], visible: fromSwipe ? null : id);
        final states = <String?>[];
        var watch = PrivateFavoriteAccess.watch(
          owner,
          id,
          neighbor: window,
        ).listen(states.add);
        await tester.pump();
        await tester.pump();
        expect(homeBackend.accessReads, {signal: 1, member: 1});
        expect(states, [
          null,
          'granted',
        ], reason: 'checked ${server.opens} opens');
        expect(server.opens, 1);
        final grant = PrivateFavoriteAccess.confirmedGallery(owner, id)!;
        expect(await PrivateFavoriteAccess.isOwnedFavorite(owner, id), owned);
        expect(
          await PrivateFavoriteAccess.isOwnedFavorite(
            owner,
            id,
            isPublic: true,
          ),
          isFalse,
        );
        expect(
          await PrivateFavoriteAccess.isOwnedFavorite(
            owner,
            id,
            rowOwner: 'another-owner',
          ),
          isFalse,
        );
        expect(server.opens, 1);
        final frame = _SwipeFrame(owner, id, grant);
        FavoriteAvatarReturn? returnFromPublic;
        if (source == 'Favorites' && fromSwipe) {
          returnFromPublic =
              FavoriteAvatarReturn(
                owner,
                'public-favorite',
                PublicAvatarPages(
                  () => const Stream.empty(),
                  (_) async => (items: <AvatarData>[], next: null),
                ),
              )..keepConfirmedNeighbors([
                id,
                'unverified-neighbor',
              ], ownerPortrait: (_) => 'verified-cover');
          unawaited(watch.cancel());
          returnFromPublic.releaseAfterBuild();
          await tester.pump();
          expect(returnFromPublic.confirmedName(id), 'Verified gallery');
          expect(
            returnFromPublic.confirmedPortraitRevision(id),
            OwnerAvatarRow.photoRevision(id, 'verified-cover'),
          );
          expect(
            returnFromPublic.confirmedPortraitRevision('unverified-neighbor'),
            isNull,
          );
          expect(returnFromPublic.confirmedName('unverified-neighbor'), isNull);
          expect(homeBackend.accessReads, {signal: 1, member: 1});
          expect(server.opens, 1);
        }
        if (source == 'Favorites') {
          // A real replacement may dispose the old route before the new route
          // has its profile, private file, and access subscription.
          final transfer = FavoriteGrantHandoff(owner, id, []);
          unawaited(watch.cancel());
          await tester.pump();
          final nextWindow = PrivateHomeNeighbor()..select([], visible: id);
          watch = PrivateFavoriteAccess.watch(
            owner,
            id,
            neighbor: nextWindow,
          ).listen(states.add);
          transfer.release(transfer: true);
          await tester.pump();
          expect(
            PrivateFavoriteAccess.confirmedGallery(owner, id),
            same(grant),
          );
        } else {
          window.select([], visible: id);
        }
        await tester.pumpWidget(
          ChangeNotifierProvider<LocalizationService>(
            create: (_) => LocalizationService(),
            child: MaterialApp(
              home: PrivateAvatarScreen(
                id: id,
                inHomeNavigation: source == 'Home',
                fromFavorites: source == 'Favorites',
                swipeFrame: fromSwipe ? frame : null,
                feedBuilder: (grant) => Text(grant.avatar.firstName),
              ),
            ),
          ),
        );
        await tester.pump();
        expect(find.text('Verified gallery'), findsOneWidget);
        if (fromSwipe) {
          expect(
            frame.reloadSelections,
            greaterThan(0),
            reason:
                'the first visible selected frame must be resumable before the full widget mounts',
          );
        }
        homeBackend.accessChanges.add(signal);
        homeBackend.accessChanges.add(member);
        await tester.pump();
        expect(server.opens, 1);
        expect(homeBackend.accessReads, {signal: 1, member: 1});

        homeBackend.accessDocuments[signal]!['sourceRevision'] = 'edited';
        server.data['name'] = 'Edited gallery';
        homeBackend.accessChanges.add(signal);
        await tester.pump();
        await tester.pump();
        expect(server.opens, greaterThan(1));
        expect(find.text('Edited gallery'), findsOneWidget);
        expect(returnFromPublic?.confirmedName(id), isNull);
        expect(returnFromPublic?.confirmedPortraitRevision(id), isNull);
        if (fromSwipe) expect(frame.available, isFalse);
        homeBackend.accessDocuments[member]!['blocked'] = true;
        server.data['state'] = 'blocked';
        homeBackend.accessChanges.add(member);
        await tester.pump();
        await tester.pump();
        expect(find.text('Edited gallery'), findsNothing);
        expect(find.text('access.blocked'), findsOneWidget);
        expect(returnFromPublic?.confirmedName(id), isNull);
        expect(returnFromPublic?.confirmedPortraitRevision(id), isNull);
        returnFromPublic?.release();
        await tester.pumpWidget(const SizedBox.shrink());
        unawaited(watch.cancel());
        await tester.pump();
        homeBackend.accessDocuments.clear();
        homeBackend.accessReads.clear();
        homeBackend.delayFirst.clear();
      },
    );
  }

  for (final type in ['image', 'video']) {
    testWidgets(
      'Home keeps a granted $type mounted when scrolling away and back',
      (tester) async {
        setupFirebaseCoreMocks();
        await Firebase.initializeApp();
        auth_platform.FirebaseAuthPlatform.instance = _HomeAuth();
        store.FirebaseFirestorePlatform.instance = homeBackend;
        FirebaseFunctionsPlatform.instance = server;
        final previous = VideoPlayerPlatform.instance;
        final video = VideoPlayerPlatform.instance = _GalleryVideo();
        addTearDown(() => VideoPlayerPlatform.instance = previous);
        final owner = currentOwnerLogin()!;
        final id = 'home-return-$type';
        final member = 'avatars/$id/avatarMembers/${owner.uid}';
        homeBackend.accessDocuments['avatars/$id/accessState/current'] = {
          'revision': 'v1',
        };
        homeBackend.accessDocuments[member] = {'joined': true, 'version': 'v1'};
        server.data['media'] = [
          {'key': 'hero', 'type': type},
        ];
        final photos = type == 'image';
        final bytes = photos
            ? 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNw6TgDAAKsAZkaoN/PAAAAAElFTkSuQmCC'
            : 'AA==';
        var reads = 0;
        server.media = (key) async {
          reads++;
          return {
            'generation': 'g1',
            'bytes': bytes,
            'length': base64Decode(bytes).length,
            'mime': photos ? 'image/png' : 'video/webm',
          };
        };
        final tap = FavoriteGrantHandoff.forTap(owner, id);
        await tester.pump();
        expect(await tap.tapStatus, 'granted');
        final media = PrivateHomeMedia();
        final active = ValueNotifier(true);
        final controller = PageController();
        final pagerKey = GlobalKey<AvatarMediaPagesState>();
        addTearDown(controller.dispose);
        Widget pages(Widget? selected) => Scaffold(
          body: AvatarMediaPages(
            key: pagerKey,
            controller: controller,
            itemCount: 2,
            index: active.value ? 0 : 1,
            pageKey: (index) => ValueKey(index),
            paintWheelNeighbors: true,
            onSettled: (index) => active.value = index == 0,
            itemBuilder: (_, index) => index == 1
                ? const Center(child: Text('public'))
                : selected ??
                      media.neighbor(owner, id, photos) ??
                      const Text('lost'),
          ),
        );
        await tester.pumpWidget(
          ChangeNotifierProvider<LocalizationService>(
            create: (_) => LocalizationService(),
            child: MaterialApp(
              home: ValueListenableBuilder<bool>(
                valueListenable: active,
                builder: (_, current, _) => current
                    ? PrivateAvatarScreen(
                        id: id,
                        homeMedia: media,
                        inHomeNavigation: true,
                        homePhotos: photos,
                        feedBuilder: (grant) => pages(
                          HeroSoundScope(
                            avatarId: id,
                            child: grant.hero((_) {}),
                          ),
                        ),
                      )
                    : pages(null),
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();
        final photo = photos ? tester.element(find.byType(Image)) : null;
        if (photo != null) {
          await tester.runAsync(
            () => precacheImage(
              tester.widget<Image>(find.byType(Image)).image,
              photo,
            ),
          );
          await tester.pumpAndSettle();
        } else {
          video.position = const Duration(seconds: 3);
        }
        final other = tester.element(find.text('public', skipOffstage: false));
        for (final current in [false, true, false, true]) {
          media.prune();
          await tester.sendEventToBinding(
            PointerScrollEvent(
              position: const Offset(300, 250),
              scrollDelta: Offset(0, current ? -350 : 350),
            ),
          );
          await tester.pump(const Duration(milliseconds: 16));
          await tester.pumpAndSettle();
          expect(active.value, current);
          expect(
            tester.element(find.text('public', skipOffstage: false)),
            same(other),
          );
          expect(find.text('lost', skipOffstage: false), findsNothing);
          expect(reads, 1);
          if (photo != null) {
            expect(
              tester.element(find.byType(Image, skipOffstage: false)),
              same(photo),
            );
          } else {
            expect(video.players, 1);
            expect(video.playing, current);
            expect(video.position, const Duration(seconds: 3));
          }
        }
        server.data['state'] = 'blocked';
        homeBackend.accessDocuments[member]!['blocked'] = true;
        homeBackend.accessChanges.add(member);
        await tester.pumpAndSettle();
        expect(media.neighbor(owner, id, photos), isNull);
        await tester.pumpWidget(const SizedBox.shrink());
        tap.release();
        await tester.pump(const Duration(seconds: 2));
      },
    );
  }

  for (final first in ['preload', 'foreground', 'completed', 'revoked']) {
    testWidgets('private Home video handoff, $first first', (tester) async {
      setupFirebaseCoreMocks();
      await Firebase.initializeApp();
      auth_platform.FirebaseAuthPlatform.instance = _HomeAuth();
      store.FirebaseFirestorePlatform.instance = homeBackend;
      FirebaseFunctionsPlatform.instance = server;
      final previous = VideoPlayerPlatform.instance;
      final video = VideoPlayerPlatform.instance = _GalleryVideo();
      addTearDown(() => VideoPlayerPlatform.instance = previous);
      final owner = currentOwnerLogin()!;
      final id = 'video-handoff-$first';
      final member = 'avatars/$id/avatarMembers/${owner.uid}';
      homeBackend.accessDocuments['avatars/$id/accessState/current'] = {
        'revision': 'v1',
      };
      homeBackend.accessDocuments[member] = {'joined': true, 'version': 'v1'};
      server.data['media'] = [
        {'key': 'clip', 'type': 'video'},
      ];
      final file = Completer<Map<String, dynamic>>();
      final reads = <Object?>[];
      server.calls['avatarAccess'] = (args) {
        if (args['action'] == 'open') return Map.of(server.data);
        expectSync(args['action'], 'media');
        expectSync(args['key'], 'clip');
        reads.add(args['knownGeneration']);
        if (args['knownGeneration'] == 'g1') {
          return {
            'generation': 'g1',
            'unchanged': true,
            'length': 1,
            'mime': 'video/webm',
          };
        }
        return file.future;
      };
      final tap = FavoriteGrantHandoff.forTap(owner, id);
      await tester.pump();
      expect(await tap.tapStatus, 'granted');
      final lease = FeedHeroLease();
      Future<PrivateFeedPreview?> preload() =>
          preparePrivateFeedHero(id, owner, lease, (_) {}, home: true);
      void complete() => file.complete({
        'generation': 'g1',
        'length': 1,
        'bytes': 'AA==',
        'mime': 'video/webm',
      });
      final warm = first == 'foreground' ? null : preload();
      await tester.pump();
      if (first == 'completed') {
        complete();
        await tester.pump();
        await warm;
      }
      await tester.pumpWidget(
        ChangeNotifierProvider<LocalizationService>(
          create: (_) => LocalizationService(),
          child: MaterialApp(
            home: PrivateAvatarScreen(
              id: id,
              inHomeNavigation: true,
              homePhotos: false,
              feedBuilder: (grant) => Scaffold(
                body: HeroSoundScope(avatarId: id, child: grant.hero((_) {})),
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      final preparation = warm ?? preload();
      await tester.pump();
      lease.release();
      // The visible card must survive the old preloader's two-second expiry.
      await tester.pump(const Duration(seconds: 3));
      if (first == 'revoked') {
        server.data['state'] = 'blocked';
        homeBackend.accessDocuments[member]!['blocked'] = true;
        homeBackend.accessChanges.add(member);
        await tester.pumpAndSettle();
        expect(PrivateFavoriteAccess.mediaProof(owner, id), isNull);
      }
      if (!file.isCompleted) complete();
      await tester.pumpAndSettle();
      await preparation;
      expect(reads, [null, if (first == 'completed') 'g1']);
      expect(video.players, first == 'revoked' ? 0 : 1);
      await tester.pumpWidget(const SizedBox.shrink());
      tap.release();
      await tester.pump(const Duration(seconds: 2));
    });
  }

  testWidgets(
    'a private Home video pauses behind another tab or route and resumes the same file and position',
    (tester) async {
      setupFirebaseCoreMocks();
      await Firebase.initializeApp();
      auth_platform.FirebaseAuthPlatform.instance = _HomeAuth();
      store.FirebaseFirestorePlatform.instance = homeBackend;
      FirebaseFunctionsPlatform.instance = server;
      const id = 'private-video';
      final owner = currentOwnerLogin()!;
      homeBackend.accessDocuments['avatars/$id/accessState/current'] = {
        'revision': 'v1',
      };
      homeBackend.accessDocuments['avatars/$id/avatarMembers/${owner.uid}'] = {
        'joined': true,
        'version': 'v1',
      };
      server.data['media'] = [
        {'key': 'clip', 'type': 'video'},
      ];
      final file = Completer<Map<String, dynamic>>();
      var reads = 0;
      server.media = (key) {
        expect(key, 'clip');
        reads++;
        return file.future;
      };
      final previous = VideoPlayerPlatform.instance;
      final video = VideoPlayerPlatform.instance = _GalleryVideo();
      addTearDown(() => VideoPlayerPlatform.instance = previous);
      final visible = ValueNotifier(true);
      final nav = GlobalKey<NavigatorState>();
      await tester.pumpWidget(
        ChangeNotifierProvider<LocalizationService>(
          create: (_) => LocalizationService(),
          child: MaterialApp(
            navigatorKey: nav,
            home: ValueListenableBuilder<bool>(
              valueListenable: visible,
              builder: (_, shown, child) =>
                  TickerMode(enabled: shown, child: child!),
              child: PrivateAvatarScreen(
                id: id,
                inHomeNavigation: true,
                homePhotos: false,
                feedBuilder: (grant) => Scaffold(
                  body: HeroSoundScope(avatarId: id, child: grant.hero((_) {})),
                ),
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(reads, 1);
      visible.value = false;
      await tester.pump();
      file.complete({
        'generation': 'g1',
        'bytes': 'AA==',
        'length': 1,
        'mime': 'video/webm',
      });
      await tester.pumpAndSettle();
      expect(video.players, 1);
      expect(video.playing, false);
      visible.value = true;
      await tester.pump();
      expect(video.playing, true);
      video.position = const Duration(milliseconds: 2460);
      expect(video.lastVolume, 0);
      await tester.tap(find.byTooltip('hero.unmute'));
      await tester.pump();
      expect(video.lastVolume, 1);
      visible.value = false;
      await tester.pump();
      expect(video.playing, false);
      expect(video.lastVolume, 0);
      visible.value = true;
      await tester.pump();
      expect(video.playing, true);
      expect(video.lastVolume, 1);
      expect(find.byTooltip('hero.mute'), findsOneWidget);
      unawaited(
        nav.currentState!.push<void>(
          MaterialPageRoute(builder: (_) => const Scaffold()),
        ),
      );
      await tester.pumpAndSettle();
      expect(video.playing, false);
      expect(video.lastVolume, 0);
      nav.currentState!.pop();
      await tester.pumpAndSettle();
      expect(video.playing, true);
      expect(video.lastVolume, 1);
      await tester.tap(find.byTooltip('hero.mute'));
      await tester.pump();
      expect(video.lastVolume, 0);
      expect(video.position, const Duration(milliseconds: 2460));
      expect(video.players, 1);
      expect(reads, 1);
      await tester.pumpWidget(const SizedBox());
      await tester.pumpAndSettle();
      visible.dispose();
    },
  );

  testWidgets(
    'a private photo stays through video cancellation and until the next carousel photo paints',
    (tester) async {
      setupFirebaseCoreMocks();
      await Firebase.initializeApp();
      auth_platform.FirebaseAuthPlatform.instance = _HomeAuth();
      store.FirebaseFirestorePlatform.instance = homeBackend;
      FirebaseFunctionsPlatform.instance = server;
      const id = 'private-media';
      final owner = currentOwnerLogin()!;
      homeBackend.accessDocuments['avatars/$id/accessState/current'] = {
        'revision': 'v1',
      };
      homeBackend.accessDocuments['avatars/$id/avatarMembers/${owner.uid}'] = {
        'joined': true,
        'version': 'v1',
      };
      server.data['media'] = [
        {'key': 'photo', 'type': 'image'},
        {'key': 'clip', 'type': 'video'},
        {'key': 'next-photo', 'type': 'image'},
      ];
      final nextPhoto = Completer<Map<String, dynamic>>();
      final videos = <Completer<Map<String, dynamic>>>[];
      int photoReads = 0, nextPhotoReads = 0;
      final modeRequests = <bool>[];
      late Map<String, dynamic> photoData;
      server.media = (key) async {
        if (key == 'next-photo') {
          nextPhotoReads++;
          return nextPhoto.future;
        }
        if (key == 'clip') {
          final read = Completer<Map<String, dynamic>>();
          videos.add(read);
          return read.future;
        }
        expect(key, 'photo');
        photoReads++;
        const png =
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNw6TgDAAKsAZkaoN/PAAAAAElFTkSuQmCC';
        return photoData = {
          'generation': '1',
          'bytes': png,
          'length': base64Decode(png).length,
          'mime': 'image/png',
        };
      };
      await tester.pumpWidget(
        ChangeNotifierProvider<LocalizationService>(
          create: (_) => LocalizationService(),
          child: MaterialApp(
            home: PrivateAvatarScreen(
              id: id,
              inHomeNavigation: true,
              homePhotos: true,
              onMemberMode: (avatar, photos, scope) {
                expect(avatar.id, id);
                expect(jsonDecode(scope), [
                  owner.project,
                  owner.uid,
                  owner.login,
                  id,
                  'v1',
                ]);
                modeRequests.add(photos);
              },
              feedBuilder: (grant) => Scaffold(
                body: Column(
                  children: [
                    TextButton(
                      onPressed: grant.switchMode,
                      child: const Text('switch'),
                    ),
                    Expanded(child: grant.hero((_) {})),
                  ],
                ),
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(
        find.text('switch'),
        findsOneWidget,
        reason:
            'gallery opens ${server.opens}, photos $photoReads, widgets ${tester.widgetList<Text>(find.byType(Text)).map((w) => w.data)}',
      );
      expect(
        find.byType(Image),
        findsOneWidget,
        reason:
            'gallery opens ${server.opens}, photos $photoReads, videos ${videos.length}',
      );
      final photo = tester.element(find.byType(Image));
      await tester.runAsync(() async {
        await precacheImage(
          tester.widget<Image>(find.byType(Image)).image,
          photo,
        );
      });
      await tester.pumpAndSettle();
      await tester.tap(find.text('switch'));
      await tester.pumpAndSettle();
      expect(videos, hasLength(1));
      expect(modeRequests, [false]);
      expect(tester.element(find.byType(Image)), same(photo));
      await tester.tap(find.text('switch'));
      await tester.pumpAndSettle();
      expect(modeRequests, [false, true]);
      videos.first.completeError(StateError('obsolete request'));
      await tester.pump();
      expect(tester.element(find.byType(Image)), same(photo));
      expect(photoReads, 1);
      await tester.pump(const Duration(seconds: 2));
      await tester.pumpAndSettle();
      expect(nextPhotoReads, 1);
      expect(tester.element(find.byType(Image)), same(photo));
      nextPhoto.complete(photoData);
      await tester.pump();
      await tester.pump();
      final next = tester.elementList(find.byType(Image)).last;
      await tester.runAsync(() async {
        await precacheImage((next.widget as Image).image, next);
      });
      await tester.pumpAndSettle();
      expect(tester.element(find.byType(Image)), isNot(same(photo)));
      expect(photo.mounted, isFalse);
      await tester.tap(find.text('switch'));
      await tester.pumpAndSettle();
      videos.last.completeError(StateError('selected file unavailable'));
      await tester.pumpAndSettle();
      expect(find.byType(Image), findsNothing);
      expect(find.byIcon(Icons.broken_image_outlined), findsOneWidget);
      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pump(const Duration(seconds: 2));
      expect(tester.takeException(), isNull);
      homeBackend.accessDocuments.clear();
      homeBackend.accessReads.clear();
      homeBackend.delayFirst.clear();
    },
  );
}
