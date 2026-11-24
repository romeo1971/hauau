import 'dart:async';
import 'dart:ui' as ui;

import 'package:flutter/foundation.dart';
import 'package:flutter/painting.dart';
import 'package:http/http.dart' as http;

import '../../services/avatar_section_session.dart';

class GalleryNetworkThumbnail extends ImageProvider<GalleryNetworkThumbnail> {
  const GalleryNetworkThumbnail(
    this.visit,
    this.type,
    this.mediaId,
    this.url, {
    this.compact = false,
  });

  final AvatarSectionSession visit;
  final String type;
  final String mediaId;
  final String url;
  final bool compact;

  @override
  bool operator ==(Object other) =>
      other is GalleryNetworkThumbnail &&
      other.visit == visit &&
      other.type == type &&
      other.mediaId == mediaId &&
      other.url == url &&
      other.compact == compact;

  @override
  int get hashCode => Object.hash(visit, type, mediaId, url, compact);

  @override
  Future<GalleryNetworkThumbnail> obtainKey(ImageConfiguration configuration) =>
      SynchronousFuture(this);

  @override
  ImageStreamCompleter loadImage(
    GalleryNetworkThumbnail key,
    ImageDecoderCallback decode,
  ) => MultiFrameImageStreamCompleter(codec: _load(decode), scale: 1);

  Future<ui.Codec> _load(ImageDecoderCallback decode) async {
    try {
      final data = await visit.preview<Uint8List>(
        [type, mediaId, compact ? 'grid-image' : 'image', url],
        () async {
          final response = await http.get(Uri.parse(url));
          if (response.statusCode != 200) {
            throw StateError('Thumbnail unavailable');
          }
          final bytes = response.bodyBytes;
          if (compact && bytes.length > 4 * 1024 * 1024) {
            return _createThumbnail(bytes);
          }
          return bytes;
        },
      );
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
