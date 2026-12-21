import 'dart:typed_data';
import 'package:crypto/crypto.dart';
import 'package:path/path.dart' as p;

import '../models/media_models.dart';

/// The document and object identifiers are allocated once per picked file.
/// The video repair tool derives the full document ID before the first "_".
class GalleryMediaUpload {
  // On web a synchronous checksum of the entire recording starves the dialog
  // animation and pointer events. Yield between slices without copying them.
  static Future<Digest> checksum(Uint8List bytes) {
    Stream<List<int>> chunks() async* {
      const step = 512 * 1024;
      for (int i = 0; i < bytes.length; i += step) {
        await Future<void>.delayed(Duration.zero);
        yield Uint8List.sublistView(
          bytes,
          i,
          (i + step).clamp(0, bytes.length),
        );
      }
    }

    return md5.bind(chunks()).first;
  }

  static const maxTrackDuration = Duration(minutes: 10);
  GalleryMediaUpload({
    required this.avatarId,
    required this.type,
    required this.originalName,
    required this.createdAt,
    required String uniqueId,
    required String folder,
    String? imageExtension,
  }) : id = type == AvatarMediaType.document
           ? uniqueId
           : '$createdAt-$uniqueId' {
    final safeName = sanitizeName(originalName);
    final name = switch (type) {
      AvatarMediaType.document => '$createdAt-${id}_$safeName',
      AvatarMediaType.video || AvatarMediaType.audio => '${id}_$safeName',
      AvatarMediaType.image => '$id${imageExtension ?? p.extension(safeName)}',
    };
    // Firestore uses 'audios'; the originals, waveforms and covers use 'audio'.
    final storageFolder = type == AvatarMediaType.audio ? 'audio' : folder;
    storagePath = 'avatars/$avatarId/$storageFolder/$name';
  }

  GalleryMediaUpload.fromPending({
    required this.avatarId,
    required this.id,
    required this.type,
    required this.createdAt,
    required this.originalName,
    required this.storagePath,
  });

  final String avatarId;
  final AvatarMediaType type;
  final String originalName;
  final int createdAt;
  final String id;
  late final String storagePath;

  static String sanitizeName(String name) =>
      name.replaceAll(RegExp(r'[^A-Za-z0-9._-]'), '_');

  static const documentExtensions = ['pdf', 'docx', 'pptx', 'rtf', 'txt', 'md'];

  // The cropper can return JPEG bytes for a PNG source (and vice versa).
  // Keep the user-facing original name separate from the encoded object.
  static String croppedImageExtension(List<int> bytes, String fallback) {
    if (bytes.length >= 3 &&
        bytes[0] == 0xff &&
        bytes[1] == 0xd8 &&
        bytes[2] == 0xff) {
      return '.jpg';
    }
    if (bytes.length >= 8 &&
        bytes[0] == 0x89 &&
        String.fromCharCodes(bytes.skip(1).take(3)) == 'PNG') {
      return '.png';
    }
    if (bytes.length >= 12 &&
        String.fromCharCodes(bytes.take(4)) == 'RIFF' &&
        String.fromCharCodes(bytes.skip(8).take(4)) == 'WEBP') {
      return '.webp';
    }
    return fallback.isEmpty ? '.jpg' : fallback.toLowerCase();
  }

  static String imageMime(String path) => switch (extension(path)) {
    'png' => 'image/png',
    'webp' => 'image/webp',
    'gif' => 'image/gif',
    'heic' => 'image/heic',
    'heif' => 'image/heif',
    'bmp' => 'image/bmp',
    'tif' || 'tiff' => 'image/tiff',
    _ => 'image/jpeg',
  };

  static String extension(String name) =>
      p.extension(name).toLowerCase().replaceFirst('.', '');

  static String documentMime(String ext) => switch (ext) {
    'pdf' => 'application/pdf',
    'docx' =>
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'pptx' =>
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'rtf' => 'text/rtf',
    'txt' || 'md' || 'csv' => 'text/plain',
    _ => 'application/octet-stream',
  };

  static bool acceptsDocument(String name, List<int> header) {
    if (header.isEmpty ||
        (header.length >= 2 && header[0] == 0x4d && header[1] == 0x5a)) {
      return false;
    }
    final prefix = String.fromCharCodes(header.take(5));
    return switch (extension(name)) {
      'pdf' => prefix == '%PDF-',
      'rtf' => prefix == r'{\rtf',
      'docx' || 'pptx' =>
        header.length >= 4 &&
            header[0] == 0x50 &&
            header[1] == 0x4b &&
            ((header[2] == 3 && header[3] == 4) ||
                (header[2] == 5 && header[3] == 6) ||
                (header[2] == 7 && header[3] == 8)),
      'txt' || 'md' || 'csv' => !header.take(512).contains(0),
      _ => false,
    };
  }

  bool _transferred = false;
  String? _url;
  AvatarMedia? _media;
  Future<AvatarMedia>? _saving;

  /// A failed metadata save can be retried without uploading the original
  /// again. Both the Firestore destination and Storage object stay identical.
  Future<AvatarMedia> save({
    required Future<void> Function() transfer,
    required Future<String> Function() downloadUrl,
    required Future<AvatarMedia> Function(String) describe,
    required Future<AvatarMedia> Function(AvatarMedia) commit,
  }) {
    final pending = _saving;
    if (pending != null) return pending;

    Future<AvatarMedia> write() async {
      if (!_transferred) {
        await transfer();
        _transferred = true;
      }
      final url = _url ??= await downloadUrl();
      final media = _media ??= await describe(url);
      return commit(media);
    }

    return _saving = write().whenComplete(() => _saving = null);
  }

  Map<String, dynamic> creationFields(AvatarMedia media) => {
    ...media.toMap(),
    'storagePath': storagePath,
    if (type == AvatarMediaType.document) ...{
      'tags': null,
      'aspectRatio': null,
    },
  };

  /// Idempotent acknowledgement after a lost response. Never replace a
  /// thumbnail, price, tags, or a different record already using this ID.
  AvatarMedia existingMedia(
    Map<String, dynamic> fields,
    AvatarMedia attempted,
  ) {
    if (fields['url'] != attempted.url &&
        fields['storagePath'] != storagePath) {
      throw StateError('Media upload ID already in use');
    }
    return AvatarMedia.fromMap({
      ...fields,
      'id': fields['id'] ?? id,
      'avatarId': avatarId,
      'type': type.name,
    }, documentId: id);
  }
}
