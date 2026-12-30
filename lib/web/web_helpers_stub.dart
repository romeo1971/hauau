import 'dart:typed_data';
import 'dart:ui' as ui;
import 'package:file_picker/file_picker.dart';
import 'package:flutter/widgets.dart';
import 'package:video_thumbnail/video_thumbnail.dart' as vt;
import 'package:video_trimmer/video_trimmer.dart' show Trimmer;
import 'package:url_launcher/url_launcher.dart';

void dismissLandingStart() {}
double get detailsStartScroll => 0;
String? detailsFrame(String revision) => null;
VoidCallback onDetailsLeave(VoidCallback save) => () {};
void finishDetailsStart({ValueChanged<String>? onTab}) {}
VoidCallback? bindHeroSound(
  String id,
  ValueChanged<bool> changed,
  Object? video,
  bool enabled,
) => null;
void toggleHeroSound(String id, bool enabled) {}
bool get supportsPrivateGallerySurface => false;
Future<Map<String, dynamic>?> takePrivateHomeNeighbor(
  String viewer,
  String id,
  String version,
  String source,
) async => null;

({PrivateSwipeMedium medium, String generation, String url})?
takePresentedPrivateMedium(String scope, String key, int proof) => null;

class PrivateSwipeMedium {
  PrivateSwipeMedium(
    String? cached,
    Uint8List? bytes,
    String mime,
    bool video, {
    String? poster,
    int initialMilliseconds = 0,
    bool completeFile = true,
  });
  Future<bool> get firstFrame => Future.value(false);
  bool get decoded => false;
  bool get homeWheelReady => false;
  void finishHomeWheel({required bool cancel}) {}
  int? get playbackMilliseconds => null;
  void setForeground(bool active) {}
  Future<bool> prepareListFrame(bool Function() current) async => false;
  bool retainVisible({bool requireAttached = true}) => false;
  void markHomeSelection(
    BuildContext context,
    String scope,
    String key,
    String generation,
  ) {}
  Widget surface() => const SizedBox.expand();
  void dispose() {}
}

Widget privateGallerySurface(
  String scope,
  String key,
  String? generation,
  String? url,
  bool video,
  ValueChanged<String> onStartAction,
  ValueChanged<bool> onFrame,
  PrivateSwipeMedium? preview,
  bool active,
  bool covered,
  int? proof,
  bool homeSlot,
  String? poster,
) => const SizedBox.shrink();
void bindPrivateFeedMarks(
  String Function(String account, String id, String version) read,
) {}
void dismissPrivateGalleryStart(String id, {bool homeOnly = false}) {}
String finishPrivateGalleryStart(String scope) => '';
bool hasVisiblePrivateHomeStart(String id) => false;
bool isRestoringPrivateHome(String id) => false;
String? privatePortraitRevision(String scope, String source, String cover) =>
    null;
void rememberPrivateOwner(String scope) {}
bool rememberPrivatePortrait(
  String scope,
  String source,
  String cover,
  String revision,
) => false;
void restorePrivateHomePortrait(
  String project,
  String uid,
  int? login,
  String id,
  String? revision, {
  required bool pending,
}) {}
bool get hasHomeDiskHint => false;
(String, String, String)? takeHomeDiskHint(String viewer, String id) => null;
Future<Map<String, dynamic>?>? takeHomeMedia(
  String scope,
  String key,
  String generation,
) => null;
bool get hasVideoDisk => false;
int homeVideoPrefix(Uint8List bytes, int total, int startMs) => 0;
Future<String> videoGeneration(String scope, String key) async => '';
Future<void> retainVideo(
  String scope,
  String key,
  String generation,
  String mime,
  String secret,
  int length,
) async {}
Future<Uint8List?> readVideo(
  String scope,
  String key,
  String generation,
  String mime,
  String secret,
) async => null;
Future<void> writeVideo(
  String scope,
  String key,
  String generation,
  String mime,
  String secret,
  Uint8List bytes, {
  bool partial = false,
}) async {}

Future<Map<String, dynamic>?> privateGalleryFile(
  String scope,
  String key, {
  bool existingOnly = false,
  bool previewOnly = false,
  bool preload = false,
  String? generation,
  String? mime,
  Uint8List? bytes,
}) async => null;
void clearPrivateGallery(String scope) {}
void bindPrivateGalleryVideo(String key, String? url, String generation) {}
void homeLoginForm({required bool opened, bool signedIn = false}) {}

class GuestLanding extends StatelessWidget {
  const GuestLanding({
    super.key,
    required this.active,
    required this.locale,
    required this.onAction,
  });
  final bool active;
  final String? locale;
  final ValueChanged<String> onAction;

  @override
  Widget build(BuildContext context) => const SizedBox.shrink();
}

void openOwnerMenuPage(Uri destination) {}
void closeLandingSignIn() {}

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
    required this.onMediaUpload,
  });
  final Uri page;
  final bool active, interactive;
  final VoidCallback onMenu, onHeaderReady;
  final ValueChanged<Uri> onOpen, onLocation;
  final Future<void> Function(Map<String, String>) onFileFaq;
  final Future<List<Map<String, String>>> Function(Map<String, String>)
  onMediaUpload;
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
  ValueChanged<double> progress, {
  Future<void>? abort,
}) => throw UnsupportedError('Browser encoder');

Widget profileClipSurface(String source, Widget player) => player;
Widget? profileClipFrames(Trimmer trimmer, int count) => null;

class ProfileClipPreview {
  String? cached(String source) => null;
  void retainOnly(String? source) {}
  String remember(String source, Uint8List bytes, String mime) => source;
  Future<String> prepare(String url, [ValueChanged<int>? progress]) async =>
      url;
  void cancelPending(Future<String> request) {}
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
bool preloadListPortrait(
  String project,
  String uid,
  int login,
  String id,
  String url, {
  String? ownerKey,
}) => false;

Widget? favoritePortrait(
  String project,
  String uid,
  int login,
  String id,
  String url, {
  String? ownerKey,
}) => null;
int? takeFavoritePage() => null;
Widget favoriteName(BuildContext context, String name, String id) => Text(
  name,
  maxLines: 1,
  overflow: TextOverflow.ellipsis,
  style: const TextStyle(fontWeight: FontWeight.w600),
);
VoidCallback? bindFavoriteReload(
  String project,
  String uid,
  int login,
  String Function() read, [
  VoidCallback? notify,
  bool returning = false,
]) => null;
Map<String, dynamic>? favoriteReload(String project, String uid, int login) =>
    null;
VoidCallback? holdFavoriteOwners(
  String project,
  String uid,
  int login,
  List<String> ids,
) => null;
List<Map<String, dynamic>> ownedFavoriteRows(
  String project,
  String uid,
  int login, {
  String? feedId,
}) => const [];
String? takeFavoriteOpen() => null;
void Function()? prepareUpcomingVideo(
  String id,
  String url, {
  bool inFeed = true,
}) => null;
Future<VoidCallback?> waitForUpcomingVideo(
  String id,
  String url,
  VoidCallback? release, {
  String? scope,
}) async {
  release?.call();
  return null;
}

void commitPublicFavoriteSwipe(String id, String login, String values) {}

void warmFavorite(String id) {}
Future<void> waitForFavoritePage(String id) async {}
Widget? favoritePhotoHandoff(String id, String login, String url) => null;
Widget? favoriteSwipePreview(String id, String login, bool? photos) => null;
Map<String, dynamic> favoriteFeedRows(
  String project,
  String uid,
  int login,
  String revision,
  List<String> ids,
) => {};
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
String? ownerReloadPhoto(String id, List<String> urls) => null;
void ownerPhotoFrame(
  String id,
  String? url, [
  void Function(String)? onAction,
]) {}
void leaveOwnerPhoto(String id) {}
void ownerMediaPreference(String id, bool? photos) {}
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
void finishSectionStart({bool homeReady = false}) {}
void favoritePagePainted(Map<String, bool> rows) {}
String? takeStartupTab() => null;
Stream<List<Map<String, dynamic>>?>? subscribeAvatarRows(
  String project,
  String uid,
  int login, {
  String? privateFeedId,
  List<String>? favoriteIds,
  bool ownerWindow = false,
  List<String>? ownerPageIds,
}) => null;

Stream<bool> get browserConnectivity => Stream.value(true);
VoidCallback? holdProfileStart(String part) => null;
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
String? get avatarListStartSearch => null;
String? get avatarListStartAction => null;
void pendingPublicFeedMedia(
  String id,
  bool photos, {
  required String scope,
  bool settled = false,
}) {}
void rememberGuestMedia(
  String id,
  String? photo,
  String? video,
  bool photos, {
  String? scope,
}) {}
Map<String, dynamic>? guestFeedResume(String id, {String? scope}) => null;
void markVisibleHomePage(String sessionKey, String publicId) {}
void setHomeVideoWindow(
  String viewer,
  String current,
  List<String> neighbors,
) {}
double takeGuestWheel(String id, int epoch) => 0;
bool get checksGuestWheelFrame => false;
bool get primesGuestWheelVideo => false;
bool wheelVideoLoading(String id, String? viewer) => false;
void cancelGuestWheel() {}
bool? guestWheelReady(String id, int epoch, String? url) => null;
bool get checksHomeWheelFrame => false;
bool? homeWheelReady(String id, int epoch, String url, String viewer) => null;
void cancelHomeWheel() {}

void markVisibleGuestPage(String id) {}
VoidCallback? bindHomeReloadPage(
  String? Function(String login) read,
  String Function(String id, int epoch, String login) marks,
) => null;
VoidCallback? bindPublicFavoriteMarks(
  String Function(String id, int epoch, String login) read,
) => null;
Future<void> prepareGuestPhoto(String id, String url) async {}
String? guestFeedInitial([String? avatar]) => null;
Stream<String>? watchHomeComments(
  String login,
  String id,
  int epoch,
  int limit,
) => null;
String? guestFeedSelected([String? avatar]) => null;
String? publicFavoritePortrait(String id, String url) => null;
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

bool get hasBrowserAvatarToolbar => false;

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

void allowStartupFavoriteTaps(String id) {}
bool hasStartupFavoriteSwipe(String id) => false;
bool get browserIsOffline => false;
bool get guestOpening => false;
bool get hasHomeStart => false;
String? get homeStartLogin => null;
String avatarWheelPhase(Duration timeStamp) => '';
String homeInputPhase(Duration timeStamp) => '';
bool get supportsHomeScrollEnd => false;
Widget homeScrollInput(
  ValueChanged<double> move,
  ValueChanged<bool?> release,
) => const SizedBox.shrink();

String? readyHomeClip(String id, int epoch) => null;
bool releaseStartupHomeSwipeCapture({bool wheelOnly = false}) => true;
Stream<void> get startupHomeSwipes => const Stream.empty();
({String? avatar, List<int> steps})? takeStartupHomeSwipe({
  String? favoriteId,
  bool wheelOnly = false,
}) => null;
String takeAvatarToolbarAction(String id, bool mediaReady) => '';
bool finishHomeStart() => false;
void onGuestVideoFrame(String url, void Function() callback) => callback();
bool hasGuestReloadVideo(String id, String url, {String? scope}) => false;
String? ownerListVideoSource(String id, {String? scope}) => null;
Widget? reloadHeroVideo(
  String id,
  String url, {
  required bool privateChat,
  bool privateOwner = false,
  String? scope,
  required bool active,
  required bool paused,
  required bool modeReady,
  bool prepareNeighbor = false,
  Object? playbackRow,
  required Widget fallback,
  required ValueChanged<bool> onPlayableChanged,
}) => null;
void recordStartupFirebaseApp() {}
void recordStartupLocale(String locale) {}
void replaceHomeTabRoute(String path) {}
bool replaceFavoriteSwipeRoute(String path, String origin, String? previous) =>
    false;
(String?, bool) finishAvatarListStart({
  String? locale,
  bool keepForReturn = false,
}) => (null, false);
List<String> sessionKeys(String prefix) => const [];
void setSessionStorage(String key, String value) {}
void removeSessionStorage(String key) {}

Future<void> openNewTab(String url) async {
  final uri = Uri.tryParse(url);
  if (uri != null) {
    await launchUrl(uri, mode: LaunchMode.externalApplication);
  }
}

void replaceWithAdminPage({
  required String language,
  bool verifyEmail = false,
}) {}

Future<void> navigateTo(String url) async {
  await openNewTab(url);
}

VoidCallback onPremiumReturn(VoidCallback resume) => () {};

void finishPremiumCancellation() {}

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

Future<bool> waitForPosterFrame(String url, Duration position) async => true;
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
