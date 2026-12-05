import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';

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

  void forgetPlayback() => _playback = null;

  String? get currentUid => FirebaseAuth.instance.currentUser?.uid;

  Future<CircleRow> call(String action, [CircleRow fields = const {}]) async {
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

  Stream<String?> memberRevisions(String circleId, String uid) => _db
      .collection('avatars')
      .doc(avatarId)
      .collection('circles')
      .doc(circleId)
      .collection('members')
      .doc(uid)
      .snapshots(includeMetadataChanges: true)
      .where((s) => !s.metadata.isFromCache)
      .map((s) => s.data()?['revision'] as String?)
      .distinct();

  Future<void> redeem(String circleId, CircleRow post) async {
    await _functions.httpsCallable('purchaseMediaWithCredits').call({
      'paymentMethod': 'ghost',
      'circleId': circleId,
      'revision': post['revision'],
      'expectedGhostPoints': post['redeemPoints'],
      'avatarId': avatarId,
      'documentId': post['documentId'],
      'mediaId': post['mediaId'],
      'mediaType': post['type'],
    });
  }

  static String newId() =>
      FirebaseFirestore.instance.collection('avatars').doc().id;
}
