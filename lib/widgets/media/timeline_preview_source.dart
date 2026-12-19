import 'gallery_network_thumbnail.dart';
import 'dart:io';

import 'package:audioplayers/audioplayers.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';
import 'package:video_player/video_player.dart';

import '../../web/web_helpers.dart' as web;

/// Adapts a published media URL or the callable's inline derivative to the
/// device player. The temporary file and browser blob belong to this dialog.
class TimelinePreviewSource {
  TimelinePreviewSource.network(this.url);

  final String url;
  Uint8List? _bytes;
  String? _mime;
  Directory? _directory;
  web.ProfileClipPreview? _blob;

  static Future<TimelinePreviewSource> open(String url) async {
    if (!url.startsWith('data:')) return TimelinePreviewSource.network(url);
    final data = UriData.parse(url);
    final bytes = data.contentAsBytes();
    if (kIsWeb) {
      final blob = web.ProfileClipPreview();
      return TimelinePreviewSource.network(
        blob.remember('preview', bytes, data.mimeType),
      ).._blob = blob;
    }
    if (data.mimeType == 'video/mp4') {
      final directory = await Directory.systemTemp.createTemp('hauau-preview-');
      try {
        final file = File.fromUri(directory.uri.resolve('preview.mp4'));
        await file.writeAsBytes(bytes);
        return TimelinePreviewSource.network(file.uri.toString())
          .._directory = directory;
      } catch (_) {
        await directory.delete(recursive: true);
        rethrow;
      }
    }
    return TimelinePreviewSource.network(url)
      .._bytes = bytes
      .._mime = data.mimeType;
  }

  ImageProvider get image => _bytes == null
      ? GalleryNetworkThumbnail.forViewer(url)
      : MemoryImage(_bytes!);

  Source get audio =>
      _bytes == null ? UrlSource(url) : BytesSource(_bytes!, mimeType: _mime);

  VideoPlayerController video() => _directory == null
      ? VideoPlayerController.networkUrl(Uri.parse(url))
      : VideoPlayerController.file(File.fromUri(Uri.parse(url)));

  Future<void> dispose() async {
    _blob?.dispose();
    if (_directory case final directory?) {
      await directory.delete(recursive: true);
    }
  }
}
