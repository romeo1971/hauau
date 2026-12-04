import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'media_rights.dart';

/// Reserves immutable output paths before uploading a crop or trim. Publication
/// marks the reservation in the very transaction that installs those paths.
class MediaRevision {
  final DocumentReference<Map<String, dynamic>> ref;
  final MediaRights? rights;
  final DocumentReference<Map<String, dynamic>> target;
  final String source;
  MediaRevision._(this.ref, this.rights, this.target, this.source);
  String get id => ref.id;

  static Future<MediaRevision> start({
    required String avatarId,
    required String id,
    required String collection,
    required String documentId,
    required List<String> paths,
    MediaRights? rights,
  }) async {
    final ref = FirebaseFirestore.instance
        .collection('avatars')
        .doc(avatarId)
        .collection('mediaRevisionJobs')
        .doc(id);
    await ref.set({
      'state': 'pending',
      'ownerUid': FirebaseAuth.instance.currentUser?.uid,
      'collection': collection,
      'documentId': documentId,
      'paths': paths,
      'expiresAt': Timestamp.fromDate(
        DateTime.now().toUtc().add(const Duration(days: 10)),
      ),
    });
    return MediaRevision._(
      ref,
      rights,
      ref.parent.parent!.collection(collection).doc(documentId),
      paths.last,
    );
  }

  Map<String, dynamic> evidence(Transaction tx, String url) =>
      rights!.record(tx, target, id, source, url: url);

  void publish(Transaction tx) => tx.update(ref, {'state': 'published'});

  /// A cancelled reservation survives until TTL so a late transfer can still
  /// be reclaimed. A lost ACK cannot turn a published revision into a cancellation.
  Future<void> cancel() async {
    try {
      await ref.update({'state': 'cancelled'});
    } on FirebaseException {
      // Offline, already published or already expired: TTL resolves this job.
    }
  }
}
