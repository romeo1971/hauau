import 'dart:convert';
import 'package:crypto/crypto.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../models/profile_media.dart';

/// Retain the operation ID across timeouts and process restarts until the
/// server has committed the result or the corresponding refund.
class AvatarTrainingService {
  static const voiceCloneCredits = 10;

  static String _requestKey({
    required String uid,
    required String avatarId,
    required String service,
    String? dynamicsId,
    Map<String, dynamic>? parameters,
  }) {
    final binding = service == 'voiceClonePreview'
        ? sha256
              .convert(
                utf8.encode(
                  jsonEncode([
                    parameters?['answerId'],
                    parameters?['voiceId'],
                    parameters?['text'],
                    if (parameters?['audition'] == true) 'audition',
                    if (parameters?['renderKey'] != null)
                      parameters!['renderKey'],
                    if (parameters?['replaceVersion'] != null)
                      parameters!['replaceVersion'],
                  ]),
                ),
              )
              .toString()
        : '';
    return 'avatar.training.v1.${FirebaseFirestore.instance.app.options.projectId}.$uid.$avatarId.$service.${dynamicsId ?? ""}$binding';
  }

  static Future<bool> hasPendingVoicePreview({
    required String uid,
    required String avatarId,
    required Map<String, dynamic> parameters,
  }) async {
    final prefs = await SharedPreferences.getInstance();
    return prefs.getString(
          _requestKey(
            uid: uid,
            avatarId: avatarId,
            service: 'voiceClonePreview',
            parameters: parameters,
          ),
        ) !=
        null;
  }

  static Future<Map<String, dynamic>> generate({
    required String uid,
    required String avatarId,
    required String service,
    required int maxCredits,
    String? sample,
    String? resumeRequestId,
    String? dynamicsSource,
    bool cancel = false,
    String? voiceConsentVersion,
    String? dynamicsId,
    Map<String, dynamic>? parameters,
    Future<void> Function(Map<String, dynamic>)? onReady,
  }) async {
    final db = FirebaseFirestore.instance;
    final prefs = await SharedPreferences.getInstance();
    final baseKey = _requestKey(
      uid: uid,
      avatarId: avatarId,
      service: service,
      dynamicsId: dynamicsId,
      parameters: parameters,
    );
    if (cancel && (service != 'dynamics' || resumeRequestId == null)) {
      throw StateError('Missing generation request');
    }
    final key = service == 'dynamics'
        ? '$baseKey.${sha256.convert(utf8.encode(jsonEncode([dynamicsSource, parameters])))}'
        : service == 'voiceClone' && sample != null
        ? '$baseKey.${sha256.convert(utf8.encode(ProfileMedia.key(sample)))}'
        : baseKey;
    final legacyId = key == baseKey ? null : prefs.getString(baseKey);
    var requestId =
        resumeRequestId ??
        prefs.getString(key) ??
        legacyId ??
        db.collection('avatars').doc().id;
    if (resumeRequestId == null && !await prefs.setString(key, requestId)) {
      throw StateError('Generation request could not be saved');
    }
    if (FirebaseAuth.instance.currentUser?.uid != uid) {
      throw StateError('Account changed');
    }
    final call = FirebaseFunctions.instance.httpsCallable(
      'generateAvatarTraining',
      options: HttpsCallableOptions(timeout: const Duration(minutes: 5)),
    );
    Future<HttpsCallableResult<dynamic>> submit() => call.call({
      'requestId': requestId,
      'avatarId': avatarId,
      'service': service,
      'maxCredits': maxCredits,
      'creditUnit': 'cent',
      'voiceConsentVersion': ?voiceConsentVersion,
      'sample': ?sample,
      'dynamicsId': ?dynamicsId,
      if (dynamicsSource != null)
        'expectedHero': sha256.convert(utf8.encode(dynamicsSource)).toString(),
      if (cancel) 'cancel': true,
      'parameters': ?parameters,
    });
    HttpsCallableResult<dynamic> result;
    try {
      result = await submit();
    } on FirebaseFunctionsException catch (e) {
      if (e.code == 'already-exists' &&
          requestId == legacyId &&
          resumeRequestId == null) {
        // Older clients kept one ID for all samples. Preserve it for its original sample.
        requestId = db.collection('avatars').doc().id;
        if (!await prefs.setString(key, requestId)) {
          throw StateError('Generation request could not be saved');
        }
        if (FirebaseAuth.instance.currentUser?.uid != uid) {
          throw StateError('Account changed');
        }
        result = await submit();
      } else {
        if (service == 'voiceClonePreview' &&
            e.code == 'failed-precondition' &&
            e.message == 'NOT_ENOUGH_CREDITS' &&
            prefs.getString(key) == requestId) {
          await prefs.remove(key);
        }
        rethrow;
      }
    }
    final data = Map<String, dynamic>.from(result.data as Map);
    if (FirebaseAuth.instance.currentUser?.uid != uid) {
      throw StateError('Account changed');
    }
    if (data['status'] == 'ready' && onReady != null) await onReady(data);
    if ((data['status'] == 'ready' ||
            data['status'] == 'refunded' ||
            (service == 'voiceClone' && data['status'] == 'superseded')) &&
        prefs.getString(key) == requestId) {
      await prefs.remove(key);
      if (legacyId == requestId && prefs.getString(baseKey) == requestId) {
        await prefs.remove(baseKey);
      }
    }
    return {...data, 'requestId': requestId};
  }
}
