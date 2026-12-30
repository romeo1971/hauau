// Firebase plugins expose test doubles through their platform interfaces.
// ignore_for_file: depend_on_referenced_packages

import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:firebase_storage/firebase_storage.dart';
import 'package:sunriza26/services/user_service.dart';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions_platform_interface/cloud_functions_platform_interface.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_auth_platform_interface/firebase_auth_platform_interface.dart'
    as auth_platform;
import 'package:cloud_firestore_platform_interface/cloud_firestore_platform_interface.dart'
    as store;
import 'package:firebase_core_platform_interface/test.dart';
import 'package:firebase_core_platform_interface/firebase_core_platform_interface.dart'
    show MethodChannelFirebase, MethodChannelFirebaseApp;
import 'package:plugin_platform_interface/plugin_platform_interface.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_inappwebview/flutter_inappwebview.dart'
    show
        InAppWebViewPlatform,
        PlatformInAppWebViewWidget,
        PlatformInAppWebViewWidgetCreationParams;
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:sunriza26/auth_gate.dart';
import 'package:sunriza26/screens/auth_screen.dart';
import 'package:sunriza26/screens/home_navigation_screen.dart';
import 'package:sunriza26/screens/avatar_list_screen.dart'
    show AvatarListScreen;
import 'package:sunriza26/screens/moments_screen.dart' show MomentsScreen;
import 'package:sunriza26/widgets/home_tab_bar.dart';
import 'package:sunriza26/widgets/avatar_embed.dart';
import 'package:sunriza26/widgets/avatar_community.dart';
import 'package:sunriza26/widgets/embed_community.dart';
import 'package:sunriza26/screens/explore_screen.dart' show ExploreScreen;
import 'package:sunriza26/screens/deferred_avatar_chat.dart'
    show publicFeedRoute;
import 'package:sunriza26/services/private_favorite_access.dart'
    show FavoriteGrantHandoff;
import 'package:sunriza26/services/hero_media_preference.dart';
import 'package:sunriza26/screens/favorites_screen.dart' show FavoritesScreen;
import 'package:sunriza26/models/avatar_data.dart';
import 'package:sunriza26/services/public_avatar_service.dart';
import 'package:sunriza26/screens/private_avatar_screen.dart'
    show PrivateAvatarScreen, HomeDiskCheck;
import 'package:sunriza26/screens/user_profile_public_screen.dart';
import 'package:sunriza26/screens/user_profile_screen.dart';
import 'package:sunriza26/services/auth_service.dart';
import 'package:sunriza26/services/admin_navigation.dart';
import 'package:sunriza26/services/avatar_service.dart';
import 'package:sunriza26/widgets/app_drawer.dart';
import 'package:sunriza26/services/account_profile_documents.dart';
import 'package:sunriza26/services/owner_start_session.dart';
import 'package:sunriza26/theme/app_theme.dart';
import 'package:sunriza26/services/language_service.dart';
import 'package:sunriza26/services/localization_service.dart';
import 'package:sunriza26/widgets/first_avatar_intro.dart';
import 'package:sunriza26/widgets/custom_text_field.dart';
import 'package:sunriza26/widgets/password_gate.dart';
import 'package:sunriza26/web/web_helpers.dart' show OwnerToolFrame;

class _SignedOutAuth extends Fake implements FirebaseAuth {
  final changes = StreamController<User?>.broadcast();

  @override
  User? get currentUser => null;

  @override
  Stream<User?> authStateChanges() => changes.stream;
}

class _AdminApp extends Fake implements FirebaseApp {
  @override
  FirebaseOptions get options => const FirebaseOptions(
    apiKey: 'test',
    appId: 'test',
    messagingSenderId: 'test',
    projectId: 'demo-hauau',
  );
}

class _LoginMetadata extends Fake implements UserMetadata {
  _LoginMetadata([this.lastSignInTime]);
  @override
  final DateTime? lastSignInTime;
}

// Keep the real community widget and its Firestore listeners, omit native HTML.
class _TabWebView extends InAppWebViewPlatform {
  @override
  PlatformInAppWebViewWidget createPlatformInAppWebViewWidget(
    PlatformInAppWebViewWidgetCreationParams params,
  ) => _TabSurface(params);
}

class _TabSurface extends PlatformInAppWebViewWidget {
  _TabSurface(super.params) : super.implementation();

  @override
  T controllerFromPlatform<T>(Object controller) =>
      throw UnsupportedError('native HTML');
  @override
  Widget build(BuildContext context) => const SizedBox.shrink();
  @override
  void dispose() {}
}

class _FeedAuth extends _SignedOutAuth {
  @override
  User? currentUser;
  @override
  FirebaseApp get app => _AdminApp();

  void signIn(User user) {
    currentUser = user;
    changes.add(user);
  }
}

class _NewAdmin extends Fake implements User {
  _NewAdmin(
    this.email, {
    this.emailVerified = true,
    this.uid = 'test-admin',
    this.login,
  });
  final DateTime? login;
  @override
  final bool emailVerified;
  @override
  bool get isAnonymous => false;
  @override
  final String uid;
  @override
  final String email;
  @override
  UserMetadata get metadata => _LoginMetadata(login);
}

class _AdminAuth extends _SignedOutAuth {
  _AdminAuth(this.currentUser);
  @override
  User currentUser;
  @override
  FirebaseApp get app => _AdminApp();
}

// Firestore snapshot fixture for metadata and the stored language field.
// ignore: subtype_of_sealed_class
class _LanguageSnapshot extends Fake
    implements DocumentSnapshot<Map<String, dynamic>>, SnapshotMetadata {
  _LanguageSnapshot(
    this.language, {
    this.isFromCache = false,
    this.hasPendingWrites = false,
    this.fields = const {},
  });
  final String? language;
  final Map<String, dynamic> fields;
  @override
  final bool isFromCache;
  @override
  final bool hasPendingWrites;
  @override
  SnapshotMetadata get metadata => this;
  @override
  Map<String, dynamic>? data() => language == null && fields.isEmpty
      ? null
      : {if (language != null) 'language': language, ...fields};
}

class _HomeUser extends Fake
    with MockPlatformInterfaceMixin
    implements auth_platform.UserPlatform {
  static DateTime? login;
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
  auth_platform.UserMetadata get metadata => _LoginMetadata(login);
}

class _HomeAuth extends auth_platform.FirebaseAuthPlatform {
  _HomeAuth({bool signedIn = true, DateTime? login})
    : currentUser = signedIn ? _HomeUser() : null {
    _HomeUser.login = login;
  }
  @override
  final _HomeUser? currentUser;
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

class _RestoringHomeAuth extends _HomeAuth {
  @override
  Stream<auth_platform.UserPlatform?> authStateChanges() =>
      const Stream.empty();
}

Future<void> _selectFavoriteOption(WidgetTester tester, String label) async {
  final menu = find.byKey(const ValueKey('favorite-options'));
  await tester.tap(menu);
  await tester.pumpAndSettle();
  final option = find.widgetWithText(TextButton, label);
  final stars = find.byWidgetPredicate(
    (w) => w is IconButton && w.tooltip == 'avatars.details.removeTooltip',
  );
  expect(tester.getRect(option).bottom, lessThanOrEqualTo(kToolbarHeight));
  if (stars.evaluate().isNotEmpty) {
    expect(
      tester.getRect(option).bottom,
      lessThan(tester.getRect(stars.first).top),
    );
  }
  await tester.tap(option);
  await tester.pumpAndSettle();
  expect(menu, findsOneWidget);
}

class _FavoriteFunctions extends FirebaseFunctionsPlatform {
  _FavoriteFunctions(this.rows) : super(null, 'us-central1');
  final List<AvatarData> rows;
  final batches = <List<String>>[];
  final answers = <String, Map<String, dynamic>>{};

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
    // FlutterFire caches its app delegate beyond a test's teardown.
    final active = FirebaseFunctionsPlatform.instance;
    if (!identical(active, this)) {
      return active
          .delegateFor(app: Firebase.app(), region: 'us-central1')
          .httpsCallable(origin, name, options);
    }
    if (!answers.containsKey(name)) expectSync(name, 'getPublicAvatars');
    return _FavoriteCall(this, name, options);
  }
}

class _FavoriteCall extends HttpsCallablePlatform {
  _FavoriteCall(this.backend, String name, HttpsCallableOptions options)
    : super(backend, null, name, options, null);
  final _FavoriteFunctions backend;

  @override
  Future<dynamic> call([dynamic parameters]) async {
    if (backend.answers[name] case final answer?) return answer;
    expectSync(parameters['favorite'], true);
    final ids = List<String>.from(parameters['id'] as List);
    backend.batches.add(ids);
    return {
      'labels': [
        for (final row in backend.rows)
          if (ids.contains(row.id))
            {'id': row.id, 'isPublic': row.isPublic, 'name': row.displayName},
      ],
    };
  }
}

class _HomeData extends store.FirebaseFirestorePlatform {
  _HomeData({this.active});
  final Map<String, int>? active;
  int subscriptions = 0;

  // Keep the first snapshot live until the real widget subscription cancels.
  Stream<T> snapshot<T>(String path, T first) {
    final counts = active;
    if (counts == null) return Stream.value(first);
    return Stream.multi((sink) {
      subscriptions++;
      counts[path] = (counts[path] ?? 0) + 1;
      sink.onCancel = () {
        final left = counts[path]! - 1;
        if (left == 0) {
          counts.remove(path);
        } else {
          counts[path] = left;
        }
      };
      sink.add(first);
    });
  }

  bool cached = false, pending = false;
  int profileWatches = 0;
  int avatarQueries = 0;
  final favoriteFilters = <List<dynamic>>[];
  List<Map<String, dynamic>> favoriteRows = const [];
  final document = <String, dynamic>{
    'isOnboarded': false,
    'displayName': 'Ada',
    'firstName': 'Ada',
  };
  final updates = StreamController<void>.broadcast();
  final writes = <Map<String, dynamic>>[];
  bool rejectWrite = false;
  Completer<void>? writeAcknowledgement;
  String? photoCommitError;
  int photoCommits = 0;

  @override
  Future<T?> runTransaction<T>(
    store.TransactionHandler<T> transactionHandler, {
    Duration timeout = const Duration(seconds: 30),
    int maxAttempts = 5,
  }) async {
    photoCommits++;
    final transaction = _PhotoTransaction(this);
    final result = await transactionHandler(transaction);
    if (photoCommitError != null) {
      throw FirebaseException(
        plugin: 'cloud_firestore',
        code: photoCommitError!,
      );
    }
    document.addAll(transaction.patch);
    return result;
  }

  @override
  store.DocumentReferencePlatform doc(String path) => _HomeDocument(this, path);
  @override
  store.FirebaseFirestorePlatform delegateFor({
    required FirebaseApp app,
    required String databaseId,
  }) => this;
  @override
  store.CollectionReferencePlatform collection(String path) {
    return _HomeCollection(this, path);
  }
}

class _HomeCollection extends store.CollectionReferencePlatform {
  _HomeCollection(this.backend, String path) : super(backend, path);
  final _HomeData backend;
  @override
  store.DocumentReferencePlatform doc([String? id]) {
    if (path == 'avatars' && id == null) {
      return _HomeDocument(backend, 'avatars/guest-discovery-cursor');
    }
    expectSync(
      path,
      anyOf(
        'users',
        'ghostWallets',
        'ownerAvatarLists',
        'ownerStorage',
        'avatars',
      ),
    );
    return _HomeDocument(backend, '$path/$id');
  }

  @override
  Map<String, dynamic> get parameters => {
    'where': <List<dynamic>>[],
    'orderBy': <List<dynamic>>[],
  };
  @override
  store.QueryPlatform where(List<List<dynamic>> conditions) {
    if (path == 'avatars') backend.favoriteFilters.addAll(conditions);
    return this;
  }

  @override
  store.QueryPlatform orderBy(Iterable<List<dynamic>> orders) => this;

  @override
  Stream<store.QuerySnapshotPlatform> snapshots({
    bool includeMetadataChanges = false,
    required store.ListenSource listenSource,
  }) => backend.snapshot(
    path,
    _NoAvatars([
      if (path == 'avatars')
        for (final row in backend.favoriteRows)
          store.DocumentSnapshotPlatform(
            backend,
            'avatars/${row['id']}',
            row,
            store.InternalSnapshotMetadata(
              hasPendingWrites: false,
              isFromCache: false,
            ),
          ),
    ]),
  );

  @override
  store.QueryPlatform limit(int limit) {
    return this;
  }

  @override
  Future<store.QuerySnapshotPlatform> get([
    store.GetOptions options = const store.GetOptions(),
  ]) async {
    if (path.endsWith('/moments') || path.endsWith('/purchased_media')) {
      return _NoAvatars();
    }
    expect(path, 'avatars');
    backend.avatarQueries++;
    return _NoAvatars();
  }
}

class _NoAvatars extends Fake
    with MockPlatformInterfaceMixin
    implements store.QuerySnapshotPlatform {
  @override
  final List<store.DocumentSnapshotPlatform> docs;
  _NoAvatars([this.docs = const []]);
  @override
  store.SnapshotMetadataPlatform get metadata =>
      store.SnapshotMetadataPlatform(false, false);
}

class _HomeDocument extends store.DocumentReferencePlatform {
  _HomeDocument(this.backend, String path) : super(backend, path);
  final _HomeData backend;
  @override
  store.CollectionReferencePlatform collection(String collectionPath) =>
      _HomeCollection(backend, '$path/$collectionPath');
  @override
  Stream<store.DocumentSnapshotPlatform> snapshots({
    bool includeMetadataChanges = false,
    required store.ListenSource listenSource,
  }) {
    if (backend.active != null || path == 'publicAvatarDirectory/changes') {
      return backend.snapshot(
        path,
        store.DocumentSnapshotPlatform(
          backend,
          path,
          switch (path) {
            'publicAvatarDirectory/changes' => {'revision': Timestamp(1, 0)},
            'users/new-profile-owner' => Map.of(backend.document),
            'avatars/test-avatar/community/feed' => {'comments': 1},
            _ => null,
          },
          store.InternalSnapshotMetadata(
            hasPendingWrites: false,
            isFromCache: false,
          ),
        ),
      );
    }
    if (!path.startsWith('users/')) return const Stream.empty();
    backend.profileWatches++;
    store.DocumentSnapshotPlatform current() => store.DocumentSnapshotPlatform(
      backend,
      path,
      Map.of(backend.document),
      store.InternalSnapshotMetadata(
        hasPendingWrites: backend.pending,
        isFromCache: backend.cached,
      ),
    );
    return Stream.multi((sink) {
      final listener = backend.updates.stream.listen(
        (_) => sink.addSync(current()),
      );
      sink.onCancel = listener.cancel;
      sink.addSync(current());
    });
  }

  @override
  Future<void> update(Map<store.FieldPath, dynamic> fields) async {
    final data = fields.map(
      (key, value) => MapEntry(key.components.single, value),
    );
    backend.writes.add(Map.of(data));
    if (backend.rejectWrite) throw StateError('offline');
    // The test supplies pending/committed membership snapshots independently.
    // The SDK's array transform is a write command, never snapshot data.
    if (data['favoriteAvatarIds'] is FieldValue) {
      await backend.writeAcknowledgement?.future;
      return;
    }
    backend.document.addAll(data);
    backend.updates.add(null);
    await backend.writeAcknowledgement?.future;
  }
}

class _PhotoTransaction extends store.TransactionPlatform {
  _PhotoTransaction(this.backend);
  final _HomeData backend;
  final patch = <String, dynamic>{};

  @override
  Future<store.DocumentSnapshotPlatform> get(String path) async {
    expect(path, 'users/new-profile-owner');
    return store.DocumentSnapshotPlatform(
      backend,
      path,
      Map.of(backend.document),
      store.InternalSnapshotMetadata(
        hasPendingWrites: false,
        isFromCache: false,
      ),
    );
  }

  @override
  store.TransactionPlatform update(
    String path,
    Map<store.FieldPath, dynamic> data,
  ) {
    expect(path, 'users/new-profile-owner');
    patch.addAll(
      data.map((key, value) => MapEntry(key.components.single, value)),
    );
    return this;
  }
}

class _PhotoStorage extends Fake implements FirebaseStorage {
  final uploads = <_PhotoRef>[];
  @override
  Reference ref([String? path]) {
    final photo = _PhotoRef(path!);
    uploads.add(photo);
    return photo;
  }
}

class _PhotoRef extends Fake implements Reference {
  _PhotoRef(this.fullPath);
  @override
  final String fullPath;
  int deletions = 0;
  int puts = 0;
  @override
  Future<String> getDownloadURL() async => 'gs://example.local/$fullPath';
  @override
  UploadTask putData(Uint8List data, [SettableMetadata? metadata]) {
    puts++;
    return _CompletedUpload();
  }

  @override
  Future<void> delete() async {
    deletions++;
  }
}

class _CompletedUpload extends Fake implements UploadTask {
  @override
  Future<R> then<R>(
    FutureOr<R> Function(TaskSnapshot) onValue, {
    Function? onError,
  }) {
    return Future<TaskSnapshot>.value(
      _PhotoSnapshot(),
    ).then(onValue, onError: onError);
  }
}

class _PhotoSnapshot extends Fake implements TaskSnapshot {}

class _SelectedLanguage extends ChangeNotifier implements LanguageService {
  @override
  bool get isReady => true;
  @override
  String get languageCode => 'de';
  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _DelayedTranslations extends LocalizationService {
  bool _ready = false;

  @override
  bool hasLoaded(String? code) => _ready && code == 'de';

  void complete() {
    _ready = true;
    notifyListeners();
  }
}

void main() {
  test(
    'private Home overlaps validation and consumes only its exact disk generation once',
    () async {
      final check = HomeDiskCheck();
      addTearDown(check.clear);
      final reply = Completer<Map<String, dynamic>>();
      var calls = 0;
      check.start(('viewer-version', 'key', '1'), () {
        calls++;
        return reply.future;
      });
      expect(calls, 1);
      expect(check.pendingFor('viewer-version', 'key'), isTrue);
      expect(check.pendingFor('other', 'key'), isFalse);
      expect(check.pendingFor('viewer-version', 'other'), isFalse);
      expect(check.take('other', 'key', '1'), isNull);
      expect(check.take('viewer-version', 'other', '1'), isNull);
      expect(check.take('viewer-version', 'key', '2'), isNull);
      Future<Map<String, dynamic>> fallback() async {
        calls++;
        return {'fallback': true};
      }

      final pending = check.resolve('viewer-version', 'key', '1', fallback);
      expect(check.pendingFor('viewer-version', 'key'), isFalse);
      expect(check.take('viewer-version', 'key', '1'), isNull);
      reply.complete({'unchanged': true});
      expect(await pending, {'unchanged': true});
      expect(calls, 1);
      check.start((
        'viewer-version',
        'key',
        '1',
      ), () async => throw StateError('offline'));
      expect(await check.resolve('viewer-version', 'key', '1', fallback), {
        'fallback': true,
      });
      expect(calls, 2);
    },
  );

  test('only the explicit admin user view resumes Home for the same login', () {
    const owner = (project: 'dev', uid: 'principal', login: 1000);
    const later = (project: 'dev', uid: 'principal', login: 2000);
    expect(canPreviewMemberHome(owner), isFalse);
    setAdminUserView(owner, '1');
    addTearDown(() => clearAdminUserView(owner));
    expect(canPreviewMemberHome(owner), isTrue);
    expect(canPreviewMemberHome(later), isFalse);
    clearAdminUserView(owner);
    expect(canPreviewMemberHome(owner), isFalse);
  });
  TestWidgetsFlutterBinding.ensureInitialized();
  for (final inHome in [true, false]) {
    testWidgets(
      'pending private card uses its host navigation (Home=$inHome)',
      (tester) async {
        setupFirebaseCoreMocks();
        await Firebase.initializeApp();
        auth_platform.FirebaseAuthPlatform.instance = _RestoringHomeAuth();
        final navigator = GlobalKey<NavigatorState>();
        await tester.pumpWidget(
          ChangeNotifierProvider<LocalizationService>(
            create: (_) => LocalizationService(),
            child: MaterialApp(
              navigatorKey: navigator,
              home: const SizedBox.shrink(),
            ),
          ),
        );
        navigator.currentState!.push(
          MaterialPageRoute<void>(
            builder: (_) => PrivateAvatarScreen(
              id: 'private-test-card',
              inHomeNavigation: inHome,
              feedBuilder: (_) => throw StateError('access is still pending'),
            ),
          ),
        );
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 350));
        expect(find.byType(LinearProgressIndicator), findsOneWidget);
        expect(find.byType(BackButton), inHome ? findsNothing : findsOneWidget);
      },
    );
  }
  testWidgets(
    'a favorite route adopts the visible media tap and its one save only for the same login and card',
    (tester) async {
      setupFirebaseCoreMocks();
      await Firebase.initializeApp();
      final previous = auth_platform.FirebaseAuthPlatform.instance;
      auth_platform.FirebaseAuthPlatform.instance = _HomeAuth();
      addTearDown(() => auth_platform.FirebaseAuthPlatform.instance = previous);
      final owner = currentOwnerLogin()!;
      const id = 'public-dog';
      final access = FavoriteGrantHandoff(owner, id, const []);
      addTearDown(access.release);
      final ack = Completer<void>();
      final sent = <bool>[];
      final choice = HeroMediaChoice(false)..photos = true;
      final writing = choice.persist((photos) {
        sent.add(photos);
        return ack.future;
      });
      final FavoriteSwipeMode media = (
        choice: choice,
        clip: 'clip',
        saved: writing.then((_) => choice.confirmed),
      );
      ExploreScreen? detail;
      await tester.pumpWidget(
        Builder(
          builder: (context) {
            final route =
                publicFeedRoute(
                      RouteSettings(
                        name: '/feed/$id?from=favorites',
                        arguments: (
                          opening: null,
                          frame: null,
                          access: access,
                          media: media,
                        ),
                      ),
                      id,
                    )
                    as PageRouteBuilder<void>;
            detail =
                route.pageBuilder(
                      context,
                      const AlwaysStoppedAnimation(1),
                      const AlwaysStoppedAnimation(0),
                    )
                    as ExploreScreen;
            return const SizedBox();
          },
        ),
      );
      expect(detail!.favoriteSwipeMode, same(media));
      expect(detail!.favoriteSwipeMode!.choice.photos, true);
      expect(detail!.favoriteSwipeMode!.choice.confirmed, false);
      ack.complete();
      expect(await media.saved, true);
      expect(sent, [true]);
      await tester.pumpWidget(
        Builder(
          builder: (context) {
            final route =
                publicFeedRoute(
                      RouteSettings(
                        name: '/feed/next?from=favorites',
                        arguments: (
                          opening: null,
                          frame: null,
                          access: access,
                          media: media,
                        ),
                      ),
                      'next',
                    )
                    as PageRouteBuilder<void>;
            detail =
                route.pageBuilder(
                      context,
                      const AlwaysStoppedAnimation(1),
                      const AlwaysStoppedAnimation(0),
                    )
                    as ExploreScreen;
            return const SizedBox();
          },
        ),
      );
      expect(detail!.favoriteSwipeMode, isNull);
    },
  );
  late final homeBackend = _HomeData();
  test(
    'a fresh favorites page queries only selected IDs of the signed-in owner',
    () async {
      setupFirebaseCoreMocks();
      await Firebase.initializeApp();
      auth_platform.FirebaseAuthPlatform.instance = _HomeAuth();
      store.FirebaseFirestorePlatform.instance = homeBackend;
      final owner = currentOwnerLogin()!;
      final ids = ['own', 'public', 'foreign', 'deleting'];
      homeBackend.favoriteFilters.clear();
      homeBackend.favoriteRows = [
        for (final id in [...ids, 'another-page'])
          {
            'id': id,
            'firstName': id,
            'userId': id == 'foreign' ? 'other' : owner.uid,
            'isPublic': id == 'public',
            'deleting': id == 'deleting',
            'createdAt': 1000,
            'updatedAt': 1000,
          },
      ];
      addTearDown(() {
        homeBackend.favoriteRows = const [];
        homeBackend.favoriteFilters.clear();
      });
      final service = AvatarService();
      final result = await service
          .watchOwnedFavoriteRows(owner, ids, retainOnReload: false)
          .first;
      expect(result!.map((row) => row.id), ['own']);
      expect(
        homeBackend.favoriteFilters.any(
          (f) => f[1] == '==' && f[2] == owner.uid,
        ),
        isTrue,
      );
      expect(
        homeBackend.favoriteFilters.any(
          (f) =>
              f[1] == 'in' &&
              f[2] is List &&
              (f[2] as List).length == ids.length,
        ),
        isTrue,
      );
      final requests = homeBackend.favoriteFilters.length;
      for (final page in [<String>[], List.generate(11, (i) => 'id$i')]) {
        expect(
          await service
              .watchOwnedFavoriteRows(owner, page, retainOnReload: false)
              .first,
          isEmpty,
        );
      }
      expect(homeBackend.favoriteFilters.length, requests);
    },
  );
  testWidgets(
    'Favorites keeps same-login rows read-only during a reconnect and discards a revoked profile',
    (tester) async {
      setupFirebaseCoreMocks();
      await Firebase.initializeApp();
      auth_platform.FirebaseAuthPlatform.instance = _HomeAuth();
      store.FirebaseFirestorePlatform.instance = homeBackend;
      final rows = [
        for (final (id, name, published) in [
          ('published', 'Visible favorite', true),
          ('own-private', 'Private favorite name', false),
        ])
          AvatarData.fromMap({
            'id': id,
            'userId': currentOwnerLogin()!.uid,
            'firstName': name,
            'isPublic': published,
          }),
      ];
      final directory = PublicAvatarPages(
        () => Stream.value(true),
        (_) async => (items: rows, next: null),
        startupPage: () => rows,
      );
      final updates = StreamController<AccountProfileDocument>.broadcast();
      final documents = AccountProfileDocuments.bound(
        current: currentOwnerLogin,
        accounts: const Stream.empty(),
        documents: (_) => updates.stream,
      );
      addTearDown(documents.dispose);
      await tester.pumpWidget(
        ChangeNotifierProvider(
          create: (_) => LocalizationService(),
          child: MaterialApp(
            home: TickerMode(
              enabled: false,
              child: FavoritesScreen(
                documents: documents,
                directory: () => directory,
              ),
            ),
          ),
        ),
      );
      void confirm(List<String> ids) => updates.add(
        _LanguageSnapshot(null, fields: {'favoriteAvatarIds': ids}),
      );
      confirm(rows.map((r) => r.id).toList());
      await tester.pump();
      await tester.pump();
      final remove = find.byWidgetPredicate(
        (w) => w is IconButton && w.tooltip == 'avatars.details.removeTooltip',
      );
      expect(find.text('Visible favorite'), findsOneWidget);
      expect(find.text('Private favorite name'), findsOneWidget);
      final publicRow = find.byKey(const ValueKey('published'));
      final displayedRow = tester.element(publicRow);
      final writesBeforeFiltering = homeBackend.writes.length;
      Future<void> select(String label) => _selectFavoriteOption(tester, label);

      addTearDown(() => tester.binding.setSurfaceSize(null));
      for (final width in [320.0, 430.0, 1440.0]) {
        await tester.binding.setSurfaceSize(Size(width, 900));
        await tester.pump();
        await tester.tap(find.byKey(const ValueKey('favorite-options')));
        await tester.pumpAndSettle();
        await tester.tap(find.byIcon(Icons.close));
        await tester.pumpAndSettle();
        expect(find.text('Visible favorite'), findsOneWidget);
        await select('feed.private');
        expect(find.text('Visible favorite'), findsNothing);
        expect(find.text('Private favorite name'), findsOneWidget);
        await select('feed.public');
        expect(find.text('Private favorite name'), findsNothing);
        expect(find.text('Visible favorite'), findsOneWidget);
        await select('access.all');
        await select('Z–A');
        expect(
          tester.getTopLeft(publicRow).dy,
          lessThan(tester.getTopLeft(find.text('Private favorite name')).dy),
        );
        await select('A–Z');
        expect(
          tester.getTopLeft(publicRow).dy,
          greaterThan(tester.getTopLeft(find.text('Private favorite name')).dy),
        );
        await select('A–Z');
        expect(tester.element(publicRow), same(displayedRow));
      }
      expect(homeBackend.writes, hasLength(writesBeforeFiltering));
      final previousClick = tester.widget<IconButton>(remove.first).onPressed!;
      final writes = homeBackend.writes.length;
      updates.addError(
        FirebaseException(plugin: 'cloud_firestore', code: 'unavailable'),
      );
      await tester.pump();
      await tester.pump();
      expect(find.text('Visible favorite'), findsOneWidget);
      expect(documents.confirmed(currentOwnerLogin()!.uid), isNull);
      expect(tester.element(publicRow), same(displayedRow));
      expect(find.byKey(const ValueKey('own-private')), findsOneWidget);
      expect(find.text('Private favorite name'), findsNothing);
      expect(
        tester.widgetList<IconButton>(remove).every((b) => b.onPressed == null),
        isTrue,
      );
      previousClick();
      expect(homeBackend.writes, hasLength(writes));

      await tester.pump(const Duration(seconds: 1));
      confirm(['published']);
      await tester.pump();
      await tester.pump();
      expect(find.byKey(const ValueKey('own-private')), findsNothing);
      expect(tester.widget<IconButton>(remove).onPressed, isNotNull);
      updates.addError(
        FirebaseException(plugin: 'cloud_firestore', code: 'permission-denied'),
      );
      await tester.pump();
      expect(find.text('Visible favorite'), findsNothing);
      // This fixture uses untranslated keys. A denied profile shows the
      // localized retry state and must never leak the Firebase error code.
      expect(find.text('avatars.errorLoad'), findsOneWidget);
      expect(find.textContaining('permission-denied'), findsNothing);
      expect(find.byIcon(Icons.refresh), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
      await updates.close();
    },
  );
  testWidgets(
    'Favorites filters and sorts all three pages before paging the matches',
    (tester) async {
      setupFirebaseCoreMocks();
      await Firebase.initializeApp();
      auth_platform.FirebaseAuthPlatform.instance = _HomeAuth();
      store.FirebaseFirestorePlatform.instance = homeBackend;
      final rows = [
        for (var i = 0; i < 23; i++)
          AvatarData.fromMap({
            'id': 'id${i.toString().padLeft(2, '0')}',
            'userId': currentOwnerLogin()!.uid,
            'firstName': 'Name ${(22 - i).toString().padLeft(2, '0')}',
            'isPublic': i < 11,
          }),
      ];
      final published = rows.take(11).toList();
      final backend = _FavoriteFunctions(rows);
      final previous = FirebaseFunctionsPlatform.instance;
      FirebaseFunctionsPlatform.instance = backend;
      homeBackend.favoriteRows = [
        for (final row in rows.skip(11))
          {
            'id': row.id,
            'userId': row.userId,
            'firstName': row.firstName,
            'isPublic': false,
            'createdAt': 1000,
            'updatedAt': 1000,
          },
      ];
      addTearDown(() {
        homeBackend.favoriteRows = const [];
        FirebaseFunctionsPlatform.instance = previous;
      });
      final directory = PublicAvatarPages(
        () => Stream.value(true),
        (_) async => (items: published, next: null),
        startupPage: () => published,
      );
      final updates = StreamController<AccountProfileDocument>.broadcast();
      final documents = AccountProfileDocuments.bound(
        current: currentOwnerLogin,
        accounts: const Stream.empty(),
        documents: (_) => updates.stream,
      );
      addTearDown(documents.dispose);
      addTearDown(() => tester.binding.setSurfaceSize(null));
      await tester.binding.setSurfaceSize(const Size(320, 900));
      await tester.pumpWidget(
        ChangeNotifierProvider(
          create: (_) => LocalizationService(),
          child: MaterialApp(
            home: TickerMode(
              enabled: false,
              child: FavoritesScreen(
                documents: documents,
                directory: () => directory,
              ),
            ),
          ),
        ),
      );
      void confirm(Iterable<AvatarData> items) => updates.add(
        _LanguageSnapshot(
          null,
          fields: {'favoriteAvatarIds': items.map((row) => row.id).toList()},
        ),
      );
      Future<void> select(String label) => _selectFavoriteOption(tester, label);

      Future<void> next() async {
        await tester.tap(find.byIcon(Icons.chevron_right));
        await tester.pumpAndSettle();
      }

      void first(String name) {
        expect(find.text(name), findsOneWidget);
        expect(tester.getTopLeft(find.text(name)).dy, lessThan(125));
      }

      final writes = homeBackend.writes.length;
      confirm(rows);
      await tester.pumpAndSettle();
      expect(backend.batches, isEmpty);
      expect(find.text('1 / 3'), findsOneWidget);
      first('Name 22');
      await select('feed.private');
      expect(find.text('1 / 2'), findsOneWidget);
      expect(find.text('Name 22'), findsNothing);
      first('Name 11');
      await select('A–Z');
      first('Name 00');
      await next();
      expect(find.text('2 / 2'), findsOneWidget);
      first('Name 10');
      expect(find.text('Name 11'), findsOneWidget);
      await tester.binding.setSurfaceSize(const Size(1440, 900));
      await tester.pumpAndSettle();
      first('Name 10');
      await select('Z–A');
      first('Name 11');
      await select('feed.public');
      expect(find.text('1 / 2'), findsOneWidget);
      first('Name 22');
      await next();
      first('Name 12');
      await select('access.all');
      await select('A–Z');
      expect(find.text('1 / 3'), findsOneWidget);
      first('Name 00');
      await next();
      first('Name 10');
      await next();
      first('Name 20');
      expect(backend.batches, [rows.skip(11).map((row) => row.id).toList()]);
      await select('A–Z');
      first('Name 22');
      await next();
      await select('feed.private');
      first('Name 11');
      await select('access.all');
      expect(find.text('2 / 3'), findsOneWidget);
      first('Name 12');
      await select('feed.private');
      await next();
      confirm(rows.take(21));
      await tester.pumpAndSettle();
      expect(find.text('1 / 1'), findsOneWidget);
      first('Name 11');
      confirm(rows.take(11));
      await tester.pumpAndSettle();
      expect(find.text('moments.noMatchesYet'), findsOneWidget);
      await select('access.all');
      expect(find.text('2 / 2'), findsOneWidget);
      first('Name 12');
      expect(homeBackend.writes, hasLength(writes));
      await tester.pumpWidget(const SizedBox());
      await updates.close();
    },
  );
  testWidgets(
    'reload during a star removal uses the current confirmed membership before the next list frame',
    (tester) async {
      setupFirebaseCoreMocks();
      await Firebase.initializeApp();
      auth_platform.FirebaseAuthPlatform.instance = _HomeAuth(
        login: DateTime.utc(2026, 12, 10),
      );
      store.FirebaseFirestorePlatform.instance = homeBackend;
      final owner = currentOwnerLogin()!;
      final uid = owner.uid;
      final storage = <String, String>{};
      final session = OwnerStartSession.bound(
        owner,
        read: (key) => storage[key],
        write: (key, value) => storage[key] = value,
        remove: storage.remove,
      )..rememberFavoriteIds(['dog', 'private', 'unknown']);
      final published = AvatarData.fromMap({
        'id': 'dog',
        'firstName': 'Struppi',
        'isPublic': true,
        'avatarImageUrl': 'https://example.test/dog.png',
      });
      final mine = AvatarData.fromMap({
        'id': 'private',
        'firstName': 'lümmelmann',
        'isPublic': false,
        'userId': uid,
      });
      final revisions = StreamController<bool>.broadcast(sync: true);
      addTearDown(revisions.close);
      final directory = PublicAvatarPages(
        () => revisions.stream,
        (_) async => (items: [published, mine], next: null),
        startupPage: () => [published, mine],
      );
      final updates = StreamController<AccountProfileDocument>.broadcast(
        sync: true,
      );
      final documents = AccountProfileDocuments.bound(
        current: currentOwnerLogin,
        accounts: const Stream.empty(),
        documents: (_) => updates.stream,
        session: (_) => session,
      );
      addTearDown(documents.dispose);
      final ack = homeBackend.writeAcknowledgement = Completer<void>();
      final writesBefore = homeBackend.writes.length;
      addTearDown(() {
        homeBackend.writeAcknowledgement = null;
        homeBackend.writes.removeRange(writesBefore, homeBackend.writes.length);
        if (!ack.isCompleted) ack.complete();
      });
      await tester.pumpWidget(
        ChangeNotifierProvider(
          create: (_) => LocalizationService(),
          child: MaterialApp(
            home: FavoritesScreen(
              documents: documents,
              directory: () => directory,
            ),
          ),
        ),
      );
      void update(List<String> ids, {bool pending = false}) => updates.add(
        _LanguageSnapshot(
          null,
          fields: {'favoriteAvatarIds': ids},
          hasPendingWrites: pending,
        ),
      );
      final dynamic list = tester.state(find.byType(FavoritesScreen));
      List<dynamic> reloadRows() =>
          jsonDecode(list.readReloadPage(session: session) as String)['rows']
              as List;
      final first = reloadRows();
      expect(first.map((row) => row['id']), ['dog', 'private', 'unknown']);
      expect(first.first['firstName'], 'Struppi');
      expect(first.first['avatarImageUrl'], published.avatarImageUrl);
      expect(first.skip(1), [
        {'id': 'private'},
        {'id': 'unknown'},
      ]);
      final previousLogin = OwnerStartSession.bound((
        project: owner.project,
        uid: uid,
        login: owner.login! - 1,
      ));
      expect(list.readReloadPage(session: previousLogin), '');
      update(['dog', 'private']);
      await tester.pump();
      revisions.add(true);
      await tester.pump();
      expect(reloadRows().map((row) => row['id']), ['dog', 'private']);
      final remove = find.byWidgetPredicate(
        (w) => w is IconButton && w.tooltip == 'avatars.details.removeTooltip',
      );
      await tester.tap(remove.last);
      update(['dog'], pending: true);
      expect(
        reloadRows().map((row) => row['id']),
        ['dog', 'private'],
        reason: 'pending membership is never confirmed by the star tap',
      );
      update(['dog']);
      expect(find.text('lümmelmann'), findsOneWidget);
      final row = reloadRows().single;
      expect(row['firstName'], 'Struppi');
      expect(row['avatarImageUrl'], published.avatarImageUrl);
      revisions.add(true);
      expect(
        reloadRows(),
        [
          {'id': 'dog'},
        ],
        reason:
            'a row awaiting its new public revision cannot expose the old name or portrait',
      );
      update([]);
      expect(reloadRows(), isEmpty);
      updates.addError(
        FirebaseException(plugin: 'cloud_firestore', code: 'permission-denied'),
      );
      expect(list.readReloadPage(session: session), '');
      ack.complete();
      await tester.pump();
      await tester.pumpWidget(const SizedBox());
      await updates.close();
    },
  );
  test('a stale or unconfirmed setup marker never opens the guide', () async {
    setupFirebaseCoreMocks();
    await Firebase.initializeApp();
    auth_platform.FirebaseAuthPlatform.instance = _HomeAuth();
    store.FirebaseFirestorePlatform.instance = homeBackend;
    homeBackend.document['activeAvatarGuideId'] = 'finished';
    homeBackend.cached = true;
    final seen = <String?>[];
    final listener = AvatarService()
        .watchActiveGuide('new-profile-owner')
        .listen(seen.add);
    Future<void> delivered() => Future<void>.delayed(Duration.zero);
    await delivered();
    expect(seen, isEmpty);
    homeBackend.cached = false;
    homeBackend.pending = true;
    homeBackend.updates.add(null);
    await delivered();
    expect(seen, isEmpty);
    homeBackend.pending = false;
    homeBackend.document.remove('activeAvatarGuideId');
    homeBackend.updates.add(null);
    await delivered();
    expect(seen, [null]);
    homeBackend.document['activeAvatarGuideId'] = 'open';
    homeBackend.updates.add(null);
    await delivered();
    expect(seen, [null, 'open']);
    homeBackend.document.remove('activeAvatarGuideId');
    homeBackend.updates.add(null);
    await delivered();
    expect(seen, [null, 'open', null]);
    await listener.cancel();
  });
  test(
    'owner editor waits for its account language and rejects an old login',
    () async {
      const project = 'demo-hauau';
      SharedPreferences.setMockInitialValues({
        'language_code': 'en',
        'language_code.$project.saved': 'fr',
        'language_code.$project.fresh': 'invalid',
      });
      final auth = _AdminAuth(_NewAdmin('test@example.test', uid: 'fresh'));
      final profiles =
          <String, StreamController<DocumentSnapshot<Map<String, dynamic>>>>{};
      final languages = LanguageService(
        initialLanguageCode: 'en',
        supportedLanguageCodes: {'en', 'de', 'fr'},
        auth: auth,
        watchProfile: (uid) => profiles
            .putIfAbsent(
              uid,
              StreamController<DocumentSnapshot<Map<String, dynamic>>>
                  .broadcast,
            )
            .stream,
      );
      addTearDown(() async {
        languages.dispose();
        await auth.changes.close();
        for (final controller in profiles.values) {
          await controller.close();
        }
      });
      Future<void> switchAccount(String uid) async {
        auth.currentUser = _NewAdmin('test@example.test', uid: uid);
        auth.changes.add(auth.currentUser);
        await Future<void>.delayed(Duration.zero);
      }

      await switchAccount('fresh');
      expect(languages.languageCode, 'en');
      String? chosen;
      final waiting = languages
          .languageForOwnerPage('fresh')
          .then((v) => chosen = v);
      profiles['fresh']!.add(_LanguageSnapshot(null, isFromCache: true));
      profiles['fresh']!.add(_LanguageSnapshot('fr', hasPendingWrites: true));
      await Future<void>.delayed(Duration.zero);
      expect(chosen, isNull);
      profiles['fresh']!.add(_LanguageSnapshot('de'));
      await Future<void>.delayed(Duration.zero);
      expect(await waiting, 'de');
      await switchAccount('other');
      final stale = languages.languageForOwnerPage('other');
      await switchAccount('saved');
      expect(await stale, isNull);
      expect(await languages.languageForOwnerPage('saved'), 'fr');
      await switchAccount('offline');
      final offline = languages.languageForOwnerPage('offline');
      profiles['offline']!.addError(StateError('offline'));
      await Future<void>.delayed(Duration.zero);
      expect(await offline, 'en');
      await switchAccount('unsupported');
      profiles['unsupported']!.add(_LanguageSnapshot('ta'));
      expect(await languages.languageForOwnerPage('unsupported'), 'en');
      expect(languages.languageCode, 'en');
      final prefs = await SharedPreferences.getInstance();
      expect(prefs.getString('language_code.$project.unsupported'), isNull);
    },
  );

  test(
    'account profile shares its reader, invalidates on failure and drops former sessions',
    () async {
      OwnerLogin? owner = (project: 'test', uid: 'one', login: 1);
      final accounts = StreamController<OwnerLogin?>.broadcast();
      final changes =
          StreamController<DocumentSnapshot<Map<String, dynamic>>>.broadcast();
      int reads = 0;
      final docs = AccountProfileDocuments.bound(
        current: () => owner,
        accounts: accounts.stream,
        documents: (_) {
          reads++;
          return changes.stream;
        },
      );
      final errors = <Object>[];
      final first = docs
          .watch('one')
          .listen((_) {}, onError: (Object error) => errors.add(error));
      final cached = _LanguageSnapshot('de', isFromCache: true);
      final original = _LanguageSnapshot('de');
      changes.add(cached);
      await Future<void>.delayed(Duration.zero);
      expect(docs.confirmed('one'), isNull);
      changes.add(original);
      await Future<void>.delayed(Duration.zero);
      expect(docs.confirmed('one'), same(original));
      expect(await docs.watch('one').first, same(original));
      expect(reads, 1);
      changes.addError(StateError('permission-denied'));
      await Future<void>.delayed(Duration.zero);
      expect(errors, hasLength(1));
      expect(docs.confirmed('one'), isNull);
      final retry = docs.watch('one').first;
      final updated = _LanguageSnapshot('fr');
      changes.add(updated);
      expect(await retry, same(updated));
      expect(reads, 2);
      final oldWatch = docs.watch('one');
      owner = (project: 'test', uid: 'one', login: 2);
      accounts.add(owner);
      await Future<void>.delayed(Duration.zero);
      expect(docs.confirmed('one'), isNull);
      expect(await oldWatch.isEmpty, isTrue);
      owner = (project: 'test', uid: 'two', login: 3);
      accounts.add(owner);
      final next = docs.watch('two').first;
      final other = _LanguageSnapshot('en');
      changes.add(other);
      expect(await next, same(other));
      expect(docs.confirmed('one'), isNull);
      expect(docs.confirmed('two'), same(other));
      await first.cancel();
      docs.dispose();
      await changes.close();
      await accounts.close();
    },
  );

  testWidgets(
    'direct profile paints static sections and switches confirmed personal details to editing on demand',
    (tester) async {
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = const Size(320, 760);
      addTearDown(tester.view.reset);
      final auth = _AdminAuth(_NewAdmin('test@example.test'));
      final updates = StreamController<AccountProfileDocument>.broadcast();
      var reads = 0;
      final docs = AccountProfileDocuments.bound(
        current: () => ownerLoginFor(auth.currentUser, auth),
        accounts: const Stream.empty(),
        documents: (_) {
          reads++;
          return updates.stream;
        },
      );
      await tester.pumpWidget(
        ChangeNotifierProvider(
          create: (_) => LocalizationService(),
          child: MaterialApp(
            theme: ThemeData(extensions: [AppGradients.defaultDark()]),
            home: UserProfileScreen(auth: auth, documents: docs),
          ),
        ),
      );
      expect(find.byType(ExpansionTile), findsNothing);
      expect(find.text('test@example.test'), findsNothing);
      expect(find.byType(CircularProgressIndicator), findsNothing);
      final portrait = find
          .ancestor(
            of: find.byIcon(Icons.add_photo_alternate),
            matching: find.byType(GestureDetector),
          )
          .first;
      expect(tester.widget<GestureDetector>(portrait).onTap, isNull);
      final personal = find.text('profile.personalData');
      final headerBounds = tester.getRect(personal);
      expect(find.byType(LinearProgressIndicator), findsOneWidget);
      updates.add(
        _LanguageSnapshot(
          'de',
          isFromCache: true,
          fields: {'displayName': 'Old cache'},
        ),
      );
      await tester.pump();
      updates.add(
        _LanguageSnapshot(
          'de',
          hasPendingWrites: true,
          fields: {'displayName': 'Unconfirmed'},
        ),
      );
      await tester.pump();
      expect(find.byType(EditableText), findsNothing);
      expect(find.byIcon(Icons.save_outlined), findsNothing);
      updates.add(
        _LanguageSnapshot(
          'de',
          fields: {
            'displayName': 'Ada',
            'street': 'Studio 7',
            'city': 'Berlin',
            'postalCode': '10115',
            'phoneNumber': '+493012345',
            'phoneVerified': true,
          },
        ),
      );
      await tester.pump();
      await tester.pump();
      expect(find.text('Ada'), findsOneWidget);
      expect(find.textContaining('Studio 7'), findsNothing);
      expect(find.text('profile.address'), findsNothing);
      expect(find.text('profile.phoneNumber'), findsNothing);
      expect(find.text('profile.verify'), findsNothing);
      expect(find.text('test@example.test'), findsNothing);
      final paymentBounds = tester.getRect(find.text('menu.paymentMethods'));
      expect(paymentBounds.left, headerBounds.left);
      expect(
        paymentBounds.top - tester.getRect(portrait).bottom,
        greaterThanOrEqualTo(48),
      );
      expect(tester.getRect(portrait).right, 320 - headerBounds.left);
      expect(
        tester.getRect(find.text('payment.stripe')).right,
        lessThan(tester.getRect(find.text('seller.connect')).left),
      );
      expect(find.byType(CustomTextField), findsNothing);
      final deletion = find.text('profile.deleteAccount');
      final edit = find.byKey(const ValueKey('editPersonal'));
      expect(deletion, findsNothing);
      expect(tester.getRect(personal), headerBounds);
      await tester.tap(edit);
      await tester.pump();
      expect(deletion, findsOneWidget);
      await tester.pumpAndSettle();
      expect(
        tester.getRect(deletion).top -
            tester.getRect(find.text('seller.connect')).bottom,
        greaterThanOrEqualTo(96),
      );
      expect(tester.getRect(deletion).bottom, greaterThan(690));
      expect(
        tester
            .widgetList<EditableText>(find.byType(EditableText))
            .first
            .controller
            .text,
        'Ada',
      );
      expect(find.byType(LinearProgressIndicator), findsNothing);
      expect(tester.widget<GestureDetector>(portrait).onTap, isNotNull);
      await tester.tap(edit);
      await tester.pumpAndSettle();
      expect(deletion, findsNothing);
      expect(tester.getRect(find.text('menu.paymentMethods')), paymentBounds);
      expect(reads, 1);
      await tester.pumpWidget(const SizedBox());
      docs.dispose();
      await updates.close();
      await auth.changes.close();
    },
  );

  testWidgets(
    'reload restores only personal fields in the first frame and waits for confirmation before offering payments',
    (tester) async {
      final auth = _AdminAuth(
        _NewAdmin('test@example.test', login: DateTime.utc(2026)),
      );
      OwnerLogin current() => ownerLoginFor(auth.currentUser, auth)!;
      final storage = <String, String>{};
      OwnerStartSession bind() => OwnerStartSession.bound(
        current(),
        current: current,
        read: (key) => storage[key],
        write: (key, value) => storage[key] = value,
        remove: storage.remove,
      );
      final updates = StreamController<AccountProfileDocument>.broadcast(
        sync: true,
      );
      var reads = 0;
      AccountProfileDocuments documents() => AccountProfileDocuments.bound(
        current: current,
        accounts: const Stream.empty(),
        session: (_) => bind(),
        documents: (_) {
          reads++;
          return updates.stream;
        },
      );
      final uid = auth.currentUser.uid;
      final first = documents();
      final reader = first.watch(uid).listen((_) {});
      await tester.pump();
      updates.add(
        _LanguageSnapshot(
          'de',
          fields: {
            'displayName': 'Ada',
            'firstName': 'Ada',
            'lastName': 'Lovelace',
            'dob': DateTime.utc(1990).millisecondsSinceEpoch,
            'stripeConnectAccountId': 'payment-account-private',
            'businessEmail': 'private-business@example.test',
          },
        ),
      );
      await tester.pump();
      expect(
        bind().personal?.keys,
        unorderedEquals([
          'displayName',
          'firstName',
          'lastName',
          'dob',
          'sellerStatus',
          'sellerAction',
          'sellerLinked',
          'showSales',
        ]),
      );
      expect(storage.values.join(), isNot(contains('payment-account-private')));
      expect(
        storage.values.join(),
        isNot(contains('private-business@example.test')),
      );
      unawaited(reader.cancel());
      first.dispose();
      await tester.pump();

      final reloaded = documents();
      Widget screen() => ChangeNotifierProvider(
        create: (_) => LocalizationService(),
        child: MaterialApp(
          theme: ThemeData(extensions: [AppGradients.defaultDark()]),
          home: UserProfileScreen(auth: auth, documents: reloaded),
        ),
      );
      await tester.pumpWidget(screen());
      expect(find.text('Ada'), findsOneWidget);
      expect(find.text('Ada Lovelace'), findsOneWidget);
      expect(
        find.textContaining('avatars.details.birthDateLabel'),
        findsOneWidget,
      );
      expect(find.byType(LinearProgressIndicator), findsNothing);
      expect(find.text('seller.connect'), findsNothing);
      expect(
        tester
            .widget<FilledButton>(
              find.widgetWithText(FilledButton, 'seller.continue'),
            )
            .onPressed,
        isNull,
      );
      expect(
        tester
            .widget<IconButton>(find.byKey(const ValueKey('editPersonal')))
            .onPressed,
        isNull,
      );
      expect(reloaded.confirmed(uid), isNull);
      expect(reads, 2);

      updates.add(
        _LanguageSnapshot(
          'de',
          isFromCache: true,
          fields: {'displayName': 'Old'},
        ),
      );
      updates.add(
        _LanguageSnapshot(
          'de',
          hasPendingWrites: true,
          fields: {'displayName': 'Pending'},
        ),
      );
      await tester.pump();
      expect(find.text('Ada'), findsOneWidget);
      expect(find.text('seller.connect'), findsNothing);

      updates.add(_LanguageSnapshot('de', fields: {'displayName': 'New name'}));
      await tester.pump();
      expect(find.text('Ada'), findsNothing);
      expect(find.text('New name'), findsOneWidget);
      expect(find.text('seller.connect'), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
      await tester.pumpWidget(screen());
      expect(find.text('New name'), findsOneWidget);
      expect(find.text('seller.connect'), findsOneWidget);
      expect(reads, 2);

      updates.addError(
        FirebaseException(plugin: 'cloud_firestore', code: 'permission-denied'),
      );
      await tester.pump();
      expect(bind().personal, isNull);
      expect(find.text('New name'), findsNothing);
      expect(find.text('seller.connect'), findsNothing);
      expect(find.byIcon(Icons.refresh), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
      reloaded.dispose();
      await updates.close();
      await auth.changes.close();
    },
  );

  testWidgets(
    'profile reopens with confirmed data on its first frame; navigation and live changes preserve edits',
    (tester) async {
      final auth = _AdminAuth(_NewAdmin('test@example.test'));
      final changes =
          StreamController<DocumentSnapshot<Map<String, dynamic>>>.broadcast();
      var reads = 0;
      final docs = AccountProfileDocuments.bound(
        current: () => ownerLoginFor(auth.currentUser, auth),
        accounts: const Stream.empty(),
        documents: (_) {
          reads++;
          return changes.stream;
        },
      );
      final languageReader = docs
          .watch(auth.currentUser.uid)
          .listen((_) {}, onError: (Object _) {});
      changes.add(_LanguageSnapshot('de', fields: {'displayName': 'Ada'}));
      await tester.pump();
      final show = ValueNotifier(true);
      await tester.pumpWidget(
        ChangeNotifierProvider(
          create: (_) => LocalizationService(),
          child: MaterialApp(
            theme: ThemeData(extensions: [AppGradients.defaultDark()]),
            home: ValueListenableBuilder<bool>(
              valueListenable: show,
              builder: (_, visible, _) => IndexedStack(
                index: visible ? 0 : 1,
                children: [
                  UserProfileScreen(auth: auth, documents: docs),
                  const Text('anderer Bereich'),
                ],
              ),
            ),
          ),
        ),
      );
      expect(find.byType(CircularProgressIndicator), findsNothing);
      expect(find.text('profile.personalData'), findsOneWidget);
      final photoButton = find
          .ancestor(
            of: find.byIcon(Icons.add_photo_alternate),
            matching: find.byType(GestureDetector),
          )
          .first;
      final openPhoto = tester.widget<GestureDetector>(photoButton).onTap!;
      openPhoto();
      openPhoto();
      await tester.pumpAndSettle();
      expect(find.text('gallery.source.gallery'), findsOneWidget);
      Navigator.of(tester.element(find.text('gallery.source.gallery'))).pop();
      await tester.pumpAndSettle();
      expect(find.text('gallery.source.gallery'), findsNothing);
      expect(tester.widget<GestureDetector>(photoButton).onTap, isNotNull);

      await tester.tap(find.byKey(const ValueKey('editPersonal')));
      await tester.pumpAndSettle();
      final field = find.byType(EditableText).first;
      expect(tester.widget<EditableText>(field).controller.text, 'Ada');
      await tester.enterText(field, 'Noch nicht gespeichert');
      final profileState = tester.state(find.byType(UserProfileScreen));
      show.value = false;
      await tester.pump();
      changes.add(
        _LanguageSnapshot('de', fields: {'displayName': 'Ada', 'credits': 3}),
      );
      await tester.pump();
      show.value = true;
      await tester.pump();
      expect(tester.state(find.byType(UserProfileScreen)), same(profileState));
      expect(
        tester.widget<EditableText>(field).controller.text,
        'Noch nicht gespeichert',
      );
      expect(find.byIcon(Icons.save_outlined), findsOneWidget);
      expect(reads, 1);
      Future<void> retryAfter(String code) async {
        changes.addError(
          FirebaseException(plugin: 'cloud_firestore', code: code),
        );
        await tester.pumpAndSettle();
        expect(find.byType(EditableText), findsNothing);
        if (code == 'unavailable') {
          final previous = reads;
          await tester.pump(const Duration(seconds: 1));
          expect(reads, previous + 1);
        } else {
          await tester.tap(find.byIcon(Icons.refresh));
          await tester.pump();
        }
        changes.add(
          _LanguageSnapshot('de', fields: {'displayName': 'Aktuell'}),
        );
        await tester.pumpAndSettle();
        if (code != 'unavailable') {
          await tester.tap(find.byKey(const ValueKey('editPersonal')));
          await tester.pumpAndSettle();
        }
      }

      await retryAfter('unavailable');
      expect(
        tester.widget<EditableText>(field).controller.text,
        'Noch nicht gespeichert',
      );
      expect(find.byIcon(Icons.save_outlined), findsOneWidget);
      await retryAfter('permission-denied');
      expect(tester.widget<EditableText>(field).controller.text, 'Aktuell');
      expect(find.byIcon(Icons.save_outlined), findsNothing);
      await tester.pumpWidget(const SizedBox());
      await tester.pumpWidget(
        ChangeNotifierProvider(
          create: (_) => LocalizationService(),
          child: MaterialApp(
            theme: ThemeData(extensions: [AppGradients.defaultDark()]),
            home: UserProfileScreen(auth: auth, documents: docs),
          ),
        ),
      );
      expect(find.byType(CircularProgressIndicator), findsNothing);
      expect(find.text('profile.personalData'), findsOneWidget);
      expect(reads, 3);
      await tester.pumpWidget(const SizedBox());
      unawaited(languageReader.cancel());
      docs.dispose();
      show.dispose();
      unawaited(changes.close());
      unawaited(auth.changes.close());
      await tester.pump();
    },
  );

  testWidgets(
    'unfinished onboarding keeps the actual Home profile and draft on the round trip through Startseite',
    (tester) async {
      setupFirebaseCoreMocks();
      await Firebase.initializeApp();
      final backend = homeBackend;
      auth_platform.FirebaseAuthPlatform.instance = _HomeAuth();
      store.FirebaseFirestorePlatform.instance = backend;
      SharedPreferences.setMockInitialValues({});
      final strings = _DelayedTranslations()..complete();
      final home = GlobalKey<HomeNavigationScreenState>();
      await tester.pumpWidget(
        MultiProvider(
          providers: [
            Provider<AuthService>(create: (_) => AuthService()),
            ChangeNotifierProvider<LocalizationService>.value(value: strings),
            ChangeNotifierProvider<LanguageService>(
              create: (_) => _SelectedLanguage(),
            ),
          ],
          child: MaterialApp(
            theme: ThemeData(extensions: [AppGradients.defaultDark()]),
            home: HomeNavigationScreen.profile(
              key: home,
              checkAdminRole: () async => false,
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      final profile = tester.state(find.byType(UserProfileScreen));
      expect(find.text('ghost.adminView'), findsNothing);
      expect(find.byKey(const ValueKey('editAddress')), findsNothing);
      expect(find.byKey(const ValueKey('country')), findsNothing);
      expect(find.byKey(const ValueKey('phoneNational')), findsNothing);
      await tester.tap(find.byKey(const ValueKey('editPersonal')));
      await tester.pumpAndSettle();
      Finder input(String label) => find.descendant(
        of: find.byWidgetPredicate(
          (w) => w is CustomTextField && w.label == label,
        ),
        matching: find.byType(EditableText),
      );
      final field = input('avatars.details.firstNameLabel');
      await tester.enterText(field, 'Offener Entwurf');
      unawaited(
        Navigator.of(home.currentContext!).push<void>(
          MaterialPageRoute(
            settings: const RouteSettings(name: '/profile'),
            builder: (_) => const UserProfilePublicScreen(),
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byIcon(Icons.menu));
      await tester.pumpAndSettle();
      await tester.tap(
        find.descendant(
          of: find.byType(AppDrawer),
          matching: find.text('profile'),
        ),
      );
      await tester.pumpAndSettle();
      expect(
        find.byType(UserProfilePublicScreen, skipOffstage: false),
        findsNothing,
      );
      expect(tester.state(find.byType(UserProfileScreen)), same(profile));
      expect(
        tester.widget<EditableText>(field).controller.text,
        'Offener Entwurf',
      );
      // Make the current server state available to both subscribers before leaving the profile.
      backend.updates.add(null);
      await tester.pump();
      await tester.pump();
      await tester.tap(find.text('navigation.home'));
      await tester.pumpAndSettle();
      expect(backend.avatarQueries, 1);
      expect(find.byType(ExploreScreen), findsOneWidget);
      expect(find.byType(FirstAvatarIntro), findsNothing);
      await tester.tap(find.text('avatars.title'));
      await tester.pumpAndSettle();
      expect(find.byType(FirstAvatarIntro), findsOneWidget);
      expect(find.text('ghost.adminView'), findsNothing);
      await tester.tap(find.text('navigation.home'));
      await tester.pumpAndSettle();
      expect(find.byType(UserProfileScreen), findsNothing);
      expect(
        tester.state(find.byType(UserProfileScreen, skipOffstage: false)),
        same(profile),
      );
      home.currentState!.openProfile();
      await tester.pumpAndSettle();
      expect(tester.state(find.byType(UserProfileScreen)), same(profile));
      expect(
        tester.widget<EditableText>(field).controller.text,
        'Offener Entwurf',
      );
      expect(find.byIcon(Icons.save_outlined), findsOneWidget);
      backend.document['street'] = 'Externe Straße';
      backend.updates.add(null);
      await tester.pumpAndSettle();
      expect(find.textContaining('Externe Straße'), findsNothing);
      backend.rejectWrite = true;
      await tester.tap(find.byIcon(Icons.save_outlined));
      await tester.pumpAndSettle();
      expect(
        backend.writes,
        hasLength(1),
        reason: tester
            .widgetList<Text>(find.byType(Text))
            .map((v) => v.data)
            .join(' | '),
      );
      expect(
        backend.writes.single.keys,
        unorderedEquals(['firstName', 'updatedAt']),
      );
      expect(backend.document['firstName'], 'Ada');
      expect(
        tester.widget<EditableText>(field).controller.text,
        'Offener Entwurf',
      );
      expect(find.byIcon(Icons.save_outlined), findsOneWidget);
      backend.rejectWrite = false;
      await tester.tap(find.byIcon(Icons.save_outlined));
      await tester.pumpAndSettle();
      expect(backend.writes, hasLength(2));
      expect(
        backend.writes.last.keys,
        unorderedEquals(['firstName', 'updatedAt']),
      );
      expect(backend.document['firstName'], 'Offener Entwurf');
      expect(backend.document['street'], 'Externe Straße');
      expect(find.byIcon(Icons.save_outlined), findsNothing);
      expect(find.text('profile.deleteAccount'), findsNothing);
      expect(field, findsNothing);
      final editPersonal = find.byKey(const ValueKey('editPersonal'));
      await tester.ensureVisible(editPersonal);
      await tester.tap(editPersonal);
      await tester.pumpAndSettle();
      backend.writeAcknowledgement = Completer<void>();
      await tester.enterText(field, 'Zweiter Name');
      await tester.pump();
      await tester.tap(find.byIcon(Icons.save_outlined));
      await tester.pump();
      backend.document['firstName'] = 'Offener Entwurf';
      backend.updates.add(null);
      await tester.pump();
      backend.writeAcknowledgement!.complete();
      await tester.pumpAndSettle();
      expect(field, findsNothing);
      expect(find.textContaining('Offener Entwurf'), findsOneWidget);
      backend.writeAcknowledgement = null;
      expect(find.text('profile.verify'), findsNothing);
      expect(backend.profileWatches, 1);
      await tester.pumpWidget(const SizedBox());
      strings.dispose();
    },
  );

  test(
    'only a definitively unattached new profile photo is discarded',
    () async {
      setupFirebaseCoreMocks();
      await Firebase.initializeApp();
      final backend = homeBackend;
      auth_platform.FirebaseAuthPlatform.instance = _HomeAuth();
      store.FirebaseFirestorePlatform.instance = backend;
      final storage = _PhotoStorage();
      final service = UserService(storage: storage);
      Future<void> save(bool Function() current) =>
          service.saveCroppedProfilePhoto(
            previousUrl: backend.document['profileImageUrl'] as String?,
            bytes: Uint8List.fromList([1, 2, 3]),
            isCurrent: current,
          );
      backend.photoCommitError = 'permission-denied';
      await expectLater(save(() => true), throwsA(isA<FirebaseException>()));
      expect(storage.uploads.single.puts, 1);
      expect(
        storage.uploads.single.fullPath,
        startsWith('users/new-profile-owner/images/profileImage/'),
      );
      expect(storage.uploads.single.deletions, 1);
      backend.photoCommitError = 'unavailable';
      await expectLater(save(() => true), throwsA(isA<FirebaseException>()));
      expect(storage.uploads.last.deletions, 0);
      final beforeCancel = backend.photoCommits;
      var checks = 0;
      await save(() => checks++ == 0);
      expect(backend.photoCommits, beforeCancel);
      expect(storage.uploads.last.deletions, 1);
      backend.photoCommitError = null;
      await save(() => true);
      expect(storage.uploads.last.deletions, 0);
      expect(backend.photoCommits, beforeCancel + 1);
      final previous = backend.document['profileImageUrl'] as String;
      const newer = 'gs://example.local/profile_newer.jpg';
      await expectLater(
        service.saveCroppedProfilePhoto(
          previousUrl: previous,
          bytes: Uint8List.fromList([4, 5]),
          isCurrent: () => true,
          onUploaded: (_) => backend.document['profileImageUrl'] = newer,
        ),
        throwsStateError,
      );
      expect(backend.document['profileImageUrl'], newer);
      expect(storage.uploads.last.deletions, 1);
    },
  );

  Future<void> openAdminUserView(
    WidgetTester tester, {
    bool profile = false,
  }) async {
    setupFirebaseCoreMocks();
    await Firebase.initializeApp();
    auth_platform.FirebaseAuthPlatform.instance = _HomeAuth();
    final adminAuth = _AdminAuth(
      _NewAdmin('struppilog@gmail.com', uid: 'new-profile-owner'),
    );
    addTearDown(adminAuth.changes.close);
    store.FirebaseFirestorePlatform.instance = homeBackend;
    SharedPreferences.setMockInitialValues({});
    final strings = _DelayedTranslations()..complete();
    await tester.pumpWidget(
      MultiProvider(
        providers: [
          Provider<AuthService>(create: (_) => AuthService()),
          ChangeNotifierProvider<LocalizationService>.value(value: strings),
          ChangeNotifierProvider<LanguageService>(
            create: (_) => _SelectedLanguage(),
          ),
        ],
        child: MaterialApp(
          theme: ThemeData(extensions: [AppGradients.defaultDark()]),
          home: profile
              ? HomeNavigationScreen.profile(
                  auth: adminAuth,
                  checkAdminRole: () async => true,
                )
              : HomeNavigationScreen(
                  auth: adminAuth,
                  checkAdminRole: () async => true,
                ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.byIcon(Icons.admin_panel_settings), findsOneWidget);
    await tester.tap(find.text('ghost.userView'));
    await tester.pumpAndSettle();
    homeBackend.updates.add(null);
    await tester.pumpAndSettle();
  }

  testWidgets(
    'verified admin enters the regular avatar flow and returns through its drawer',
    (tester) async {
      await openAdminUserView(tester, profile: true);
      expect(find.byType(UserProfileScreen), findsOneWidget);
      await tester.tap(find.text('navigation.home'));
      await tester.pumpAndSettle();
      await tester.tap(find.byIcon(Icons.menu).first);
      await tester.pumpAndSettle();
      final adminLink = find.descendant(
        of: find.byType(AppDrawer),
        matching: find.text('ghost.adminView'),
      );
      expect(adminLink, findsOneWidget);
      await tester.tap(adminLink);
      await tester.pumpAndSettle();
      expect(find.byIcon(Icons.admin_panel_settings), findsOneWidget);
    },
  );

  testWidgets(
    'admin footer keeps Home mounted through first-avatar intro and returns to administration',
    (tester) async {
      await openAdminUserView(tester);
      addTearDown(() => tester.binding.setSurfaceSize(null));
      Finder tab(String label) => find.descendant(
        of: find.byType(HomeTabBar),
        matching: find.text(label),
      );
      final feed = tester.state(find.byType(ExploreScreen));
      for (final width in [430.0, 320.0]) {
        await tester.binding.setSurfaceSize(Size(width, 780));
        await tester.pumpAndSettle();
        await tester.tap(tab('avatars.title'));
        await tester.pumpAndSettle();
        expect(find.byType(FirstAvatarIntro), findsOneWidget);
        expect(
          find.byIcon(Icons.admin_panel_settings).hitTestable(),
          findsOneWidget,
        );
        for (final label in [
          'navigation.home',
          'avatars.title',
          'navigation.favorites',
          'navigation.moments',
          'ghost.adminView',
        ]) {
          expect(tab(label).hitTestable(), findsOneWidget);
        }
        await tester.tap(tab('navigation.home'));
        await tester.pumpAndSettle();
        expect(tester.state(find.byType(ExploreScreen)), same(feed));
      }
      await tester.tap(tab('avatars.title'));
      await tester.pumpAndSettle();
      await tester.tap(tab('ghost.adminView'));
      await tester.pumpAndSettle();
      expect(find.byIcon(Icons.admin_panel_settings), findsOneWidget);
      expect(find.byType(HomeTabBar), findsNothing);
    },
  );

  testWidgets('new main admin goes to the backend before avatar onboarding', (
    tester,
  ) async {
    final auth = _AdminAuth(
      _NewAdmin('struppilog@gmail.com', emailVerified: false),
    );
    addTearDown(auth.changes.close);
    await tester.pumpWidget(
      ChangeNotifierProvider<LocalizationService>(
        create: (_) => LocalizationService(),
        child: MaterialApp(home: HomeNavigationScreen(auth: auth)),
      ),
    );
    auth.changes.add(auth.currentUser);
    await tester.pumpAndSettle();
    expect(find.byIcon(Icons.admin_panel_settings), findsOneWidget);
    expect(find.byType(FirstAvatarIntro), findsNothing);
  });
  testWidgets('appointed admin waits for the server role and can retry', (
    tester,
  ) async {
    final auth = _AdminAuth(_NewAdmin('appointed@example.test'));
    addTearDown(auth.changes.close);
    final result = Completer<bool>();
    var calls = 0;
    await tester.pumpWidget(
      ChangeNotifierProvider<LocalizationService>(
        create: (_) => LocalizationService(),
        child: MaterialApp(
          home: HomeNavigationScreen(
            auth: auth,
            checkAdminRole: () {
              calls++;
              return calls == 1 ? result.future : Future.value(true);
            },
          ),
        ),
      ),
    );
    auth.changes.add(auth.currentUser);
    await tester.pump();
    expect(calls, 1);
    expect(find.byIcon(Icons.admin_panel_settings), findsNothing);
    result.completeError(StateError('offline'));
    await tester.pumpAndSettle();
    await tester.tap(find.byIcon(Icons.refresh));
    await tester.pumpAndSettle();
    expect(calls, 2);
    expect(find.byIcon(Icons.admin_panel_settings), findsOneWidget);
    expect(find.byType(FirstAvatarIntro), findsNothing);
  });

  Future<ModalRoute<dynamic>> openFeedSignIn(
    WidgetTester tester,
    _FeedAuth auth,
    Future<bool> Function() checkRole, {
    bool discovery = true,
    bool returnToAvatar = false,
    String? entry,
  }) async {
    setupFirebaseCoreMocks();
    await Firebase.initializeApp();
    auth_platform.FirebaseAuthPlatform.instance = _HomeAuth(signedIn: false);
    store.FirebaseFirestorePlatform.instance = homeBackend;
    SharedPreferences.setMockInitialValues({});
    final nav = GlobalKey<NavigatorState>();
    await tester.pumpWidget(
      MultiProvider(
        providers: [
          Provider<AuthService>(create: (_) => AuthService()),
          ChangeNotifierProvider<LocalizationService>(
            create: (_) => _DelayedTranslations()..complete(),
          ),
          ChangeNotifierProvider<LanguageService>(
            create: (_) => _SelectedLanguage(),
          ),
        ],
        child: MaterialApp(
          navigatorKey: nav,
          theme: ThemeData(extensions: [AppGradients.defaultDark()]),
          initialRoute: discovery ? '/explore' : '/feed/shared',
          routes: {
            '/explore': (_) => AuthGate(
              auth: auth,
              checkAdminRole: checkRole,
              publicFeed: const ExploreScreen(key: ValueKey('guest-explore')),
            ),
            '/feed/shared': (_) => const ExploreScreen(
              publicEntry: true,
              initialAvatarId: 'shared',
            ),
            '/home': (_) =>
                HomeNavigationScreen(auth: auth, checkAdminRole: checkRole),
          },
          onGenerateRoute: (settings) {
            if (settings.name != '/sign-in') return null;
            return PageRouteBuilder<void>(
              settings: settings,
              opaque: false,
              transitionDuration: Duration.zero,
              reverseTransitionDuration: Duration.zero,
              pageBuilder: (_, _, _) => FeedSignInScreen(
                auth: auth,
                checkAdminRole: checkRole,
                returnToAvatar: returnToAvatar,
              ),
            );
          },
        ),
      ),
    );
    auth.changes.add(null);
    await tester.pump();
    final feed = ModalRoute.of(tester.element(find.byType(ExploreScreen)))!;
    expect(feed.isCurrent, isTrue);
    unawaited(
      nav.currentState!.pushNamed(
        '/sign-in',
        arguments:
            entry ??
            (discovery ? AuthScreen.discoverySignIn : AuthScreen.votePrompt),
      ),
    );
    await tester.pump();
    expect(find.byType(FeedSignInScreen), findsOneWidget);
    expect(find.byType(AuthScreen), findsOneWidget);
    expect(feed.isCurrent, isFalse);
    return feed;
  }

  for (final (admin, like) in [(false, false), (true, false), (false, true)]) {
    testWidgets(
      'feed sign-in from guest discovery ${like ? "like" : "menu"} sends a confirmed ${admin ? "admin to administration" : "member home"}',
      (tester) async {
        final auth = _FeedAuth();
        addTearDown(auth.changes.close);
        final role = Completer<bool>();
        final feed = await openFeedSignIn(
          tester,
          auth,
          () => role.future,
          entry: like ? AuthScreen.votePrompt : AuthScreen.discoverySignIn,
        );
        auth.signIn(
          _NewAdmin(admin ? 'appointed@example.test' : 'member@example.test'),
        );
        await tester.pump();
        await tester.pump();
        expect(feed.isCurrent, isFalse);
        expect(find.byIcon(Icons.admin_panel_settings), findsNothing);
        expect(
          find.byKey(const ValueKey('guest-explore'), skipOffstage: false),
          findsNothing,
        );
        role.complete(admin);
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 350));
        await tester.pump();
        expect(
          find.byIcon(Icons.admin_panel_settings),
          admin ? findsOneWidget : findsNothing,
        );
        expect(find.byType(AuthScreen), findsNothing);
        expect(
          find.byWidgetPredicate(
            (widget) => widget is ExploreScreen && !widget.inHomeNavigation,
            skipOffstage: false,
          ),
          findsNothing,
        );
        if (!admin) {
          expect(find.text('navigation.home'), findsOneWidget);
          expect(
            find.byWidgetPredicate(
              (widget) => widget is ExploreScreen && widget.inHomeNavigation,
            ),
            findsOneWidget,
          );
        }
        await tester.pumpWidget(const SizedBox());
      },
    );
  }

  testWidgets(
    'feed sign-in for a shared avatar ignores the previous login’s pending admin role and returns to the avatar',
    (tester) async {
      final auth = _FeedAuth();
      addTearDown(auth.changes.close);
      final firstRole = Completer<bool>();
      final nextRole = Completer<bool>();
      final firstLogin = DateTime.utc(2026, 12, 1);
      final nextLogin = firstLogin.add(const Duration(hours: 1));
      final checked = <DateTime?>[];
      final feed = await openFeedSignIn(tester, auth, () {
        final login = auth.currentUser!.metadata.lastSignInTime;
        checked.add(login);
        return login == firstLogin ? firstRole.future : nextRole.future;
      }, discovery: false);
      auth.signIn(_NewAdmin('appointed@example.test', login: firstLogin));
      await tester.pump();
      await tester.pump();
      expect(checked, contains(firstLogin));
      auth.signIn(_NewAdmin('appointed@example.test', login: nextLogin));
      await tester.pump();
      await tester.pump();
      firstRole.complete(true);
      await tester.pump();
      expect(feed.isCurrent, isFalse);
      expect(find.byIcon(Icons.admin_panel_settings), findsNothing);
      nextRole.complete(false);
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 350));
      await tester.pump();
      expect(checked, containsAllInOrder([firstLogin, nextLogin]));
      expect(feed.isCurrent, isTrue);
      expect(find.byType(FeedSignInScreen), findsNothing);
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'embed sign-in returns to the same feed without building Home or administration',
    (tester) async {
      final auth = _FeedAuth();
      addTearDown(auth.changes.close);
      var checks = 0;
      final feed = await openFeedSignIn(
        tester,
        auth,
        () async {
          checks++;
          return true;
        },
        discovery: false,
        returnToAvatar: true,
      );
      auth.signIn(_NewAdmin('appointed@example.test'));
      await tester.pump();
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 350));
      expect(feed.isCurrent, isTrue);
      expect(find.byType(FeedSignInScreen), findsNothing);
      expect(
        find.byType(HomeNavigationScreen, skipOffstage: false),
        findsNothing,
      );
      expect(
        tester
            .widget<ExploreScreen>(find.byType(ExploreScreen))
            .initialAvatarId,
        'shared',
      );
      expect(checks, 0);
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'embed renders only the guest controls even with a signed-in owner and rejects a different card',
    (tester) async {
      setupFirebaseCoreMocks();
      await Firebase.initializeApp();
      auth_platform.FirebaseAuthPlatform.instance = _HomeAuth();
      store.FirebaseFirestorePlatform.instance = homeBackend;
      final previous = FirebaseFunctionsPlatform.instance;
      final api = _FavoriteFunctions(const [])
        ..answers['getMediaTimelineOffers'] = {'items': []}
        ..answers['campaignMediaCheckout'] = {'items': []};
      FirebaseFunctionsPlatform.instance = api;
      addTearDown(() => FirebaseFunctionsPlatform.instance = previous);
      SharedPreferences.setMockInitialValues({});
      final owner = FirebaseAuth.instance.currentUser!;
      final profileWatches = homeBackend.profileWatches;
      final queries = homeBackend.avatarQueries;
      final writes = homeBackend.writes.length;
      final changes = StreamController<AvatarData?>.broadcast();
      addTearDown(changes.close);
      final pages = PublicAvatarPages(
        () => fail('Unexpected public directory watch'),
        (_) async => fail('Unexpected public directory read'),
        liveProfile: () => changes.stream,
      );
      AvatarData row(String id) => AvatarData.fromMap({
        'id': id,
        'firstName': id,
        'userId': owner.uid,
        'isPublic': true,
        'hasCircles': true,
        'privateChatUntilMs': DateTime.now()
            .add(const Duration(hours: 1))
            .millisecondsSinceEpoch,
      });
      await tester.pumpWidget(
        ChangeNotifierProvider<LocalizationService>(
          create: (_) => _DelayedTranslations()..complete(),
          child: MaterialApp(
            theme: ThemeData(extensions: [AppGradients.defaultDark()]),
            home: AvatarEmbed(
              avatarId: 'original',
              child: ExploreScreen(
                initialAvatarId: 'original',
                publicEntry: true,
                embeddedPages: pages,
              ),
            ),
          ),
        ),
      );
      changes.add(row('original'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 220));
      await tester.pump();
      expect(
        tester.widget<EmbedCommunity>(find.byType(EmbedCommunity)).avatarId,
        'original',
      );
      expect(find.byType(CommunityActions), findsNothing);
      expect(find.byType(AvatarSignInButton), findsOneWidget);
      expect(find.byIcon(Icons.timeline), findsOneWidget);
      expect(find.byIcon(Icons.shopping_cart_outlined), findsOneWidget);
      expect(find.byIcon(Icons.search), findsNothing);
      expect(find.byIcon(Icons.trip_origin), findsNothing);
      expect(find.byType(HomeTabBar), findsNothing);
      expect(find.byType(AppDrawer, skipOffstage: false), findsNothing);
      expect(homeBackend.profileWatches, profileWatches);
      expect(homeBackend.avatarQueries, queries);
      expect(homeBackend.writes, hasLength(writes));
      expect(api.batches, isEmpty);
      changes.add(row('different'));
      await tester.pump();
      await tester.pump();
      expect(find.byType(EmbedCommunity), findsNothing);
      expect(find.text('different'), findsNothing);
      await tester.pumpWidget(const SizedBox());
      await tester.pump(const Duration(seconds: 1));
    },
  );

  testWidgets('first-avatar handoff waits for its button to be painted', (
    tester,
  ) async {
    final strings = _DelayedTranslations();
    var handoff = false;
    await tester.pumpWidget(
      MultiProvider(
        providers: [
          ChangeNotifierProvider<LanguageService>(
            create: (_) => _SelectedLanguage(),
          ),
          ChangeNotifierProvider<LocalizationService>.value(value: strings),
        ],
        child: MaterialApp(
          home: Scaffold(
            body: FirstAvatarIntro(
              onCreate: () {},
              onReady: () {
                expect(find.byType(FirstAvatarButton), findsOneWidget);
                handoff = true;
              },
            ),
          ),
        ),
      ),
    );
    expect(handoff, isFalse);
    expect(find.byType(CircularProgressIndicator), findsOneWidget);
    strings.complete();
    await tester.pump();
    expect(handoff, isTrue);
  });

  testWidgets(
    'landing FAQ keeps its frame visible and returns to the same draft',
    (tester) async {
      setupFirebaseCoreMocks();
      await Firebase.initializeApp();
      final oldAuth = auth_platform.FirebaseAuthPlatform.instance;
      final oldStore = store.FirebaseFirestorePlatform.instance;
      final oldFunctions = FirebaseFunctionsPlatform.instance;
      final oldLogin = _HomeUser.login;
      auth_platform.FirebaseAuthPlatform.instance = _HomeAuth();
      store.FirebaseFirestorePlatform.instance = _HomeData();
      FirebaseFunctionsPlatform.instance = _FavoriteFunctions(const [])
        ..answers['avatarPreparedContent'] = {'items': [], 'hasOwnVoice': true};
      addTearDown(() {
        auth_platform.FirebaseAuthPlatform.instance = oldAuth;
        store.FirebaseFirestorePlatform.instance = oldStore;
        FirebaseFunctionsPlatform.instance = oldFunctions;
        _HomeUser.login = oldLogin;
      });
      SharedPreferences.setMockInitialValues({});
      final draft = Uri.parse('/creator-landing.html?lang=de&page=sample');
      await tester.pumpWidget(
        MultiProvider(
          providers: [
            Provider<AuthService>(create: (_) => AuthService()),
            ChangeNotifierProvider<LocalizationService>(
              create: (_) => _DelayedTranslations()..complete(),
            ),
            ChangeNotifierProvider<LanguageService>(
              create: (_) => _SelectedLanguage(),
            ),
          ],
          child: MaterialApp(
            theme: ThemeData(extensions: [AppGradients.defaultDark()]),
            home: HomeNavigationScreen(
              initialOwnerPage: draft,
              checkAdminRole: () async => false,
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      final frame = find.byType(OwnerToolFrame);
      OwnerToolFrame current() => tester.widget<OwnerToolFrame>(frame);
      final original = tester.element(frame);
      for (final name in ['photo.heic', 'second.jpeg']) {
        expect(current().active && current().interactive, isTrue);
        final closed = current().onFileFaq({
          'uid': 'new-profile-owner',
          'avatarId': 'a',
          'name': name,
          'documentId': name,
          'mediaId': name,
          'mediaType': 'image',
          'version': '1',
        });
        await tester.pumpAndSettle();
        expect(find.text(name), findsOneWidget);
        expect(find.byType(EditableText), findsNWidgets(2));
        expect(
          current().active,
          isTrue,
          reason:
              'Keep the landing frame and WebKit positioning while the sheet covers it',
        );
        expect(current().interactive, isFalse);
        if (name == 'photo.heic') {
          await tester.tap(find.byType(CloseButton));
        } else {
          await tester.binding.handlePopRoute();
        }
        await tester.pumpAndSettle();
        await closed;
        expect(find.byType(BottomSheet), findsNothing);
        expect(tester.element(frame), same(original));
        expect(current().page, draft);
        expect(current().active && current().interactive, isTrue);
      }
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets('five Home tab rounds keep the same Firestore subscriptions', (
    tester,
  ) async {
    const uid = 'new-profile-owner';
    const feed = 'avatars/test-avatar/community/feed';
    const directory = 'publicAvatarDirectory/changes';
    const profile = {'users/$uid': 1};
    final previousWebView = InAppWebViewPlatform.instance;
    InAppWebViewPlatform.instance = _TabWebView();
    if (previousWebView != null) {
      addTearDown(() => InAppWebViewPlatform.instance = previousWebView);
    }
    setupFirebaseCoreMocks();
    final app = await Firebase.initializeApp();
    // Isolate cached FlutterFire delegates and give Moments a dummy bucket.
    final apps = MethodChannelFirebase.appInstances;
    final core = apps[app.name]!;
    apps[app.name] = MethodChannelFirebaseApp(
      'home-tabs',
      app.options.copyWith(storageBucket: 'test.invalid'),
    );
    addTearDown(() => apps[app.name] = core);
    final previousAuth = auth_platform.FirebaseAuthPlatform.instance;
    final previousLogin = _HomeUser.login;
    auth_platform.FirebaseAuthPlatform.instance = _HomeAuth(
      login: DateTime.utc(2026, 12, 15),
    );
    final active = <String, int>{};
    final backend = _HomeData(active: active);
    final previousStore = store.FirebaseFirestorePlatform.instance;
    store.FirebaseFirestorePlatform.instance = backend;
    SharedPreferences.setMockInitialValues({});
    final previous = FirebaseFunctionsPlatform.instance;
    final row = {
      'id': 'test-avatar',
      'userId': uid,
      'firstName': 'Sample',
      'isPublic': true,
      'createdAt': 1000,
      'updatedAt': 1000,
    };
    backend.favoriteRows = [row];
    backend.document.addAll({
      'isOnboarded': true,
      'favoriteAvatarIds': ['test-avatar'],
    });
    FirebaseFunctionsPlatform.instance = _FavoriteFunctions(const [])
      ..answers.addAll({
        'getPublicAvatars': {
          'items': [row],
        },
        'ghostCreditOverview': {'status': 'ready'},
        'avatarAccess': {'state': 'public'},
      });
    addTearDown(() {
      FirebaseFunctionsPlatform.instance = previous;
      store.FirebaseFirestorePlatform.instance = previousStore;
      auth_platform.FirebaseAuthPlatform.instance = previousAuth;
      _HomeUser.login = previousLogin;
      AccountProfileDocuments.instance.confirmed(uid);
    });
    final navigation = MultiProvider(
      providers: [
        Provider<AuthService>(create: (_) => AuthService()),
        ChangeNotifierProvider<LocalizationService>(
          create: (_) => _DelayedTranslations()..complete(),
        ),
        ChangeNotifierProvider<LanguageService>(
          create: (_) => _SelectedLanguage(),
        ),
      ],
      child: MaterialApp(
        theme: ThemeData(extensions: [AppGradients.defaultDark()]),
        home: HomeNavigationScreen(checkAdminRole: () async => false),
      ),
    );
    // Let cancellations that await FlutterFire futures finish outside the fake clock.
    Future<void> drain() async {
      await tester.runAsync(() => Future<void>.delayed(Duration.zero));
      await tester.pump();
    }

    const initial = {
      ...profile,
      'avatars':
          2, // Home owner range and the independently ordered owner list.
      'ownerStorage/$uid': 1,
      directory: 1,
      feed: 1,
      '$feed/threads': 1,
      '$feed/viewers/$uid/hearts/entry': 1,
      'avatars/test-avatar/social_updates/current': 1,
    };
    Future<void> open() async {
      await tester.pumpWidget(navigation);
      await tester.pumpAndSettle();
      await tester.pump(const Duration(milliseconds: 300));
      await drain();
      expect(find.byType(ExploreScreen), findsOneWidget);
      expect(active, initial);
    }

    Future<void> close() async {
      await tester.pumpWidget(const SizedBox());
      await tester.pump(const Duration(minutes: 3)); // Comment-page expiry.
      await drain();
      expect(active, profile); // The signed-in profile spans the whole login.
    }

    await open();
    expect(find.text('ghost.adminView'), findsNothing);
    final expected = Map.of(initial);
    int? warmed;
    for (var round = 1; round <= 5; round++) {
      for (final (label, screen) in [
        ('avatars.title', AvatarListScreen),
        ('navigation.favorites', FavoritesScreen),
        ('navigation.moments', MomentsScreen),
        ('navigation.home', ExploreScreen),
      ]) {
        await tester.tap(
          find.descendant(
            of: find.byType(HomeTabBar),
            matching: find.text(label),
          ),
        );
        await tester.pumpAndSettle();
        await tester.pump(const Duration(milliseconds: 300));
        await drain();
        expect(find.byType(screen), findsOneWidget);
        if (screen == FavoritesScreen) {
          expected['ghostWallets/$uid/avatars'] = 1;
        }
        if (screen == MomentsScreen) {
          expected['users/$uid/ghostReveals'] = 1;
          expected[directory] = 2;
        }
        expect(active, expected, reason: '$label in round $round');
        if (round > 1) {
          expect(
            backend.subscriptions,
            warmed,
            reason: '$label in round $round',
          );
        }
      }
      warmed ??= backend.subscriptions;
    }
    await close();
    await open();
    await close();
  });

  for (final entry in [
    '/avatar-list',
    '/home',
    '/favorites',
    '/moments',
    '/my-profile',
    '/creator-landing.html',
    '/promotion.html',
  ]) {
    testWidgets('signed-out direct entry $entry returns to the root gate', (
      tester,
    ) async {
      final auth = _SignedOutAuth();
      addTearDown(auth.changes.close);
      await tester.pumpWidget(
        MaterialApp(
          initialRoute: entry,
          routes: {
            '/': (_) =>
                const PasswordGate(child: Scaffold(body: Text('Test login'))),
            '/home': (_) => HomeNavigationScreen(auth: auth),
            '/favorites': (_) =>
                HomeNavigationScreen(initialIndex: 2, auth: auth),
            '/moments': (_) => HomeNavigationScreen.moments(auth: auth),
            '/my-profile': (_) => HomeNavigationScreen.profile(auth: auth),
            for (final tool in ['/creator-landing.html', '/promotion.html'])
              tool: (_) => HomeNavigationScreen(
                initialOwnerPage: Uri.parse(tool),
                auth: auth,
              ),
            '/avatar-list': (_) =>
                HomeNavigationScreen(initialIndex: 1, auth: auth),
          },
        ),
      );
      await tester.pump();
      expect(find.byType(HomeNavigationScreen), findsOneWidget);
      expect(find.text('Test login'), findsNothing);
      expect(find.byType(CircularProgressIndicator), findsOneWidget);
      auth.changes.add(null);
      await tester.pump();
      await tester.pumpAndSettle();
      expect(find.byType(PasswordGate), findsOneWidget);
      expect(find.text('Test login'), findsOneWidget);
      expect(find.byType(HomeNavigationScreen), findsNothing);
    });
  }
}
