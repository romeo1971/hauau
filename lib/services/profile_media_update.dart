import 'package:cloud_firestore/cloud_firestore.dart';

import '../models/profile_media.dart';

String? dynamicsVideoUrl(Map? data) =>
    (data?['idleVideoUrl'] ?? data?['video_url']) as String?;

const dynamicsOutputs = [
  'generationRequestId',
  'idleVideoUrl',
  'video_url',
  'idleChunk1Url',
  'idleChunk2Url',
  'idleChunk3Url',
  'heroImageChunkUrl',
  'framesZipUrl',
  'latentsUrl',
  'generatedAt',
];

Map<String, dynamic> resetDynamicsFields(String id) => {
  for (final field in dynamicsOutputs)
    'dynamics.$id.$field': FieldValue.delete(),
  'dynamics.$id.status': 'pending',
};

typedef ProfileMediaUpdate = ({
  ProfileMedia media,
  Map<String, dynamic> training,
  bool resetDynamics,
  Map<String, dynamic> fields,
});

ProfileMediaUpdate profileMediaUpdate(
  Map<String, dynamic> data, {
  required bool video,
  required void Function(ProfileMedia) change,
  bool retrain = false,
  bool invalidateDynamics = false,
  String? confirmedDynamicsUrl,
}) {
  final media = ProfileMedia.fromAvatar(data, video: video);
  final previousSelection = media.hero;
  change(media);
  // A first upload may set a default, but must never invalidate an existing generated video silently.
  if (video &&
      retrain &&
      previousSelection == null &&
      dynamicsVideoUrl(data['dynamics']?['basic']) != null) {
    media.hero = null;
  }
  final resetDynamics =
      invalidateDynamics ||
      (video && retrain && previousSelection == null && media.hero != null);
  final training = Map<String, dynamic>.from(data['training'] ?? {});
  final update = <String, dynamic>{
    'updatedAt': DateTime.now().millisecondsSinceEpoch,
  };
  if (video) {
    update['videoUrls'] = media.urls;
    update['videoAudioEnabled'] = media.audio;
    update['training.heroVideoUrl'] = media.hero ?? FieldValue.delete();
    if (media.hero == null) {
      training.remove('heroVideoUrl');
    } else {
      training['heroVideoUrl'] = media.hero;
    }
    if (resetDynamics) {
      if (dynamicsVideoUrl(data['dynamics']?['basic']) !=
          confirmedDynamicsUrl) {
        throw StateError('Basic Dynamics video changed');
      }
      update.addAll(resetDynamicsFields('basic'));
    }
  } else {
    update['imageUrls'] = media.urls;
    update['avatarImageUrl'] = media.hero ?? FieldValue.delete();
    update['imageTimeline'] = media.imageTimeline;
  }
  if (retrain) {
    final images = video
        ? (data['imageUrls'] as List? ?? []).length
        : media.urls.length;
    final videos = video
        ? media.urls.length
        : (data['videoUrls'] as List? ?? []).length;
    final texts = (data['textFileUrls'] as List? ?? []).length;
    final written = (data['writtenTexts'] as List? ?? []).length;
    final reset = {
      'status': 'pending',
      'needsRetrain': true,
      'startedAt': null,
      'finishedAt': null,
      'lastRunAt': null,
      'progress': 0.0,
      'totalChunks': 0,
      'chunkSize': 0,
      'totalTokens': 0,
      'vector': null,
      'lastError': null,
      'jobId': null,
      'totalDocuments': images + videos + texts + written,
      'totalFiles': {
        'images': images,
        'videos': videos,
        'texts': texts,
        'others': 0,
      },
    };
    training.addAll(reset);
    for (final entry in reset.entries) {
      update['training.${entry.key}'] = entry.value;
    }
  }
  return (
    media: media,
    training: training,
    resetDynamics: resetDynamics,
    fields: update,
  );
}
