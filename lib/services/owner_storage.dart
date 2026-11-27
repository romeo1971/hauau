import 'dart:typed_data';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_storage/firebase_storage.dart';

extension OwnerStorage on Reference {
  Future<SettableMetadata?> reserveStorage(
    int size, [
    SettableMetadata? metadata,
  ]) async {
    if (!fullPath.startsWith('avatars/') &&
        !RegExp(r'^users/[^/]+/uploads/').hasMatch(fullPath)) {
      return metadata;
    }
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) throw StateError('Sign in.');
    final markers = metadata?.customMetadata ?? const <String, String>{};
    final result = await FirebaseFunctions.instance
        .httpsCallable('reserveOwnerStorage')
        .call({
          'path': fullPath,
          'size': size,
          if (markers['mediaRevision'] != null)
            'revision': markers['mediaRevision'],
          if (markers['ownerUid'] != null && markers['mediaId'] != null)
            'mediaId': markers['mediaId'],
        });
    if (FirebaseAuth.instance.currentUser?.uid != uid) {
      throw StateError('Account changed.');
    }
    return SettableMetadata(
      contentType: metadata?.contentType,
      contentDisposition: metadata?.contentDisposition,
      cacheControl: metadata?.cacheControl,
      contentEncoding: metadata?.contentEncoding,
      contentLanguage: metadata?.contentLanguage,
      customMetadata: {
        ...markers,
        'storageKey': result.data['key'] as String,
        'storageToken': result.data['token'] as String,
        'storageOwner': uid,
      },
    );
  }

  Future<TaskSnapshot> putOwnerData(
    Uint8List bytes,
    SettableMetadata metadata,
  ) async => putData(bytes, await reserveStorage(bytes.length, metadata));
}
