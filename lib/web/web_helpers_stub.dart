import 'dart:typed_data';
import 'dart:ui' as ui;
import 'package:file_picker/file_picker.dart';
import 'package:flutter/widgets.dart';
import 'package:video_thumbnail/video_thumbnail.dart' as vt;
import 'package:url_launcher/url_launcher.dart';

void openOwnerMenuPage(Uri destination) {}

Widget profileImageScrollRegion(Widget child) => child;

void replaceOwnerToolRoute(Uri page) {}

class BrowserNavigationBar extends StatelessWidget {
  const BrowserNavigationBar({
    super.key,
    required this.active,
    required this.selected,
    required this.direction,
    required this.labels,
    required this.onSelect,
  });
  final bool active;
  final int selected;
  final TextDirection direction;
  final Map<String, String> labels;
  final ValueChanged<int> onSelect;
  @override
  Widget build(BuildContext context) => const SizedBox.shrink();
}

class OwnerToolFrame extends StatelessWidget {
  const OwnerToolFrame({
    super.key,
    required this.page,
    required this.active,
    required this.interactive,
    required this.onHeaderReady,
    required this.onMenu,
    required this.onOpen,
    required this.onLocation,
    required this.onFileFaq,
  });
  final Uri page;
  final bool active, interactive;
  final VoidCallback onMenu, onHeaderReady;
  final ValueChanged<Uri> onOpen, onLocation;
  final Future<void> Function(Map<String, String>) onFileFaq;
  @override
  Widget build(BuildContext context) => const SizedBox.shrink();
}

void notifyFileFaqChanged(
  String uid,
  String avatarId,
  Map<String, String> scope,
) {}

void releaseVideoBlob(String url) {}

Future<Uint8List> cutProfileVideo(
  String url,
  int startMs,
  int endMs,
  ValueChanged<double> progress,
) => throw UnsupportedError('Browser encoder');

Widget profileClipSurface(String source, Widget player) => player;

class ProfileClipPreview {
  String? cached(String source) => null;
  void retainOnly(String? source) {}
  String remember(String source, Uint8List bytes, String mime) => source;
  Future<String> prepare(String url, [ValueChanged<int>? progress]) async =>
      url;
  void dispose() {}
}

Future<Uint8List> decodeProfileHeif(Uint8List bytes, int maxEdge) async {
  final buffer = await ui.ImmutableBuffer.fromUint8List(bytes);
  final codec = await ui.instantiateImageCodecWithSize(
    buffer,
    getTargetSize: (width, height) {
      if (width <= maxEdge && height <= maxEdge) {
        return const ui.TargetImageSize();
      }
      return width >= height
          ? ui.TargetImageSize(width: maxEdge)
          : ui.TargetImageSize(height: maxEdge);
    },
  );
  try {
    final image = (await codec.getNextFrame()).image;
    try {
      final png = await image.toByteData(format: ui.ImageByteFormat.png);
      if (png == null) throw const FormatException('HEIC / HEIF');
      return png.buffer.asUint8List(png.offsetInBytes, png.lengthInBytes);
    } finally {
      image.dispose();
    }
  } finally {
    codec.dispose();
  }
}

Future<Uint8List?> cropProfileImage(Uint8List bytes, Rect rect) async => null;

Future<void> ensurePdfJs() async {}

Future<FilePickerResult?> pickGuideFile(
  FileType type, {
  List<String>? allowedExtensions,
}) => FilePicker.platform.pickFiles(
  type: type,
  allowedExtensions: allowedExtensions,
);

String? getSessionStorage(String key) => null;
bool get hasAvatarListStart => false;
bool get hasVisibleAvatarListStart => false;
bool get hasSectionStart => false;
void finishSectionStart() {}
String? takeStartupTab() => null;
Stream<List<Map<String, dynamic>>?>? subscribeAvatarRows(
  String project,
  String uid,
  int login,
) => null;

Stream<bool> get browserConnectivity => Stream.value(true);
bool get usesHtmlAvatarList => false;

class BrowserAvatarList extends StatelessWidget {
  const BrowserAvatarList({
    super.key,
    required this.data,
    required this.onAction,
  });
  final Map<String, Object?> data;
  final void Function(String, String) onAction;
  @override
  Widget build(BuildContext context) => const SizedBox.shrink();
}

String? get avatarListStartGuide => null;
String? get avatarListStartAction => null;
bool get hasHomeStart => false;
bool finishHomeStart() => false;
void recordStartupFirebaseApp() {}
void recordStartupLocale(String locale) {}
void replaceHomeTabRoute(String path) {}
(String, bool) finishAvatarListStart({
  String? locale,
  bool keepForReturn = false,
}) => ('', false);
List<String> sessionKeys(String prefix) => const [];
void setSessionStorage(String key, String value) {}
void removeSessionStorage(String key) {}

Future<void> openNewTab(String url) async {
  final uri = Uri.tryParse(url);
  if (uri != null) {
    await launchUrl(uri, mode: LaunchMode.externalApplication);
  }
}

void replaceWithAdminPage({bool verifyEmail = false}) {}

Future<void> navigateTo(String url) async {
  await openNewTab(url);
}

Future<bool> openEditorCheckout(Future<Uri?> Function() request) async {
  final uri = await request();
  if (uri == null) return false;
  if (!await launchUrl(uri, mode: LaunchMode.inAppBrowserView)) {
    throw StateError('Checkout unavailable');
  }
  return true;
}

Future<bool> openAfterApproval(Uri uri, Future<bool> Function() approve) async {
  if (!await canLaunchUrl(uri) || !await approve()) return false;
  return launchUrl(uri, mode: LaunchMode.externalApplication);
}

Future<void> downloadUrlCompat(String url, {String? filename}) async {
  await openNewTab(url);
}

Stream<dynamic> windowMessages() => const Stream.empty();

void registerViewFactory(String viewType, dynamic Function(int) factory) {}

dynamic createIFrame(String src) => null;

Widget buildIframeView(String viewType) => const SizedBox.shrink();

Uint8List? currentVideoPoster(String url, Duration position) => null;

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
