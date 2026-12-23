import 'dart:async';
import 'dart:typed_data';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter/foundation.dart' show ValueListenable, VoidCallback;

import '../models/avatar_data.dart';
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

typedef ProfileVideoSave = ({
  String name,
  ValueListenable<int?> progress,
  Future<Uint8List?>? frame,
  VoidCallback cancel,
});

/// Scoped to an owner's avatar session. Pending removals only filter the
/// editor. A failed operation reveals the latest data, never an old snapshot.
class ProfileMediaDeletions {
  final _pending = <(bool, String)>{};
  final _confirmed = <bool, ({int stamp, List<String> urls, String? hero})>{};
  Future<void>? _videoCommit;
  final _changes = StreamController<ProfileMediaUpdate?>.broadcast(sync: true);
  Stream<ProfileMediaUpdate?> get changes => _changes.stream;
  bool get saving => _pending.isNotEmpty;
  bool get isClosed => _changes.isClosed;
  int? get confirmedVideoStamp => _confirmed[true]?.stamp;
  // A cut belongs to this owner and avatar, even between editor visits.
  final videoSaves = <String, ProfileVideoSave>{};
  ({String url, Uint8List? bytes})? pendingTrimPoster;

  bool startTrim(String url, ProfileVideoSave save) {
    if (_changes.isClosed || videoSaves.containsKey(url)) return false;
    videoSaves[url] = save;
    _changes.add(null);
    return true;
  }

  void finishTrim(String url, ProfileVideoSave save) {
    if (!identical(videoSaves[url]?.progress, save.progress)) return;
    videoSaves.remove(url);
    if (!_changes.isClosed) _changes.add(null);
  }

  void confirmTrim(
    ProfileMediaUpdate update, {
    ({String url, Uint8List? bytes})? offerPoster,
  }) {
    if (_changes.isClosed) return;
    record(update, background: true);
    if (_confirmed[true]?.stamp != update.fields['updatedAt']) return;
    pendingTrimPoster = offerPoster;
    _changes.add(update);
  }

  void close() {
    for (final save in videoSaves.values) {
      save.cancel();
    }
    videoSaves.clear();
    pendingTrimPoster = null;
    _confirmed.clear();
    unawaited(_changes.close());
  }

  // The write can be acknowledged before the owner listener catches up.
  // Only bridge this gap for the affected media type, never other fields.
  AvatarData onReturn(AvatarData avatar) {
    final stamp = avatar.updatedAt.millisecondsSinceEpoch;
    _confirmed.removeWhere((_, saved) => saved.stamp <= stamp);
    final photos = _confirmed[false];
    final videos = _confirmed[true];
    if (photos == null && videos == null) return avatar;
    final training = videos == null
        ? null
        : Map<String, dynamic>.of(avatar.training ?? {});
    if (videos != null && training != null) {
      if (videos.hero == null) {
        training.remove('heroVideoUrl');
      } else {
        training['heroVideoUrl'] = videos.hero;
      }
    }
    return avatar.copyWith(
      imageUrls: photos?.urls,
      avatarImageUrl: photos?.hero,
      videoUrls: videos?.urls,
      training: training,
    );
  }

  void record(ProfileMediaUpdate update, {bool background = false}) {
    final video = update.media.video;
    final stamp = update.fields['updatedAt'];
    if ((!background && !_confirmed.containsKey(video)) ||
        stamp is! int ||
        _changes.isClosed ||
        stamp < (_confirmed[video]?.stamp ?? 0)) {
      return;
    }
    _confirmed[video] = (
      stamp: stamp,
      urls: List<String>.unmodifiable(update.media.urls),
      hero: update.media.hero,
    );
  }

  bool pending(String url, {required bool video}) =>
      _pending.contains((video, ProfileMedia.key(url)));

  List<String> visible(List<String> urls, {required bool video}) =>
      _pending.isEmpty
      ? urls
      : [
          for (final url in urls)
            if (!pending(url, video: video)) url,
        ];

  static bool canToggleImage(
    List<String> images,
    Set<String> selected,
    String url,
  ) {
    final key = ProfileMedia.key(url);
    final marked = selected.map(ProfileMedia.key).toSet();
    return marked.contains(key) ||
        images
            .map(ProfileMedia.key)
            .any((other) => other != key && !marked.contains(other));
  }

  /// Also check inside the transaction, in case another tab changed the list.
  static void removeSelection(ProfileMedia media, List<String> selected) {
    if (selected.any((url) => media.indexOf(url) < 0)) {
      throw StateError('Media has changed');
    }
    if (!media.video &&
        selected.map(ProfileMedia.key).toSet().length >= media.urls.length) {
      throw StateError('A profile photo is required');
    }
    for (final url in selected) {
      media.remove(url);
    }
  }

  Future<bool> run({
    required bool video,
    required List<String> urls,
    required Future<ProfileMediaUpdate> Function() commit,
  }) async {
    final keys = urls.map((url) => (video, ProfileMedia.key(url))).toSet();
    if (_changes.isClosed || keys.isEmpty || keys.any(_pending.contains)) {
      return false;
    }
    // Hide every confirmed group immediately. Commit consecutive video
    // removals in order so the next star matches the one shown to the owner.
    final previous = video ? _videoCommit : null;
    final done = video ? Completer<void>() : null;
    if (done != null) _videoCommit = done.future;
    _pending.addAll(keys);
    _changes.add(null);
    ProfileMediaUpdate? result;
    try {
      if (previous != null) await previous;
      result = await commit();
      record(result, background: true);
      return true;
    } finally {
      _pending.removeAll(keys);
      if (done != null) {
        if (identical(_videoCommit, done.future)) _videoCommit = null;
        done.complete();
      }
      if (!_changes.isClosed) _changes.add(result);
    }
  }
}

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
