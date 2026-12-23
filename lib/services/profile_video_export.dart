import 'dart:typed_data';

import '../models/profile_media.dart';

/// MP4 and MOV muxers can round a cut outward to video frames or audio packets.
/// Check the movie header before publication, including after a corrected cut.
class ProfileVideoExport {
  static const maxDuration = Duration(seconds: 10);

  static bool acceptsDuration(Object? ms) =>
      ms is int && ms > 0 && ms <= maxDuration.inMilliseconds;

  // The player can round a fractional millisecond down at the 10s boundary.
  // Other video containers need the player's duration instead.
  static int? sourceDurationMs(Uint8List bytes) {
    try {
      return _movieDurationMs(bytes);
    } on FormatException {
      return null;
    }
  }

  // MOV and MP4 can contain identical H.264 packets. Check the container,
  // not the file picker extension or the codec.
  static bool isMp4(Uint8List bytes) {
    if (bytes.length < 16) return false;
    final header = ByteData.sublistView(bytes);
    var offset = 0;
    while (offset + 16 <= bytes.length) {
      final type = header.getUint32(offset + 4);
      var size = header.getUint32(offset);
      var payload = offset + 8;
      if (size == 1) {
        // A 50 MB input can only use the low word of an extended box size.
        if (header.getUint32(offset + 8) != 0) return false;
        size = header.getUint32(offset + 12);
        payload += 8;
      }
      if (offset + size < payload || offset + size > bytes.length) return false;
      if (type == 0x66747970) {
        // ftyp
        if (offset + size < payload + 8) return false;
        final brand = String.fromCharCodes(bytes, payload, payload + 4);
        return const {
              'isom',
              'mp41',
              'mp42',
              'avc1',
              'hvc1',
              'av01',
              'M4V ',
              'MSNV',
              'dash',
            }.contains(brand) ||
            RegExp(r'^iso[2-9]$').hasMatch(brand);
      }
      // Permit only leading padding (free, skip, wide).
      if (type != 0x66726565 && type != 0x736b6970 && type != 0x77696465) {
        return false;
      }
      offset += size;
    }
    return false;
  }

  static Future<({Uint8List bytes, int durationMs})> cut({
    required int startMs,
    required int endMs,
    required Future<Uint8List> Function(int endMs) encode,
  }) async {
    final targetMs = endMs - startMs;
    if (startMs < 0 || !acceptsDuration(targetMs)) {
      throw const FormatException('Video');
    }
    // Both the selection and the 10s limit are hard upper bounds. An AAC
    // packet or a frame can survive several 1ms changes to FFmpeg's cutoff.
    final toleranceMs = (targetMs ~/ 10).clamp(0, 100);
    var cutoff = endMs;
    int? tooLong;
    int? tooShort;
    int? actualMs;
    for (var attempt = 0; attempt < 3 && cutoff > startMs; attempt++) {
      final bytes = await encode(cutoff);
      if (!ProfileMedia.acceptsGuideVideo(bytes.length)) {
        throw const FormatException('≤ 50 MB');
      }
      actualMs = _movieDurationMs(bytes);
      if (actualMs <= targetMs && targetMs - actualMs <= toleranceMs) {
        return (bytes: bytes, durationMs: actualMs);
      }
      if (actualMs > targetMs) {
        tooLong = cutoff;
      } else {
        if (tooLong == null) break;
        tooShort = cutoff;
      }
      if (tooShort != null) {
        if (tooLong - tooShort <= 1) break;
        cutoff = (tooLong + tooShort) ~/ 2;
      } else {
        // Step across a frame at 24–60 fps, bounded for short selections.
        final step = toleranceMs.clamp(1, 45);
        final excess = actualMs - targetMs + 1;
        cutoff -= excess > step ? excess : step;
      }
    }
    throw FormatException('MP4 ($actualMs ms / $targetMs ms)');
  }

  static int _movieDurationMs(Uint8List bytes) {
    final data = ByteData.sublistView(bytes);
    int wide(int offset) =>
        data.getUint32(offset) * 0x100000000 + data.getUint32(offset + 4);
    ({int payload, int end}) box(int start, int end, int type) {
      for (var i = start; i + 8 <= end;) {
        var size = data.getUint32(i);
        var header = 8;
        if (size == 1 && i + 16 <= end) {
          size = wide(i + 8);
          header = 16;
        } else if (size == 0) {
          size = end - i;
        }
        if (size < header || size > end - i) break;
        if (data.getUint32(i + 4) == type)
          return (payload: i + header, end: i + size);
        i += size;
      }
      throw const FormatException('MP4');
    }

    final movie = box(0, bytes.length, 0x6d6f6f76); // moov
    final header = box(movie.payload, movie.end, 0x6d766864); // mvhd
    final pos = header.payload;
    if (pos >= header.end) throw const FormatException('MP4');
    final version = data.getUint8(pos);
    final timescale = pos + (version == 1 ? 20 : 12);
    if (version > 1 || timescale + (version == 1 ? 12 : 8) > header.end) {
      throw const FormatException('MP4');
    }
    final scale = data.getUint32(timescale);
    final ticks = version == 1
        ? wide(timescale + 4)
        : data.getUint32(timescale + 4);
    if (scale == 0 || ticks == 0) throw const FormatException('MP4');
    return (ticks * 1000 / scale).ceil();
  }
}
