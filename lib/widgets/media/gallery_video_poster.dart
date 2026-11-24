import 'dart:async';
import 'dart:ui' as ui;

import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_storage/firebase_storage.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/painting.dart';
import 'package:http/http.dart' as http;

import '../../web/web_helpers.dart' as web;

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

  Future<ui.Codec?> _storedImage(
    String url,
    ImageDecoderCallback decode,
  ) async {
    try {
      final response = await http
          .get(Uri.parse(url))
          .timeout(const Duration(seconds: 10));
      if (response.statusCode != 200) return null;
      return await decode(
        await ui.ImmutableBuffer.fromUint8List(response.bodyBytes),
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
    } catch (_) {
      return null;
    }
  }

  Future<ui.Codec> _load(
    GalleryVideoPosterKey key,
    ImageDecoderCallback decode,
  ) async {
    try {
      final thumbnail = key.thumbnailUrl;
      if (thumbnail != null) {
        final poster = await _storedImage(thumbnail, decode);
        if (poster != null) return poster;
        final renewed = await refreshStorageUrl(thumbnail);
        if (renewed != null && renewed != thumbnail) {
          final recovered = await _storedImage(renewed, decode);
          if (recovered != null) return recovered;
        }
      }
      var bytes = await web.readVideoPoster(key.videoUrl);
      if (bytes == null) {
        final fresh = await refreshStorageUrl(key.videoUrl);
        if (fresh != null && fresh != key.videoUrl) {
          bytes = await web.readVideoPoster(fresh);
        }
      }
      if (bytes == null) throw StateError('Video preview unavailable');
      return await decode(await ui.ImmutableBuffer.fromUint8List(bytes));
    } catch (_) {
      scheduleMicrotask(() => PaintingBinding.instance.imageCache.evict(key));
      rethrow;
    }
  }
}
