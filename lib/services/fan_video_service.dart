import 'dart:convert';
import 'dart:typed_data';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:encrypt/encrypt.dart' as crypto;
import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_storage/firebase_storage.dart';
import 'package:image_picker/image_picker.dart';
import '../models/profile_media.dart';
import 'circle_service.dart';

class FanVideoService {
  FanVideoService(this.avatar) : uid = FirebaseAuth.instance.currentUser?.uid;
  final String avatar;
  final String? uid;
  bool get current {
    final user = FirebaseAuth.instance.currentUser;
    return user != null && !user.isAnonymous && user.uid == uid;
  }

  Future<CircleRow> call(String action, [CircleRow fields = const {}]) async {
    if (!current) throw StateError('Account changed');
    final reply = await FirebaseFunctions.instanceFor(region: 'us-central1')
        .httpsCallable(
          'fanVideoAction',
          options: HttpsCallableOptions(timeout: const Duration(minutes: 5)),
        )
        .call({'action': action, 'avatarId': avatar, ...fields});
    if (!current) throw StateError('Account changed');
    return CircleRow.from(reply.data as Map);
  }

  Future<Uint8List> video(String id) async {
    final bytes = BytesBuilder(copy: false);
    int length;
    do {
      final row = await call('read', {'id': id, 'offset': bytes.length});
      length = row['length'] as int;
      final chunk = base64Decode(row['bytes']);
      if (chunk.isEmpty) throw StateError('Incomplete video');
      bytes.add(chunk);
    } while (bytes.length < length);
    return bytes.takeBytes();
  }
}

/// Preserve the upload ID, key and uploaded object across a lost acknowledgement.
class FanVideoSubmission {
  FanVideoSubmission(this.file);
  final XFile file;
  final id = CircleService.newId();
  final key = crypto.Key.fromSecureRandom(32),
      iv = crypto.IV.fromSecureRandom(12);
  bool uploaded = false;
  Future<void> send(FanVideoService service, CircleRow target) async {
    if (!uploaded) {
      final size = await file.length();
      if (size <= 0 || size >= ProfileMedia.storageLimitBytes)
        throw const FormatException('50 MB');
      final row = await service.call('begin', {
        'id': id,
        ...target,
        'size': size,
        'key': key.base64,
        'iv': iv.base64,
      });
      final plain = await file.readAsBytes();
      final cipher = crypto.Encrypter(
        crypto.AES(key, mode: crypto.AESMode.gcm),
      );
      final bytes = cipher.encryptBytes(plain, iv: iv).bytes;
      if (!service.current) throw StateError('Account changed');
      try {
        await FirebaseStorage.instance
            .ref(row['path'])
            .putData(
              bytes,
              SettableMetadata(contentType: 'application/octet-stream'),
            );
      } on FirebaseException {
        // The storage rules disallow overwrites, including retry after a lost ACK.
        await service.call('finish', {'id': id});
        return;
      }
      uploaded = true;
    }
    await service.call('finish', {'id': id});
  }
}
