import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'package:video_player/video_player.dart';
import '../services/localization_service.dart';
import '../theme/app_theme.dart' show AppColors;
import '../services/feed_hero_lookahead.dart';
import '../services/feed_count_window.dart';
import '../services/private_favorite_access.dart';
import '../models/avatar_data.dart';
import '../widgets/media/timeline_preview_source.dart';
import '../widgets/avatar_bookmark.dart';
import '../widgets/hero_sound_button.dart';
import '../widgets/vertical_media_feed.dart' show avatarPhotoShade;
import '../services/account_profile_documents.dart';
import '../services/owner_start_session.dart';
import '../web/web_helpers.dart' as web;
import '../widgets/community_surface_native.dart'
    if (dart.library.html) '../widgets/community_surface_web.dart'
    show visibleOwnerPortrait;

Future<Map<String, dynamic>> avatarAccess(
  String id,
  String action, [
  Map<String, dynamic> fields = const {},
]) async {
  final login = FirebaseAuth.instance.currentUser?.uid;
  final res = await FirebaseFunctions.instance
      .httpsCallable('avatarAccess')
      .call({'avatarId': id, 'action': action, ...fields});
  if (FirebaseAuth.instance.currentUser?.uid != login)
    throw StateError('Session changed');
  return Map<String, dynamic>.from(res.data);
}

// Keep speculative bytes in memory, separate from the currently displayed
// private gallery. The foreground read confirms both grant and file generation.
typedef _PrivatePrefix = ({
  Uint8List? bytes,
  String? url,
  String mime,
  String generation,
  bool complete,
});

class _PrivateWarmFile {
  _PrivateWarmFile(this.grant);
  final Object? grant;
  late Future<_PrivatePrefix?> prefix;
  int viewers = 0;
  bool loading = true;
  bool retained = true;
}

final _upcomingPrivate = <(String, String), _PrivateWarmFile>{};

int _savedVideoMilliseconds(String storageKey, String generation) {
  final raw = web.getSessionStorage(storageKey);
  if (raw != null) {
    try {
      if (jsonDecode(raw) case [
        final String previous,
        final int ms,
        _,
      ] when previous == generation && ms > 0)
        return ms;
    } on FormatException {
      web.removeSessionStorage(storageKey);
    }
  }
  return 0;
}

/// A frame already authorized for this login, access version and file.
class PrivateFeedPreview {
  PrivateFeedPreview(
    this.id,
    this.owner,
    this.scope,
    this.key,
    this.generation,
    this.grant,
    this.medium,
  );
  final OwnerLogin owner;
  final String id, scope, key, generation;
  final Map<String, dynamic> grant;
  final web.PrivateSwipeMedium medium;
  _PrivateWarmFile? _file;
  int? _mediaProof;
  String? _presentedUrl;
  bool _held = false;
  bool get current =>
      owner == currentOwnerLogin() &&
      (_mediaProof == null ||
          _mediaProof == PrivateFavoriteAccess.mediaProof(owner, id));
  bool get available => _held && current;
  bool retainVisible({bool requireAttached = true}) =>
      current &&
      (_held ||
          (_held = medium.retainVisible(requireAttached: requireAttached)));

  Future<void>? _retainingBytes;

  Future<void> _keepDecodedFile() async {
    final file = await _file?.prefix;
    if (!current || !medium.decoded || file == null || file.bytes == null)
      return;
    await web.privateGalleryFile(
      scope,
      key,
      generation: generation,
      mime: file.mime,
      bytes: file.bytes,
      previewOnly: !file.complete,
    );
  }

  void rememberHomeSelection(BuildContext context) {
    if (!current || !medium.decoded) return;
    medium.markHomeSelection(context, scope, key, generation);
    _retainingBytes ??= _keepDecodedFile();
  }

  static Future<PrivateFeedPreview?> decoded(
    Future<PrivateFeedPreview?> preparing, {
    bool Function()? selected,
  }) async {
    try {
      final frame = await preparing;
      if (frame == null) return null;
      if (selected == null) return await frame.medium.firstFrame ? frame : null;
      if (!selected()) return null;
      final ready = await frame.medium.firstFrame.timeout(
        _localDecode,
        onTimeout: () => false,
      );
      return ready && selected() ? frame : null;
    } catch (_) {
      // The foreground loader presents the normal error or access gate.
      return null;
    }
  }

  // A local decoder may stall without reporting a media error.
  static const _localDecode = Duration(seconds: 2);

  FavoriteGrantHandoff? _listAccess;
  FeedCountWindow? _listCounts;

  /// Keep the source list on screen while the selected original decodes.
  /// Only a live grant and the chosen file's real frame cross the navigation.
  static Future<PrivateFeedPreview?> fromList(
    OwnerLogin owner,
    String id, {
    required bool home,
    bool ownerPreview = false,
    required bool Function() selected,
  }) async {
    if (!web.supportsPrivateGallerySurface ||
        web.browserIsOffline ||
        !selected() ||
        currentOwnerLogin() != owner) {
      return null;
    }
    final doc = AccountProfileDocuments.instance.confirmed(owner.uid);
    final session = OwnerStartSession.forOwner(owner.uid);
    final photoIds = doc == null
        ? session?.heroPhotoIds
        : AccountProfileDocuments.heroModeIds(doc, photos: true);
    final preferPhoto = photoIds?.contains(id) == true;
    final videoIds = doc == null
        ? session?.heroVideoIds
        : AccountProfileDocuments.heroModeIds(doc, photos: false);
    final preferVideo = home || ownerPreview || videoIds?.contains(id) == true;
    final access = FavoriteGrantHandoff.forTap(owner, id);
    final counts = FeedCountWindow();
    final lease = FeedHeroLease();
    bool current() =>
        lease.active && selected() && currentOwnerLogin() == owner;
    PrivateFeedPreview? retained;
    try {
      if (await access.tapStatus.timeout(
                const Duration(seconds: 8),
                onTimeout: () => null,
              ) !=
              'granted' ||
          !current()) {
        return null;
      }
      counts.update([id], private: (_) => true);
      final frame = await preparePrivateFeedHero(
        id,
        owner,
        lease,
        (_) {},
        photos: preferPhoto ? true : (preferVideo ? false : null),
        home: home,
        fromFavorites: !home,
        stillSelected: current,
      );
      if (current() &&
          frame != null &&
          frame.retainVisible(requireAttached: false)) {
        if (!await frame.medium.prepareListFrame(
          () => current() && frame.current,
        )) {
          frame.finishSwipe();
          return null;
        }
        // Keep the checked original available across the route change.
        await (frame._retainingBytes ??= frame._keepDecodedFile());
        if (!current() || !frame.current) {
          frame.finishSwipe();
          return null;
        }
        retained = frame;
        frame._listAccess = access;
        frame._listCounts = counts;
      }
      return retained;
    } catch (_) {
      // The detail route can present a failed read or enforce the normal gate.
      return null;
    } finally {
      lease.release();
      if (retained == null) {
        counts.clear();
        access.release();
      }
    }
  }

  void finishSwipe() {
    _listCounts?.clear();
    _listCounts = null;
    _listAccess?.release(transfer: true);
    _listAccess = null;
    if (!_held) return;
    _held = false;
    _file = null;
    final ms = medium.playbackMilliseconds;
    if (ms != null && currentOwnerLogin() == owner) {
      web.setSessionStorage(
        'private.video.$scope.$key',
        jsonEncode([generation, ms, false]),
      );
    }
    medium.setForeground(false);
    medium.dispose();
  }
}

// avatarAccess.ts returns one MiB per offset, with a shorter final range.
// Only the first authorized read establishes the size and object generation.
Future<bool> _finishPrivateSwipeVideo(
  BytesBuilder out,
  String id,
  String key,
  Map<String, dynamic> first,
  bool Function() allowed,
) async {
  const stride = 1024 * 1024;
  final length = first['length'] as int;
  final generation = first['generation'] as String;
  Future<Uint8List> read(int offset) async {
    final part = await avatarAccess(id, 'media', {
      'key': key,
      'offset': offset,
      'generation': generation,
    });
    if (!allowed() ||
        part['generation'] != generation ||
        part['length'] != length ||
        part['mime'] != first['mime']) {
      throw StateError('Private video changed');
    }
    final bytes = base64Decode(part['bytes']);
    if (bytes.length != (length - offset).clamp(1, stride)) {
      throw StateError('Incomplete private video');
    }
    return bytes;
  }

  while (out.length < length) {
    if (!allowed()) return false;
    final offset = out.length;
    // Future.wait preserves offset order even if the second call wins.
    final chunks = await Future.wait([
      read(offset),
      if (offset + stride < length) read(offset + stride),
    ]);
    if (!allowed()) return false;
    for (final chunk in chunks) {
      out.add(chunk);
    }
  }
  return true;
}

// Only the matching foreground reader can consume the early server reply.
// It still needs its live gallery grant before decrypting or presenting bytes.
final _reloadCheck = HomeDiskCheck();

class HomeDiskCheck {
  (String, String, String)? _identity;
  Future<Map<String, dynamic>?>? _pending;
  Timer? _expiry;

  // Only reserve layout. A matching hint never authorizes a file.
  bool pendingFor(String scope, String key) =>
      _identity?.$1 == scope && _identity?.$2 == key;

  void start(
    (String, String, String) identity,
    Future<Map<String, dynamic>?> Function() check,
  ) {
    clear();
    _identity = identity;
    _expiry = Timer(const Duration(seconds: 3), clear);
    _pending = () async {
      try {
        return await check();
      } catch (_) {
        return null;
      }
    }();
  }

  Future<Map<String, dynamic>> resolve(
    String scope,
    String key,
    Object? generation,
    Future<Map<String, dynamic>> Function() fallback,
  ) async {
    final early = take(scope, key, generation);
    if (early != null) {
      final result = await early;
      if (result != null) return result;
    }
    return fallback();
  }

  Future<Map<String, dynamic>?>? take(
    String scope,
    String key,
    Object? generation,
  ) {
    if (_identity != (scope, key, generation)) return null;
    final result = _pending;
    clear();
    return result;
  }

  void clear() {
    _expiry?.cancel();
    _identity = null;
    _pending = null;
  }
}

Future<Map<String, dynamic>> _videoCheck(
  String id,
  String key,
  Object? version,
) => avatarAccess(id, 'media', {
  'key': key,
  'offset': 0,
  'videoCache': true,
  'knownGeneration': ?version,
});

// On a warm reload Firebase can restore the user before the first widget
// tree. Leave the one-shot hint intact if either auth observer is still late.
void startPrivateHomeReload() {
  final owner = currentOwnerLogin();
  if (owner == null || owner.login == null || !web.hasVideoDisk) return;
  final viewer = jsonEncode({
    'project': owner.project,
    'uid': owner.uid,
    'login': owner.login,
  });
  final storage = 'hauau.home.private.$viewer';
  final id = web.getSessionStorage(storage);
  if (id == null || id.isEmpty || id.contains('/')) return;
  final hint = web.takeHomeDiskHint(viewer, id);
  if (hint == null) return;
  prepareHomeDiskCheck(
    owner,
    id,
    hint,
    () =>
        currentOwnerLogin() == owner &&
        web.getSessionStorage(storage) == id &&
        const {'', '/', '/home'}.contains(Uri.base.fragment),
  );
}

void prepareHomeDiskCheck(
  OwnerLogin owner,
  String id,
  (String, String, String) hint,
  bool Function() current,
) {
  final (scope, key, generation) = hint;
  if (!current() || owner.login == null) return;
  _reloadCheck.start(hint, () async {
    if (await web.videoGeneration(scope, key) != generation || !current()) {
      return null;
    }
    final early = web.takeHomeMedia(scope, key, generation);
    final response = early == null ? null : await early;
    if (!current()) return null;
    final result = response ?? await _videoCheck(id, key, generation);
    if (!current() || currentOwnerLogin() != owner) return null;
    return result;
  });
}

// Only the server can release the key for the current grant and generation.
// An IndexedDB entry is a hint, never a proof of access.
class _PrivateVideoDisk {
  _PrivateVideoDisk(this.scope, this.key);
  final String scope, key;
  String? _secret;
  String? _generation;
  int? _length;

  Future<Map<String, dynamic>> first(String id, Object? known) async {
    final candidate = known == null
        ? await web.videoGeneration(scope, key)
        : '';
    final version = candidate.isEmpty ? known : candidate;
    var response = await _reloadCheck.resolve(
      scope,
      key,
      version,
      () => _videoCheck(id, key, version),
    );
    if (candidate.isNotEmpty && response['unchanged'] == true) {
      final secret = response.remove('videoCacheKey');
      if (secret is String && candidate == response['generation'].toString()) {
        final bytes = await web.readVideo(
          scope,
          key,
          candidate,
          response['mime'],
          secret,
        );
        if (bytes != null && bytes.isNotEmpty) {
          final length = response['length'] as int;
          if (bytes.length == length) return {...response, 'diskBytes': bytes};
          if (web.checksHomeWheelFrame &&
              bytes.length < length &&
              bytes.length % (1024 * 1024) == 0) {
            // Authenticated prefix from a prior swipe. Resume at the next
            // callable offset and replace it only with a longer valid copy.
            _secret = secret;
            _generation = candidate;
            _length = length;
            return {...response, 'diskBytes': bytes};
          }
        }
      }
      // Eviction, key rotation or a legacy server. Retry without the hint.
      response = await _videoCheck(id, key, null);
    }
    final secret = response.remove('videoCacheKey');
    if (secret is String &&
        (response['unchanged'] != true ||
            known is String && known == response['generation'].toString())) {
      _secret = secret;
      _generation = response['generation'].toString();
      _length = response['length'];
    }
    return response;
  }

  void store(
    String generation,
    String mime, [
    Uint8List? bytes,
    bool partial = false,
  ]) {
    final secret = _secret;
    final length = _length;
    if (secret == null || generation != _generation || length == null) return;
    if (bytes == null) {
      // The server just confirmed the retained file and supplied a key
      // that may have been unavailable during the original download.
      unawaited(web.retainVideo(scope, key, generation, mime, secret, length));
    } else if (bytes.length == length || (partial && bytes.length < length)) {
      unawaited(
        web.writeVideo(
          scope,
          key,
          generation,
          mime,
          secret,
          bytes,
          partial: partial,
        ),
      );
    }
  }
}

_PrivateWarmFile _warmGalleryFile(
  String id,
  OwnerLogin owner,
  Object? grant,
  String scope,
  String key,
  FeedHeroLease lease,
  bool Function() currentGrant, {
  bool video = false,
  bool swipeVideo = false,
  bool foreground = false,
}) {
  final slot = (scope, key);
  Future<_PrivatePrefix?> fetch(_PrivateWarmFile file) async {
    final cached = await web.privateGalleryFile(
      scope,
      key,
      existingOnly: true,
      preload: !foreground,
    );
    // A list can hand a request to Home while it is still downloading.
    // The live grant, not the originating tab, owns shared media.
    bool allowed() =>
        file.retained &&
        currentOwnerLogin() == owner &&
        (grant == null
            ? currentGrant()
            : PrivateFavoriteAccess.confirmedGrant(owner, id) == grant);
    if (!allowed()) return null;
    if (cached != null &&
        cached['mime'] is String &&
        cached['generation'] is String &&
        PrivateFavoriteAccess.takeFileCheck(
          owner,
          id,
          grant,
          key,
          cached['generation'] as String,
        )) {
      return (
        url: cached['url'] as String,
        bytes: null,
        generation: cached['generation'] as String,
        mime: cached['mime'] as String,
        complete: true,
      );
    }
    final out = BytesBuilder(copy: false);
    String? generation;
    late bool complete;
    late String mime;
    final disk = video && web.hasVideoDisk
        ? _PrivateVideoDisk(scope, key)
        : null;
    var target = 0;
    do {
      final result = out.isEmpty && disk != null
          ? await disk.first(id, cached?['generation'])
          : await avatarAccess(id, 'media', {
              'key': key,
              'offset': out.length,
              'generation': generation,
              if (out.isEmpty && cached != null)
                'knownGeneration': cached['generation'],
            });
      if (!allowed()) return null;
      generation = result['generation'].toString();
      mime = result['mime'] as String;
      if (cached != null &&
          result['unchanged'] == true &&
          generation == cached['generation']) {
        disk?.store(generation, mime);
        return (
          url: cached['url'] as String,
          bytes: null,
          generation: generation,
          mime: mime,
          complete: true,
        );
      }
      final chunk =
          result['diskBytes'] as Uint8List? ?? base64Decode(result['bytes']);
      if (chunk.isEmpty) return null;
      out.add(chunk);
      complete = out.length >= result['length'];
      if (complete) break;
      if (swipeVideo &&
          !foreground &&
          grant != null &&
          web.checksHomeWheelFrame) {
        if (out.length == chunk.length) {
          target = web.homeVideoPrefix(
            chunk,
            result['length'] as int,
            _savedVideoMilliseconds('private.video.$scope.$key', generation),
          );
        }
        if (target > 0) {
          // Keep the callable's whole final chunk. The foreground resumes
          // at its exact end after the generation check.
          if (out.length >= target) {
            final prefix = out.takeBytes();
            if (result['diskBytes'] == null) {
              disk?.store(generation, mime, prefix, true);
            }
            return (
              url: null,
              bytes: prefix,
              generation: generation,
              mime: mime,
              complete: false,
            );
          }
          continue;
        }
      }
      if (swipeVideo &&
          grant != null &&
          web.checksHomeWheelFrame &&
          out.length == 1024 * 1024 &&
          result['length'] > 2 * 1024 * 1024) {
        complete = await _finishPrivateSwipeVideo(
          out,
          id,
          key,
          result,
          allowed,
        );
        if (!complete) return null;
        break;
      }
    } while (allowed());
    if (!allowed()) return null;
    final bytes = out.takeBytes();
    disk?.store(generation, mime, bytes);
    final saved = await web.privateGalleryFile(
      scope,
      key,
      generation: generation,
      mime: mime,
      bytes: bytes,
      preload: !foreground || !lease.active,
    );
    if (!allowed()) return null;
    return (
      url: saved?['url'] as String?,
      bytes: saved == null ? bytes : null,
      generation: generation,
      mime: mime,
      complete: complete,
    );
  }

  final previous = _upcomingPrivate[slot];
  if (previous != null && previous.grant != grant) {
    _upcomingPrivate.remove(slot);
    previous.retained = false;
  }
  final file = _upcomingPrivate.putIfAbsent(slot, () {
    final entry = _PrivateWarmFile(grant);
    entry.prefix = fetch(entry).catchError((Object _) => null).then((value) {
      entry.loading = false;
      if (value == null && identical(_upcomingPrivate[slot], entry)) {
        _upcomingPrivate.remove(slot);
      }
      return value;
    });
    return entry;
  });
  file.viewers++;
  final releasePrevious = lease.onRelease;
  lease.onRelease = () {
    releasePrevious?.call();
    if (--file.viewers > 0) return;
    if (foreground && !file.loading) {
      if (identical(_upcomingPrivate[slot], file)) {
        _upcomingPrivate.remove(slot);
      }
      return;
    }
    // The destination still has to verify its grant before taking the prefix.
    Timer(const Duration(seconds: 2), () {
      if (file.viewers == 0 && identical(_upcomingPrivate[slot], file)) {
        _upcomingPrivate.remove(slot);
        file.retained = false;
      }
    });
  };
  return file;
}

// A granted favorite has no public photo URL. Use its first released image
// through the same file reader as Home, without persisting an extra portrait.
class PrivateFavoritePortrait extends StatefulWidget {
  const PrivateFavoritePortrait({
    required super.key,
    required this.owner,
    required this.id,
    required this.grant,
    required this.version,
    required this.file,
  });

  final OwnerLogin owner;
  final String id, file;
  final Object grant;
  final Object? version;

  @override
  State<PrivateFavoritePortrait> createState() =>
      _PrivateFavoritePortraitState();
}

class _PrivateFavoritePortraitState extends State<PrivateFavoritePortrait> {
  final _lease = FeedHeroLease();
  bool _current() =>
      mounted &&
      currentOwnerLogin() == widget.owner &&
      PrivateFavoriteAccess.confirmedGrant(widget.owner, widget.id) ==
          widget.grant;

  late final _image = _warmGalleryFile(
    widget.id,
    widget.owner,
    widget.grant,
    jsonEncode([
      widget.owner.project,
      widget.owner.uid,
      widget.owner.login,
      widget.id,
      widget.version,
    ]),
    widget.file,
    _lease,
    _current,
  ).prefix;

  @override
  void dispose() {
    _lease.release();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => FutureBuilder<_PrivatePrefix?>(
    future: _image,
    builder: (_, snapshot) {
      const empty = Icon(Icons.person_outline);
      final file = snapshot.data;
      if (!_current() || file == null || !file.complete) return empty;
      final bytes = file.bytes;
      if (bytes != null) {
        return Image.memory(
          bytes,
          fit: BoxFit.cover,
          errorBuilder: (_, _, _) => empty,
        );
      }
      final url = file.url;
      if (url == null) return empty;
      return Image.network(
        url,
        fit: BoxFit.cover,
        errorBuilder: (_, _, _) => empty,
      );
    },
  );
}

Future<PrivateFeedPreview?> preparePrivateFeedHero(
  String id,
  OwnerLogin owner,
  FeedHeroLease lease,
  ValueChanged<AvatarData> onProfile, {
  bool? photos,
  bool home = false,
  bool fromFavorites = false,
  bool Function()? stillSelected,
  ValueChanged<int>? onEmpty,
}) async {
  final grant = PrivateFavoriteAccess.confirmedGrant(owner, id);
  bool currentGrant() =>
      currentOwnerLogin() == owner &&
      (stillSelected?.call() ?? true) &&
      (grant == null ||
          PrivateFavoriteAccess.confirmedGrant(owner, id) == grant);
  final info = await PrivateFavoriteAccess.openGallery(
    owner,
    id,
    grant,
    () => avatarAccess(id, 'open'),
  );
  if (!lease.active || !currentGrant() || info['state'] != 'granted') {
    return null;
  }
  PrivateFavoriteAccess.rememberGallery(owner, id, grant, info);
  onProfile(AvatarData.fromFeedGrant(id, info));
  final scope = jsonEncode([
    owner.project,
    owner.uid,
    owner.login,
    id,
    info['version'],
  ]);
  final media = info['media'] as List;
  final proof = home || fromFavorites
      ? PrivateFavoriteAccess.mediaProof(owner, id)
      : null;
  if (media.isEmpty) {
    if (grant != null && proof != null) onEmpty?.call(proof);
    return null;
  }
  final saved = web.getSessionStorage('private.selection.$scope');
  final item =
      media[privateFeedMediaIndex(
        media,
        saved,
        photos: PrivateAvatarScreen.pendingMode(scope) ?? photos,
        home: home,
      )];
  final key = item['key'] as String;
  if (fromFavorites ||
      (home && (!web.checksHomeWheelFrame || stillSelected != null))) {
    // Warm the mode switch, not every slide of every neighbouring card.
    final otherMode = media.where((other) => other['type'] != item['type']);
    for (final other in otherMode.take(1)) {
      final otherKey = other['key'] as String;
      if (otherKey != key)
        _warmGalleryFile(
          id,
          owner,
          grant,
          scope,
          otherKey,
          lease,
          currentGrant,
          video: other['type'] == 'video',
        );
    }
  }
  if (proof != null && web.supportsPrivateGallerySurface) {
    var shown = web.takePresentedPrivateMedium(scope, key, proof);
    if (shown == null) {
      // The old foreground hands back its DOM element when Flutter disposes
      // its platform view at the end of this same navigation frame.
      await WidgetsBinding.instance.endOfFrame;
      if (!lease.active || !currentGrant()) return null;
      shown = web.takePresentedPrivateMedium(scope, key, proof);
    }
    if (shown != null) {
      final frame =
          PrivateFeedPreview(
              id,
              owner,
              scope,
              key,
              shown.generation,
              info,
              shown.medium,
            )
            .._mediaProof = proof
            .._presentedUrl = shown.url;
      final releaseFiles = lease.onRelease;
      lease.onRelease = () {
        releaseFiles?.call();
        frame.medium.dispose();
      };
      return frame;
    }
  }
  final file = _warmGalleryFile(
    id,
    owner,
    grant,
    scope,
    key,
    lease,
    currentGrant,
    video: item['type'] == 'video',
    swipeVideo: home && item['type'] == 'video',
  );
  final prefix = await file.prefix;
  if (prefix == null ||
      !lease.active ||
      !currentGrant() ||
      !web.supportsPrivateGallerySurface) {
    return null;
  }
  web.PrivateSwipeMedium medium(_PrivatePrefix source) =>
      web.PrivateSwipeMedium(
        source.url,
        source.bytes,
        source.mime,
        item['type'] == 'video',
        poster: item['poster'] as String?,
        completeFile: source.complete,
        initialMilliseconds: item['type'] == 'video'
            ? _savedVideoMilliseconds(
                'private.video.$scope.$key',
                source.generation,
              )
            : 0,
      );
  final frame =
      PrivateFeedPreview(
          id,
          owner,
          scope,
          key,
          prefix.generation,
          info,
          medium(prefix),
        )
        .._file = file
        .._mediaProof = proof
        .._presentedUrl = prefix.complete ? prefix.url : null;
  final releaseFile = lease.onRelease;
  lease.onRelease = () {
    frame.medium.dispose();
    releaseFile?.call();
  };
  if ((home || fromFavorites) && !frame.medium.decoded) {
    final result = await PrivateFeedPreview.decoded(
      Future.value(frame),
      selected: () => lease.active && currentGrant(),
    );
    if (result == null && lease.active) {
      // The lease can still serve the same authorized bytes on retry.
      // The failed decoder must not live alongside its replacement.
      lease.onRelease = releaseFile;
      frame.medium.dispose();
    }
    return result;
  }
  return frame;
}

class PrivateFeedSwipePreview extends StatefulWidget {
  const PrivateFeedSwipePreview({
    super.key,
    required this.id,
    required this.owner,
    this.prepared,
    this.ready,
    this.onFrame,
    this.photos,
    this.home = false,
    this.entering = false,
    this.fromFavorites = false,
  });
  final String id;
  final OwnerLogin owner;
  final Future<PrivateFeedPreview?>? prepared;
  final PrivateFeedPreview? ready;
  final VoidCallback? onFrame;
  final bool? photos;
  final bool home, entering;
  final bool fromFavorites;
  @override
  PrivateFeedSwipePreviewState createState() => PrivateFeedSwipePreviewState();
}

class PrivateFeedSwipePreviewState extends State<PrivateFeedSwipePreview> {
  FeedHeroLease? _ownLease;
  late Future<PrivateFeedPreview?> _medium;
  PrivateFeedPreview? _shown;
  PrivateFeedPreview? _playing;
  PrivateFeedPreview? _wheel;
  bool _retriedWheel = false;
  bool _waitingForFile = true;
  int? _emptyProof;
  int? _shownEmptyProof;
  Future<PrivateFeedPreview?> get preparing => _medium;
  bool get decoded => _shown?.medium.decoded == true;
  bool get waitingForFile => _waitingForFile;

  @protected
  int? get homeWheelProof => widget.home && web.checksHomeWheelFrame
      ? PrivateFavoriteAccess.mediaProof(widget.owner, widget.id)
      : null;

  bool prepareHomeWheel(int proof, Future<PrivateFeedPreview?>? prepared) {
    if (!mounted ||
        !widget.home ||
        widget.prepared != prepared ||
        (prepared == null && _ownLease?.active != true) ||
        homeWheelProof != proof) {
      return false;
    }
    if (_shownEmptyProof == proof) return true;
    final frame = _shown;
    // A completed preload can belong to a superseded grant. Refresh it
    // once per gesture without replacing a download still in progress.
    if (frame == null || frame._mediaProof != proof || !frame.current) {
      if (!waitingForFile && !_retriedWheel) {
        setState(() => _prepare(retry: true));
      }
      return false;
    }
    _wheel = frame;
    _playIncoming(frame);
    return frame.medium.homeWheelReady;
  }

  void cancelHomeWheel() {
    _retriedWheel = false;
    final frame = _wheel;
    if (frame == null) return;
    _wheel = null;
    final cancel = !widget.entering && !frame._held;
    if (cancel) _playIncoming(null);
    frame.medium.finishHomeWheel(cancel: cancel);
  }

  void rememberHomeSelection() => _shown?.rememberHomeSelection(context);

  PrivateFeedPreview? takeVisible() {
    final frame = _shown;
    return frame != null && frame.owner == widget.owner && frame.retainVisible()
        ? frame
        : null;
  }

  @protected
  Future<PrivateFeedPreview?> prepareMedium(
    FeedHeroLease lease,
    ValueChanged<int> onEmpty,
  ) => preparePrivateFeedHero(
    widget.id,
    widget.owner,
    lease,
    (_) {},
    photos: widget.photos,
    home: widget.home,
    fromFavorites: widget.fromFavorites,
    onEmpty: onEmpty,
  );

  void _prepare({bool retry = false}) {
    cancelHomeWheel();
    _retriedWheel = retry;
    _shown = null;
    _waitingForFile = true;
    _emptyProof = _shownEmptyProof = null;
    _ownLease?.release();
    _ownLease = null;
    final prepared = retry ? null : widget.prepared;
    if (prepared != null) {
      _medium = prepared;
    } else {
      final lease = _ownLease = FeedHeroLease();
      _medium = prepareMedium(lease, (proof) {
        if (lease.active && homeWheelProof == proof) _emptyProof = proof;
      });
    }
    if (widget.onFrame != null) {
      final preparing = _medium;
      PrivateFeedPreview.decoded(preparing).then((frame) {
        if (frame == null) return;
        if (mounted &&
            _medium == preparing &&
            currentOwnerLogin() == widget.owner) {
          widget.onFrame?.call();
        }
      });
    }
  }

  @override
  void initState() {
    super.initState();
    _prepare();
  }

  @override
  void didUpdateWidget(PrivateFeedSwipePreview oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.entering) cancelHomeWheel();
    if (oldWidget.prepared != widget.prepared ||
        oldWidget.photos != widget.photos ||
        oldWidget.home != widget.home ||
        oldWidget.owner != widget.owner ||
        oldWidget.id != widget.id) {
      _prepare();
    }
  }

  @override
  void dispose() {
    cancelHomeWheel();
    _playIncoming(null);
    _ownLease?.release();
    super.dispose();
  }

  void _playIncoming(PrivateFeedPreview? frame) {
    if (identical(_playing, frame)) return;
    final previous = _playing;
    // Settling transfers this same decoder to the selected card.
    if (previous != null && (!previous._held || !previous.current)) {
      previous.medium.setForeground(false);
    }
    _playing = frame;
    frame?.medium.setForeground(true);
  }

  @override
  Widget build(BuildContext context) => FutureBuilder<PrivateFeedPreview?>(
    future: _medium,
    builder: (_, snapshot) {
      // A completed Future still has a waiting frame on remount. Only use
      // the ready frame of this lease, never the previous Future's snapshot.
      final preview = snapshot.connectionState == ConnectionState.done
          ? snapshot.data
          : _ownLease == null
          ? widget.ready
          : null;
      // An expired or mismatched completed frame is not a pending transfer.
      _waitingForFile =
          snapshot.connectionState == ConnectionState.waiting &&
          preview == null;
      final proof = homeWheelProof;
      // A null result alone can mean a failed decode. Only an explicitly
      // empty gallery in this grant may expose the normal empty card.
      _shownEmptyProof = null;
      if (proof != null && preview == null) {
        final gallery = PrivateFavoriteAccess.confirmedGallery(
          widget.owner,
          widget.id,
        );
        final media = gallery?['media'];
        if (gallery == null
            ? _emptyProof == proof
            : gallery['state'] == 'granted' && media is List && media.isEmpty) {
          _shownEmptyProof = proof;
        }
      }
      _shown =
          preview != null &&
              preview.id == widget.id &&
              preview.owner == widget.owner &&
              (!widget.home ||
                  !web.checksHomeWheelFrame ||
                  (proof != null && preview._mediaProof == proof)) &&
              preview.current
          ? preview
          : null;
      final visible =
          (widget.entering || (_wheel != null && identical(_wheel, _shown))) &&
          TickerMode.valuesOf(context).enabled &&
          ModalRoute.isCurrentOf(context) != false;
      _playIncoming(visible ? _shown : null);
      final frame = _shown;
      if (_shownEmptyProof != null) {
        return const Center(child: Icon(Icons.person_outline));
      }
      if (frame == null) return const SizedBox.expand();
      final surface = frame.medium.surface();
      final media = frame.grant['media'] as List? ?? const [];
      final photo = media.any(
        (item) => item['key'] == frame.key && item['type'] == 'image',
      );
      if (!photo) return surface;
      return Stack(fit: StackFit.expand, children: [surface, avatarPhotoShade]);
    },
  );
}

// Only data released by avatarAccess enters the fullscreen feed.
class PrivateAvatarFeed {
  const PrivateAvatarFeed(
    this.avatar,
    this.photos,
    this.switchMode,
    this.hero,
    this.favorite, {
    this.accessScope,
    this.isOwner = false,
    this.ownerThumbnail,
    this.hasVideoCover = false,
  });
  // The selected photo may still be loading over the last decoded video frame.
  final bool hasVideoCover;
  final String? accessScope;
  final bool isOwner;
  final ValueNotifier<String?>? ownerThumbnail;
  final AvatarData avatar;
  final bool photos;
  final VoidCallback? switchMode;

  void applyStartupMode(
    bool requestedPhotos, {
    bool? Function(String) pendingMode = PrivateAvatarScreen.pendingMode,
  }) {
    final scope = accessScope;
    final pending = scope == null ? null : pendingMode(scope);
    if (requestedPhotos != photos &&
        (pending == null || pending == requestedPhotos)) {
      switchMode?.call();
    }
  }

  final Widget Function(ValueChanged<String> onTool) hero;
  final AvatarFavoriteButton favorite;
}

/// A Home card changes parent when it gains or loses the gallery controls.
/// Move its presented surface with it, while this view still owns the grant.
class PrivateHomeMedia {
  final _keys = <(int, String, String), GlobalKey<_PrivateMediumState>>{};

  GlobalKey<_PrivateMediumState>? _keyFor(
    String id,
    String scope,
    String file,
  ) {
    final owner = currentOwnerLogin();
    if (owner == null) return null;
    final proof = PrivateFavoriteAccess.mediaProof(owner, id);
    if (proof == null) return null;
    return _keys.putIfAbsent((
      proof,
      scope,
      file,
    ), () => GlobalKey<_PrivateMediumState>());
  }

  void prune() => _keys.removeWhere((_, key) => key.currentState == null);

  _PrivateMedium? _presented(OwnerLogin owner, String id, bool? photos) {
    if (_keys.isEmpty) return null;
    final proof = PrivateFavoriteAccess.mediaProof(owner, id);
    if (proof == null) return null;
    final gallery = PrivateFavoriteAccess.confirmedGallery(owner, id);
    if (gallery == null || gallery['state'] != 'granted') return null;
    final media = gallery['media'] as List;
    if (media.isEmpty) return null;
    final scope = jsonEncode([
      owner.project,
      owner.uid,
      owner.login,
      id,
      gallery['version'],
    ]);
    final item =
        media[privateFeedMediaIndex(
          media,
          web.getSessionStorage('private.selection.$scope'),
          photos: PrivateAvatarScreen.pendingMode(scope) ?? photos,
          home: true,
        )];
    final state = _keys[(proof, scope, item['key'])]?.currentState;
    if (state == null ||
        !state._presented ||
        state.error != null ||
        state.widget.item['type'] != item['type'] ||
        (state.browserGeneration != null && state._fileProof != proof)) {
      return null;
    }
    return state.widget;
  }

  bool hasFrame(OwnerLogin owner, String id, bool? photos) =>
      _presented(owner, id, photos) != null;

  Widget? neighbor(OwnerLogin owner, String id, bool? photos) {
    final shown = _presented(owner, id, photos);
    if (shown == null) return null;
    return Stack(
      fit: StackFit.expand,
      children: [
        _PrivateMedium(
          key: shown.key,
          id: id,
          scope: shown.scope,
          item: shown.item,
          reserveHomeSlot: shown.reserveHomeSlot,
          inMemberFeed: true,
          active: false,
          covered: false,
          onPresented: (_) {},
          onStartAction: (_) {},
        ),
        if (shown.item['type'] == 'image') avatarPhotoShade,
      ],
    );
  }
}

class PrivateAvatarScreen extends StatefulWidget {
  const PrivateAvatarScreen({
    super.key,
    required this.id,
    required this.feedBuilder,
    this.ownerPhotos,
    this.ownerPortrait,
    this.gateWrapper,
    this.swipeFrame,
    this.previewOnly = false,
    this.inHomeNavigation = false,
    this.fromFavorites = false,
    this.homePhotos,
    this.homeMedia,
    this.onMemberMode,
    this.onHomeContentReady,
  });
  final String id;
  final Widget Function(PrivateAvatarFeed) feedBuilder;
  final bool? ownerPhotos;
  final String? ownerPortrait;
  final Widget Function(Widget)? gateWrapper;
  final PrivateFeedPreview? swipeFrame;
  final bool previewOnly;
  final bool inHomeNavigation, fromFavorites;
  bool get inMemberFeed => inHomeNavigation || fromFavorites;
  final bool? homePhotos;
  final PrivateHomeMedia? homeMedia;
  final VoidCallback? onHomeContentReady;
  final void Function(AvatarData avatar, bool photos, String scope)?
  onMemberMode;

  // Persist the user's intent through a reload while the account write is
  // unconfirmed. This marker grants no access to the gallery or its files.
  static bool? pendingMode(String scope) =>
      switch (web.getSessionStorage('private.mode.$scope')) {
        'photo' => true,
        'video' => false,
        _ => null,
      };

  // A retained file only identifies which access check to start first.
  static bool hasWarmVisit(String id) {
    final viewer = currentOwnerLogin();
    final raw = web.getSessionStorage('hauau.privateGallery.connection.v1');
    if (viewer == null || raw == null) return false;
    try {
      final marker = jsonDecode(raw);
      if (marker is! Map || marker['scope'] is! String) return false;
      return switch (jsonDecode(marker['scope'])) {
        [final project, final uid, final login, final avatar, _] =>
          project == viewer.project &&
              uid == viewer.uid &&
              login == viewer.login &&
              avatar == id,
        _ => false,
      };
    } on FormatException {
      return false;
    }
  }

  @override
  State<PrivateAvatarScreen> createState() => _PrivateAvatarScreenState();
}

class _PrivateAvatarScreenState extends State<PrivateAvatarScreen> {
  PrivateFeedPreview? get incoming {
    final frame = widget.swipeFrame;
    return frame != null && frame.available && frame.id == widget.id
        ? frame
        : null;
  }

  final password = TextEditingController();
  final favorites = AvatarFavorites();
  late final StreamSubscription<User?> account;
  final subscriptions = <StreamSubscription>[];
  Map<String, dynamic>? result;
  bool busy = false;
  int generation = 0, index = 0;
  String? galleryScope, selectedKey, lastPhoto;
  String? _sourceStamp;
  (String, String, String, String)? _portraitCheckpoint;
  String? _presentedFile;
  Timer? photoTimer;
  FeedHeroLease? _galleryPreload;
  void forgetGallery() {
    _galleryPreload?.release();
    _galleryPreload = null;
    final old = galleryScope;
    if (old == null) return;
    photoTimer?.cancel();
    lastPhoto = _presentedFile = null;
    galleryScope = null;
    selectedKey = null;
    web.clearPrivateGallery(old);
    web.removeSessionStorage('private.selection.$old');
    web.removeSessionStorage('private.mode.$old');
    for (final key in web.sessionKeys('private.video.$old.')) {
      web.removeSessionStorage(key);
    }
  }

  @override
  void initState() {
    super.initState();
    final auth = FirebaseAuth.instance;
    final user = auth.currentUser;
    final owner = widget.inMemberFeed ? currentOwnerLogin() : null;
    // The Home reader can already hold the live proof and its gallery before
    // this page is mounted. Bind it before the first frame in that case.
    var started =
        owner != null &&
        !web.browserIsOffline &&
        PrivateFavoriteAccess.confirmedGrant(owner, widget.id) != null &&
        PrivateFavoriteAccess.confirmedGallery(owner, widget.id) != null;
    if (started) bind(user);
    account = auth.authStateChanges().listen((next) {
      if (started) {
        started = false;
        if (ownerLoginFor(next) == owner && currentOwnerLogin() == owner) {
          return;
        }
      }
      bind(next);
    });
  }

  void bind(User? user, {bool allowWarmStart = true}) {
    ++generation;
    _sourceStamp = null;
    _portraitCheckpoint = null;
    forgetGallery();
    for (final sub in subscriptions) {
      sub.cancel();
    }
    subscriptions.clear();
    password.clear();
    favorites.bind(user);
    index = 0;
    busy = false;
    if (user == null || user.isAnonymous) {
      web.dismissPrivateGalleryStart(widget.id);
      setState(() => result = null);
      bool current() =>
          mounted && FirebaseAuth.instance.currentUser?.uid == user?.uid;
      void invalidate() {
        ++generation;
        forgetGallery();
        setState(() => result = null);
      }

      subscriptions.add(
        FirebaseFirestore.instance
            .doc('avatars/${widget.id}/accessState/current')
            .snapshots(includeMetadataChanges: true)
            .listen(
              (doc) {
                if (!current()) return;
                if (doc.metadata.isFromCache) {
                  invalidate();
                } else {
                  unawaited(load());
                }
              },
              onError: (Object _) {
                if (!current()) return;
                invalidate();
                setState(() => result = {'state': 'error'});
              },
            ),
      );
      return;
    }
    setState(() => result = null);
    final root = FirebaseFirestore.instance
        .collection('avatars')
        .doc(widget.id);
    final profileOwner = currentOwnerLogin();
    subscriptions.add(
      AccountProfileDocuments.instance
          .watch(user.uid)
          .listen(
            (doc) {
              if (mounted && currentOwnerLogin() == profileOwner) {
                favorites.acceptProfile(doc);
              }
            },
            onError: (_) {
              if (mounted && currentOwnerLogin() == profileOwner) {
                favorites.bind(user);
              }
            },
          ),
    );
    final frame = allowWarmStart && widget.inMemberFeed ? incoming : null;
    final owner = allowWarmStart && widget.inMemberFeed
        ? currentOwnerLogin()
        : null;
    if (owner != null && !web.browserIsOffline) {
      final proof = PrivateFavoriteAccess.confirmedGrant(owner, widget.id);
      final gallery = PrivateFavoriteAccess.confirmedGallery(owner, widget.id);
      if (proof != null &&
          gallery != null &&
          (frame == null || identical(gallery, frame.grant))) {
        // Home already holds both server-confirmed snapshots. Keep the same
        // live grant through this swipe until either source or the login changes.
        subscriptions.add(
          PrivateFavoriteAccess.watch(owner, widget.id)
              .where(
                (state) =>
                    state != 'granted' ||
                    currentOwnerLogin() != owner ||
                    PrivateFavoriteAccess.confirmedGrant(owner, widget.id) !=
                        proof,
              )
              .take(1)
              .listen((_) {
                if (!mounted) return;
                frame?.finishSwipe();
                web.dismissPrivateGalleryStart(widget.id);
                bind(FirebaseAuth.instance.currentUser, allowWarmStart: false);
              }),
        );
        unawaited(load(initialGallery: gallery));
        return;
      }
    }
    final confirmed = <String, Map<String, dynamic>?>{};
    final warm =
        allowWarmStart &&
        (incoming != null || PrivateAvatarScreen.hasWarmVisit(widget.id));
    if (warm) unawaited(load(shareHomeRead: owner != null));
    for (final path in ['accessState/current', 'avatarMembers/${user.uid}']) {
      subscriptions.add(
        FirebaseFirestore.instance
            .doc('${root.path}/$path')
            .snapshots(includeMetadataChanges: true)
            .listen(
              (doc) {
                if (!mounted ||
                    FirebaseAuth.instance.currentUser?.uid != user.uid)
                  return;
                if (path == 'accessState/current') {
                  _sourceStamp =
                      doc.metadata.isFromCache || doc.metadata.hasPendingWrites
                      ? null
                      : PrivateFavoriteAccess.sourceStamp(
                          doc.data()?['sourceRevision'],
                        );
                }
                if (doc.metadata.isFromCache) {
                  if (warm && !confirmed.containsKey(path)) return;
                  confirmed.remove(path);
                  incoming?.finishSwipe();
                  web.dismissPrivateGalleryStart(widget.id);
                  ++generation;
                  setState(() => result = null);
                  return;
                }
                final prior = confirmed[path],
                    had = confirmed.containsKey(path);
                confirmed[path] = doc.data();
                if (had &&
                    path.startsWith('avatarMembers/') &&
                    prior?['version'] == doc.data()?['version'] &&
                    prior?['joined'] == doc.data()?['joined'] &&
                    (prior?['blocked'] ?? false) ==
                        (doc.data()?['blocked'] ?? false))
                  return;
                if (confirmed['avatarMembers/${user.uid}']?['blocked'] ==
                    true) {
                  ++generation;
                  incoming?.finishSwipe();
                  web.dismissPrivateGalleryStart(widget.id);
                  forgetGallery();
                  setState(() => result = {'state': 'blocked'});
                  return;
                }
                if (confirmed.length != 2) return;
                final member = confirmed['avatarMembers/${user.uid}'];
                bool stillGranted(Map<String, dynamic> grant) =>
                    grant['state'] == 'granted' &&
                    grant['version'] ==
                        (confirmed['accessState/current']?['revision'] ??
                            'initial') &&
                    (grant['isOwner'] == true ||
                        grant['passwordless'] == true ||
                        (member?['joined'] == true &&
                            member?['version'] == grant['version']));
                final frame = incoming;
                if (frame != null && !stillGranted(frame.grant))
                  frame.finishSwipe();
                final sameGrant =
                    warm && !had && result != null && stillGranted(result!);
                unawaited(
                  load(
                    keepGranted: sameGrant,
                    shareHomeRead: owner != null && !had,
                  ),
                );
              },
              onError: (_) {
                if (mounted &&
                    FirebaseAuth.instance.currentUser?.uid == user.uid) {
                  ++generation;
                  incoming?.finishSwipe();
                  web.dismissPrivateGalleryStart(widget.id);
                  setState(() => result = {'state': 'error'});
                }
              },
            ),
      );
    }
  }

  Future<void> load({
    bool unlock = false,
    bool keepGranted = false,
    bool shareHomeRead = false,
    Map<String, dynamic>? initialGallery,
  }) async {
    if (unlock && busy) return;
    final current = ++generation;
    final homeOwner = widget.inMemberFeed ? currentOwnerLogin() : null;
    final homeGrant = homeOwner == null
        ? null
        : PrivateFavoriteAccess.confirmedGrant(homeOwner, widget.id);
    if (unlock) {
      setState(() => busy = true);
    } else if (!keepGranted) {
      setState(() => result = null);
    }
    try {
      final r =
          initialGallery ??
          (shareHomeRead && homeOwner != null && homeGrant != null && !unlock
              ? await PrivateFavoriteAccess.openGallery(
                  homeOwner,
                  widget.id,
                  homeGrant,
                  () => avatarAccess(widget.id, 'open'),
                )
              : await avatarAccess(
                  widget.id,
                  unlock ? 'unlock' : 'open',
                  unlock ? {'password': password.text} : {},
                ));
      if (!mounted || current != generation) return;
      if (r['state'] == 'granted') {
        if (homeOwner != null) {
          PrivateFavoriteAccess.rememberGallery(
            homeOwner,
            widget.id,
            homeGrant,
            r,
          );
        }
        password.clear();
        final signedIn =
            FirebaseAuth.instance.currentUser?.isAnonymous == false;
        final login = signedIn ? currentOwnerLogin() : null;
        final guest = r['guest'] == true;
        if (guest == signedIn) return;
        final scope = jsonEncode([
          FirebaseAuth.instance.app.options.projectId,
          login?.uid,
          login?.login,
          widget.id,
          r['version'],
        ]);
        if (galleryScope != scope) forgetGallery();
        galleryScope = scope;
        restoreSelection(r, scope);
        if (homeOwner != null && _galleryPreload == null) {
          final lease = _galleryPreload = FeedHeroLease();
          bool valid() =>
              mounted &&
              galleryScope == scope &&
              currentOwnerLogin() == homeOwner &&
              PrivateFavoriteAccess.confirmedGrant(homeOwner, widget.id) ==
                  homeGrant;
          for (final item in r['media'] as List) {
            final key = item['key'] as String;
            if (key != selectedKey)
              _warmGalleryFile(
                widget.id,
                homeOwner,
                homeGrant,
                scope,
                key,
                lease,
                valid,
                video: item['type'] == 'video',
              );
          }
        }
        final pending = PrivateAvatarScreen.pendingMode(scope);
        if (!guest &&
            pending != null &&
            r['media'] is List &&
            (r['media'] as List).any(
              (m) =>
                  m['key'] == selectedKey &&
                  m['type'] == (pending ? 'image' : 'video'),
            )) {
          WidgetsBinding.instance.addPostFrameCallback((_) {
            if (mounted &&
                galleryScope == scope &&
                current == generation &&
                PrivateAvatarScreen.pendingMode(scope) == pending) {
              widget.onMemberMode?.call(
                AvatarData.fromFeedGrant(widget.id, r),
                pending,
                scope,
              );
            }
          });
        }
        final frame = incoming;
        if (frame != null &&
            (frame.scope != scope || frame.key != selectedKey)) {
          frame.finishSwipe();
        }
      } else {
        incoming?.finishSwipe();
        web.dismissPrivateGalleryStart(widget.id);
        forgetGallery();
      }
      setState(() => result = r);
    } catch (_) {
      if (mounted && current == generation) {
        incoming?.finishSwipe();
        web.dismissPrivateGalleryStart(widget.id);
        setState(() => result = {'state': 'error'});
      }
    } finally {
      if (mounted && unlock) setState(() => busy = false);
    }
  }

  void restoreSelection(Map<String, dynamic> grant, String scope) {
    final media = grant['media'] as List;
    final key =
        selectedKey ?? web.getSessionStorage('private.selection.$scope');
    final photos = grant['isOwner'] == true
        ? widget.ownerPhotos ?? widget.homePhotos
        : widget.homePhotos;
    index = privateFeedMediaIndex(
      media,
      key,
      photos: PrivateAvatarScreen.pendingMode(scope) ?? photos,
      home: widget.inHomeNavigation,
    );
    selectedKey = media.isEmpty ? null : media[index]['key'] as String;
  }

  @override
  void didUpdateWidget(PrivateAvatarScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if ((widget.homePhotos != oldWidget.homePhotos ||
            (widget.ownerPhotos != oldWidget.ownerPhotos &&
                result?['isOwner'] == true)) &&
        result?['state'] == 'granted' &&
        galleryScope != null) {
      photoTimer?.cancel();
      restoreSelection(result!, galleryScope!);
    }
  }

  @override
  void dispose() {
    _ownerCover?.portrait.dispose();
    _galleryPreload?.release();
    ++generation;
    photoTimer?.cancel();
    account.cancel();
    for (final s in subscriptions) {
      s.cancel();
    }
    password.dispose();
    favorites.dispose();
    super.dispose();
  }

  // A direct owner visit has no Home or Favorites row. Bind only the
  // portrait button to the granted cover, independently of carousel position.
  ({
    String scope,
    String file,
    String? revision,
    ValueNotifier<String?> portrait,
  })?
  _ownerCover;

  void _discardOwnerPortrait() {
    _ownerCover?.portrait.dispose();
    _ownerCover = null;
  }

  ValueNotifier<String?>? _directOwnerThumbnail(
    Map<String, dynamic> profile,
    String scope,
  ) {
    if (!web.supportsPrivateGallerySurface ||
        widget.inMemberFeed ||
        widget.ownerPortrait != null ||
        profile['state'] != 'granted' ||
        profile['isOwner'] != true) {
      return null;
    }
    final owner = currentOwnerLogin();
    if (owner == null ||
        owner.login == null ||
        scope !=
            jsonEncode([
              owner.project,
              owner.uid,
              owner.login,
              widget.id,
              profile['version'],
            ])) {
      return null;
    }
    final first = (profile['media'] as List?)?.firstOrNull;
    if (first is! Map || first['type'] != 'image' || first['key'] is! String) {
      return null;
    }
    final file = first['key'] as String;
    final revision = profile['ownerPortraitRevision'];
    if (profile.containsKey('ownerPortraitRevision') && revision is! String) {
      return null;
    }
    // A second confirmation creates a new Map for the same visible cover.
    // Keep its pixels only for the same login, avatar, grant version and file.
    final previous = _ownerCover;
    if (previous != null &&
        previous.scope == scope &&
        previous.file == file &&
        previous.revision == revision) {
      return previous.portrait;
    }
    _discardOwnerPortrait();
    final portrait = ValueNotifier<String?>(
      previous == null && revision == null
          ? visibleOwnerPortrait(widget.id, scope)
          : null,
    );
    _ownerCover = (
      scope: scope,
      file: file,
      revision: revision as String?,
      portrait: portrait,
    );
    return portrait;
  }

  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();
    final frame = incoming;
    // Only the already displayed neighbour can cover a foreground check.
    // A direct visit or a reload always follows the normal access gate.
    final showingPreview = result == null && frame != null;
    final profile = result ?? frame?.grant;
    final state = profile?['state'];
    final media = (profile?['media'] as List?) ?? [];
    final selected = showingPreview
        ? media.indexWhere((item) => item['key'] == frame.key)
        : index < media.length
        ? index
        : 0;
    if (state == 'granted') {
      final foreground =
          TickerMode.valuesOf(context).enabled &&
          ModalRoute.isCurrentOf(context) != false;
      final scope = showingPreview ? frame.scope : galleryScope!;
      if (foreground && profile?['isOwner'] == true) {
        web.rememberPrivateOwner(scope);
      }
      if (web.supportsPrivateGallerySurface &&
          foreground &&
          profile?['isOwner'] == true &&
          widget.ownerPortrait?.isNotEmpty == true &&
          media.isNotEmpty &&
          media.first['type'] == 'image') {
        final owner = currentOwnerLogin();
        final stamp =
            _sourceStamp ??
            (owner == null
                ? null
                : PrivateFavoriteAccess.ownerSourceStamp(owner, widget.id));
        final cover = media.first['key'];
        if (stamp != null && stamp.isNotEmpty && cover is String) {
          final proof = (scope, stamp, cover, widget.ownerPortrait!);
          if (_portraitCheckpoint != proof &&
              web.rememberPrivatePortrait(
                scope,
                stamp,
                cover,
                OwnerAvatarRow.photoRevision(widget.id, widget.ownerPortrait)!,
              )) {
            _portraitCheckpoint = proof;
          }
        }
      }
      final images = media.where((item) => item['type'] == 'image').toList();
      final video = media.indexWhere((item) => item['type'] == 'video');
      final photos = media.isEmpty || media[selected]['type'] != 'video';
      if (showingPreview && !photos) {
        frame.medium.setForeground(foreground);
      }
      final key = showingPreview ? frame.key : selectedKey;
      if (foreground &&
          (widget.inHomeNavigation || widget.fromFavorites) &&
          frame != null &&
          frame.key == key) {
        frame.rememberHomeSelection(context);
      }
      bool current() =>
          mounted &&
          galleryScope == scope &&
          selectedKey == key &&
          result?['state'] == 'granted';
      void select(int next) {
        if (!current() || next < 0 || next >= media.length) return;
        final held = incoming;
        if (held != null && held.key == key && held.medium.decoded) {
          _presentedFile = key;
        }
        photoTimer?.cancel();
        if (photos) lastPhoto = key;
        selectedKey = media[next]['key'] as String;
        web.setSessionStorage('private.selection.$scope', selectedKey!);
        setState(() => index = next);
      }

      void photoReady() {
        if (!current() || !photos) return;
        if (images.length < 2) return;
        photoTimer?.cancel();
        photoTimer = Timer(const Duration(seconds: 2), () {
          if (!current() ||
              !TickerMode.valuesOf(context).enabled ||
              ModalRoute.isCurrentOf(context) == false) {
            return;
          }
          final next =
              (images.indexWhere((item) => item['key'] == key) + 1) %
              images.length;
          select(media.indexOf(images[next]));
        });
      }

      if (foreground &&
          (media.isEmpty || (!showingPreview && _presentedFile == key))) {
        widget.onHomeContentReady?.call();
      }
      final cover = _presentedFile == null || _presentedFile == key
          ? null
          : media.where((item) => item['key'] == _presentedFile).firstOrNull;
      final otherMode = images.isEmpty || video < 0
          ? null
          : photos
          ? media[video]
          : images.where((item) => item['key'] == lastPhoto).firstOrNull ??
                images.first;
      final ownerThumbnail = _directOwnerThumbnail(profile!, scope);
      if (ownerThumbnail == null) _discardOwnerPortrait();
      final prepareSwitchPhoto =
          widget.homeMedia != null && foreground && !photos;
      Widget medium(Map item, ValueChanged<String> onTool) {
        final fileKey = item['key'] as String;
        final active = fileKey == key;
        final surface = _PrivateMedium(
          key: widget.homeMedia?._keyFor(widget.id, scope, fileKey),
          reserveHomeSlot:
              widget.inHomeNavigation &&
              active &&
              foreground &&
              frame == null &&
              cover == null &&
              profile['guest'] != true &&
              item['type'] == 'video' &&
              web.supportsPrivateGallerySurface &&
              _reloadCheck.pendingFor(scope, fileKey),
          coverPortrait: _ownerCover?.file == fileKey ? ownerThumbnail : null,
          id: widget.id,
          inMemberFeed: widget.inMemberFeed,
          standbyPhoto: prepareSwitchPhoto && item == otherMode,
          scope: scope,
          guestVersion: profile['guest'] == true
              ? profile['version'] as String
              : null,
          item: Map.from(item),
          frame: fileKey == frame?.key ? frame : null,
          active: active && foreground,
          covered: active && cover != null,
          onPresented: (success) {
            if (!current() || !active) return;
            if (foreground) widget.onHomeContentReady?.call();
            final action = success ? web.finishPrivateGalleryStart(scope) : '';
            if (!success) web.dismissPrivateGalleryStart(widget.id);
            final shown = success ? fileKey : null;
            if (_presentedFile != shown) setState(() => _presentedFile = shown);
            if (success && photos) photoReady();
            if (action.isNotEmpty) onTool(action);
          },
          onStartAction: (action) {
            if (current() && active) onTool(action);
          },
        );
        return Offstage(
          key: ValueKey((scope, fileKey)),
          offstage: !active && fileKey != _presentedFile,
          child: Stack(
            fit: StackFit.expand,
            children: [
              surface,
              if (active &&
                  item['type'] == 'image' &&
                  cover?['type'] != 'video')
                avatarPhotoShade,
            ],
          ),
        );
      }

      return widget.feedBuilder(
        PrivateAvatarFeed(
          AvatarData.fromFeedGrant(widget.id, profile),
          photos,
          otherMode == null
              ? null
              : () {
                  if (!current()) return;
                  select(media.indexOf(otherMode));
                  if (profile['guest'] != true && widget.onMemberMode != null) {
                    web.setSessionStorage(
                      'private.mode.$scope',
                      photos ? 'video' : 'photo',
                    );
                    widget.onMemberMode!(
                      AvatarData.fromFeedGrant(widget.id, profile),
                      !photos,
                      scope,
                    );
                  }
                },
          (onTool) => showingPreview
              ? Stack(
                  fit: StackFit.expand,
                  children: [
                    frame.medium.surface(),
                    if (photos) avatarPhotoShade,
                  ],
                )
              : media.isEmpty
              ? const Center(child: Icon(Icons.person_outline))
              : Stack(
                  fit: StackFit.expand,
                  children: [
                    if (widget.inHomeNavigation &&
                        web.checksHomeWheelFrame &&
                        profile['guest'] != true &&
                        _presentedFile == null &&
                        !photos)
                      const DecoratedBox(
                        decoration: BoxDecoration(
                          gradient: AppColors.brandAccentGradient,
                        ),
                      ),
                    // Keep the switch target in this gallery's live grant.
                    // A carousel transition can also need its outgoing photo.
                    if ((_presentedFile != null || prepareSwitchPhoto) &&
                        otherMode != null &&
                        otherMode != cover)
                      medium(otherMode, onTool),
                    if (cover != null) medium(cover, onTool),
                    medium(media[selected], onTool),
                  ],
                ),
          AvatarFavoriteButton(
            id: widget.id,
            favorites: favorites,
            signedIn: profile['guest'] != true,
            onPressed: () => favorites.toggleForViewer(context, widget.id),
          ),
          accessScope: scope,
          isOwner: profile['isOwner'] == true,
          ownerThumbnail: ownerThumbnail,
          hasVideoCover: cover?['type'] == 'video',
        ),
      );
    }
    _discardOwnerPortrait();
    if (widget.previewOnly) return const SizedBox.expand();
    if (state != null) widget.onHomeContentReady?.call();
    final gate = SafeArea(
      child: ListView(
        padding: const EdgeInsets.all(20),
        children: [
          if (state == null) const LinearProgressIndicator(),
          if (state == 'guest') ...[
            Text(loc.t('access.membersOnly')),
            TextButton(
              onPressed: () => Navigator.pushNamed(context, '/sign-in'),
              child: Text(loc.t('auth.login')),
            ),
          ],
          if (state == 'blocked') Text(loc.t('access.blocked')),
          if (state == 'missing') Text(loc.t('access.missing')),
          if (state == 'error' || state == 'public')
            IconButton(
              tooltip: loc.t('creatorLanding.retry'),
              onPressed: load,
              icon: const Icon(Icons.refresh),
            ),
          if (state == 'password' || state == 'wrong' || state == 'join') ...[
            if (state != 'join')
              TextField(
                controller: password,
                obscureText: true,
                onSubmitted: busy ? null : (_) => load(unlock: true),
                decoration: InputDecoration(
                  labelText: loc.t('auth.password'),
                  errorText: state == 'wrong'
                      ? loc.t('auth.errorWrongPassword')
                      : null,
                ),
              ),
            FilledButton(
              onPressed: busy ? null : () => load(unlock: true),
              child: Text(loc.t('access.openAvatar')),
            ),
          ],
        ],
      ),
    );
    final waitingForPrivateHome =
        state == null &&
        widget.inHomeNavigation &&
        web.checksHomeWheelFrame &&
        FirebaseAuth.instance.currentUser?.isAnonymous == false;
    final body = waitingForPrivateHome
        ? DecoratedBox(
            decoration: const BoxDecoration(
              gradient: AppColors.brandAccentGradient,
            ),
            child: gate,
          )
        : gate;
    return Scaffold(
      appBar: widget.inHomeNavigation ? null : AppBar(),
      body: widget.gateWrapper?.call(body) ?? body,
    );
  }
}

class _PrivateMedium extends StatefulWidget {
  const _PrivateMedium({
    super.key,
    required this.reserveHomeSlot,
    this.standbyPhoto = false,
    this.coverPortrait,
    required this.id,
    required this.inMemberFeed,
    required this.item,
    required this.scope,
    this.guestVersion,
    required this.onStartAction,
    required this.onPresented,
    required this.active,
    required this.covered,
    this.frame,
  });
  final String id, scope;
  final bool reserveHomeSlot;
  final bool standbyPhoto;
  final ValueNotifier<String?>? coverPortrait;
  final bool inMemberFeed;
  final String? guestVersion;
  final Map<String, dynamic> item;
  final ValueChanged<String> onStartAction;
  final ValueChanged<bool> onPresented;
  final bool active, covered;
  final PrivateFeedPreview? frame;
  @override
  State<_PrivateMedium> createState() => _PrivateMediumState();
}

class _PrivateMediumState extends State<_PrivateMedium> {
  // Keep the slot identity for this (scope, file key) even after load()
  // consumes its one-shot reload hint.
  late final bool _homeSlot;
  bool _presented = false;
  void presented(bool success) {
    if (success && _presented) return;
    _presented = success;
    if (widget.active) widget.onPresented(success);
  }

  @override
  void didUpdateWidget(_PrivateMedium oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.active == widget.active) return;
    if (widget.active && error != null && source == null) {
      error = null;
      unawaited(load());
    }
    final video = player;
    if (video != null && fileGeneration != null && video.value.isInitialized) {
      unawaited(widget.active ? video.play() : video.pause());
    }
    if (widget.active && _presented) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && widget.active) widget.onPresented(true);
      });
    }
  }

  TimelinePreviewSource? source;
  VideoPlayerController? player;
  Object? error;
  String? fileGeneration;
  String? browserGeneration;
  int? _fileProof;
  FeedHeroLease? _videoRead;
  web.PrivateSwipeMedium? get preview =>
      widget.frame?._held == true ? widget.frame!.medium : null;

  void finishPreview() => widget.frame?.finishSwipe();

  String get videoKey => 'private.video.${widget.scope}.${widget.item['key']}';
  int? lastSecond;
  bool? lastPlaying;
  void rememberVideo() {
    final value = player?.value;
    if (value == null || !value.isInitialized || fileGeneration == null) return;
    if (lastSecond == value.position.inMilliseconds ~/ 250 &&
        lastPlaying == value.isPlaying)
      return;
    lastSecond = value.position.inMilliseconds ~/ 250;
    lastPlaying = value.isPlaying;
    web.setSessionStorage(
      videoKey,
      jsonEncode([
        fileGeneration,
        value.position.inMilliseconds,
        value.isPlaying,
      ]),
    );
  }

  @override
  void initState() {
    super.initState();
    _homeSlot = widget.reserveHomeSlot;
    load();
  }

  Future<void> load() async {
    try {
      final out = BytesBuilder(copy: false);
      Map<String, dynamic> r = {};
      final key = widget.item['key'] as String;
      final guest = widget.guestVersion != null;
      final owner = widget.inMemberFeed ? currentOwnerLogin() : null;
      final proof = owner == null
          ? null
          : PrivateFavoriteAccess.mediaProof(owner, widget.id);
      final disk = !guest && widget.item['type'] == 'video' && web.hasVideoDisk
          ? _PrivateVideoDisk(widget.scope, key)
          : null;
      final slot = (widget.scope, key);
      final held = widget.frame;
      final heldFile = held?._file;
      var pending = heldFile ?? _upcomingPrivate[slot];
      // Join the current Home gallery's in-flight switch photo just like a
      // live video transfer. Completed preloads still require a file check.
      final grant = owner == null || proof == null
          ? null
          : PrivateFavoriteAccess.confirmedGrant(owner, widget.id);
      final share =
          !guest &&
          owner != null &&
          grant != null &&
          held == null &&
          widget.item['type'] == 'video' &&
          pending?.loading != false;
      final joinedPhoto =
          widget.standbyPhoto &&
          !guest &&
          owner != null &&
          grant != null &&
          held == null &&
          pending?.loading == true &&
          pending?.grant == grant;
      final startedHere = share && pending?.grant != grant;
      if (share) {
        pending = _warmGalleryFile(
          widget.id,
          owner,
          grant,
          widget.scope,
          key,
          _videoRead = FeedHeroLease(),
          () => mounted,
          video: true,
          swipeVideo: widget.active,
          foreground: true,
        );
      } else if (pending != null &&
          pending.viewers == 0 &&
          identical(_upcomingPrivate[slot], pending)) {
        _upcomingPrivate.remove(slot);
      }
      widget.frame?._file = null;
      final prefix = pending != null
          ? await pending.prefix.catchError((Object _) => null)
          : null;
      _videoRead?.release();
      _videoRead = null;
      if (!mounted) return;
      if (startedHere && prefix == null) {
        throw StateError('Private video unavailable');
      }
      // The authorized lookahead already checked the worker before fetching
      // these bytes. A held worker URL is checked again for eviction.
      final cached = prefix?.bytes != null
          ? null
          : startedHere && prefix != null
          ? {'url': prefix.url, 'generation': prefix.generation}
          : await web.privateGalleryFile(widget.scope, key, existingOnly: true);
      if (!mounted) return;
      final known = prefix?.bytes != null
          ? prefix?.generation
          : cached?['generation'];
      String? url;
      final viewer = currentOwnerLogin();
      if ((share || joinedPhoto) &&
          (viewer != owner ||
              PrivateFavoriteAccess.confirmedGrant(owner, widget.id) != grant ||
              PrivateFavoriteAccess.mediaProof(owner, widget.id) != proof)) {
        throw StateError('Private video access changed');
      }
      final sharedFile =
          (share || joinedPhoto) &&
          prefix != null &&
          prefix.complete &&
          prefix.generation == known;
      final sameFile =
          held != null &&
          held.available &&
          proof != null &&
          viewer == owner &&
          viewer != null &&
          proof == PrivateFavoriteAccess.mediaProof(viewer, widget.id) &&
          held._mediaProof == proof &&
          held.scope == widget.scope &&
          held.id == widget.id &&
          held.key == key &&
          held.generation == known;
      if ((sharedFile || sameFile && heldFile != null) &&
          prefix?.complete == true &&
          prefix?.bytes != null) {
        out.add(prefix!.bytes!);
        r = {'generation': prefix.generation, 'mime': prefix.mime};
      } else if (cached != null &&
          known is String &&
          viewer != null &&
          ((sharedFile && prefix.url == cached['url']) ||
              (sameFile && held._presentedUrl == cached['url']) ||
              PrivateFavoriteAccess.takeFileCheck(
                viewer,
                widget.id,
                PrivateFavoriteAccess.confirmedGrant(viewer, widget.id),
                key,
                known,
              ))) {
        url = cached['url'] as String;
        r = {'generation': known};
      } else {
        do {
          r = out.isEmpty && disk != null
              ? await disk.first(widget.id, known)
              : await avatarAccess(widget.id, 'media', {
                  'key': widget.item['key'],
                  if (guest) 'accessVersion': widget.guestVersion,
                  'offset': out.length,
                  'generation': r['generation'],
                  if (out.isEmpty && known != null) 'knownGeneration': known,
                });
          if (!mounted) return;
          if (widget.frame case final frame?
              when frame.generation != r['generation'].toString() &&
                  frame._held) {
            setState(frame.finishSwipe);
          }
          if (cached != null &&
              r['unchanged'] == true &&
              r['generation'].toString() == cached['generation']) {
            disk?.store(r['generation'].toString(), r['mime'] as String);
            url = cached['url'] as String;
            break;
          }
          final chunk =
              r['unchanged'] == true &&
                  prefix?.bytes != null &&
                  prefix!.generation == r['generation'].toString()
              ? prefix.bytes!
              : r['diskBytes'] as Uint8List? ?? base64Decode(r['bytes']);
          if (chunk.isEmpty) throw StateError('Empty media');
          out.add(chunk);
          if (!guest &&
              owner != null &&
              proof != null &&
              widget.active &&
              widget.item['type'] == 'video' &&
              web.checksHomeWheelFrame &&
              out.length >= 1024 * 1024 &&
              r['length'] > out.length + 1024 * 1024) {
            final id = widget.id;
            final scope = widget.scope;
            bool allowed() =>
                mounted &&
                widget.id == id &&
                widget.scope == scope &&
                widget.item['key'] == key &&
                PrivateFavoriteAccess.mediaProof(owner, id) == proof;
            if (!await _finishPrivateSwipeVideo(out, id, key, r, allowed)) {
              throw StateError('Private video access changed');
            }
            if (!allowed()) return;
            break;
          }
        } while (out.length < r['length']);
      }
      final version = r['generation'].toString();
      if (url == null) {
        final bytes = out.takeBytes();
        disk?.store(version, r['mime'], bytes);
        final kept = await web.privateGalleryFile(
          widget.scope,
          key,
          generation: version,
          mime: r['mime'],
          bytes: bytes,
        );
        if (!mounted) return;
        url =
            kept?['url'] as String? ??
            Uri.dataFromBytes(bytes, mimeType: r['mime']).toString();
      }
      final loaded = await TimelinePreviewSource.open(url);
      if (!mounted) {
        await loaded.dispose();
        return;
      }
      source = loaded;
      if (url.startsWith('blob:') && web.supportsPrivateGallerySurface) {
        _fileProof =
            owner != null &&
                proof == PrivateFavoriteAccess.mediaProof(owner, widget.id)
            ? proof
            : null;
        setState(() => browserGeneration = version);
        return;
      }
      if (widget.item['type'] == 'video') {
        player = loaded.video();
        await player!.initialize();
        if (!mounted) return;
        final ms =
            preview?.playbackMilliseconds ??
            _savedVideoMilliseconds(videoKey, version);
        await player!.setVolume(0);
        if (!mounted) return;
        await player!.setLooping(true);
        if (!mounted) return;
        if (ms > 0 && ms < player!.value.duration.inMilliseconds - 50) {
          await player!.seekTo(Duration(milliseconds: ms));
          if (!mounted) return;
        }
        fileGeneration = version;
        if (widget.active) await player!.play();
        if (!mounted) return;
        player!.addListener(rememberVideo);
        web.bindPrivateGalleryVideo(videoKey, loaded.url, version);
        finishPreview();
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted) presented(true);
        });
      }
      if (mounted) setState(() {});
    } catch (e) {
      if (mounted) {
        setState(() {
          finishPreview();
          error = e;
        });
        presented(false);
      }
    }
  }

  @override
  void dispose() {
    _videoRead?.release();
    finishPreview();
    player?.removeListener(rememberVideo);
    if (fileGeneration != null)
      web.bindPrivateGalleryVideo(videoKey, null, fileGeneration!);
    final file = source;
    unawaited(
      (player?.dispose() ?? Future<void>.value()).whenComplete(
        () => file?.dispose(),
      ),
    );
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final activePreview = preview;
    activePreview?.setForeground(widget.active);
    if (error != null) return const Icon(Icons.broken_image_outlined);
    final version = browserGeneration;
    if (version != null ||
        (_homeSlot && source == null && activePreview == null)) {
      // Only a local, already authorised cover can supply the missing
      // thumbnail. Updating the button must not rebuild or restart the gallery.
      final portrait = widget.coverPortrait;
      if (version != null && portrait != null && portrait.value == null) {
        final url = source!.url;
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted && widget.coverPortrait == portrait && error == null) {
            portrait.value ??= url;
          }
        });
      }
      final surface = web.privateGallerySurface(
        widget.scope,
        widget.item['key'] as String,
        version,
        source?.url,
        widget.item['type'] == 'video',
        widget.onStartAction,
        (success) {
          if (!mounted) return;
          if (activePreview != null && identical(preview, activePreview)) {
            setState(finishPreview);
          }
          presented(success);
        },
        activePreview,
        widget.active,
        widget.covered || activePreview != null,
        _fileProof,
        _homeSlot,
        widget.item['poster'] as String?,
      );
      return Stack(
        fit: StackFit.expand,
        children: [
          if (activePreview != null) activePreview.surface(),
          KeyedSubtree(
            key: _homeSlot ? const ValueKey('home-video') : ValueKey(version),
            child: surface,
          ),
          if (version != null &&
              widget.active &&
              widget.item['type'] == 'video')
            const HeroSoundButton.browser(),
        ],
      );
    }
    final video = player;
    if (video?.value.isInitialized == true) {
      return Stack(
        fit: StackFit.expand,
        children: [
          FittedBox(
            fit: BoxFit.cover,
            clipBehavior: Clip.hardEdge,
            child: SizedBox(
              width: video!.value.size.width,
              height: video.value.size.height,
              child: VideoPlayer(video),
            ),
          ),
          if (widget.active) HeroSoundButton.player(video),
        ],
      );
    }
    if (source != null && widget.item['type'] == 'image') {
      return Image(
        image: source!.image,
        fit: BoxFit.cover,
        frameBuilder: (context, child, frame, synchronous) {
          if (!_presented && (synchronous || frame != null)) {
            WidgetsBinding.instance.addPostFrameCallback((_) {
              if (mounted) presented(true);
            });
          }
          return child;
        },
        errorBuilder: (_, _, _) {
          if (_presented || widget.covered) {
            WidgetsBinding.instance.addPostFrameCallback((_) {
              if (mounted) presented(false);
            });
          }
          return const Icon(Icons.broken_image_outlined);
        },
      );
    }
    return activePreview?.surface() ?? const SizedBox.expand();
  }
}
