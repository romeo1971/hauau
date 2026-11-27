import 'dart:typed_data';

import '../models/profile_media.dart';

/// MP4 and MOV muxers can round a cut outward to video frames or audio packets.
/// Check the movie header before publication, including after a corrected cut.
class ProfileVideoExport {
  static const maxDuration = Duration(seconds: 10);

  static Future<({Uint8List bytes, int durationMs})> cut({
    required int startMs,
    required int endMs,
    required Future<Uint8List> Function(int endMs) encode,
  }) async {
    final targetMs = endMs - startMs;
    if (startMs < 0 || targetMs <= 0 || targetMs > maxDuration.inMilliseconds) {
      throw const FormatException('Video');
    }
    var cutoff = endMs;
    for (var attempt = 0; attempt < 3 && cutoff > startMs; attempt++) {
      final bytes = await encode(cutoff);
      if (!ProfileMedia.acceptsGuideVideo(bytes.length)) {
        throw const FormatException('≤ 50 MB');
      }
      final actualMs = _movieDurationMs(bytes);
      if (actualMs <= targetMs) {
        // Allow packet rounding within the editor's tenth-of-a-second
        // precision, without accepting a near-empty subsecond selection.
        final toleranceMs = (targetMs ~/ 10).clamp(0, 100);
        if (targetMs - actualMs > toleranceMs) {
          throw const FormatException('Video');
        }
        return (bytes: bytes, durationMs: actualMs);
      }
      cutoff -= actualMs - targetMs + 1;
    }
    throw const FormatException('Video');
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
