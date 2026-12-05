import 'dart:typed_data';
import 'dart:ui' as ui;
import 'package:file_picker/file_picker.dart';
import 'package:flutter/widgets.dart';
import 'package:video_thumbnail/video_thumbnail.dart' as vt;
import 'package:url_launcher/url_launcher.dart';

void openOwnerMenuPage(Uri destination) {}

class BrowserTextSelection {
  void update(String? text) {}
}

Future<String?> releaseLocaleCatalog(String path) async => null;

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
void bindProfileReload(
  String project,
  String uid,
  int login,
  bool Function()? current,
) {}
Future<Uint8List?> readProfileThumbnail(String url) async => null;
Stream<Map<String, dynamic>?>? watchPrivateChat(
  String project,
  String uid,
  int login,
  String id,
) => null;
void refreshPrivateChat(String id) {}
void dismissPrivateStart() {}
void privateHeroFrame(String id) {}
void privateHistoryFrame(String id) {}
void rememberPrivateHero(String id, String? photo, String? video) {}
void rememberPrivateDraft(String id, String value) {}
String? privateReloadPhoto(String id) => null;
Duration privateReloadVideoPosition(String id, String url) => Duration.zero;
({String text, bool focused})? finishPrivateStart(
  String id,
  String uid,
  int login,
) => null;
Future<List<Map<String, dynamic>>?> readPrivateHistory(
  String id,
  String uid,
  int login,
) async => null;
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
bool get usesBrowserProfile => false;

class BrowserProfilePart extends StatelessWidget {
  const BrowserProfilePart({
    super.key,
    required this.part,
    required this.data,
    required this.initialHeight,
    this.onAction,
  });
  final String part;
  final Map<String, Object?> data;
  final double initialHeight;
  final VoidCallback? onAction;
  @override
  Widget build(BuildContext context) => const SizedBox.shrink();
}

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
void rememberGuestMedia(
  String id,
  String? photo,
  String? video,
  bool photos, {
  String? scope,
}) {}
Map<String, dynamic>? guestFeedResume(String id, {String? scope}) => null;
String? guestFeedInitial([String? avatar]) => null;
String? guestFeedSelected([String? avatar]) => null;
bool openGuestShare(String id, Uri url, VoidCallback returned) => false;
void reattachComposerVideo(String avatarId, String? url) {}
String guestFeedPoster(
  String url, {
  bool portraitOnly = false,
  String? scope,
}) => url;
void selectGuestFeedAvatar(String id, {String? scope}) {}
void rememberGuestClip(String id, String url, {String? scope}) {}
Stream<bool>? watchGuestFeed(String project, [String? avatar]) => null;
Future<Map<String, dynamic>> readGuestFeed(String? after, [String? avatar]) =>
    throw UnsupportedError('Browser feed');

Future<String?> publicCommunityDocument() async => null;

class BrowserAvatarTools extends StatelessWidget {
  const BrowserAvatarTools({
    super.key,
    required String avatar,
    required Map<String, String> labels,
    required bool photos,
    required bool mediaReady,
    required int count,
    required ValueChanged<String> onAction,
  });
  @override
  Widget build(BuildContext context) => const SizedBox.shrink();
}

bool get hasHomeStart => false;
String? get homeStartLogin => null;
String takeAvatarToolbarAction(String id, bool mediaReady) => '';
bool finishHomeStart() => false;
void onGuestVideoFrame(String url, void Function() callback) => callback();
bool hasGuestReloadVideo(String id, String url, {String? scope}) => false;
Widget? reloadHeroVideo(
  String id,
  String url, {
  required bool privateChat,
  String? scope,
  required bool active,
  required bool paused,
  required bool modeReady,
  required Widget fallback,
  required ValueChanged<bool> onPlayableChanged,
}) => null;
void recordStartupFirebaseApp() {}
void recordStartupLocale(String locale) {}
void replaceHomeTabRoute(String path) {}
void replaceAvatarModeRoute(String path) {}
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
