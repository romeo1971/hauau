import 'package:cloud_functions/cloud_functions.dart';

class LiveAvatarGeneration {
  final String status;
  final String? agentId;

  const LiveAvatarGeneration(this.status, this.agentId);

  factory LiveAvatarGeneration.fromResponse(
    dynamic data, {
    String? fallbackId,
  }) {
    if (data['status'] == 'superseded') {
      return const LiveAvatarGeneration('superseded', null);
    }
    final id = data['agentId'] as String? ?? fallbackId;
    return LiveAvatarGeneration(data['status'] as String? ?? 'submitted', id);
  }

  bool get terminal =>
      status == 'ready' ||
      status == 'failed' ||
      status == 'refunded' ||
      status == 'superseded';
}

class BitHumanService {
  static Future<LiveAvatarGeneration> createAgent({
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
    return LiveAvatarGeneration.fromResponse(result.data);
  }

  static Future<LiveAvatarGeneration> waitForAgent(
    String avatarId,
    String requestId,
    LiveAvatarGeneration generation, {
    required bool Function() current,
  }) async {
    if (generation.terminal || !current()) return generation;
    final deadline = DateTime.now().add(const Duration(minutes: 5));
    final status = FirebaseFunctions.instance.httpsCallable(
      'getPaidLiveAvatarStatus',
    );
    while (current() && DateTime.now().isBefore(deadline)) {
      final result = await status.call({
        'avatarId': avatarId,
        'requestId': requestId,
      });
      generation = LiveAvatarGeneration.fromResponse(
        result.data,
        fallbackId: generation.agentId,
      );
      if (generation.terminal || !current()) return generation;
      await Future.delayed(const Duration(seconds: 5));
    }
    return generation;
  }
}
