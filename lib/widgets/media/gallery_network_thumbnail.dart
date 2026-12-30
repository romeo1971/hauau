import 'dart:async';
import 'dart:ui' as ui;

import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/painting.dart';
import 'package:http/http.dart' as http;

import '../../services/avatar_section_session.dart';
import '../../services/embed_session.dart';

class GalleryNetworkThumbnail extends ImageProvider<GalleryNetworkThumbnail> {
  const GalleryNetworkThumbnail(
    this.visit,
    this.type,
    this.mediaId,
    this.url, {
    this.compact = false,
    this.owner,
  });

  final AvatarSectionSession? visit;
  final User? owner;

  static bool managed(Uri uri, String project) =>
      uri.scheme == 'https' &&
      uri.hasAuthority &&
      uri.origin == 'https://us-central1-$project.cloudfunctions.net' &&
      uri.userInfo.isEmpty &&
      uri.path == '/imageThumbnail';

  static ImageProvider forViewer(String url) {
    if (!url.contains('/imageThumbnail?')) return NetworkImage(url);
    return forOwner(
      url,
      Uri.tryParse(url)?.queryParameters['image'] ?? '',
      null,
    );
  }

  static ImageProvider forOwner(
    String url,
    String id,
    AvatarSectionSession? session, {
    bool compact = false,
  }) {
    final uri = Uri.tryParse(url);
    if (uri == null ||
        uri.scheme != 'https' ||
        !uri.hasAuthority ||
        uri.path != '/imageThumbnail') {
      return NetworkImage(url);
    }
    final auth = EmbedSession.auth;
    if (!managed(uri, auth.app.options.projectId)) return NetworkImage(url);
    return GalleryNetworkThumbnail(
      session,
      'image',
      id,
      url,
      compact: compact,
      owner: auth.currentUser,
    );
  }

  final String type;
  final String mediaId;
  final String url;
  final bool compact;

  @override
  bool operator ==(Object other) =>
      other is GalleryNetworkThumbnail &&
      other.visit == visit &&
      other.owner == owner &&
      other.type == type &&
      other.mediaId == mediaId &&
      other.url == url &&
      other.compact == compact;

  @override
  int get hashCode => Object.hash(visit, owner, type, mediaId, url, compact);

  @override
  Future<GalleryNetworkThumbnail> obtainKey(ImageConfiguration configuration) =>
      SynchronousFuture(this);

  @override
  void resolveStreamForKey(
    ImageConfiguration configuration,
    ImageStream stream,
    GalleryNetworkThumbnail key,
    ImageErrorListener handleError,
  ) {
    if (visit != null) {
      super.resolveStreamForKey(configuration, stream, key, handleError);
      return;
    }
    // A second view must authorize its own request even while the first
    // image is live or pending. A session already supplies that boundary.
    if (stream.completer == null) {
      stream.setCompleter(
        loadImage(key, PaintingBinding.instance.instantiateImageCodecWithSize),
      );
    }
  }

  @override
  ImageStreamCompleter loadImage(
    GalleryNetworkThumbnail key,
    ImageDecoderCallback decode,
  ) => MultiFrameImageStreamCompleter(codec: _load(decode), scale: 1);

  Future<ui.Codec> _load(ImageDecoderCallback decode) async {
    try {
      Future<Uint8List> fetch() async {
        final uri = Uri.parse(url);
        final user = owner;
        final headers = <String, String>{};
        if (user != null &&
            managed(uri, EmbedSession.auth.app.options.projectId)) {
          final token = await user.getIdToken();
          if (token == null || EmbedSession.auth.currentUser != user) {
            throw StateError('Session changed');
          }
          headers['Authorization'] = 'Bearer $token';
        }
        final response = await http.get(uri, headers: headers);
        if (response.statusCode != 200 ||
            (user != null && EmbedSession.auth.currentUser != user)) {
          throw StateError('Thumbnail unavailable');
        }
        final bytes = response.bodyBytes;
        if (compact && bytes.length > 4 * 1024 * 1024) {
          return _createThumbnail(bytes);
        }
        return bytes;
      }

      final session = visit;
      final data = session == null
          ? await fetch()
          : await session.preview<Uint8List>([
              type,
              mediaId,
              compact ? 'grid-image' : 'image',
              url,
            ], fetch);
      if (data == null) throw StateError('Thumbnail unavailable');
      return decode(await ui.ImmutableBuffer.fromUint8List(data));
    } catch (_) {
      scheduleMicrotask(() => PaintingBinding.instance.imageCache.evict(this));
      rethrow;
    }
  }

  // Older uploads can have a multi-megabyte original and no separate thumbnail.
  Future<Uint8List> _createThumbnail(Uint8List bytes) async {
    final buffer = await ui.ImmutableBuffer.fromUint8List(bytes);
    final codec = await ui.instantiateImageCodecWithSize(
      buffer,
      getTargetSize: (width, height) {
        if (width <= 768 && height <= 768) return const ui.TargetImageSize();
        return width >= height
            ? const ui.TargetImageSize(width: 768)
            : const ui.TargetImageSize(height: 768);
      },
    );
    try {
      if (codec.frameCount != 1) return bytes;
      final image = (await codec.getNextFrame()).image;
      try {
        final data = await image.toByteData(format: ui.ImageByteFormat.png);
        return data?.buffer.asUint8List(
              data.offsetInBytes,
              data.lengthInBytes,
            ) ??
            bytes;
      } finally {
        image.dispose();
      }
    } finally {
      codec.dispose();
    }
  }
}
