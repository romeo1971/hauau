// Firebase plugins expose their test doubles through platform interfaces.
// ignore_for_file: depend_on_referenced_packages
import 'dart:async';
import 'package:cloud_firestore/cloud_firestore.dart' show FirebaseFirestore;
import 'package:cloud_firestore_platform_interface/cloud_firestore_platform_interface.dart'
    as store;
import 'package:firebase_auth_platform_interface/firebase_auth_platform_interface.dart'
    as auth;
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_core_platform_interface/test.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:plugin_platform_interface/plugin_platform_interface.dart';
import 'package:sunriza26/services/feed_count_window.dart';

class _User extends Fake
    with MockPlatformInterfaceMixin
    implements auth.UserPlatform {
  _User(this.uid, int login) : metadata = _Metadata(login);
  @override
  final String uid;
  @override
  bool get isAnonymous => false;
  @override
  final auth.UserMetadata metadata;
}

class _Metadata extends Fake implements auth.UserMetadata {
  _Metadata(int login)
    : lastSignInTime = DateTime.fromMillisecondsSinceEpoch(login);
  @override
  final DateTime lastSignInTime;
}

class _Auth extends auth.FirebaseAuthPlatform {
  @override
  auth.UserPlatform? currentUser = _User('viewer', 1);
  @override
  auth.FirebaseAuthPlatform delegateFor({required FirebaseApp app}) => this;
  @override
  auth.FirebaseAuthPlatform setInitialValues({
    auth.InternalUserDetails? currentUser,
    String? languageCode,
  }) => this;
}

class _Store extends store.FirebaseFirestorePlatform {
  final updates = StreamController<store.DocumentSnapshotPlatform>.broadcast();
  final watched = <String>[];
  @override
  store.FirebaseFirestorePlatform delegateFor({
    required FirebaseApp app,
    required String databaseId,
  }) => this;
  @override
  store.DocumentReferencePlatform doc(String path) => _Document(this, path);

  Future<void> emit(
    String id,
    int hearts,
    int comments, {
    bool cached = false,
    bool pending = false,
  }) async {
    updates.add(
      store.DocumentSnapshotPlatform(
        this,
        'avatars/$id/community/feed',
        {'hearts': hearts, 'comments': comments},
        store.InternalSnapshotMetadata(
          hasPendingWrites: pending,
          isFromCache: cached,
        ),
      ),
    );
    await Future<void>.delayed(Duration.zero);
  }
}

class _Document extends store.DocumentReferencePlatform {
  _Document(this.storeFixture, String path) : super(storeFixture, path);
  final _Store storeFixture;
  @override
  Stream<store.DocumentSnapshotPlatform> snapshots({
    bool includeMetadataChanges = false,
    required store.ListenSource listenSource,
  }) {
    storeFixture.watched.add(path);
    return storeFixture.updates.stream.where(
      (snapshot) => snapshot.reference.path == path,
    );
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test(
    'a returning card keeps only confirmed rail values for the same login and grant',
    () async {
      setupFirebaseCoreMocks();
      await Firebase.initializeApp();
      final viewer = _Auth(), db = _Store();
      auth.FirebaseAuthPlatform.instance = viewer;
      store.FirebaseFirestorePlatform.instance = db;
      final window = FeedCountWindow();
      addTearDown(() async {
        window.clear();
        await db.updates.close();
      });
      ConfirmedFeedRail publicRail(String id) =>
          FeedCountWindow.confirmed(id, private: false)!;
      void show(List<String> ids) => window.update(ids, private: (_) => false);
      show(['a', 'b']);
      final first = publicRail('a')..favorite = true;
      Future<void> emitHeart(
        bool liked, {
        bool cached = false,
        bool pending = false,
      }) async {
        db.updates.add(
          store.DocumentSnapshotPlatform(
            db,
            'avatars/a/community/feed/viewers/viewer/hearts/entry',
            liked ? {'liked': true} : null,
            store.InternalSnapshotMetadata(
              hasPendingWrites: pending,
              isFromCache: cached,
            ),
          ),
        );
        await Future<void>.delayed(Duration.zero);
      }

      final incoming = FeedCountWindow();
      addTearDown(incoming.clear);
      final painted = <bool?>[];
      first.addListener(() => painted.add(first.liked));
      expect(window.livePublicMarks('a')?.liked, isNull);
      await emitHeart(true, cached: true);
      await emitHeart(true, pending: true);
      expect(window.livePublicMarks('a')?.liked, isNull);
      expect(painted, isEmpty);
      await emitHeart(true);
      expect(painted, [
        true,
      ], reason: 'the already mounted neighbor paints the confirmed heart');
      // Both routes exist during a favorite swipe. The replacement's origin
      // has no fresh access answer until after it has already been painted.
      incoming.update(['a'], private: (_) => null);
      expect(publicRail('a'), same(first));
      incoming.update(['a'], private: (_) => false);
      expect(incoming.livePublicMarks('a')?.liked, isTrue);
      incoming.clear();
      expect(window.livePublicMarks('a')?.liked, isTrue);
      await emitHeart(false, cached: true);
      await emitHeart(false, pending: true);
      expect(first.liked, isTrue);
      await db.emit('a', 5, 2);
      expect(window.livePublicMarks('a'), (
        hearts: 5,
        comments: 2,
        liked: true,
      ));
      expect(first.counts, (hearts: 5, comments: 2));
      final mounted = <int>[];
      final liked = <bool>[];
      final summary = feedSnapshots(
        FirebaseFirestore.instance.doc('avatars/a/community/feed'),
        first,
      ).listen((doc) => mounted.add(doc.data()!['hearts'] as int));
      final heart = feedSnapshots(
        feedEntryHeart('a', 'viewer'),
        first,
      ).listen((doc) => liked.add(doc.exists));
      await Future<void>.delayed(Duration.zero);
      expect(mounted, [5]);
      expect(liked, [true]);
      expect(db.watched.length, 4);
      await db.emit('a', 0, 0, cached: true);
      await db.emit('a', 0, 0, pending: true);
      await emitHeart(false, pending: true);
      expect(mounted, [5]);
      expect(liked, [true]);
      await summary.cancel();
      await heart.cancel();
      expect(first.counts, (hearts: 5, comments: 2));
      expect(publicRail('b').liked, isNull);
      show(['b']);
      expect(window.livePublicMarks('a'), isNull);
      show(['b', 'a']);
      expect(window.livePublicMarks('a'), (
        hearts: null,
        comments: null,
        liked: null,
      ));
      expect(publicRail('a'), same(first));
      expect(publicRail('a').liked, isTrue);
      expect(publicRail('a').favorite, isTrue);
      expect(publicRail('a').counts, (hearts: 5, comments: 2));
      await db.emit('a', 0, 0);
      expect(first.counts, (hearts: 0, comments: 0));
      expect(db.watched, [
        'avatars/a/community/feed',
        'avatars/a/community/feed/viewers/viewer/hearts/entry',
        'avatars/b/community/feed',
        'avatars/b/community/feed/viewers/viewer/hearts/entry',
        'avatars/a/community/feed',
        'avatars/a/community/feed/viewers/viewer/hearts/entry',
      ]);
      await emitHeart(false);
      expect(first.liked, isFalse);
      expect(painted, [true, false]);
      final idle = publicRail('idle');
      final pending = publicRail('pending')..retain();
      for (var index = 0; index < 64; index++) {
        publicRail('visited-$index');
      }
      expect(publicRail('a'), same(first));
      expect(publicRail('pending'), same(pending));
      expect(publicRail('idle'), isNot(same(idle)));
      pending.release();
      for (var index = 0; index < 64; index++) {
        publicRail('revisited-$index');
      }
      expect(publicRail('pending'), isNot(same(pending)));
      expect(FeedCountWindow.confirmed('a', private: true), isNull);
      expect(publicRail('a').liked, isNull);
      publicRail('a').liked = true;
      viewer.currentUser = _User('other', 2);
      expect(window.livePublicMarks('a'), isNull);
      expect(publicRail('a').liked, isNull);
      publicRail('a').liked = true;
      viewer.currentUser = _User('other', 3);
      expect(publicRail('a').liked, isNull);
      expect(publicRail('a').counts, isNull);
      window.clear();
      await Future<void>.delayed(Duration.zero);
      expect(db.updates.hasListener, isFalse);
      final retryRail = publicRail('retry');
      show(['retry']);
      await db.emit('retry', 8, 1);
      db.updates.addError(
        FirebaseException(plugin: 'cloud_firestore', code: 'permission-denied'),
      );
      await Future<void>.delayed(Duration.zero);
      expect(retryRail.counts, isNull);
      final afterError = <int>[];
      final readsBefore = db.watched.length;
      final retry = feedSnapshots(
        FirebaseFirestore.instance.doc('avatars/retry/community/feed'),
        retryRail,
      ).listen((doc) => afterError.add(doc.data()!['hearts'] as int));
      await Future<void>.delayed(Duration.zero);
      expect(afterError, isEmpty);
      expect(db.watched.length, readsBefore + 1);
      await db.emit('retry', 9, 1);
      expect(afterError, [9]);
      expect(window.livePublicMarks('retry')?.hearts, 9);
      window.clear();
      await retry.cancel();
      expect(db.updates.hasListener, isFalse);
    },
  );
}
