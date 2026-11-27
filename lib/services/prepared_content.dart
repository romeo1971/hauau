import 'package:cloud_functions/cloud_functions.dart';
import '../models/media_models.dart';

Map<String, String> preparedMediaScope(AvatarMedia media) => {
  'mediaId': media.id,
  'documentId': media.documentId,
  'mediaType': media.type.name,
};

Future<Map<String, dynamic>> preparedContent(
  String avatarId,
  String action, {
  Map<String, String>? scope,
  String? answerId,
  Map<String, dynamic> fields = const {},
}) async {
  final result = await FirebaseFunctions.instance
      .httpsCallable('avatarPreparedContent')
      .call({
        'avatarId': avatarId,
        'action': action,
        'scope': ?scope,
        'answerId': ?answerId,
        'utcOffsetMinutes': DateTime.now().timeZoneOffset.inMinutes,
        ...fields,
      });
  return Map<String, dynamic>.from(result.data as Map);
}
