import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_storage/firebase_storage.dart';
import 'package:flutter/foundation.dart';
import '../models/moment.dart';

/// Moments Service - Speichert gekaufte/angenommene Timeline Items als Originaldateien
class MomentsService {
  final _fs = FirebaseFirestore.instance;
  final _auth = FirebaseAuth.instance;
  final _storage = FirebaseStorage.instance;

  /// Globaler Refresh-Ticker: UI hört darauf und lädt neu
  static final ValueNotifier<int> refreshTicker = ValueNotifier<int>(0);

  /// Moment Collection für User
  CollectionReference<Map<String, dynamic>> _momentsCol(String userId) {
    return _fs.collection('users').doc(userId).collection('moments');
  }

  Future<String?> originalDownloadPage(Moment moment) async {
    if (_auth.currentUser?.uid != moment.userId) {
      throw StateError('Account changed');
    }
    final result = await FirebaseFunctions.instance
        .httpsCallable('campaignMediaDownload')
        .call({
          'action': 'resolve',
          'collection': moment.fromPurchaseReceipt
              ? 'purchased_media'
              : 'moments',
          'id': moment.id,
        });
    if (_auth.currentUser?.uid != moment.userId) {
      throw StateError('Account changed');
    }
    return result.data['page'] as String?;
  }

  /// Verbraucht bei einem älteren Direktlink vor dem Öffnen einen Abruf.
  Future<int> reserveDownload(Moment moment) async {
    if (_auth.currentUser?.uid != moment.userId) {
      throw StateError('Account changed');
    }
    final result = await FirebaseFunctions.instance
        .httpsCallable('recordMomentDownload')
        .call({
          'userId': moment.userId,
          'collection': moment.fromPurchaseReceipt
              ? 'purchased_media'
              : 'moments',
          'id': moment.id,
          'avatarId': moment.avatarId,
          'mediaType': moment.type,
          'mediaId': moment.mediaId,
        });
    if (_auth.currentUser?.uid != moment.userId) {
      throw StateError('Account changed');
    }
    return (result.data['remaining'] as num).toInt();
  }

  MomentArchive openArchive(String uid, {String? avatarId}) =>
      MomentArchive(_fs, uid, avatarId);

  static bool needsRecovery(Map<String, dynamic> row) =>
      ((row['storedUrl'] ?? '') == '' && (row['originalUrl'] ?? '') == '') ||
      (row['copyPending'] == true && row['paymentMethod'] != 'stripe');

  Future<Moment> resolveMoment(String uid, Map<String, dynamic> row) async {
    if (_auth.currentUser?.uid == uid && needsRecovery(row)) {
      final receipt = row['_purchaseReceipt'] == true;
      final url = await _recoverUrl(
        row['avatarId'],
        row['type'],
        row['mediaId'],
        row['documentId'],
        receiptId: receipt ? row['id'] : row['receiptId'],
        momentId: receipt ? null : row['id'],
      );
      if (url != null && _auth.currentUser?.uid == uid) {
        return Moment.fromMap({...row, 'storedUrl': url});
      }
    }
    return Moment.fromMap(row);
  }

  Future<String?> _recoverUrl(
    dynamic avatarId,
    dynamic type,
    dynamic mediaId,
    dynamic documentId, {
    dynamic receiptId,
    dynamic momentId,
  }) async {
    try {
      final result = await FirebaseFunctions.instance
          .httpsCallable('purchaseMediaWithCredits')
          .call({
            'avatarId': avatarId,
            'mediaType': type,
            'mediaId': mediaId,
            'documentId': documentId,
            'deliveryOnly': true,
            if (receiptId is String) 'receiptId': receiptId,
            if (momentId is String) 'momentId': momentId,
          });
      final url = result.data['downloadUrl'];
      return url is String && url.isNotEmpty ? url : null;
    } on FirebaseFunctionsException {
      return null;
    }
  }

  /// Lösche Moment
  Future<void> deleteMoment(String momentId) async {
    final uid = _auth.currentUser?.uid;
    if (uid == null) return;

    // Hole Moment für Storage-Pfad
    final doc = await _momentsCol(uid).doc(momentId).get();
    if (!doc.exists) return;

    final moment = Moment.fromMap(doc.data()!);

    // Lösche Storage File
    try {
      final ref = _storage.refFromURL(moment.storedUrl);
      if (ref.fullPath.startsWith('users/$uid/moments/')) await ref.delete();
    } catch (e) {
      debugPrint('⚠️ Storage delete failed: $e');
    }

    // Lösche Thumbnail
    if (moment.thumbUrl != null) {
      try {
        final thumbRef = _storage.refFromURL(moment.thumbUrl!);
        if (thumbRef.fullPath.startsWith('users/$uid/moments/')) {
          await thumbRef.delete();
        }
      } catch (e) {
        debugPrint('⚠️ Thumbnail delete failed: $e');
      }
    }

    // Lösche Firestore Doc
    await _momentsCol(uid).doc(momentId).delete();
    debugPrint('✅ Moment deleted: $momentId');
    // UI benachrichtigen
    try {
      refreshTicker.value = refreshTicker.value + 1;
    } catch (_) {}
  }

  void debugPrint(String message) {
    // ignore: avoid_print
    print(message);
  }
}

/// Firestore sorts timestamps and epoch numbers as different types. Advance the
/// newest unfinished cursor first so both representations share a chronological page.
class MomentArchive {
  final String uid;
  final bool Function() _authorized;
  final _sources = <_MomentSource>[];
  final _saved = <String, Map<String, dynamic>>{};
  final _receipts = <String, Map<String, dynamic>>{};
  List<Map<String, dynamic>> rows = [];
  bool get hasMore => _sources.any((source) => !source.done);
  MomentArchive(
    FirebaseFirestore db,
    this.uid,
    String? avatarId, {
    bool Function()? authorized,
  }) : _authorized =
           authorized ?? (() => FirebaseAuth.instance.currentUser?.uid == uid) {
    final user = db.collection('users').doc(uid);
    for (final receipt in [false, true]) {
      final field = receipt ? 'purchasedAt' : 'acquiredAt';
      Query<Map<String, dynamic>> base = user.collection(
        receipt ? 'purchased_media' : 'moments',
      );
      if (avatarId != null) base = base.where('avatarId', isEqualTo: avatarId);
      for (final timestamps in [false, true]) {
        final minimum = timestamps ? Timestamp(0, 0) : 0;
        final maximum = timestamps
            ? Timestamp(253402300799, 999999999)
            : 8640000000000000;
        final query = base
            .where(field, isGreaterThanOrEqualTo: minimum)
            .where(field, isLessThanOrEqualTo: maximum)
            .orderBy(field, descending: true);
        _sources.add(_MomentSource(query, field, receipt));
      }
    }
  }

  Future<void>? _reading;

  /// An explicit search may touch at most two cursor batches. Each batch is
  /// bounded by the four source/type ranges. The next action reuses the cursors.
  Future<void> scanPage({
    required bool Function() current,
    required bool Function() needsMore,
    required void Function() onBatch,
  }) async {
    for (
      var batch = 0;
      batch < 2 && hasMore && current() && needsMore();
      batch++
    ) {
      await advance();
      if (!current()) return;
      onBatch();
    }
  }

  Future<void> advance() => _reading ??= _readNext().whenComplete(() {
    _reading = null;
  });

  Future<void> _readNext() async {
    final active = _sources.where((s) => !s.done).toList();
    if (active.isEmpty || !_authorized()) return;
    final boundary = active
        .map((s) => s.boundary)
        .reduce((a, b) => a > b ? a : b);
    final next = active.where((s) => s.boundary == boundary).toList();
    const size = 16;
    final snapshots = await Future.wait(
      next.map((s) {
        final query = s.last == null
            ? s.query
            : s.query.startAfterDocument(s.last!);
        return query.limit(size).get();
      }),
    );
    if (!_authorized()) return;
    for (var i = 0; i < next.length; i++) {
      final docs = snapshots[i].docs;
      final source = next[i];
      source.done = docs.length < size;
      if (docs.isEmpty) continue;
      source.last = docs.last;
      final time = docs.last.data()[source.field];
      source.boundary = time is Timestamp
          ? time.millisecondsSinceEpoch
          : (time as num).toInt();
      final target = source.receipt ? _receipts : _saved;
      for (final doc in docs) {
        target[doc.id] = doc.data();
      }
    }
    final pending = _sources.where((s) => !s.done);
    final cutoff = pending.isEmpty
        ? null
        : pending.map((s) => s.boundary).reduce((a, b) => a > b ? a : b);
    rows = mergeMomentLibrary(uid, _saved, _receipts)
        .where((row) => cutoff == null || (row['acquiredAt'] as int) > cutoff)
        .toList();
  }
}

class _MomentSource {
  final Query<Map<String, dynamic>> query;
  final String field;
  final bool receipt;
  QueryDocumentSnapshot<Map<String, dynamic>>? last;
  bool done = false;
  int boundary = 8640000000000001;
  _MomentSource(this.query, this.field, this.receipt);
}

/// Joins old purchase-only entries to the buyer's actual saved Moments.
/// Library actions always use the Firestore Moment ID where one exists.
List<Map<String, dynamic>> mergeMomentLibrary(
  String uid,
  Map<String, Map<String, dynamic>> saved,
  Map<String, Map<String, dynamic>> receipts,
) {
  int millis(dynamic value) => value is Timestamp
      ? value.millisecondsSinceEpoch
      : value is num
      ? value.toInt()
      : 0;
  final rows = [
    for (final entry in saved.entries)
      {
        ...entry.value,
        'userId': uid,
        '_purchaseReceipt': false,
        'id': entry.key,
        'acquiredAt': millis(entry.value['acquiredAt']),
      },
  ];
  final candidates =
      <(Object?, Object?, Object?), List<Map<String, dynamic>>>{};
  for (final row in rows) {
    (candidates[(row['avatarId'], row['type'], row['mediaId'])] ??= []).add(
      row,
    );
  }
  for (final entry in receipts.entries) {
    final receipt = entry.value;
    final linked = receipt['momentId'];
    // All modern purchases create the linked Moment atomically. Its absence
    // means the buyer deleted it or it is outside this library page.
    if (linked is String && receipt['delivery'] is Map) continue;
    final mediaId = receipt['mediaId'] ?? entry.key;
    final original = receipt['mediaUrl'] ?? receipt['originalUrl'];
    final type = receipt['type'] ?? 'image';
    final possible = [
      ...?candidates[(receipt['avatarId'], type, mediaId)],
      ...?candidates[(receipt['avatarId'], type, null)],
    ];
    final matched = possible.where((row) {
      if (row['documentId'] != null &&
          receipt['documentId'] != null &&
          row['documentId'] != receipt['documentId']) {
        return false;
      }
      final sourceCreated = row['sourceCreatedAt'];
      final purchaseDate = receipt['purchasedAt'];
      if (sourceCreated is Timestamp && purchaseDate != null) {
        if (purchaseDate is Timestamp &&
            purchaseDate.compareTo(sourceCreated) < 0) {
          return false;
        }
        if (purchaseDate is num &&
            purchaseDate < sourceCreated.millisecondsSinceEpoch) {
          return false;
        }
      }
      if (row['receiptId'] != null && row['receiptId'] != entry.key) {
        return false;
      }
      if (row['mediaId'] != null && row['mediaId'] != mediaId) return false;
      if (original is String &&
          original.isNotEmpty &&
          row['originalUrl'] is String &&
          row['originalUrl'] != '') {
        return row['originalUrl'] == original;
      }
      return row['id'] == linked || row['mediaId'] == mediaId;
    }).toList();
    if (matched.length == 1) {
      if (receipt['storedUrl'] is String &&
          receipt['storedUrl'] != '' &&
          (matched.single['storedUrl'] == '' ||
              matched.single['storedUrl'] == matched.single['originalUrl'])) {
        matched.single['storedUrl'] = receipt['storedUrl'];
      }
      continue;
    }
    rows.add({
      '_purchaseReceipt': true,
      'downloadCount': receipt['downloadCount'],
      'maxDownloads': receipt['maxDownloads'],
      'id': entry.key,
      'userId': uid,
      'avatarId': receipt['avatarId'],
      'type': type,
      'documentId': receipt['documentId'],
      'mediaId': mediaId,
      'originalUrl': original ?? '',
      'storedUrl': receipt['storedUrl'] ?? original ?? '',
      'thumbUrl': receipt['thumbUrl'],
      'originalFileName': receipt['mediaName'] ?? 'Media',
      'explicitContent': receipt['explicitContent'] == true,
      'acquiredAt': millis(receipt['purchasedAt']),
      'price': receipt['price'],
      'currency': receipt['currency'],
      'paymentMethod': receipt['paymentMethod'],
    });
  }
  rows.sort((a, b) {
    final time = (b['acquiredAt'] as int).compareTo(a['acquiredAt'] as int);
    if (time != 0) return time;
    if (a['_purchaseReceipt'] != b['_purchaseReceipt']) {
      return a['_purchaseReceipt'] == true ? 1 : -1;
    }
    return (a['id'] as String).compareTo(b['id'] as String);
  });
  return rows;
}
