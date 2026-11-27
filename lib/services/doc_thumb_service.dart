import 'owner_storage.dart';
import 'dart:ui' as ui;
import 'package:archive/archive.dart' as zip;
import 'package:firebase_storage/firebase_storage.dart';
import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'package:pdfx/pdfx.dart';
import '../models/media_models.dart';
import '../web/web_helpers.dart' as web;
import 'media_service.dart';

enum DocumentPreviewFormat {
  pdf,
  pptx,
  docx;

  static DocumentPreviewFormat? forFile(String name) {
    final lower = name.toLowerCase();
    return values
        .where((format) => lower.endsWith('.${format.name}'))
        .firstOrNull;
  }

  Future<Uint8List?> read(String url) => switch (this) {
    pdf => DocThumbService._pdfPreview(url),
    pptx => DocThumbService._officePreview(url, 'ppt'),
    docx => DocThumbService._officePreview(url, 'word'),
  };
}

class DocThumbService {
  /// Flat names emitted by the crop, automatic poster and document writers.
  /// Match the complete suffix so a shorter media ID cannot claim a neighbour.
  static bool matchesThumbnail(String name, String mediaId) {
    if (!name.startsWith('${mediaId}_')) return false;
    final suffix = name.substring(mediaId.length + 1);
    return RegExp(
      r'^(?:\d+(?:_[a-z0-9]*)?|[a-zA-Z0-9]{20}|(?:custom_)?[\da-fA-F]{8}(?:-[\da-fA-F]{4}){3}-[\da-fA-F]{12})\.(?:jpe?g|png|webp)$',
      caseSensitive: false,
    ).hasMatch(suffix);
  }

  /// Only the freshly generated derivative is disposable if another edit won.
  static Future<String?> generateAndStoreThumb(AvatarMedia media) async {
    if (media.type != AvatarMediaType.document) return null;
    final bytes = await DocumentPreviewFormat.forFile(
      media.fileName,
    )?.read(media.url);
    if (bytes == null) return null;
    final codec = await ui.instantiateImageCodec(bytes);
    final frame = await codec.getNextFrame();
    codec.dispose();
    final source = frame.image;
    final ratio = source.width < source.height ? 9 / 16 : 16 / 9;
    late final Uint8List png;
    try {
      final width = source.width.toDouble();
      final height = source.height.toDouble();
      final cropWidth = (height * ratio).clamp(1.0, width);
      final cropHeight = (width / ratio).clamp(1.0, height);
      final sourceRect = ui.Rect.fromCenter(
        center: ui.Offset(width / 2, height / 2),
        width: cropWidth,
        height: cropHeight,
      );
      final recorder = ui.PictureRecorder();
      ui.Canvas(recorder).drawImageRect(
        source,
        sourceRect,
        ui.Rect.fromLTWH(0, 0, cropWidth, cropHeight),
        ui.Paint(),
      );
      final picture = recorder.endRecording();
      final cropped = await picture.toImage(
        cropWidth.toInt(),
        cropHeight.toInt(),
      );
      picture.dispose();
      try {
        final bytes = await cropped.toByteData(format: ui.ImageByteFormat.png);
        if (bytes == null) return null;
        png = bytes.buffer.asUint8List(
          bytes.offsetInBytes,
          bytes.lengthInBytes,
        );
      } finally {
        cropped.dispose();
      }
    } finally {
      source.dispose();
    }

    final service = MediaService();
    final version = service.collection(media.avatarId, media.type).doc().id;
    final ref = FirebaseStorage.instance.ref(
      'avatars/${media.avatarId}/documents/thumbs/${media.documentId}_$version.png',
    );
    await ref.putOwnerData(png, SettableMetadata(contentType: 'image/png'));
    final url = await ref.getDownloadURL();
    final winner = await service.attachMissingThumbnail(
      media,
      url,
      aspectRatio: ratio,
    );
    if (winner != url) {
      // The transaction confirmed that this unique upload was never attached.
      try {
        await ref.delete();
      } on FirebaseException {
        // The concurrent edit is already committed.
      }
    }
    return winner;
  }

  static Future<Uint8List?> _pdfPreview(String url) async {
    try {
      // Lade PDF-Bytes
      final r = await http.get(Uri.parse(url));
      if (r.statusCode != 200) return null;

      // Rendere erste Seite als Bild
      if (kIsWeb) await web.ensurePdfJs();
      final doc = await PdfDocument.openData(r.bodyBytes);
      try {
        final page = await doc.getPage(1);
        try {
          return (await page.render(
            width: page.width,
            height: page.height,
          ))?.bytes;
        } finally {
          await page.close();
        }
      } finally {
        await doc.close();
      }
    } catch (e) {
      if (kDebugMode) {
        debugPrint('_fetchPdfPreviewBytes error: $e');
      }
      return null;
    }
  }

  static Future<Uint8List?> _officePreview(String url, String folder) async {
    try {
      final response = await http.get(Uri.parse(url));
      if (response.statusCode != 200) return null;
      final archive = zip.ZipDecoder().decodeBytes(
        response.bodyBytes,
        verify: false,
      );
      for (final number in [1, 2]) {
        for (final ext in ['jpeg', 'jpg', 'png']) {
          final entry = archive.findFile('$folder/media/image$number.$ext');
          if (entry != null && entry.isFile) {
            return entry.content;
          }
        }
      }
    } catch (_) {
      // Office documents may contain no embedded preview.
    }
    return null;
  }
}
