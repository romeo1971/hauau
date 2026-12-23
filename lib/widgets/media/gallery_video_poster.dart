import 'dart:async';
import 'dart:ui' as ui;

import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_storage/firebase_storage.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/painting.dart';
import 'package:http/http.dart' as http;

import '../../web/web_helpers.dart' as web;
import '../../services/avatar_section_session.dart';
import '../../services/media_service.dart';
import '../../models/media_models.dart';
import '../../models/profile_media.dart';

/// Keys both the stored poster and the fallback frame in Flutter's image cache.
typedef GalleryVideoPosterKey = ({
  String project,
  String user,
  String avatar,
  String media,
  String videoUrl,
  String? thumbnailUrl,
});

class GalleryVideoPoster extends ImageProvider<GalleryVideoPosterKey> {
  GalleryVideoPoster({
    required String avatarId,
    required String mediaId,
    required String videoUrl,
    String? thumbnailUrl,
  }) : source = (
         project: FirebaseStorage.instance.app.options.projectId,
         user: FirebaseAuth.instance.currentUser?.uid ?? '',
         avatar: avatarId,
         media: mediaId,
         videoUrl: resolveStorageUrl(videoUrl),
         thumbnailUrl: thumbnailUrl == null || thumbnailUrl.trim().isEmpty
             ? null
             : resolveStorageUrl(thumbnailUrl.trim()),
       );

  final GalleryVideoPosterKey source;

  factory GalleryVideoPoster.profile(
    String avatarId,
    String url,
    String? poster,
  ) => GalleryVideoPoster(
    avatarId: avatarId,
    mediaId: url,
    videoUrl: url,
    thumbnailUrl: poster,
  );

  // Start decoding while the profile route is still loading. Reuse its live
  // owner check and the exact ImageCache key used by both profile tiles.
  static Future<void> prepareProfile(AvatarSectionSession visit) async {
    const budget = Duration(milliseconds: 450);
    final elapsed = Stopwatch()..start();
    final id = visit.avatarId;
    if (!visit.hasLiveOwner) {
      await AvatarSectionSession.avatar(id).timeout(budget);
    }
    final fields = visit.gallerySettings;
    if (fields == null || !identical(AvatarSectionSession.lookup(id), visit)) {
      return;
    }
    final hero = ProfileMedia.fromAvatar(fields, video: true).hero;
    if (hero == null) return;
    final service = MediaService();
    const type = AvatarMediaType.video;
    String? selected(List<AvatarMedia>? rows) => rows
        ?.where(
          (row) =>
              ProfileMedia.galleryKey(row.url) == ProfileMedia.galleryKey(hero),
        )
        .firstOrNull
        ?.thumbUrl;
    // On a cold start share the editor's existing video query. The selected
    // image does not depend on audio, documents or photo metadata.
    var poster = selected(
      service.loadedByType(visit, type) ?? visit.galleryCache.media(type),
    );
    if (poster == null || poster.isEmpty) {
      final rows = await service
          .listByType(id, type, visit: visit)
          .timeout(budget - elapsed.elapsed);
      if (visit.confirmedAvatar == null) return;
      poster = selected(rows);
    }
    if (poster == null ||
        poster.isEmpty ||
        ProfileMedia.key(poster) == ProfileMedia.key(hero)) {
      return;
    }
    final image = GalleryVideoPoster.profile(id, hero, poster);
    final stream = image.resolve(ImageConfiguration.empty);
    final ready = Completer<void>();
    final listener = ImageStreamListener(
      (info, _) {
        info.dispose();
        if (!ready.isCompleted) ready.complete();
      },
      onError: (_, _) {
        if (!ready.isCompleted) ready.complete();
      },
    );
    stream.addListener(listener);
    try {
      await ready.future.timeout(budget - elapsed.elapsed);
    } finally {
      stream.removeListener(listener);
    }
  }

  static Future<String?> refreshStorageUrl(String url) async {
    try {
      final storage = FirebaseStorage.instance;
      final uri = Uri.parse(url);
      final parts = uri.pathSegments;
      final Reference ref;
      if (uri.host == 'storage.googleapis.com' && parts.length > 1) {
        if (parts.first != storage.bucket) return null;
        ref = storage.ref(parts.skip(1).join('/'));
      } else if (!uri.hasScheme) {
        ref = storage.ref(uri.path);
      } else {
        ref = storage.refFromURL(url);
        if (ref.bucket != storage.bucket) return null;
      }
      return await ref.getDownloadURL();
    } catch (_) {
      return null;
    }
  }

  /// Konvertiert gs://- oder alte Storage-URLs in direkt abrufbare HTTPS-URLs.
  static String resolveStorageUrl(String rawUrl) {
    try {
      if (rawUrl.startsWith('http://') || rawUrl.startsWith('https://')) {
        return rawUrl;
      }
      if (rawUrl.startsWith('gs://')) {
        final withoutScheme = rawUrl.substring('gs://'.length);
        final firstSlash = withoutScheme.indexOf('/');
        if (firstSlash == -1) return rawUrl;
        final bucket = withoutScheme.substring(0, firstSlash);
        final objectPath = withoutScheme.substring(firstSlash + 1);
        final encodedPath = Uri.encodeComponent(objectPath);
        return 'https://firebasestorage.googleapis.com/v0/b/$bucket/o/$encodedPath?alt=media';
      }
      return rawUrl;
    } catch (_) {
      return rawUrl;
    }
  }

  @override
  bool operator ==(Object other) =>
      other is GalleryVideoPoster && source == other.source;

  @override
  int get hashCode => source.hashCode;

  @override
  Future<GalleryVideoPosterKey> obtainKey(ImageConfiguration configuration) =>
      SynchronousFuture(source);

  @override
  ImageStreamCompleter loadImage(
    GalleryVideoPosterKey key,
    ImageDecoderCallback decode,
  ) => MultiFrameImageStreamCompleter(codec: _load(key, decode), scale: 1);

  Future<ui.Codec> _decodePoster(
    Uint8List bytes,
    ImageDecoderCallback decode,
  ) async {
    return await decode(
      await ui.ImmutableBuffer.fromUint8List(bytes),
      getTargetSize: (width, height) {
        const limit = 768;
        if (width <= limit && height <= limit) {
          return const ui.TargetImageSize();
        }
        return width > height
            ? const ui.TargetImageSize(width: limit)
            : const ui.TargetImageSize(height: limit);
      },
    );
  }

  Future<ui.Codec> _load(
    GalleryVideoPosterKey key,
    ImageDecoderCallback decode,
  ) async {
    try {
      final thumbnail = key.thumbnailUrl;
      ui.Codec? decoded;
      Future<Uint8List?> poster(String url) async {
        try {
          final response = await http
              .get(Uri.parse(url))
              .timeout(const Duration(seconds: 10));
          if (response.statusCode != 200) return null;
          decoded = await _decodePoster(response.bodyBytes, decode);
          return response.bodyBytes;
        } catch (_) {
          return null;
        }
      }

      Future<Uint8List?> fetch() async {
        if (thumbnail != null) {
          final stored = await poster(thumbnail);
          if (stored != null) return stored;
          final renewed = await refreshStorageUrl(thumbnail);
          if (renewed != null && renewed != thumbnail) {
            final recovered = await poster(renewed);
            if (recovered != null) return recovered;
          }
        }
        if (!kIsWeb) return null;
        final frame = await web.readVideoPoster(key.videoUrl);
        if (frame != null) return frame;
        final fresh = await refreshStorageUrl(key.videoUrl);
        return fresh != null && fresh != key.videoUrl
            ? web.readVideoPoster(fresh)
            : null;
      }

      final visit = AvatarSectionSession.lookup(key.avatar);
      final bytes =
          await (visit?.preview<Uint8List>([
                'video',
                key.media,
                'poster',
                key.videoUrl,
                thumbnail ?? '',
              ], fetch) ??
              fetch());
      if (bytes == null) {
        decoded?.dispose();
        throw StateError('Video preview unavailable');
      }
      return decoded ?? await _decodePoster(bytes, decode);
    } catch (_) {
      scheduleMicrotask(() => PaintingBinding.instance.imageCache.evict(key));
      rethrow;
    }
  }
}
