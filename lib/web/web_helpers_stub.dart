import 'dart:typed_data';
import 'package:flutter/widgets.dart';
import 'package:video_thumbnail/video_thumbnail.dart' as vt;
import 'package:url_launcher/url_launcher.dart';

String? getSessionStorage(String key) => null;
void setSessionStorage(String key, String value) {}
void removeSessionStorage(String key) {}

Future<void> openNewTab(String url) async {
  final uri = Uri.tryParse(url);
  if (uri != null) {
    await launchUrl(uri, mode: LaunchMode.externalApplication);
  }
}

Future<void> navigateTo(String url) async {
  await openNewTab(url);
}

Future<void> downloadUrlCompat(String url, {String? filename}) async {
  await openNewTab(url);
}

Stream<dynamic> windowMessages() => const Stream.empty();

void registerViewFactory(String viewType, dynamic Function(int) factory) {}

dynamic createIFrame(String src) => null;

Widget buildIframeView(String viewType) => const SizedBox.shrink();

Future<Uint8List?> readVideoPoster(String url) async {
  try {
    return await vt.VideoThumbnail.thumbnailData(
      video: url,
      imageFormat: vt.ImageFormat.JPEG,
      maxWidth: 360,
      quality: 80,
    );
  } catch (_) {
    return null;
  }
}

bool get isWeb => false;
