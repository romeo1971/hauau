import 'dart:async';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart';

import 'owner_start_session.dart';
import 'user_service.dart' show UserService;
import '../models/user_profile.dart' show sellerConnectionLabels;

typedef AccountProfileDocument = DocumentSnapshot<Map<String, dynamic>>;

/// The users/{uid} listener and its last confirmed result live for one sign-in.
/// The tab keeps a display-only preview for this exact sign-in.
class AccountProfileDocuments {
  static final instance = AccountProfileDocuments.bound(
    current: currentOwnerLogin,
    session: OwnerStartSession.forOwner,
    accounts: FirebaseAuth.instance.authStateChanges().map(
      (user) => ownerLoginFor(user),
    ),
    documents: (uid) => FirebaseFirestore.instance
        .collection('users')
        .doc(uid)
        .snapshots(includeMetadataChanges: true),
  );

  @visibleForTesting
  AccountProfileDocuments.bound({
    required OwnerLogin? Function() current,
    required Stream<OwnerLogin?> accounts,
    required Stream<AccountProfileDocument> Function(String) documents,
    OwnerStartSession? Function(String)? session,
  }) : _current = current,
       _session = session,
       _documents = documents {
    _accounts = accounts.listen((_) => _syncOwner());
  }

  final OwnerLogin? Function() _current;
  final OwnerStartSession? Function(String)? _session;
  final Stream<AccountProfileDocument> Function(String) _documents;
  late final StreamSubscription<OwnerLogin?> _accounts;
  _AccountFeed? _feed;

  void _syncOwner() {
    final previous = _feed;
    if (previous != null && previous.owner != _current()) {
      _feed = null;
      previous.close();
    }
  }

  AccountProfileDocument? confirmed(String uid) {
    _syncOwner();
    return _feed?.owner.uid == uid ? _feed?.confirmed : null;
  }

  Map<String, dynamic>? personal(String uid) {
    _syncOwner();
    if (_current()?.uid != uid) return null;
    return _feed?.personal ?? _session?.call(uid)?.personal;
  }

  // Match the server's public label, including its limit in Unicode code points.
  // The authentication provider's name may still be a previous legal name.
  String commentName(String uid) {
    final name = personal(uid)?['displayName'];
    return name is String
        ? String.fromCharCodes(name.trim().runes.take(80))
        : '';
  }

  static bool isTransientError(Object error) =>
      error is FirebaseException &&
      const {
        'unavailable',
        'deadline-exceeded',
        'aborted',
        'cancelled',
        'resource-exhausted',
      }.contains(error.code);

  static List<String> favoriteIds(AccountProfileDocument doc) =>
      (doc.data()?['favoriteAvatarIds'] as List?)
          ?.whereType<String>()
          .toList() ??
      const [];

  static Set<String> heroModeIds(
    AccountProfileDocument doc, {
    required bool photos,
  }) {
    final modes = doc.data()?['chatHeroPhotos'];
    return {
      if (modes is Map)
        for (final entry in modes.entries)
          if (entry.key is String && entry.value == photos) entry.key as String,
    };
  }

  Stream<AccountProfileDocument> watch(String uid) {
    final owner = _current();
    return Stream.multi((sink) {
      _syncOwner();
      if (owner == null || owner.uid != uid || owner != _current()) {
        sink.closeSync();
        return;
      }
      final feed = _feed ??= _AccountFeed(owner);
      final listener = feed.events.stream.listen(
        sink.addSync,
        onError: sink.addErrorSync,
        onDone: sink.closeSync,
      );
      sink.onCancel = listener.cancel;
      if (feed.latest case final value?) sink.addSync(value);
      _connect(feed);
    }, isBroadcast: true);
  }

  void _connect(_AccountFeed feed) {
    if (_feed != feed || feed.owner != _current() || feed.source != null) {
      return;
    }
    feed.retry?.cancel();
    feed.source = _documents(feed.owner.uid).listen(
      (doc) {
        if (_feed != feed || feed.owner != _current()) return;
        feed.latest = doc;
        if (!doc.metadata.isFromCache && !doc.metadata.hasPendingWrites) {
          feed.confirmed = doc;
          feed.retrySeconds = 1;
          final data = doc.data();
          feed.personal = data == null
              ? null
              : {
                  for (final key in [
                    'displayName',
                    'firstName',
                    'lastName',
                    'profileImageUrl',
                  ])
                    if (data[key] is String) key: data[key],
                  if (data['dob'] is int)
                    'dob': UserService.localBirthdayMillis(data),
                  ...sellerConnectionLabels(data),
                };
          final session = _session?.call(feed.owner.uid);
          session?.rememberHeroModes(
            heroModeIds(doc, photos: true).toList()..sort(),
            heroModeIds(doc, photos: false).toList()..sort(),
          );
          session?.rememberPersonal(feed.personal);
          session?.rememberFavoriteIds(favoriteIds(doc));
        }
        feed.events.add(doc);
      },
      onError: (Object error, StackTrace stack) {
        if (_feed != feed || feed.owner != _current()) return;
        feed.latest = null;
        feed.confirmed = null;
        feed.source = null;
        if (isTransientError(error)) {
          feed.retry = Timer(Duration(seconds: feed.retrySeconds), () {
            if (feed.events.hasListener) _connect(feed);
          });
          if (feed.retrySeconds < 32) feed.retrySeconds *= 2;
        } else {
          feed.personal = null;
          final session = _session?.call(feed.owner.uid);
          session?.rememberHeroModes(null, null);
          session?.rememberPersonal(null);
          session?.rememberFavoriteIds(null);
        }
        feed.events.addError(error, stack);
      },
      cancelOnError: true,
    );
  }

  void dispose() {
    _accounts.cancel();
    final previous = _feed;
    _feed = null;
    previous?.close();
  }
}

class _AccountFeed {
  _AccountFeed(this.owner);
  final OwnerLogin owner;
  final events = StreamController<AccountProfileDocument>.broadcast(sync: true);
  StreamSubscription<AccountProfileDocument>? source;
  AccountProfileDocument? latest;
  Timer? retry;
  int retrySeconds = 1;
  AccountProfileDocument? confirmed;
  Map<String, dynamic>? personal;

  void close() {
    retry?.cancel();
    source?.cancel();
    events.close();
    latest = null;
    confirmed = null;
  }
}
