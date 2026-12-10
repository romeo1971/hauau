import 'dart:async';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'owner_start_session.dart';

/// Shares a status check between Home and the favorites list for one login.
/// Only the normal avatar access check can confirm the current grant.
class PrivateFavoriteAccess {
  PrivateFavoriteAccess._(this.owner, this.id);
  final OwnerLogin owner;
  final String id;
  final _events = StreamController<String?>.broadcast();
  final _sources = <String, StreamSubscription>{};
  final _reconnect = <String, Timer>{};
  final _failedSources = <String>{};
  final _confirmed = <String, Object?>{};
  String? _state;
  int _revision = 0;
  Timer? _retry;
  int _retrySeconds = 1;

  void _changed() {
    _revision++;
    _retry?.cancel();
    _retrySeconds = 1;
  }

  static final _active = <(OwnerLogin, String), PrivateFavoriteAccess>{};

  static Object? confirmedGrant(OwnerLogin owner, String id) {
    final entry = _active[(owner, id)];
    return entry != null && entry._state == 'granted'
        ? (entry, entry._revision)
        : null;
  }

  static Stream<String?> watch(OwnerLogin owner, String id) => Stream.multi((
    sink,
  ) {
    final key = (owner, id);
    final entry = _active.putIfAbsent(
      key,
      () => PrivateFavoriteAccess._(owner, id),
    );
    final listener = entry._events.stream.listen(sink.addSync);
    sink.addSync(entry._state);
    if (entry._sources.isEmpty) entry._start();
    sink.onCancel = () async {
      await listener.cancel();
      if (entry._events.hasListener || !identical(_active[key], entry)) return;
      _active.remove(key);
      entry._changed();
      for (final timer in entry._reconnect.values) {
        timer.cancel();
      }
      for (final sub in entry._sources.values) {
        await sub.cancel();
      }
      await entry._events.close();
    };
  });

  void _emit(String? value) {
    if (_state == value || _events.isClosed) return;
    _state = value;
    _events.add(value);
  }

  void _start() {
    for (final path in ['accessState/current', 'avatarMembers/${owner.uid}']) {
      _listen(path, 1);
    }
  }

  void _listen(String path, int retrySeconds) {
    final ref = FirebaseFirestore.instance.doc('avatars/$id/$path');
    bool active() =>
        identical(_active[(owner, id)], this) && currentOwnerLogin() == owner;
    _sources[path] = ref
        .snapshots(includeMetadataChanges: true)
        .listen(
          (doc) {
            if (!active()) return;
            if (doc.metadata.isFromCache || doc.metadata.hasPendingWrites) {
              _invalidate(path);
              return;
            }
            retrySeconds = 1;
            _failedSources.remove(path);
            final data = doc.data();
            final Object signature = path.startsWith('accessState/')
                ? (data?['revision'], data?['sourceRevision'])
                : (data?['joined'], data?['version'], data?['blocked']);
            if (_confirmed[path] == signature) return;
            _confirmed[path] = signature;
            _changed();
            _emit(_failedSources.isEmpty ? null : 'error');
            if (_confirmed.length == 2) unawaited(_resolve(_revision));
          },
          onError: (Object error) {
            if (!active()) return;
            _failedSources.add(path);
            _invalidate(path);
            if (error is FirebaseException && _transient(error.code)) {
              _reconnect[path] = Timer(Duration(seconds: retrySeconds), () {
                _reconnect.remove(path);
                if (active() && _events.hasListener)
                  _listen(path, (retrySeconds * 2).clamp(1, 30));
              });
            }
          },
          cancelOnError: true,
        );
  }

  static bool _transient(String code) =>
      const {'unavailable', 'deadline-exceeded', 'internal'}.contains(code);

  void _retryLater(void Function() retry) {
    _retry?.cancel();
    _retry = Timer(Duration(seconds: _retrySeconds), () {
      if (_events.hasListener && currentOwnerLogin() == owner) retry();
    });
    _retrySeconds = (_retrySeconds * 2).clamp(1, 30);
  }

  void _invalidate(String path) {
    _confirmed.remove(path);
    _changed();
    _emit(_failedSources.isEmpty ? null : 'error');
  }

  Future<void> _resolve(int revision) async {
    if (currentOwnerLogin() != owner) return;
    try {
      final response = await FirebaseFunctions.instance
          .httpsCallable('avatarAccess')
          .call({'avatarId': id, 'action': 'open', 'statusOnly': true});
      if (revision == _revision && currentOwnerLogin() == owner) {
        _retrySeconds = 1;
        _emit(response.data['state'] as String?);
      }
    } on FirebaseFunctionsException catch (error) {
      if (revision != _revision || currentOwnerLogin() != owner) return;
      _emit('error');
      if (_transient(error.code)) {
        _retryLater(() {
          if (revision == _revision) unawaited(_resolve(revision));
        });
      }
    } catch (_) {
      if (revision == _revision) _emit('error');
    }
  }
}
