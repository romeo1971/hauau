import 'package:cloud_functions/cloud_functions.dart';

class BitHumanService {
  static Future<String> createAgent({
    required String avatarId,
    required String requestId,
    required String imageUrl,
    required String audioUrl,
  }) async {
    final result = await FirebaseFunctions.instance
        .httpsCallable(
          'createPaidLiveAvatar',
          options: HttpsCallableOptions(timeout: const Duration(seconds: 120)),
        )
        .call({
          'avatarId': avatarId,
          'requestId': requestId,
          'imageUrl': imageUrl,
          'audioUrl': audioUrl,
        });
    return result.data['agentId'] as String;
  }

  static Future<String> waitForAgent(String avatarId, String requestId) async {
    final deadline = DateTime.now().add(const Duration(minutes: 5));
    final status = FirebaseFunctions.instance.httpsCallable(
      'getPaidLiveAvatarStatus',
    );
    while (DateTime.now().isBefore(deadline)) {
      final result = await status.call({
        'avatarId': avatarId,
        'requestId': requestId,
      });
      final state = result.data['status'];
      if (state == 'ready' || state == 'failed') return state as String;
      await Future.delayed(const Duration(seconds: 5));
    }
    return 'pending';
  }
}
