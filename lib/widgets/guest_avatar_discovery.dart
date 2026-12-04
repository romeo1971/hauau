import 'dart:async';

import 'package:flutter/widgets.dart';

import '../models/avatar_data.dart';
import '../services/chat_capabilities.dart';
import '../services/public_avatar_service.dart';
import '../web/web_helpers.dart' as web;
import 'chat_hero_video.dart';

/// One homepage visit and the discovery feed opened from it share this state.
class GuestAvatarDiscovery {
  final String? directAvatar;
  final PublicAvatarPages pages;
  final videos = HeroVideoCache();
  final _clips = Expando<Future<String?>>();
  final _posters = <String>{};
  AvatarData? _first;
  String? avatarId;
  bool? restoredPhotos;
  GuestAvatarDiscovery({this.directAvatar})
    : pages = PublicAvatarService.discovery(id: directAvatar) {
    final id = web.guestFeedSelected(directAvatar);
    if (id != null && id.isNotEmpty) select(id);
  }
  HeroMediaPosition position = HeroMediaPosition();

  void select(String id) {
    if (avatarId == id) return;
    avatarId = id;
    web.selectGuestFeedAvatar(id);
    position = HeroMediaPosition();
    final saved = web.guestFeedResume(id);
    restoredPhotos = saved?['photos'] as bool?;
    position.photoUrl = saved?['photo'] as String?;
    final seconds = saved?['seconds'];
    if (saved?['video'] case final String video
        when seconds is num && seconds.isFinite && seconds > 0) {
      position.remember(
        video,
        Duration(milliseconds: (seconds * 1000).round()),
      );
    }
  }

  Future<String?> clip(AvatarData avatar) {
    final url = heroVideoSourceUrl(avatar.training?['heroVideoUrl']);
    return _clips[avatar] ??= url == null
        ? PublicAvatarService.feedVideo(avatar.id).then((value) {
            if (value != null && identical(_first, avatar)) {
              web.rememberGuestClip(avatar.id, value);
            }
            return value;
          })
        : Future.value(url);
  }

  void prepare(BuildContext context, List<AvatarData>? cards) {
    if (cards == null || cards.isEmpty) {
      _first = null;
      _posters.clear();
      videos.clear();
      return;
    }
    final selected = cards.indexWhere((card) => card.id == avatarId);
    final index = selected < 0 ? 0 : selected;
    final next = cards.skip(index).take(5);
    final urls = next
        .map((card) => card.setupPhotoUrl)
        .whereType<String>()
        .toSet();
    _posters.retainAll(urls);
    for (final url in urls) {
      if (_posters.add(url)) {
        unawaited(
          precacheImage(
            NetworkImage(web.guestFeedPoster(url)),
            context,
            onError: (_, _) => _posters.remove(url),
          ),
        );
      }
    }
    if (cards.length < 5 && pages.hasMore) pages.loadMore();
    final first = cards[index];
    if (identical(_first, first)) return;
    _first = first;
    if (!liveVoiceChat && first.hasFeedVideo) {
      clip(first).then((url) {
        if (identical(_first, first) &&
            url != null &&
            !web.hasGuestReloadVideo(first.id, url)) {
          videos.prepare(first.id, url);
        }
      }).ignore();
    }
  }

  Future<void> readyForEntry(BuildContext context) async {
    // The landing page already prepares the selected card and its media.
    // Once that page is available, a tap should navigate immediately.
    if (pages.initialData?.isNotEmpty == true) return;
    final cards = await pages.results.firstWhere((rows) => rows != null);
    if (!context.mounted || cards == null || cards.isEmpty) return;
    final first =
        cards.where((card) => card.id == avatarId).firstOrNull ?? cards.first;
    final url = position.photoUrl ?? first.setupPhotoUrl;
    if (url != null) {
      await precacheImage(
        NetworkImage(web.guestFeedPoster(url)),
        context,
        onError: (_, _) {},
      );
    }
  }

  void dispose() {
    _first = null;
    videos.clear();
  }
}
