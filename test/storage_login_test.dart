// Installed Firebase plugins expose test doubles through their platform APIs.
// ignore_for_file: depend_on_referenced_packages

import 'dart:async';
import 'dart:typed_data';
import 'package:cloud_firestore_platform_interface/cloud_firestore_platform_interface.dart';
import 'package:cloud_functions_platform_interface/cloud_functions_platform_interface.dart';
import 'package:firebase_auth_platform_interface/firebase_auth_platform_interface.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_core_platform_interface/firebase_core_platform_interface.dart'
    show MethodChannelFirebase, MethodChannelFirebaseApp;
import 'package:firebase_core_platform_interface/test.dart';
import 'package:firebase_storage_platform_interface/firebase_storage_platform_interface.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart' show PlatformException;
import 'package:flutter_test/flutter_test.dart';
import 'package:plugin_platform_interface/plugin_platform_interface.dart';
import 'package:provider/provider.dart';
import 'package:sunriza26/screens/media_gallery_screen.dart';
import 'package:sunriza26/screens/playlist_list_screen.dart';
import 'package:sunriza26/services/gallery_upload_recovery.dart';
import 'package:sunriza26/services/localization_service.dart';
import 'package:sunriza26/services/owner_start_session.dart';
import 'package:sunriza26/theme/app_theme.dart';
import 'package:sunriza26/widgets/purchase_receipt_button.dart';
import 'package:video_player_platform_interface/video_player_platform_interface.dart';

class _User extends Fake
    with MockPlatformInterfaceMixin
    implements UserPlatform, UserMetadata {
  @override
  String uid = 'owner';
  @override
  UserMetadata get metadata => this;
  @override
  DateTime lastSignInTime = DateTime.fromMillisecondsSinceEpoch(1);
}

class _Auth extends FirebaseAuthPlatform {
  @override
  FirebaseAuthPlatform delegateFor({required FirebaseApp app}) => this;
  @override
  FirebaseAuthPlatform setInitialValues({
    InternalUserDetails? currentUser,
    String? languageCode,
  }) => this;
  @override
  final _User currentUser = _User();
}

class _Firestore extends FirebaseFirestorePlatform {
  int listReads = 0;
  int ids = 0;
  final creations = <Completer<void>>[];
  final written = <String>[];
  final checked = <String>[];
  Map<String, dynamic>? existing;

  Future<void> write(String path, Map<String, dynamic> data) {
    expect(path, 'avatars/avatar/playlists/${data["id"]}');
    expect(data['name'], 'Jazz');
    written.add(path);
    final result = Completer<void>();
    creations.add(result);
    return result.future;
  }

  @override
  Future<T?> runTransaction<T>(
    TransactionHandler<T> transactionHandler, {
    Duration timeout = const Duration(seconds: 30),
    int maxAttempts = 5,
  }) async {
    final transaction = _PlaylistRetry(this);
    final result = await transactionHandler(transaction);
    await transaction.pending;
    return result;
  }

  @override
  FirebaseFirestorePlatform delegateFor({
    required FirebaseApp app,
    required String databaseId,
  }) => this;
  @override
  CollectionReferencePlatform collection(String path) =>
      _Collection(this, path);
}

class _PlaylistRetry extends TransactionPlatform {
  _PlaylistRetry(this.store);
  final _Firestore store;
  Future<void>? pending;

  @override
  Future<DocumentSnapshotPlatform> get(String path) async {
    store.checked.add(path);
    return DocumentSnapshotPlatform(
      store,
      path,
      store.existing,
      InternalSnapshotMetadata(hasPendingWrites: false, isFromCache: false),
    );
  }

  @override
  TransactionPlatform set(
    String path,
    Map<String, dynamic> data, [
    SetOptions? options,
  ]) {
    pending = store.write(path, data);
    return this;
  }
}

class _Collection extends CollectionReferencePlatform {
  _Collection(super.firestore, super.path);
  @override
  DocumentReferencePlatform doc([String? id]) =>
      _Document(firestore, '$path/${id ?? ++(firestore as _Firestore).ids}');
  @override
  Map<String, dynamic> get parameters => {
    'where': <List<dynamic>>[],
    'orderBy': <List<dynamic>>[],
  };
  @override
  QueryPlatform where(List<List<dynamic>> conditions) => this;
  @override
  QueryPlatform orderBy(Iterable<List<dynamic>> orders) => this;
  @override
  QueryPlatform limit(int count) => this;
  @override
  Future<QuerySnapshotPlatform> get([
    GetOptions options = const GetOptions(),
  ]) async {
    if (path == 'avatars/avatar/playlists') {
      (firestore as _Firestore).listReads++;
      return _EmptyPlaylists(firestore);
    }
    expect(path, 'avatars/avatar/galleryUploads');
    return _Jobs(firestore);
  }
}

class _Document extends DocumentReferencePlatform {
  _Document(super.firestore, super.path);
  @override
  Future<void> set(Map<String, dynamic> data, [SetOptions? options]) =>
      (firestore as _Firestore).write(path, data);

  @override
  CollectionReferencePlatform collection(String path) =>
      _Collection(firestore, '${this.path}/$path');
}

const _path = 'avatars/avatar/images/photo.jpg';

class _EmptyPlaylists extends _Jobs {
  _EmptyPlaylists(super.store);
  @override
  List<DocumentSnapshotPlatform> get docs => [];
}

class _Jobs extends Fake
    with MockPlatformInterfaceMixin
    implements QuerySnapshotPlatform {
  _Jobs(this.store);
  final FirebaseFirestorePlatform store;
  @override
  SnapshotMetadataPlatform get metadata =>
      SnapshotMetadataPlatform(false, false);
  @override
  List<DocumentSnapshotPlatform> get docs => [
    DocumentSnapshotPlatform(
      store,
      'avatars/avatar/galleryUploads/photo',
      {
        'id': 'photo',
        'avatarId': 'avatar',
        'rightsReceipt': 'photo',
        'bucket': Firebase.app().options.storageBucket,
        'storagePath': _path,
        'originalFileName': 'photo.jpg',
        'createdAt': 1,
        'byteLength': 123,
        'contentMd5': 'checksum',
        'type': 'image',
        'ownerUid': 'owner',
        'state': 'pending',
      },
      InternalSnapshotMetadata(hasPendingWrites: false, isFromCache: false),
    ),
  ];
}

class _Invoices extends FirebaseFunctionsPlatform {
  _Invoices() : super(null, 'us-central1');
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
    expect(name, 'ensureInvoiceFiles');
    return _Invoice(this, origin, name, options, null);
  }
}

class _Invoice extends HttpsCallablePlatform {
  _Invoice(super.functions, super.origin, super.name, super.options, super.uri);
  @override
  Future<dynamic> call([dynamic params]) async {
    expect(params, {'transactionId': 'order', 'format': 'private'});
    return {
      'invoiceNumber': 'receipt',
      'invoicePdfPath': 'invoices/owner/receipt.pdf',
    };
  }
}

class _Storage extends Fake
    with MockPlatformInterfaceMixin
    implements FirebaseStoragePlatform {
  @override
  FirebaseStoragePlatform delegateFor({
    required FirebaseApp app,
    required String bucket,
  }) => this;
  @override
  String get bucket => Firebase.app().options.storageBucket!;
  final object = _Object();
  @override
  ReferencePlatform ref(String path) => object;
}

class _Object extends Fake
    with MockPlatformInterfaceMixin
    implements ReferencePlatform, FullMetadata {
  int reads = 0, downloads = 0;
  Completer<String>? videoUrl;
  @override
  ReferencePlatform child(String path) => this;
  late void Function() changeAccount;
  @override
  String get fullPath => _path;
  @override
  Map<String, String> get customMetadata => {
    'ownerUid': 'owner',
    'mediaId': 'photo',
    'type': 'image',
  };
  @override
  String get md5Hash => 'checksum';
  @override
  int get size => 123;
  @override
  Future<FullMetadata> getMetadata() async {
    reads++;
    changeAccount();
    return this;
  }

  @override
  Future<Uint8List?> getData([int? maxSize]) async {
    downloads++;
    return null;
  }

  @override
  Future<String> getDownloadURL() async {
    downloads++;
    if (videoUrl case final url?) return url.future;
    throw FirebaseException(
      plugin: 'firebase_storage',
      code: 'object-not-found',
    );
  }
}

class _VideoPlatform extends VideoPlayerPlatform {
  int created = 0;
  final played = <int>[];
  bool playing = false;
  final disposed = <int>[];
  final events = <int, StreamController<VideoEvent>>{};
  @override
  Future<void> init() async {}
  @override
  Future<int?> createWithOptions(VideoCreationOptions options) async =>
      ++created;
  @override
  Future<void> play(int id) async {
    played.add(id);
    playing = true;
  }

  @override
  Future<void> pause(int id) async => playing = false;
  @override
  Future<void> setVolume(int id, double value) async {}
  @override
  Future<void> setLooping(int id, bool value) async {}
  @override
  Future<void> setPlaybackSpeed(int id, double value) async {}
  @override
  Future<Duration> getPosition(int id) async => Duration.zero;
  @override
  Widget buildViewWithOptions(VideoViewOptions options) =>
      const SizedBox.expand();
  @override
  Stream<VideoEvent> videoEventsFor(int id) {
    final controller = events[id] = StreamController<VideoEvent>(
      onCancel: () async {},
    );
    return controller.stream;
  }

  @override
  Future<void> dispose(int id) async {
    disposed.add(id);
    await events.remove(id)?.close();
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setupFirebaseCoreMocks();
  final auth = _Auth(), storage = _Storage(), store = _Firestore();
  setUpAll(() async {
    final app = await Firebase.initializeApp();
    MethodChannelFirebase.appInstances[app.name] = MethodChannelFirebaseApp(
      app.name,
      app.options.copyWith(storageBucket: 'test.invalid'),
    );
    FirebaseAuthPlatform.instance = auth;
    FirebaseFirestorePlatform.instance = store;
    FirebaseStoragePlatform.instance = storage;
    FirebaseFunctionsPlatform.instance = _Invoices();
  });
  Future<void> openPlaylist(WidgetTester tester) async {
    store.creations.clear();
    store.written.clear();
    store.checked.clear();
    store.ids = 0;
    store.listReads = 0;
    store.existing = null;
    final loc = LocalizationService();
    addTearDown(loc.dispose);
    await tester.runAsync(() => loc.useLanguageCode('de'));
    await tester.pumpWidget(
      ChangeNotifierProvider.value(
        value: loc,
        child: MaterialApp(
          theme: ThemeData(extensions: [AppGradients.defaultDark()]),
          home: const PlaylistListScreen(avatarId: 'avatar'),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(store.listReads, 1);
    final open = tester
        .widget<IconButton>(find.widgetWithIcon(IconButton, Icons.add_outlined))
        .onPressed!;
    open();
    open();
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextFormField), 'Jazz');
    await tester.pumpAndSettle();
    final create = find.text('Anlegen');
    await tester.tap(create);
    await tester.tap(create);
  }

  testWidgets(
    'playlist creation lets users return while pending and retries the same ID on failure',
    (tester) async {
      await openPlaylist(tester);
      await tester.binding.handlePopRoute();
      await tester.pumpAndSettle();
      expect(find.byType(AlertDialog), findsNothing);
      expect(store.creations, hasLength(1));
      expect(store.listReads, 1);
      expect(find.text('Speichern…'), findsOneWidget);
      await tester.tap(find.text('Jazz'));
      await tester.pumpAndSettle();
      expect(find.byType(AlertDialog), findsOneWidget);
      expect(find.text('Jazz'), findsOneWidget);
      expect(
        tester
            .widget<ElevatedButton>(
              find.widgetWithText(ElevatedButton, 'Speichern…'),
            )
            .onPressed,
        isNull,
      );
      await tester.tap(find.text('Zurück'));
      await tester.pumpAndSettle();
      expect(find.byType(AlertDialog), findsNothing);
      expect(store.creations, hasLength(1));
      store.creations.single.completeError(StateError('rejected'));
      await tester.pumpAndSettle();
      await tester.tap(find.byIcon(Icons.add_outlined));
      await tester.pumpAndSettle();
      expect(find.text('Speichern fehlgeschlagen'), findsOneWidget);
      expect(find.text('Jazz'), findsOneWidget);
      await tester.tap(find.text('Anlegen'));
      await tester.pump();
      expect(store.creations, hasLength(2));
      expect(store.ids, 1);
      expect(store.checked, [store.written.first]);
      expect(store.written.last, store.written.first);
      store.creations.last.complete();
      await tester.pumpAndSettle();
      expect(find.byType(AlertDialog), findsNothing);
      expect(store.listReads, 2);
      await tester.tap(find.byIcon(Icons.add_outlined));
      await tester.pumpAndSettle();
      expect(find.text('Jazz'), findsNothing);
      await tester.binding.handlePopRoute();
      await tester.pumpAndSettle();
      expect(find.byType(AlertDialog), findsNothing);
      expect(store.creations, hasLength(2));
    },
  );

  testWidgets(
    'playlist confirmation after local back refreshes without a second write',
    (tester) async {
      await openPlaylist(tester);
      await tester.binding.handlePopRoute();
      await tester.pumpAndSettle();
      store.creations.single.complete();
      await tester.pumpAndSettle();
      expect(store.listReads, 2);
      expect(find.text('Speichern…'), findsNothing);
      expect(store.written, hasLength(1));
    },
  );

  testWidgets(
    'playlist draft and late confirmation stay with the original login',
    (tester) async {
      await openPlaylist(tester);
      await tester.binding.handlePopRoute();
      await tester.pumpAndSettle();
      final prior = auth.currentUser.lastSignInTime;
      addTearDown(() => auth.currentUser.lastSignInTime = prior);
      auth.currentUser.lastSignInTime = prior.add(const Duration(seconds: 1));
      await tester.tap(find.byIcon(Icons.add_outlined));
      await tester.pumpAndSettle();
      expect(find.text('Jazz'), findsNothing);
      await tester.enterText(find.byType(TextFormField), 'Rock');
      store.creations.single.complete();
      await tester.pumpAndSettle();
      expect(find.byType(AlertDialog), findsOneWidget);
      expect(find.text('Rock'), findsOneWidget);
      expect(store.listReads, 1);
      expect(store.written, hasLength(1));
      await tester.binding.handlePopRoute();
      await tester.pumpAndSettle();
    },
  );

  testWidgets(
    'playlist retry after a lost acknowledgement preserves the saved playlist',
    (tester) async {
      await openPlaylist(tester);
      store.existing = {
        'name': 'Updated elsewhere',
        'createdAt': 1,
        'updatedAt': 2,
      };
      store.creations.single.completeError(StateError('acknowledgement lost'));
      await tester.pumpAndSettle();
      expect(find.text('Speichern fehlgeschlagen'), findsOneWidget);
      await tester.tap(find.text('Anlegen'));
      await tester.pumpAndSettle();
      expect(find.byType(AlertDialog), findsNothing);
      expect(store.checked, [store.written.single]);
      expect(store.ids, 1);
      expect(store.listReads, 2);
    },
  );

  for (final stage in ['URL lookup', 'initialization', 'failure and retry']) {
    testWidgets('closing gallery video during $stage releases all players', (
      tester,
    ) async {
      final previous = VideoPlayerPlatform.instance;
      final platform = _VideoPlatform();
      VideoPlayerPlatform.instance = platform;
      final url = storage.object.videoUrl = Completer<String>();
      addTearDown(() {
        VideoPlayerPlatform.instance = previous;
        storage.object.videoUrl = null;
      });
      await tester.pumpWidget(const MaterialApp(home: Text('home')));
      final context = tester.element(find.text('home'));
      unawaited(
        showDialog<void>(
          context: context,
          builder: (_) => const GalleryVideoDialog(
            url: 'https://example.invalid/video.mp4',
            aspectRatio: 1,
            poster: Text('poster'),
          ),
        ),
      );
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 400));
      expect(platform.created, 0);
      if (stage == 'URL lookup') Navigator.pop(context);
      url.complete('https://example.invalid/fresh.mp4');
      await tester.pump();
      if (stage == 'URL lookup') {
        await tester.pumpAndSettle();
        expect(platform.created, 0);
        return;
      }
      expect(platform.created, 1);
      if (stage == 'failure and retry') {
        platform.events[1]!.addError(
          PlatformException(code: 'playback', message: 'invalid video'),
        );
        await tester.pumpAndSettle();
        expect(platform.disposed, [1]);
        expect(find.byType(CircularProgressIndicator), findsNothing);
        await tester.tap(find.byIcon(Icons.refresh));
        await tester.pump();
        expect(platform.created, 2);
      }
      Navigator.pop(context);
      await tester.pumpAndSettle();
      expect(platform.disposed, stage == 'initialization' ? [1] : [1, 2]);
    });
  }

  for (final stage in ['URL lookup', 'initialization']) {
    testWidgets(
      'price dialog during gallery video $stage defers playback without reloading',
      (tester) async {
        final previous = VideoPlayerPlatform.instance;
        final platform = _VideoPlatform();
        VideoPlayerPlatform.instance = platform;
        final downloads = storage.object.downloads;
        final url = storage.object.videoUrl = Completer<String>();
        addTearDown(() {
          VideoPlayerPlatform.instance = previous;
          storage.object.videoUrl = null;
        });
        await tester.pumpWidget(const MaterialApp(home: Text('home')));
        final context = tester.element(find.text('home'));
        Future<void> cover() async {
          unawaited(
            showDialog<void>(
              context: context,
              builder: (_) => const AlertDialog(title: Text('price')),
            ),
          );
          await tester.pump();
          await tester.pump(const Duration(milliseconds: 400));
        }

        Future<void> close() async {
          Navigator.pop(context);
          await tester.pump();
          await tester.pump(const Duration(milliseconds: 400));
        }

        unawaited(
          showDialog<void>(
            context: context,
            builder: (_) => const GalleryVideoDialog(
              url: 'https://example.invalid/video.mp4',
              aspectRatio: 1,
              poster: Text('poster'),
            ),
          ),
        );
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 400));
        if (stage == 'URL lookup') await cover();
        url.complete('https://example.invalid/fresh.mp4');
        await tester.pump();
        expect(platform.created, 1);
        if (stage == 'initialization') await cover();
        platform.events[1]!.add(
          VideoEvent(
            eventType: VideoEventType.initialized,
            duration: const Duration(seconds: 10),
            size: const Size(640, 480),
          ),
        );
        await tester.pump();
        expect(platform.played, isEmpty);
        expect(platform.disposed, isEmpty);
        await close();
        expect(platform.played, [1]);
        expect(find.text('poster'), findsNothing);
        expect(find.byIcon(Icons.pause), findsOneWidget);
        await cover();
        expect(platform.playing, isFalse);
        await close();
        expect(platform.played, [1, 1]);
        await tester.tap(find.byIcon(Icons.pause));
        await tester.pump();
        await cover();
        await close();
        expect(platform.playing, isFalse);
        expect(platform.played, [1, 1]);
        expect(platform.created, 1);
        expect(storage.object.downloads, downloads + 1);
        await close();
        await tester.pumpAndSettle();
        expect(platform.disposed, [1]);
      },
    );
  }

  testWidgets(
    'a new login while reading PDF metadata prevents downloading invoice bytes',
    (tester) async {
      final user = auth.currentUser;
      user.uid = 'owner';
      user.lastSignInTime = DateTime.fromMillisecondsSinceEpoch(1);
      storage.object
        ..reads = 0
        ..downloads = 0
        ..changeAccount = () =>
            user.lastSignInTime = DateTime.fromMillisecondsSinceEpoch(2);
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: PurchaseReceiptButton(
              buyerId: 'owner',
              buyerLogin: currentOwnerLogin(),
              transactionId: 'order',
            ),
          ),
        ),
      );
      await tester.tap(find.text('PDF'));
      await tester.pumpAndSettle();
      expect(storage.object.reads, 1);
      expect(storage.object.downloads, 0);
      await tester.tap(find.text('PDF'));
      await tester.pumpAndSettle();
      expect(storage.object.reads, 1);
    },
  );
  for (final change in ['same login', 'new login', 'different account']) {
    test('gallery metadata completes under $change', () async {
      final user = auth.currentUser;
      user.uid = 'owner';
      user.lastSignInTime = DateTime.fromMillisecondsSinceEpoch(1);
      storage.object
        ..reads = 0
        ..downloads = 0
        ..changeAccount = () {
          if (change == 'new login') {
            user.lastSignInTime = DateTime.fromMillisecondsSinceEpoch(2);
          }
          if (change == 'different account') user.uid = 'other';
        };
      final recovery = GalleryUploadRecovery(
        avatarId: 'avatar',
        ownerUid: 'owner',
      );
      expect(await recovery.resume(), isEmpty);
      expect(storage.object.reads, 1);
      expect(storage.object.downloads, change == 'same login' ? 1 : 0);
    });
  }
}
