import 'dart:async';

import 'package:flutter/widgets.dart';

import '../models/avatar_data.dart';
import '../services/chat_capabilities.dart';
import '../services/feed_hero_lookahead.dart';
import '../services/owner_start_session.dart';
import '../services/public_avatar_service.dart';
import '../web/web_helpers.dart' as web;
import 'chat_hero_video.dart';

/// One homepage visit and the discovery feed opened from it share this state.
class GuestAvatarDiscovery {
  final String? directAvatar;
  final bool memberHome;
  String? get browserScope => memberHome ? '/home' : directAvatar;
  final PublicAvatarPages pages;
  final HeroVideoCache videos;
  final bool _ownsVideos;
  final _clips = Expando<Future<String?>>();
  final _portraitSources = Expando<({String original, String source})>();
  final String Function(String, {bool portraitOnly, String? scope}) _poster;
  final Map<String, dynamic>? Function(String, {String? scope}) _resume;
  final _posters = <String>{};
  bool _awaitingFavoriteVideo = false;
  AvatarData? _first;
  AvatarData? _next;
  VoidCallback? _releaseNextVideo;
  String? avatarId;
  bool? restoredPhotos;
  GuestAvatarDiscovery({
    this.directAvatar,
    this.memberHome = false,
    HeroVideoCache? sharedVideos,
    Map<String, dynamic>? Function(String, {String? scope}) resume =
        web.guestFeedResume,
    String Function(String, {bool portraitOnly, String? scope}) poster =
        web.guestFeedPoster,
  }) : _poster = poster,
       _resume = resume,
       videos = sharedVideos ?? HeroVideoCache(),
       _ownsVideos = sharedVideos == null,
       pages = PublicAvatarService.discovery(
         id: directAvatar,
         memberHome: memberHome,
       ) {
    final id = web.guestFeedSelected(browserScope);
    if (id != null && id.isNotEmpty) select(id);
  }
  HeroMediaPosition position = HeroMediaPosition();

  void select(String id, {bool favoriteDetailConfirmed = false}) {
    if (avatarId == id) {
      if (_awaitingFavoriteVideo && favoriteDetailConfirmed) {
        _awaitingFavoriteVideo = false;
        final restored = HeroMediaPosition()..photoUrl = position.photoUrl;
        if (_restoreVideo(_resume(id, scope: browserScope), restored)) {
          position = restored;
        }
      }
      return;
    }
    avatarId = id;
    web.selectGuestFeedAvatar(id, scope: browserScope);
    position = HeroMediaPosition();
    final saved = _resume(id, scope: browserScope);
    restoredPhotos = saved?['photos'] as bool?;
    position.photoUrl = saved?['photo'] as String?;
    final restored = _restoreVideo(saved, position);
    // A row opened from Favorites can paint before the matching directory
    // response supplies a verified clip and its playback position.
    _awaitingFavoriteVideo =
        directAvatar == id && !favoriteDetailConfirmed && !restored;
  }

  void keepCurrentMediaChoice(String id) {
    if (avatarId == id) _awaitingFavoriteVideo = false;
  }

  static bool _restoreVideo(
    Map<String, dynamic>? saved,
    HeroMediaPosition target,
  ) {
    final seconds = saved?['seconds'];
    final video = saved?['video'];
    if (video is! String ||
        seconds is! num ||
        !seconds.isFinite ||
        seconds <= 0) {
      return false;
    }
    target.remember(video, Duration(milliseconds: (seconds * 1000).round()));
    return true;
  }

  Future<String?> clip(AvatarData avatar) {
    final url = heroVideoSourceUrl(avatar.training?['heroVideoUrl']);
    return _clips[avatar] ??= url == null
        ? PublicAvatarService.feedVideo(avatar.id).then(
            (value) {
              if (value != null &&
                  directAvatar != null &&
                  identical(_first, avatar)) {
                web.rememberGuestClip(avatar.id, value, scope: browserScope);
              }
              return value;
            },
            onError: (Object error, StackTrace stack) {
              _clips[avatar] = null;
              Error.throwWithStackTrace(error, stack);
            },
          )
        : Future.value(url);
  }

  /// The list warms only originals that its visible public cards will display.
  static NetworkImage? favoritePhoto(
    AvatarData row, {
    required bool photos,
    Map<String, dynamic>? Function(String, {String? scope}) resume =
        web.guestFeedResume,
  }) {
    if (row.isPublic != true ||
        (row.hasFeedVideo && !liveVoiceChat && !photos)) {
      return null;
    }
    final saved = row.imageUrls.length > 1
        ? resume(row.id, scope: row.id)
        : null;
    final selected = saved?['photo'];
    final url = selected is String && row.imageUrls.contains(selected)
        ? selected
        : row.imageUrls.firstOrNull ?? row.avatarImageUrl;
    return url == null || url.isEmpty ? null : NetworkImage(url);
  }

  // The Home rail has a separate portrait. Video neighbors do not need
  // a full gallery original.
  bool needsGalleryPhoto(AvatarData row, {required bool photos}) =>
      !memberHome ||
      row.isPublic != true ||
      photos ||
      !row.hasFeedVideo ||
      liveVoiceChat;

  // Only the very same photo can bridge the first decode on a Home swipe.
  // A portrait must never replace a different slide or a playing video.
  bool matchesHomePhoto(AvatarData row, String selected) =>
      memberHome &&
      row.isPublic == true &&
      !row.hasFeedVideo &&
      selected.isNotEmpty &&
      row.setupPhotoUrl == selected;

  NetworkImage fullPhoto(String url) {
    final original = NetworkImage(url);
    // The worker can supply a blob after Flutter has already decoded the URL.
    // Keep using that decoded image for both preloading and display.
    if (!PaintingBinding.instance.imageCache.statusForKey(original).untracked) {
      return original;
    }
    return NetworkImage(_poster(url, scope: browserScope));
  }

  // A pending download is not a frame. Only drop the outgoing video early
  // when the same provider as the Image can paint synchronously.
  bool hasDecodedPhoto(String? url) =>
      url != null &&
      PaintingBinding.instance.imageCache
          .statusForKey(fullPhoto(url))
          .keepAlive;

  String portrait(AvatarData avatar, String url) {
    final previous = _portraitSources[avatar];
    bool cached(String source) => !PaintingBinding.instance.imageCache
        .statusForKey(NetworkImage(source))
        .untracked;
    if (previous != null &&
        previous.original == url &&
        cached(previous.source)) {
      return previous.source;
    }
    final listPortrait = directAvatar == avatar.id && avatar.isPublic == true
        ? web.publicFavoritePortrait(avatar.id, url)
        : null;
    final owner =
        memberHome && avatar.isPublic == true && avatar.setupPhotoUrl == url
        ? currentOwnerLogin()
        : null;
    final ownerPortrait = owner == null
        ? null
        : OwnerStartSession.forOwner(owner.uid)?.publicHomePortrait(avatar);
    final source =
        ownerPortrait ??
        listPortrait ??
        (cached(url)
            ? url
            : _poster(url, portraitOnly: true, scope: browserScope));
    _portraitSources[avatar] = (original: url, source: source);
    return source;
  }

  Future<void> precacheGalleryPhoto(
    BuildContext context,
    String id,
    String url, {
    required ImageErrorListener onError,
  }) async {
    if (!PaintingBinding.instance.imageCache.containsKey(NetworkImage(url))) {
      await web.prepareGuestPhoto(id, url);
    }
    if (context.mounted) {
      await precacheImage(fullPhoto(url), context, onError: onError);
    }
  }

  void prepare(
    BuildContext context,
    List<AvatarData>? cards, {
    bool feedWindow = false,
  }) {
    if (cards == null || cards.isEmpty) {
      _first = _next = null;
      _releaseNextVideo?.call();
      _releaseNextVideo = null;
      _posters.clear();
      if (_ownsVideos) videos.clear();
      return;
    }
    final selected = cards.indexWhere((card) => card.id == avatarId);
    final index = selected < 0 ? 0 : selected;
    final next = cards.skip(index).take(feedWindow ? 1 : feedHeroCardCount);
    final urls = next
        .map((card) => card.setupPhotoUrl)
        .whereType<String>()
        .toSet();
    final restored = position.photoUrl;
    final card = cards[index];
    final galleryPhoto = browserScope == null
        ? (avatarId == card.id && card.imageUrls.contains(restored)
              ? restored
              : card.imageUrls.firstOrNull)
        : null;
    if (directAvatar != null && card.isPublic == true && !feedWindow) {
      urls.addAll(card.imageUrls);
    }
    if (galleryPhoto != null) urls.add(galleryPhoto);
    _posters.retainAll(urls);
    for (final url in urls) {
      if (_posters.add(url)) {
        if (card.imageUrls.contains(url) && url != card.setupPhotoUrl) {
          unawaited(
            precacheGalleryPhoto(
              context,
              card.id,
              url,
              onError: (_, _) => _posters.remove(url),
            ),
          );
          continue;
        }
        unawaited(
          precacheImage(
            url == card.setupPhotoUrl && url != galleryPhoto
                ? NetworkImage(portrait(card, url))
                : fullPhoto(url),
            context,
            onError: (_, _) => _posters.remove(url),
          ),
        );
      }
    }
    if (directAvatar == null &&
        index + feedHeroLookahead >= cards.length &&
        pages.hasMore) {
      pages.loadMore();
    }
    final first = cards[index];
    if (!identical(_first, first)) {
      _first = first;
      if (!liveVoiceChat && first.hasFeedVideo) {
        clip(first).then((url) {
          if (!identical(_first, first) || url == null) return;
          if (directAvatar == null) {
            web.rememberGuestClip(first.id, url, scope: browserScope);
          }
          if (!web.hasGuestReloadVideo(first.id, url, scope: browserScope)) {
            videos.prepare(first.id, url);
          }
        }).ignore();
      }
    }
    final neighbor = !feedWindow && directAvatar == null && !memberHome
        ? cards.elementAtOrNull(index + 1)
        : null;
    if (!identical(_next, neighbor)) {
      _releaseNextVideo?.call();
      _releaseNextVideo = null;
      _next = neighbor;
      if (!liveVoiceChat && neighbor != null && neighbor.hasFeedVideo) {
        clip(neighbor).then((url) {
          if (identical(_next, neighbor) &&
              url != null &&
              !web.hasGuestReloadVideo(neighbor.id, url, scope: browserScope)) {
            // Explore adopts the same decoder that the landing page warms.
            _releaseNextVideo = web.prepareUpcomingVideo(neighbor.id, url);
            if (_releaseNextVideo == null) videos.prepare(neighbor.id, url);
          }
        }).ignore();
      }
    }
  }

  void dispose() {
    _first = _next = null;
    _releaseNextVideo?.call();
    _releaseNextVideo = null;
    if (_ownsVideos) videos.clear();
  }
}
