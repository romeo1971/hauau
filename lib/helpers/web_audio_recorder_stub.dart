import 'dart:typed_data';

class WebAudioRecorder {
  static bool get isSupported => false;

  static Future<bool> start() async =>
      throw UnsupportedError('WebAudioRecorder ist nur auf Web verfügbar');

  static Future<Uint8List?> stop() async =>
      throw UnsupportedError('WebAudioRecorder ist nur auf Web verfügbar');
}
