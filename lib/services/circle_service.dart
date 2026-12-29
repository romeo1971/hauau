import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'moments_service.dart';
import 'owner_start_session.dart';

typedef CircleRow = Map<String, dynamic>;

class CircleService {
  CircleService(this.avatarId);
  final String avatarId;
  final _functions = FirebaseFunctions.instanceFor(region: 'us-central1');
  final _db = FirebaseFirestore.instance;
  ({
    String uid,
    String circle,
    String revision,
    String version,
    String url,
    DateTime until,
  })?
  _playback;

  final _replayPositions = <(String?, String, String, String), int>{};

  int replayPosition(String id, String revision, String version) =>
      _replayPositions[(currentUid, id, revision, version)] ?? 0;

  void rememberReplay(
    String id,
    String revision,
    String version,
    int position,
  ) {
    final key = (currentUid, id, revision, version);
    _replayPositions.remove(key);
    if (position <= 0) return;
    if (_replayPositions.length >= 8)
      _replayPositions.remove(_replayPositions.keys.first);
    _replayPositions[key] = position;
  }

  void forgetPlayback() {
    _playback = null;
    _replayPositions.clear();
  }

  String? get currentUid => FirebaseAuth.instance.currentUser?.uid;
  final _progress = <String, Future<CircleRow>>{};

  Future<CircleRow> call(String action, [CircleRow fields = const {}]) {
    final scope = '${currentUid}/${fields['circleId']}/${fields['revision']}';
    final pending = _progress[scope];
    if (action == 'open' && pending != null) {
      return pending.then(
        (_) => _request(action, fields),
        onError: (Object _) => _request(action, fields),
      );
    }
    final result = _request(action, fields);
    if (action == 'progress') {
      _progress[scope] = result;
      result.whenComplete(() {
        if (identical(_progress[scope], result)) _progress.remove(scope);
      }).ignore();
    }
    return result;
  }

  Future<CircleRow> _request(String action, CircleRow fields) async {
    final user = currentUid;
    final cached = _playback;
    final now = DateTime.now();
    final reuse =
        action == 'open' &&
        cached != null &&
        cached.uid == user &&
        cached.circle == fields['circleId'] &&
        cached.revision == fields['revision'] &&
        cached.until.isAfter(now);
    final result = await _functions
        .httpsCallable(
          'circleAction',
          options: HttpsCallableOptions(timeout: const Duration(minutes: 5)),
        )
        .call({
          'avatarId': avatarId,
          'action': action,
          ...fields,
          if (reuse) 'knownVersion': cached.version,
        });
    if (user != currentUid) {
      throw StateError('Account changed');
    }
    final row = CircleRow.from(result.data as Map);
    if (action == 'open' && user != null) {
      if (reuse && row['version'] == cached.version && row['url'] == null) {
        row['url'] = cached.url;
      } else {
        _playback = (
          uid: user,
          circle: fields['circleId'] as String,
          revision: fields['revision'] as String,
          version: row['version'] as String,
          url: row['url'] as String,
          until: now
              .add(Duration(milliseconds: row['validForMs'] as int))
              .subtract(const Duration(seconds: 30)),
        );
      }
    }
    return row;
  }

  // A local snapshot neither grants nor revokes an existing membership.
  static bool confirmedMember(DocumentSnapshot<CircleRow> snapshot) =>
      !snapshot.metadata.isFromCache && !snapshot.metadata.hasPendingWrites;

  Stream<String?> memberRevisions(String circleId, String uid) => _db
      .collection('avatars')
      .doc(avatarId)
      .collection('circles')
      .doc(circleId)
      .collection('members')
      .doc(uid)
      .snapshots(includeMetadataChanges: true)
      .where(confirmedMember)
      .map((s) => s.data()?['revision'] as String?)
      .distinct();

  Future<void> redeem(String circleId, CircleRow post) async {
    final buyer = currentOwnerLogin();
    if (buyer == null) throw StateError('Account changed');
    final result = await _functions
        .httpsCallable('purchaseMediaWithCredits')
        .call({
          'expectedBuyerId': buyer.uid,
          'paymentMethod': 'ghost',
          'circleId': circleId,
          'revision': post['revision'],
          'expectedGhostPoints': post['redeemPoints'],
          'avatarId': avatarId,
          'documentId': post['documentId'],
          'mediaId': post['mediaId'],
          'mediaType': post['type'],
        });
    if (currentOwnerLogin() != buyer) throw StateError('Account changed');
    final row = result.data as Map;
    if (row['ok'] != true) throw StateError('Delivery unavailable');
    MomentsService.notifyDelivery(row, avatarId: avatarId);
  }

  static String newId() =>
      FirebaseFirestore.instance.collection('avatars').doc().id;
}
