import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart' show LogicalKeyboardKey;
import 'package:provider/provider.dart';
import '../services/localization_service.dart';
import 'package:flutter/foundation.dart' show kIsWeb, listEquals, setEquals;
import '../services/account_profile_documents.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import '../services/avatar_service.dart';
import '../services/public_avatar_service.dart';
import '../services/private_favorite_access.dart';
import '../services/favorite_access_window.dart';
import '../services/member_home_owner_pages.dart';
import '../web/web_helpers.dart' as web;
import 'package:firebase_auth/firebase_auth.dart';
import '../models/avatar_data.dart';
import '../widgets/app_drawer.dart';
import '../widgets/avatar_community.dart';
import '../widgets/embed_community.dart';
import '../widgets/avatar_bookmark.dart';
import '../widgets/avatar_directory_search.dart';
import '../widgets/avatar_fanclub.dart';
import '../widgets/vertical_media_feed.dart';
import '../widgets/avatar_feed_toolbar.dart';
import '../widgets/avatar_toolbar.dart' show AvatarHeaderShade;
import '../services/timeline_cart.dart';
import 'circles_screen.dart';
import 'ghost_labels_screen.dart';
import '../widgets/timeline_cart_sheet.dart';
import '../widgets/chat_hero_video.dart';
import '../widgets/hero_sound_button.dart';
import '../widgets/guest_avatar_discovery.dart';
import '../widgets/home_tab_bar.dart';
import '../services/hero_media_preference.dart';
import '../services/feed_hero_lookahead.dart';
import '../services/feed_count_window.dart';
import '../services/chat_capabilities.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'deferred_avatar_chat.dart';
import 'home_navigation_screen.dart';
import 'favorites_screen.dart' show FavoriteAvatarReturn;
import 'private_avatar_screen.dart';
import '../services/owner_start_session.dart'
    show OwnerAvatarRow, OwnerLogin, OwnerStartSession, currentOwnerLogin;
import '../widgets/timeline_items_sheet.dart';
import '../widgets/avatar_timeline_player.dart';
import '../widgets/timeline_ad_slot.dart' show showTimelineOfferPopup;

import '../widgets/avatar_social/avatar_social_menu.dart';
import '../widgets/avatar_social/social_feed_overlay.dart';
import '../widgets/avatar_feed_profiles.dart';
import '../widgets/home_directory_intro.dart';

export '../widgets/avatar_feed_profiles.dart' show AvatarFeedProfiles;
export '../widgets/home_directory_intro.dart' show HomeDirectoryIntro;

part 'explore_avatar_card.dart';

/// Entdecken Screen - Öffentliche Avatare im Feed-Style
class _DelayedGuestStatus extends StatefulWidget {
  const _DelayedGuestStatus();

  @override
  State<_DelayedGuestStatus> createState() => _DelayedGuestStatusState();
}

class _DelayedGuestStatusState extends State<_DelayedGuestStatus> {
  late final Timer timer;
  bool waiting = false;

  @override
  void initState() {
    super.initState();
    timer = Timer(
      const Duration(milliseconds: 1200),
      () => setState(() => waiting = true),
    );
  }

  @override
  void dispose() {
    timer.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => waiting
      ? Center(
          child: Text(
            context.watch<LocalizationService>().t('creatorAd.loading'),
          ),
        )
      : const SizedBox.expand();
}

// A change of direction only affects the preview being left and the one
// entering the viewport. Keep the directory, grants and media window intact.
class _HomeNeighborPreview extends StatefulWidget {
  const _HomeNeighborPreview({
    required this.id,
    required this.incoming,
    required this.builder,
  });
  final String id;
  final ValueNotifier<String?> incoming;
  final WidgetBuilder builder;

  @override
  State<_HomeNeighborPreview> createState() => _HomeNeighborPreviewState();
}

class _HomeNeighborPreviewState extends State<_HomeNeighborPreview> {
  bool _entering = false;

  @override
  void initState() {
    super.initState();
    widget.incoming.addListener(_changed);
  }

  @override
  void didUpdateWidget(_HomeNeighborPreview oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.incoming != oldWidget.incoming) {
      oldWidget.incoming.removeListener(_changed);
      widget.incoming.addListener(_changed);
    }
  }

  void _changed() {
    final entering = widget.incoming.value == widget.id;
    if (_entering != entering) setState(() => _entering = entering);
  }

  @override
  Widget build(BuildContext context) {
    _entering = widget.incoming.value == widget.id;
    return widget.builder(context);
  }

  @override
  void dispose() {
    widget.incoming.removeListener(_changed);
    super.dispose();
  }
}

class _VisibleSwipe extends ValueNotifier<({String from, String to})?> {
  _VisibleSwipe() : super(null);
  void refreshActions() => notifyListeners();
}

class ExploreScreen extends StatefulWidget {
  final ValueNotifier<String?>? circleAvatar;
  final Function(String avatarId)? onCurrentAvatarChanged;

  /// Optional: Wenn gesetzt, wird der Explore-Screen auf genau diesen Avatar fokussiert.
  /// In Kombination mit [publicEntry] wird nur dieser eine Avatar gezeigt.
  final String? initialAvatarId;

  /// Öffentlicher Einstieg (z.B. /#/avatar/<slug>):
  /// - nur ein Avatar, kein vertikales Scrollen
  /// - Chat/Aktionen können zusätzlich gegated werden
  final bool publicEntry;
  final bool inHomeNavigation;
  final bool deferHomeSwipeHandoff;
  final HeroVideoCache? videos;
  final GuestAvatarDiscovery? discovery;
  final PublicAvatarPages? embeddedPages;
  final Widget? ownerTestView;
  final OwnerCardVisit? ownerCard;
  final bool ownerPreview;
  final FavoriteFeedOpening? favoriteOpening;
  final PrivateFeedPreview? favoriteSwipeFrame;
  final FavoriteGrantHandoff? favoriteAccessHandoff;
  final FavoriteSwipeMode? favoriteSwipeMode;
  final PrivateChatVisit? resumePrivate;
  final bool startPrivate;
  final VoidCallback? onClose;

  const ExploreScreen({
    super.key,
    this.onCurrentAvatarChanged,
    this.circleAvatar,
    this.initialAvatarId,
    this.publicEntry = false,
    this.inHomeNavigation = false,
    this.deferHomeSwipeHandoff = false,
    this.videos,
    this.discovery,
    this.embeddedPages,
    this.ownerTestView,
    this.ownerCard,
    this.ownerPreview = false,
    this.favoriteOpening,
    this.favoriteSwipeFrame,
    this.favoriteAccessHandoff,
    this.favoriteSwipeMode,
    this.resumePrivate,
    this.startPrivate = false,
    this.onClose,
  });

  @override
  State<ExploreScreen> createState() => ExploreScreenState();
}

typedef _UpcomingHero = ({
  String id,
  OwnerLogin? viewer,
  bool private,
  int? mediaProof,
  bool? privatePhotos,
  int? publicationEpoch,
  String? galleryVersion,
  bool? hasVideo,
  String? portrait,
  String? photo,
  String? video,
});

class ExploreScreenState extends State<ExploreScreen> {
  var _homeScaffold = GlobalKey<ScaffoldState>();
  String? _directGuestScope;
  final _feedClips = Expando<PublicFeedClip>();
  // Only a frame signal. Never retain a decoded fallback image here.
  final _guestFallbackFrame = Expando<(int, String?)>();

  String? _feedImageUrl(AvatarData row) =>
      _currentImage[row.id] ?? row.imageUrls.firstOrNull ?? row.avatarImageUrl;
  AvatarData? _visibleClipRow;
  var _heroPlayback = Expando<(String?, bool)>();
  (String, String?)? _videoAwaitingPhoto;
  AvatarData? _photoBeforeVideo;

  PublicFeedClip _clipFor(AvatarData avatar) =>
      _feedClips[avatar] ??= PublicFeedClip();

  void _retryFeedClip(AvatarData avatar) {
    if (identical(avatar, _visibleClipRow)) {
      setState(_clipFor(avatar).retryFailure);
    }
  }

  Future<String?> _feedClip(AvatarData avatar) {
    final clip = _clipFor(avatar);
    if (clip.request case final existing?) return existing;
    final request = clip.resolve(() async {
      final source =
          await (_guestVisit?.clip(avatar) ??
              PublicAvatarService.feedVideo(avatar.id));
      return heroVideoSourceUrl(source);
    });
    request.then((url) {
      if (url == null && identical(request, clip.request)) {
        _heroPlaybackChanged(avatar, null, false);
      }
    }).ignore();
    return request;
  }

  Timer? _startupVideoTimeout;
  String? _startupVideoId;
  Future<PrivateFeedPreview?>? _startupPrivateMedium;
  bool _startupPrivateReady = false;

  bool _readyForStartupSwipe(AvatarData from, AvatarData to) {
    final neighbor = _privateSwipeMedia[to.id];
    if (to.isPublic == false &&
        _favoriteAccess[to.id] == 'granted' &&
        neighbor != null &&
        neighbor.lease.active) {
      if (_startupPrivateMedium != neighbor.medium) {
        _startupPrivateMedium = neighbor.medium;
        _startupPrivateReady = false;
        bool current() =>
            mounted &&
            neighbor.lease.active &&
            _startupPrivateMedium == neighbor.medium &&
            _favoriteAccess[to.id] == 'granted';
        Future<void> prepareFrame() async {
          try {
            final frame = await neighbor.medium;
            if (current() && frame != null && frame.current) {
              await frame.medium.prepareListFrame(
                () => current() && frame.current,
              );
            }
          } finally {
            // A failed decode still has its ordinary foreground error/retry path.
            if (current()) setState(() => _startupPrivateReady = true);
          }
        }

        prepareFrame().ignore();
      }
      return _startupPrivateReady;
    }
    final photos = _knownHeroPhotos(to.id);
    final playable = _heroPlayable(to);
    final decoded = photos == false && to.isPublic == true && to.hasFeedVideo
        ? web.readyHomeClip(to.id, to.publicationEpoch)
        : null;
    if (decoded != null) _clipFor(to).remember(decoded);
    if (from.isPublic != true ||
        to.isPublic != true ||
        !to.hasFeedVideo ||
        liveVoiceChat ||
        photos == true ||
        playable == false ||
        (photos == false && (playable == true || decoded != null))) {
      _startupVideoTimeout?.cancel();
      _startupVideoId = null;
      return true;
    }
    if (_startupVideoId != to.id) {
      _startupVideoTimeout?.cancel();
      _startupVideoId = to.id;
      // Preserve a captured gesture even if a decoder never delivers an event.
      _startupVideoTimeout = Timer(const Duration(seconds: 3), () {
        if (mounted) setState(() {});
      });
    }
    return !_startupVideoTimeout!.isActive;
  }

  void _heroPlaybackChanged(AvatarData avatar, String? url, bool playable) {
    final status = (url, playable);
    if (!mounted || _heroPlayback[avatar] == status) {
      return;
    }
    // A neighbor can finish decoding before its page becomes current.
    _heroPlayback[avatar] = status;
    if (_startupVideoId == avatar.id ||
        identical(avatar, _cachedAvatars.elementAtOrNull(_currentPageIndex))) {
      setState(() {});
    }
  }

  bool? _heroPlayable(AvatarData avatar) {
    final status = _heroPlayback[avatar];
    return status?.$1 == _heroUrl(avatar) ? status?.$2 : null;
  }

  String? _heroUrl(AvatarData avatar) =>
      heroVideoSourceUrl(avatar.training?['heroVideoUrl']) ??
      _feedClips[avatar]?.source;
  final _timelines = <String, AvatarTimelineView>{};
  AvatarTimelineView? _preparedTimeline;
  Timer? _timelineTimer;
  SharedPreferences? _guestModes;
  Set<String>? _heroPhotoIds;
  Set<String> _heroVideoIds = {};
  final _heroWrites = <String, HeroMediaChoice>{};
  final _heroGrantScopes = <String, String>{};
  bool _openingTab = false;
  final _searchOverlay = OverlayPortalController();
  LocalHistoryEntry? _searchHistory;
  bool get _searchOpen => _searchHistory != null;
  final _favorites = AvatarFavorites();
  int _accountVersion = 0;
  final _privateDrafts = <String, PrivateChatVisit>{};
  final _localCircleAvatar = ValueNotifier<String?>(null);
  ValueNotifier<String?> get _circleNav =>
      widget.circleAvatar ?? _localCircleAvatar;
  void _syncCircleNav(String? id) {
    if (_circleNav.value == id) return;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      final selected = _cachedAvatars.elementAtOrNull(_currentPageIndex);
      _circleNav.value =
          _signedIn &&
              selected?.hasCircles == true &&
              selected?.id == _currentAvatarId
          ? selected!.id
          : null;
    });
  }

  LocalHistoryEntry? _privateHistory;
  String? _keptChatId;
  bool get _privateOpen => _privateHistory != null;
  void closePrivate() => _privateHistory?.remove();
  final _chatExpiry = PrivateChatExpiry();
  String? _currentAvatarId;
  List<AvatarData> _cachedAvatars = [];
  HeroVideoCache? get _feedVideos => widget.videos ?? _guestVisit?.videos;
  PrivateFeedSwipePreviewState? _privateWheel;

  bool _keepSwipePlayer(String id, String url) =>
      (_incomingHomeAvatar != null || !web.hasHomeStart) &&
      _feedVideos?.isDisplayed(id, url) == true;

  void _cancelHomeWheel() {
    _privateWheel?.cancelHomeWheel();
    _privateWheel = null;
    web.cancelHomeWheel();
    (widget.videos ?? _directVisit?.videos)?.cancelHomeWheel();
  }

  final _heroWindow = FeedHeroWindow<_UpcomingHero>();
  final _countWindow = FeedCountWindow();

  Iterable<T> _countRows<T>(List<T> rows, int index) sync* {
    if (index < 0 || rows.length < 2) return;
    if (widget.inHomeNavigation && rows.length <= feedHeroLookahead + 1) {
      yield* rows;
      return;
    }
    if (index > 0) yield rows[index - 1];
    yield rows[index];
    yield* upcomingFeedHeroes(rows, index);
  }

  final _privateSwipeMedia =
      <
        String,
        ({
          FeedHeroLease lease,
          Future<PrivateFeedPreview?> medium,
          PrivateFeedPreview? ready,
        })
      >{};
  final _homePreviewKeys = <String, GlobalKey<PrivateFeedSwipePreviewState>>{};
  final _homeMedia = PrivateHomeMedia();
  bool? _homePrivatePhotos(String id) {
    final writing = _heroWrites[id];
    if (writing != null) return writing.photos;
    if (_heroPhotoIds?.contains(id) == true) return true;
    return _heroVideoIds.contains(id) ? false : null;
  }

  PrivateFeedPreview? _selectedPreview;
  String? _selectedPreviewId;

  void _releaseSelectedPreview() {
    _selectedPreview?.finishSwipe();
    _selectedPreview = null;
    _selectedPreviewId = null;
  }

  PrivateFeedPreview? _takePreparedPrivate(String id) {
    final visible = _homePreviewKeys[id]?.currentState?.takeVisible();
    if (visible != null) return visible;
    final warmed = _privateSwipeMedia[id];
    final frame = warmed?.ready;
    return warmed != null &&
            warmed.lease.active &&
            frame != null &&
            frame.retainVisible(requireAttached: false)
        ? frame
        : null;
  }

  void _adoptPreparedPrivate(String id) {
    _privateWheel = null;
    _startupPrivateMedium = null;
    if (_selectedPreviewId == id && _selectedPreview?.available == true) return;
    _releaseSelectedPreview();
    if (_favoriteAccess[id] != 'granted') return;
    final frame = _takePreparedPrivate(id);
    if (frame == null) return;
    _selectedPreview = frame;
    _selectedPreviewId = id;
    if (widget.inHomeNavigation) frame.rememberHomeSelection(context);
  }

  Widget? _privateSwipePreview(String id) {
    final owner = currentOwnerLogin();
    if (!_signedIn || !web.supportsPrivateGallerySurface) {
      // Guest galleries and native players have no transferable DOM frame.
      // Let the normal access reader prepare the adjacent original, paused.
      return TickerMode(
        enabled: false,
        child: PrivateAvatarScreen(
          key: ValueKey((id, _observedAccount)),
          id: id,
          previewOnly: true,
          inHomeNavigation: widget.inHomeNavigation,
          homePhotos: _homePrivatePhotos(id),
          feedBuilder: (grant) => Stack(
            fit: StackFit.expand,
            children: [
              grant.hero((_) {}),
              if (!_signedIn)
                ValueListenableBuilder(
                  valueListenable: _visibleSwipe,
                  builder: (_, swipe, _) => swipe?.to == id
                      ? _feedActions(
                          grant.avatar,
                          inSwipeFeed: true,
                          privatePreview: true,
                        )
                      : const SizedBox.shrink(),
                ),
            ],
          ),
        ),
      );
    }
    if (owner == null || _favoriteAccess[id] != 'granted') {
      return null;
    }
    final shown = _homeMedia.neighbor(owner, id, _homePrivatePhotos(id));
    if (shown != null) return shown;
    final entry = _privateSwipeMedia[id];
    final prepared = entry != null && entry.lease.active ? entry : null;
    return PrivateFeedSwipePreview(
      key: _homePreviewKeys.putIfAbsent(
        id,
        () => GlobalKey<PrivateFeedSwipePreviewState>(),
      ),
      id: id,
      owner: owner,
      photos: _homePrivatePhotos(id),
      home: widget.inHomeNavigation,
      entering: widget.inHomeNavigation && _incomingHomeAvatar == id,
      onFrame: () => _refreshSwipeCaption(id),
      prepared: prepared?.medium,
      ready: prepared?.ready,
    );
  }

  void _prepareUpcoming(
    Iterable<String> ids,
    AvatarData? Function(String) rowFor,
  ) {
    final viewer = currentOwnerLogin();
    _homeMedia.prune();
    _warmedCaptions.removeWhere((_, item) => !item.lease.active);
    _privateSwipeMedia.removeWhere((_, item) => !item.lease.active);
    _UpcomingHero describe(String id, [AvatarData? retained]) {
      final row = retained ?? rowFor(id);
      final private = _favoriteAccess[id] == 'granted' && row?.isPublic != true;
      return (
        id: id,
        viewer: viewer,
        private: private,
        mediaProof: private && viewer != null
            ? PrivateFavoriteAccess.mediaProof(viewer, id)
            : null,
        privatePhotos: private ? _homePrivatePhotos(id) : null,
        publicationEpoch: row?.publicationEpoch,
        galleryVersion: row?.isPublic == true
            ? jsonEncode(row!.imageUrls)
            : null,
        hasVideo: row?.hasFeedVideo,
        portrait: row?.isPublic == true ? row?.setupPhotoUrl : null,
        photo:
            _currentImage[id] ??
            row?.imageUrls.firstOrNull ??
            row?.avatarImageUrl,
        video: heroVideoSourceUrl(row?.training?['heroVideoUrl']),
      );
    }

    Future<void> prepare(_UpcomingHero entry, FeedHeroLease lease) async {
      bool current() =>
          mounted && lease.active && currentOwnerLogin() == entry.viewer;
      void rememberCaption(AvatarData row) {
        if (current()) {
          _warmedCaptions[row.id] = (lease: lease, row: row);
          _refreshSwipeCaption(row.id);
        }
      }

      if (entry.private) {
        if (entry.viewer != null) {
          final medium = preparePrivateFeedHero(
            entry.id,
            entry.viewer!,
            lease,
            rememberCaption,
            photos: entry.privatePhotos,
            home: widget.inHomeNavigation,
          );
          _privateSwipeMedia[entry.id] = (
            lease: lease,
            medium: medium,
            ready: null,
          );
          final frame = await medium;
          if (current()) {
            _privateSwipeMedia[entry.id] = (
              lease: lease,
              medium: medium,
              ready: frame,
            );
          }
        }
        return;
      }
      var photo = entry.photo;
      var portrait = entry.portrait;
      var video = entry.video;
      var hasVideo = entry.hasVideo;
      var row = rowFor(entry.id);
      if (hasVideo == null) {
        row = await PublicAvatarService.publicHero(entry.id);
        if (!current() || row == null) return;
        rememberCaption(row);
        hasVideo = row.hasFeedVideo;
        video ??= heroVideoSourceUrl(row.training?['heroVideoUrl']);
        portrait = row.setupPhotoUrl;
        photo = row.imageUrls.firstOrNull ?? row.avatarImageUrl;
      }
      if (kIsWeb && mounted && current() && portrait != null && row != null) {
        final source = _guestVisit?.portrait(row, portrait) ?? portrait;
        unawaited(
          precacheImage(NetworkImage(source), context, onError: (_, _) {}),
        );
      }
      if (!mounted || !current() || row == null || row.isPublic != true) return;
      final visit = _guestVisit;
      if (photo != null &&
          photo.isNotEmpty &&
          (visit == null ||
              visit.needsGalleryPhoto(row, photos: _showsPhotos(row)))) {
        unawaited(
          visit?.precacheGalleryPhoto(
                context,
                entry.id,
                photo,
                onError: (_, _) {},
              ) ??
              precacheImage(NetworkImage(photo), context, onError: (_, _) {}),
        );
      }
      if (!liveVoiceChat && hasVideo) {
        video ??= await _feedClip(row);
        if (!current()) return;
        if (video != null) {
          _clipFor(row).remember(video);
          if (web.hasGuestReloadVideo(
            entry.id,
            video,
            scope: visit?.browserScope,
          )) {
            return;
          }
          final url = video;
          lease.prepareVideo(
            releaseBrowserVideo: web.prepareUpcomingVideo(entry.id, url),
            browserOwnsLookahead:
                visit?.memberHome == true && web.checksHomeWheelFrame,
            selected: entry.id == _currentAvatarId,
            prepareFallback: () => _feedVideos?.prepare(entry.id, url),
          );
        }
      }
    }

    final homeWheel =
        widget.inHomeNavigation && _signedIn && web.checksHomeWheelFrame;
    bool canStart(_UpcomingHero entry) {
      if (!homeWheel || !entry.private) return true;
      if (viewer != null &&
          _homeMedia.hasFrame(viewer, entry.id, entry.privatePhotos)) {
        return false;
      }
      // Both types already come from the same ordered Home window.
      return true;
    }

    _heroWindow.update(
      ids.map(describe),
      prepare,
      canStart: canStart,
      retain: homeWheel
          ? homeRetained(
              _cachedAvatars,
              _currentPageIndex,
            ).map((row) => describe(row.id, row))
          : null,
    );
  }

  GuestAvatarDiscovery? _directVisit;
  bool get _signedIn =>
      widget.embeddedPages == null &&
      FirebaseAuth.instance.currentUser?.isAnonymous == false;
  GuestAvatarDiscovery? get _guestVisit {
    if (widget.embeddedPages != null) return null;
    final id = widget.initialAvatarId;
    if (kIsWeb && widget.inHomeNavigation && _signedIn) {
      return _directVisit ??= GuestAvatarDiscovery(
        memberHome: true,
        sharedVideos: widget.videos,
      );
    }
    if (kIsWeb &&
        widget.publicEntry &&
        !widget.startPrivate &&
        widget.ownerCard == null &&
        !widget.ownerPreview &&
        id != null &&
        id.isNotEmpty &&
        !id.contains('/')) {
      return _directVisit ??= GuestAvatarDiscovery(directAvatar: id);
    }
    if (_signedIn || widget.inHomeNavigation || widget.publicEntry) return null;
    return widget.discovery ?? (_directVisit ??= GuestAvatarDiscovery());
  }

  PublicAvatarPages _entryProfiles() =>
      widget.embeddedPages ??
      (widget.startPrivate
          ? PublicAvatarService.privateEntry(widget.initialAvatarId!)
          : _guestVisit?.pages ??
                (widget.inHomeNavigation && _signedIn
                    ? PublicAvatarService.discovery(memberHome: true)
                    : PublicAvatarService.pages(
                        id: widget.publicEntry
                            ? widget.initialAvatarId ?? ''
                            : null,
                      )));
  late PublicAvatarPages _publicProfiles = _entryProfiles();
  String? _pendingHomeId;
  bool _enterShuffledHome = false;
  AvatarData? _extraHomeRow;
  StreamSubscription<List<AvatarData>?>? _exactHomeRow;

  void _forgetListSelection() {
    _enterShuffledHome = false;
    _pendingHomeId = null;
    _extraHomeRow = null;
    unawaited(_exactHomeRow?.cancel());
    _exactHomeRow = null;
  }

  // A list can point outside the current directory page. Never use a saved
  // list portrait or an owner flag as authorization to render private media.
  Future<void> _includeListTarget(
    OwnerLogin owner,
    String id, {
    required bool lookup,
  }) async {
    final gate = AvatarData.fromMap({'id': id, 'isPublic': false});
    _extraHomeRow = gate;
    if (!lookup) return;
    final pages = PublicAvatarService.pages(id: id);
    final firstPage = Completer<void>();
    late final StreamSubscription<List<AvatarData>?> subscription;
    void update(List<AvatarData>? rows) {
      if (!mounted ||
          currentOwnerLogin() != owner ||
          _exactHomeRow != subscription) {
        return;
      }
      final card = rows
          ?.where((row) => row.id == id && row.isPublic == true)
          .firstOrNull;
      if (rows != null && !firstPage.isCompleted) firstPage.complete();
      setState(() => _extraHomeRow = card ?? gate);
    }

    _exactHomeRow = subscription = pages.results.listen(
      update,
      onError: (Object _) => update(const []),
    );
    // An ID from another page is not necessarily private. Keep the list
    // visible until its initial directory lookup can distinguish the two.
    await firstPage.future.timeout(
      const Duration(seconds: 8),
      onTimeout: () {},
    );
  }

  Future<bool> selectFromList(
    OwnerLogin owner,
    String id, {
    required AvatarData? row,
    required bool fromOwnerList,
    required bool Function() selected,
  }) async {
    bool current() =>
        mounted &&
        widget.inHomeNavigation &&
        _signedIn &&
        currentOwnerLogin() == owner &&
        selected();
    if (!current() || (row != null && row.id != id)) return false;
    final cached = _cachedAvatars.where((a) => a.id == id).firstOrNull;
    final owned = fromOwnerList || row?.userId == owner.uid;
    final publication = row != null && owned
        ? row.isPublic == true
        : row?.isPublic ??
              (fromOwnerList
                  ? OwnerStartSession.forOwner(owner.uid)?.listPublication(id)
                  : null);
    final private =
        _homeOwnerPages?.privateIds.contains(id) == true ||
        _homePrivateCards.containsKey(id) ||
        ((owned || cached == null) && publication == false);
    if (owned && private) _homeOwnerPages?.selectOwned(id);
    final directoryRow = _publicProfiles.initialData
        ?.where((a) => a.id == id)
        .firstOrNull;
    final reuseTarget =
        _extraHomeRow?.id == id &&
        (private ? _extraHomeRow?.isPublic == false : _exactHomeRow != null);
    if (!reuseTarget) {
      _forgetListSelection();
      if (directoryRow == null || private) {
        await _includeListTarget(owner, id, lookup: !private);
        if (!current()) return false;
      }
    }
    final target = private
        ? null
        : _publicProfiles.initialData?.where((a) => a.id == id).firstOrNull ??
              _extraHomeRow ??
              cached;
    final visibilityChanged = private
        ? cached?.isPublic == true
        : cached?.isPublic != target?.isPublic;
    if (cached == null ||
        _currentAvatarId != id ||
        !_hasBeenVisible ||
        visibilityChanged) {
      await prepareHomeTabReturn(
        owner,
        current,
        targetId: id,
        targetRow: target?.isPublic == true ? target : null,
      );
    }
    if (!current()) return false;
    _restorePrivateHome = null;
    _restoreAvatarId = null;
    _startupPageMotion = null;
    web.takeStartupHomeSwipe();
    _visibleSwipe.value = null;
    _incomingHome.value = null;
    _lastHomePage = null;
    _socialOverlayUrl = null;
    _activePanel = null;
    _enterShuffledHome = false;
    _pendingHomeId = id;
    // A previous wheel glide may still belong to the offstage pager.
    // Resolve the ID again at layout if a grant has changed the order.
    final index = _cachedAvatars.indexWhere((a) => a.id == id);
    if (index >= 0) _homePagesKey.currentState?.alignToPage(index);
    return true;
  }

  // The URL is Home now, but the next Flutter frame may still be pending.
  void commitListSelection() {
    final id = _pendingHomeId;
    if (id == null) return;
    final row = _extraHomeRow?.id == id
        ? _extraHomeRow
        : _cachedAvatars.where((entry) => entry.id == id).firstOrNull;
    if (row != null) _rememberHomePage(row);
  }

  /// A tap on the Home tab starts a new order. Opening an explicit avatar
  /// from the list uses its own target and never comes through here.
  Future<void> prepareShuffledHome(
    OwnerLogin owner,
    bool Function() selected,
  ) async {
    final order = MemberHomeOrder();
    final first = order.arrange(_cachedAvatars, (row) => row.id).firstOrNull;
    if (first != null && (first.id != _currentAvatarId || !_hasBeenVisible)) {
      await prepareHomeTabReturn(
        owner,
        selected,
        targetId: first.id,
        targetRow: first.isPublic == true ? first : null,
      );
    }
    if (!mounted || !selected() || currentOwnerLogin() != owner) return;
    _homeOrder = order;
    final rows = order.arrange(_cachedAvatars, (row) => row.id);
    final target =
        rows.where((row) => row.id == first?.id).firstOrNull ??
        rows.firstOrNull;
    _restoreAvatarId = null;
    _restorePrivateHome = null;
    _startupPageMotion = null;
    web.takeStartupHomeSwipe();
    _enterShuffledHome = true;
    _pendingHomeId = target?.id;
    _homeEntryId = target?.id;
    _visibleSwipe.value = null;
    _incomingHome.value = null;
    _lastHomePage = null;
    _socialOverlayUrl = null;
    _activePanel = null;
    // The target becomes page zero. Its old index could be the last page
    // and would misdirect a wheel event on the first frame after the tap.
    _homePagesKey.currentState?.alignToPage(0);
  }

  /// Keep the source list visible while the requested Home medium is prepared.
  Future<void> prepareHomeTabReturn(
    OwnerLogin owner,
    bool Function() selected, {
    String? targetId,
    AvatarData? targetRow,
  }) async {
    bool current() => mounted && selected() && currentOwnerLogin() == owner;
    if (!current() || !widget.inHomeNavigation || web.browserIsOffline) return;
    if (targetId == null &&
        _hasBeenVisible &&
        _currentAvatarId != null &&
        _cachedAvatars.any((row) => row.id == _currentAvatarId)) {
      // The IndexedStack still owns the selected page and its media.
      return;
    }
    try {
      final privateId = targetId != null
          ? (targetRow == null ? targetId : null)
          : _restorePrivateHome ??
                (_homePrivateCards.containsKey(_currentAvatarId)
                    ? _currentAvatarId
                    : null);
      if (privateId != null) {
        if (_selectedPreviewId == privateId &&
            _selectedPreview?.available == true) {
          return;
        }
        final warming = _privateSwipeMedia[privateId];
        final ready = _takePreparedPrivate(privateId);
        if (ready != null) {
          _releaseSelectedPreview();
          _selectedPreview = ready;
          _selectedPreviewId = privateId;
          return;
        }
        if (warming != null && warming.lease.active) {
          final prepared = await warming.medium.timeout(
            const Duration(seconds: 8),
            onTimeout: () => null,
          );
          if (!current()) return;
          if (prepared != null &&
              warming.lease.active &&
              prepared.retainVisible(requireAttached: false)) {
            try {
              final ready = await prepared.medium.prepareListFrame(
                () => current() && prepared.current,
              );
              if (ready && current() && prepared.available) {
                _releaseSelectedPreview();
                _selectedPreview = prepared;
                _selectedPreviewId = privateId;
                return;
              }
            } finally {
              if (!identical(_selectedPreview, prepared))
                prepared.finishSwipe();
            }
          }
          if (!current()) return;
        }
        final frame = await PrivateFeedPreview.fromList(
          owner,
          privateId,
          home: true,
          selected: current,
        );
        if (frame == null) return;
        if (!current()) {
          frame.finishSwipe();
          return;
        }
        _releaseSelectedPreview();
        _selectedPreview = frame;
        _selectedPreviewId = privateId;
        return;
      }

      final rows = targetRow != null
          ? [targetRow]
          : _cachedAvatars.isNotEmpty
          ? _cachedAvatars
          : _publicProfiles.initialData ??
                await _publicProfiles.results
                    .timeout(const Duration(seconds: 8))
                    .firstWhere((rows) => rows != null);
      if (!current() || rows == null || rows.isEmpty) return;
      final id =
          targetId ??
          _currentAvatarId ??
          _restoreAvatarId ??
          _guestVisit?.avatarId;
      final row = rows.where((row) => row.id == id).firstOrNull ?? rows.first;
      if (row.isPublic != true) return;
      final photos = _showsPhotos(row);
      final decoded = photos
          ? null
          : web.readyHomeClip(row.id, row.publicationEpoch);
      if (decoded != null) {
        _clipFor(row).remember(decoded);
        return;
      }
      final video = photos || liveVoiceChat || !row.hasFeedVideo
          ? null
          : heroVideoSourceUrl(row.training?['heroVideoUrl']) ??
                await _feedClip(row).timeout(const Duration(seconds: 8));
      if (!mounted || !current()) return;
      final url =
          _currentImage[row.id] ??
          row.imageUrls.firstOrNull ??
          row.avatarImageUrl;
      final release = await prepareListCardMedia(
        context,
        row.id,
        video: video,
        scope: '/home',
        photo: video == null && url != null
            ? _guestVisit?.fullPhoto(url) ?? NetworkImage(url)
            : null,
      );
      if (!current()) release?.call();
    } catch (_) {
      // The card itself owns the error, retry and access-gate UI.
    }
  }

  PublicAvatarPages? get memberDirectory {
    final user = FirebaseAuth.instance.currentUser;
    if (!widget.inHomeNavigation ||
        user == null ||
        user.isAnonymous ||
        _observedAccount != (user.uid, user.metadata.lastSignInTime, true)) {
      return null;
    }
    return _publicProfiles;
  }

  Stream<List<AvatarData>?>? _restoredOwnerRows;
  List<AvatarData>? _openingOwnerRows;
  OwnerCardVisit? get _activeOwnerCard {
    final card = widget.ownerCard;
    return card != null && card.owner == currentOwnerLogin() ? card : null;
  }

  String? _restoreAvatarId;
  StreamSubscription<User?>? _accounts;
  bool _hasBeenVisible = false;
  AvatarData? _preparedHomeAvatar;
  bool _receivedFavoriteDetail = false;
  List<String> _swipeFavorites = const [];
  List<String> _homeFavoriteHints = const [];
  final _favoriteAccessSubs = <String, StreamSubscription<String?>>{};
  final _favoriteWindow = FavoriteAccessWindow();
  final _favoriteAccess = <String, String?>{};
  MemberHomeOwnerPages? _homeOwnerPages;
  MemberHomeOrder? _homeOrder;
  String? _earlyPrivateNeighbor;
  final _homeNeighbor = PrivateHomeNeighbor();
  final _homePrivateCards = <String, AvatarData>{};
  final _homePagesKey = GlobalKey<AvatarMediaPagesState>();
  AvatarMediaPagesState? get previewWheelPager {
    if (!mounted ||
        !widget.deferHomeSwipeHandoff ||
        !_homeSwipeAttached ||
        memberDirectory == null ||
        _pendingHomeId != null ||
        _privateOpen ||
        _activePanel != null ||
        _searchOpen ||
        liveVoiceChat ||
        !TickerMode.valuesOf(context).enabled ||
        ModalRoute.isCurrentOf(context) != true) {
      return null;
    }
    return _homePagesKey.currentState;
  }

  final _homeToolbarKey = GlobalKey();
  final _warmedCaptions = <String, ({FeedHeroLease lease, AvatarData row})>{};
  final _visibleSwipe = _VisibleSwipe();

  void _refreshSwipeCaption(String id) {
    if (_visibleSwipe.value?.to != id) return;
    // A grant can finish during build, after the pager has already reported
    // this card as visible. Read the current grant again on the next build.
    scheduleMicrotask(() {
      if (!mounted || _visibleSwipe.value?.to != id) return;
      if (_signedIn && widget.inHomeNavigation && web.checksHomeWheelFrame) {
        _visibleSwipe.refreshActions();
      } else {
        setState(() {});
      }
    });
  }

  AvatarData? _visibleSwipeRow(String id) {
    final owner = currentOwnerLogin();
    final opening = widget.favoriteOpening;
    final warm = _warmedCaptions[id];
    if (owner != null && _favoriteAccess[id] == 'granted') {
      final profile = PrivateFavoriteAccess.confirmedGallery(owner, id);
      if (profile != null) return AvatarData.fromFeedGrant(id, profile);
    }
    final row =
        _cachedAvatars
            .where((a) => a.id == id && a.isPublic == true)
            .firstOrNull ??
        (warm != null && warm.lease.active ? warm.row : null) ??
        (opening != null && opening.owner == owner
            ? opening.visibleRow(id)
            : null);
    if (row == null ||
        (row.isPublic != true && _favoriteAccess[id] != 'granted')) {
      return null;
    }
    return row;
  }

  void _showSwipeActions(String id, String settled) {
    _visibleSwipe.value = id == settled ? null : (from: settled, to: id);
  }

  Widget _actionsForVisibleCard(AvatarData settled, Widget actions) =>
      ValueListenableBuilder(
        valueListenable: _visibleSwipe,
        child: actions,
        builder: (_, swipe, child) {
          if (swipe == null || swipe.from != settled.id) return child!;
          final row = _visibleSwipeRow(swipe.to);
          if (row == null) return const SizedBox.shrink();
          return _feedActions(
            row,
            inSwipeFeed: true,
            privatePreview: row.isPublic != true,
          );
        },
      );

  ({String origin, List<int> steps, int account})? _startupPageMotion;
  bool _homeSwipeAttached = false;
  String? _restorePrivateHome;
  String? _homePrivateStorageKey;

  void _watchPrivateFavorites(Iterable<String> candidates) {
    final owner = currentOwnerLogin();
    final needed = owner == null || !_signedIn
        ? <String>{}
        : candidates.toSet();
    for (final id
        in _favoriteAccessSubs.keys
            .where((id) => !needed.contains(id))
            .toList()) {
      _favoriteAccessSubs.remove(id)?.cancel();
      _favoriteAccess.remove(id);
      _warmedCaptions.remove(id);
      _homePrivateCards.remove(id);
      _homePreviewKeys.remove(id);
      if (_selectedPreviewId == id) _releaseSelectedPreview();
    }
    if (owner == null) return;
    for (final id in needed) {
      _favoriteAccessSubs.putIfAbsent(
        id,
        () =>
            PrivateFavoriteAccess.watch(
              owner,
              id,
              neighbor: widget.inHomeNavigation ? _homeNeighbor : null,
            ).listen((state) {
              if (!mounted ||
                  currentOwnerLogin() != owner ||
                  !_favoriteAccessSubs.containsKey(id) ||
                  (_favoriteAccess.containsKey(id) &&
                      _favoriteAccess[id] == state))
                return;
              setState(() {
                _favoriteAccess[id] = state;
                if (state == 'granted') {
                  final gallery = PrivateFavoriteAccess.confirmedGallery(
                    owner,
                    id,
                  );
                  _homePrivateCards[id] = gallery == null
                      ? AvatarData.fromMap({'id': id, 'isPublic': false})
                      : AvatarData.fromFeedGrant(id, gallery);
                } else {
                  _warmedCaptions.remove(id);
                  if (_selectedPreviewId == id) _releaseSelectedPreview();
                  _homePreviewKeys.remove(id);
                  if (widget.inHomeNavigation &&
                      _currentAvatarId == id &&
                      _homePrivateCards.containsKey(id) &&
                      (state == null || state == 'error')) {
                    _restorePrivateHome = id;
                  }
                  _homePrivateCards.remove(id);
                }
              });
            }),
      );
    }
  }

  (String?, DateTime?, bool)? _observedAccount;

  String _homeLogin(OwnerLogin owner) => jsonEncode({
    'project': owner.project,
    'uid': owner.uid,
    'login': owner.login,
  });

  // PageController für persistente Scroll-Position
  late PageController _pageController;
  final _incomingHome = ValueNotifier<String?>(null);
  String? get _incomingHomeAvatar => _incomingHome.value;
  double? _lastHomePage;
  VoidCallback? _unbindHomeReload;

  String? _visibleHomePageId;
  String? _homeEntryId;
  bool _homeTabActive = false;
  bool get _isHomeFeed =>
      !widget.publicEntry && (widget.inHomeNavigation || !_signedIn);

  void restartHomeAtCurrentCard() {
    if (!_isHomeFeed || _pendingHomeId != null || _currentAvatarId == null) {
      return;
    }
    _homePagesKey.currentState?.alignToPage(_currentPageIndex);
    setState(() {
      _homeEntryId = _currentAvatarId;
      _startupPageMotion = null;
    });
  }

  ValueNotifier<bool>? _movingPages;

  // Keep the slots under the pointer stable while new neighbours arrive.
  // Always use fresh rows and apply a removal or revocation immediately.
  List<AvatarData> _stableHomeOrder(List<AvatarData> rows) {
    if (_pendingHomeId != null ||
        _cachedAvatars.isEmpty ||
        rows.length < _cachedAvatars.length ||
        _pageController.positions.length != 1) {
      return rows;
    }
    final moving = _pageController.position.isScrollingNotifier;
    if (!moving.value || listEquals(rows, _cachedAvatars)) return rows;
    final byId = {for (final row in rows) row.id: row};
    for (final old in _cachedAvatars) {
      final next = byId[old.id];
      if (next == null || next.isPublic != old.isPublic) return rows;
    }
    if (_movingPages != moving) {
      _movingPages?.removeListener(_finishHomeOrder);
      _movingPages = moving..addListener(_finishHomeOrder);
    }
    return [for (final row in _cachedAvatars) byId[row.id]!];
  }

  void _finishHomeOrder() {
    if (_movingPages?.value != false) return;
    _movingPages?.removeListener(_finishHomeOrder);
    _movingPages = null;
    // Let the pager commit the ID of the completed swipe before renumbering.
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) setState(() {});
    });
    WidgetsBinding.instance.ensureVisualUpdate();
  }

  // PageView's onPageChanged names the page crossing the viewport center. It
  // may already fill the viewport while its final ballistic pixels run.
  String? _rememberHomePage(AvatarData row) {
    final key = _homePrivateStorageKey;
    if (key == null) return null;
    final private =
        row.isPublic != true &&
        (_pendingHomeId == row.id ||
            _homePrivateCards.containsKey(row.id) ||
            (_selectedPreviewId == row.id &&
                _selectedPreview?.available == true));
    if (!private && row.isPublic != true) return null;
    final changed =
        _visibleHomePageId != row.id ||
        (web.getSessionStorage(key) == row.id) != private;
    if (!changed) return private ? '' : row.id;
    if (private) {
      web.setSessionStorage(key, row.id);
      web.removeSessionStorage('$key.public');
    } else {
      web.removeSessionStorage(key);
      web.setSessionStorage('$key.public', row.id);
    }
    final publicId = private ? '' : row.id;
    _visibleHomePageId = row.id;
    web.markVisibleHomePage(key, publicId);
    return publicId;
  }

  String? _readHomeReloadPage(String login) {
    if (!mounted ||
        _homePrivateStorageKey != 'hauau.home.private.$login' ||
        ModalRoute.isCurrentOf(context) == false ||
        !TickerMode.valuesOf(context).enabled)
      return null;
    if (_pendingHomeId != null) {
      commitListSelection();
      return web.getSessionStorage(_homePrivateStorageKey!) == _pendingHomeId
          ? ''
          : _pendingHomeId;
    }
    final visible = _visibleHomePageId;
    final visibleRow = visible == null
        ? null
        : _cachedAvatars.where((row) => row.id == visible).firstOrNull;
    final index =
        _pageController.positions.length == 1 &&
            _pageController.position.hasContentDimensions
        ? _pageController.page?.round()
        : null;
    final row =
        visibleRow ??
        _cachedAvatars.elementAtOrNull(index ?? _currentPageIndex);
    return row == null ? null : _rememberHomePage(row);
  }

  String _readHomeMarks(String id, int epoch, String login) {
    if (!mounted ||
        _homePrivateStorageKey != 'hauau.home.private.$login' ||
        ModalRoute.isCurrentOf(context) == false ||
        !TickerMode.valuesOf(context).enabled) {
      return '';
    }
    final visible = _cachedAvatars.indexWhere(
      (r) => r.id == _visibleHomePageId,
    );
    final index = _cachedAvatars.indexWhere((r) => r.id == id);
    if (visible < 0 || index < 0 || (visible - index).abs() > 1) return '';
    final row = _cachedAvatars[index];
    if (row.isPublic != true || row.publicationEpoch != epoch) {
      return '';
    }
    final marks = _countWindow.livePublicMarks(id);
    final star = _favorites.selection(id);
    return jsonEncode({
      if (marks?.hearts case final hearts?) 'hearts': hearts,
      if (marks?.comments case final comments?) 'count': comments,
      if (marks?.liked case final liked?) 'liked': liked,
      if (star.confirmed) 'favoriteSelected': star.selected,
    });
  }

  void _trackHomeSwipe() {
    if (_pageController.positions.length != 1 ||
        !_pageController.position.isScrollingNotifier.value ||
        !_pageController.position.hasContentDimensions) {
      return;
    }
    final page = _pageController.page;
    if (page == null) return;
    final last = _lastHomePage ?? _currentPageIndex.toDouble();
    _lastHomePage = page;
    if (page == last) return;
    final keepPreview =
        widget.inHomeNavigation &&
        !widget.publicEntry &&
        web.checksHomeWheelFrame &&
        _signedIn;
    final next = homeSwipePreviewPage(
      page,
      last,
      keepPreview ? _currentPageIndex : null,
    );
    final id = next == _currentPageIndex
        ? null
        : _cachedAvatars.elementAtOrNull(next)?.id;
    _incomingHome.value = id;
  }

  StreamSubscription<void>? _startupSwipes;
  int _currentPageIndex = 0;

  // Explorer Timeline State
  Timer? _explorerTimer;
  final _imageTick = ValueNotifier<int>(0);
  final Map<String, List<String>> _explorerImages =
      {}; // avatarId -> eye-active images
  final Map<String, int> _currentIndex = {}; // avatarId -> current index
  final Map<String, String?> _currentImage =
      {}; // avatarId -> current image URL
  String? _socialOverlayUrl; // aktives iFrame
  ({String avatarId, bool pausesVideo})? _activePanel;
  String? _fanclubAvatarId;

  // LRU Cache: Behalte letzte 5 Avatare im Speicher
  static const int _maxCachedAvatars = feedHeroCardCount;
  final List<String> _cachedAvatarIds =
      []; // Queue: Ältester = [0], Neuester = [last]

  // Firestore Listener für aktuellen Avatar (Live-Updates bei Änderungen)

  @override
  void initState() {
    super.initState();
    if (widget.startPrivate) preparePrivateChat();
    final visit = _guestVisit;
    _restoreAvatarId = visit?.avatarId;
    final restored = visit?.pages.initialData?.indexWhere(
      (card) => card.id == _restoreAvatarId,
    );
    if (restored != null && restored >= 0) _currentPageIndex = restored;
    _pageController = PageController(
      initialPage: _currentPageIndex,
      keepPage: false,
      onAttach: (position) {
        // A private access check can finish before the pager first mounts.
        // Restore the selected ID's current index before laying out its page.
        if (!position.hasViewportDimension) {
          _pageController.jumpToPage(_currentPageIndex);
        }
      },
    );
    if (kIsWeb &&
        (widget.inHomeNavigation || (!widget.publicEntry && visit != null))) {
      _pageController.addListener(_trackHomeSwipe);
    }
    if (widget.inHomeNavigation) {
      _startupSwipes = web.startupHomeSwipes.listen((_) {
        if (mounted) setState(() {});
      });
    }
    if (widget.inHomeNavigation) {
      _unbindHomeReload = web.bindHomeReloadPage(
        _readHomeReloadPage,
        _readHomeMarks,
      );
    }
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (widget.embeddedPages != null ||
        _accounts != null ||
        (!widget.inHomeNavigation && !TickerMode.valuesOf(context).enabled)) {
      return;
    }
    _watchFavorites(FirebaseAuth.instance.currentUser);
    _accounts = FirebaseAuth.instance.userChanges().listen(_watchFavorites);
  }

  @override
  void didUpdateWidget(ExploreScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.publicEntry != widget.publicEntry ||
        oldWidget.initialAvatarId != widget.initialAvatarId) {
      _forgetListSelection();
      _clearProfiles();
      _directVisit?.dispose();
      _directVisit = null;
      _restoreAvatarId = null;
      _currentPageIndex = 0;
      _publicProfiles = _entryProfiles();
    }
  }

  String? getCurrentAvatarId() => _currentAvatarId;

  bool isAvatarFavorite(String? avatarId) {
    if (avatarId == null) return false;
    return _favorites.selected(avatarId);
  }

  @override
  void dispose() {
    _movingPages?.removeListener(_finishHomeOrder);
    _unbindHomeReload?.call();
    _forgetListSelection();
    _homeOwnerPages?.dispose();
    _countWindow.clear();
    widget.favoriteSwipeFrame?.finishSwipe();
    widget.favoriteAccessHandoff?.release();
    _releaseSelectedPreview();
    _heroWindow.clear();
    _timelineTimer?.cancel();
    _startupSwipes?.cancel();
    _startupVideoTimeout?.cancel();
    for (final sub in _favoriteAccessSubs.values) {
      sub.cancel();
    }
    if (widget.ownerPreview && widget.initialAvatarId != null) {
      web.leaveOwnerPhoto(widget.initialAvatarId!);
    }
    _directVisit?.dispose();
    final mode = _privateHistory;
    _privateHistory = null;
    if (mode != null) {
      WidgetsBinding.instance.addPostFrameCallback((_) => mode.remove());
    }
    final search = _searchHistory;
    if (search != null) {
      WidgetsBinding.instance.addPostFrameCallback((_) => search.remove());
    }
    _chatExpiry.cancel();
    _localCircleAvatar.dispose();
    _accounts?.cancel();
    _favoriteChanges?.cancel();
    _visibleSwipe.dispose();
    _incomingHome.dispose();
    _pageController.dispose();
    _explorerTimer?.cancel();
    _imageTick.dispose();
    _favorites.dispose();

    super.dispose();
  }

  StreamSubscription<DocumentSnapshot<Map<String, dynamic>>>? _favoriteChanges;
  bool _profileUnavailable = false;
  bool get _favoritesReady => _favorites.ready;

  void _watchFavorites(User? user) {
    if (!mounted) return;
    final account = (
      user?.uid,
      user?.metadata.lastSignInTime,
      user?.isAnonymous == false,
    );
    if (_observedAccount == account) return;
    _countWindow.clear();
    _prepareTimeline(null);
    _timelines.clear();
    if (_observedAccount != null &&
        !widget.publicEntry &&
        (kIsWeb && widget.inHomeNavigation ||
            !widget.inHomeNavigation && _observedAccount!.$3 != account.$3)) {
      _directVisit?.dispose();
      _directVisit = null;
      _clearProfiles();
      _restoreAvatarId = null;
      _currentPageIndex = 0;
      _heroPlayback = Expando<(String?, bool)>();
      _publicProfiles = _entryProfiles();
    }
    if (widget.favoriteAccessHandoff case final transfer?
        when transfer.owner != currentOwnerLogin()) {
      transfer.release();
    }
    _homeEntryId = null;
    _homeOrder = widget.inHomeNavigation && account.$3 && kIsWeb
        ? MemberHomeOrder()
        : null;
    _earlyPrivateNeighbor = null;
    _observedAccount = account;
    if (widget.ownerPreview) {
      _clearProfiles();
      _openingOwnerRows = widget.favoriteOpening?.privateOwnerRows(
        widget.initialAvatarId!,
        currentOwnerLogin(),
      );
      _restoredOwnerRows =
          user != null && !user.isAnonymous && _activeOwnerCard == null
          ? AvatarService().watchPrivateOwnerFeed(
              widget.initialAvatarId!,
              user.uid,
            )
          : null;
    }
    final version = ++_accountVersion;
    _forgetListSelection();
    _incomingHome.value = null;
    _lastHomePage = null;
    _visibleHomePageId = null;
    _visibleSwipe.value = null;
    _warmedCaptions.clear();
    _privateSwipeMedia.clear();
    _homePreviewKeys.clear();
    _releaseSelectedPreview();
    closePrivate();
    _keptChatId = null;
    _privateDrafts.clear();
    _activePanel = null;
    _favoriteChanges?.cancel();
    final session = user == null ? null : OwnerStartSession.forOwner(user.uid);
    _favorites.bind(user);
    _swipeFavorites = const [];
    _profileUnavailable = false;
    _homeNeighbor.select(const []);
    _favoriteWindow.clear();
    _watchPrivateFavorites(const []);
    final owner = currentOwnerLogin();
    _startupPageMotion = null;
    _homeSwipeAttached = false;
    _startupPrivateMedium = null;
    _startupVideoTimeout?.cancel();
    _startupVideoId = null;
    _homeFavoriteHints = widget.inHomeNavigation && owner != null
        ? OwnerStartSession.forOwner(owner.uid)?.favoriteIds ?? const []
        : const [];
    _homePrivateStorageKey =
        widget.inHomeNavigation && owner != null && user?.isAnonymous == false
        ? 'hauau.home.private.${_homeLogin(owner)}'
        : null;
    _restorePrivateHome = _homePrivateStorageKey == null
        ? null
        : web.getSessionStorage(_homePrivateStorageKey!);
    if (_homePrivateStorageKey != null && _restorePrivateHome == null) {
      final saved = web.getSessionStorage('$_homePrivateStorageKey.public');
      if (saved != null && saved.isNotEmpty && !saved.contains('/')) {
        _restoreAvatarId = saved;
      }
    }
    final initial = widget.initialAvatarId;
    if (widget.inHomeNavigation &&
        version == 1 &&
        owner != null &&
        initial != null &&
        initial.isNotEmpty &&
        !initial.contains('/')) {
      _restorePrivateHome = null;
      _pendingHomeId = initial;
      unawaited(_includeListTarget(owner, initial, lookup: true));
    }
    if (_restorePrivateHome case final id?
        when id.isNotEmpty && !id.contains('/')) {
      // Restore only the ID. The same access gate as on a list tap checks
      // it before any private content is displayed.
      if (owner != null) {
        unawaited(_includeListTarget(owner, id, lookup: false));
      }
      _homeNeighbor.select(const [], visible: id);
      _watchPrivateFavorites([id]);
      if (owner != null && web.hasVideoDisk) {
        final hint = web.takeHomeDiskHint(_homeLogin(owner), id);
        if (hint != null) {
          prepareHomeDiskCheck(
            owner,
            id,
            hint,
            () =>
                mounted &&
                _accountVersion == version &&
                (_restorePrivateHome ?? _visibleHomePageId) == id &&
                _homePrivateStorageKey != null &&
                web.getSessionStorage(_homePrivateStorageKey!) == id &&
                currentOwnerLogin() == owner,
          );
        }
      }
    }
    _homeOwnerPages?.dispose();
    _homeOwnerPages = null;
    if (widget.inHomeNavigation && account.$3 && owner != null) {
      _homeOwnerPages =
          MemberHomeOwnerPages.forLogin(owner, restored: _restorePrivateHome)
            ..addListener(() {
              if (mounted &&
                  version == _accountVersion &&
                  currentOwnerLogin() == owner) {
                setState(() {});
              }
            })
            ..start();
      if (kIsWeb &&
          _restorePrivateHome == null &&
          _pendingHomeId == null &&
          _restoreAvatarId != null &&
          !web.browserIsOffline) {
        final hint = privateHomeNeighborHint(
          web.getSessionStorage('hauau.privateGallery.connection.v1'),
          owner,
        );
        if (hint != null && hint != _restoreAvatarId) {
          _earlyPrivateNeighbor = hint;
          _homeNeighbor.select([hint]);
          _watchPrivateFavorites([hint]);
        }
      }
    }
    _heroPhotoIds = session?.heroPhotoIds?.toSet();
    _heroVideoIds = session?.heroVideoIds?.toSet() ?? {};
    _heroWrites.clear();
    final swipeMode = widget.favoriteSwipeMode;
    final access = widget.favoriteAccessHandoff;
    if (swipeMode != null &&
        access != null &&
        access.owner == currentOwnerLogin()) {
      final id = access.target;
      _heroWrites[id] = swipeMode.choice;
      if (swipeMode.choice.photos && swipeMode.clip != null) {
        _videoAwaitingPhoto = (id, swipeMode.clip);
      }
      swipeMode.saved.then((photos) {
        if (mounted &&
            version == _accountVersion &&
            identical(_heroWrites[id], swipeMode.choice)) {
          setState(() {
            _applyHeroMode(id, photos);
            _heroWrites.remove(id);
          });
        }
      });
    }
    _heroGrantScopes.clear();
    _guestModes = null;
    setState(() {});
    if (user == null) {
      SharedPreferences.getInstance().then((prefs) {
        if (mounted && version == _accountVersion)
          setState(() => _guestModes = prefs);
      });
      return;
    }
    bool current() =>
        mounted &&
        version == _accountVersion &&
        FirebaseAuth.instance.currentUser?.uid == user.uid;
    void accept(DocumentSnapshot<Map<String, dynamic>> doc) {
      if (!current() || doc.metadata.isFromCache) return;
      final photoIds = AccountProfileDocuments.heroModeIds(doc, photos: true);
      final videoIds = AccountProfileDocuments.heroModeIds(doc, photos: false);
      if (doc.metadata.hasPendingWrites) {
        if (!setEquals(_heroPhotoIds, photoIds) ||
            !setEquals(_heroVideoIds, videoIds)) {
          setState(() {
            _heroPhotoIds = photoIds;
            _heroVideoIds = videoIds;
          });
        }
        return;
      }
      final firstProfile = !_favoritesReady || _profileUnavailable;
      _profileUnavailable = false;
      final ids = AccountProfileDocuments.favoriteIds(doc);
      final favoriteOrder = widget.inHomeNavigation
          ? [
              for (
                var i = 0;
                i < ids.length;
                i += PublicAvatarService.favoritePageSize
              )
                ...PublicAvatarService.orderedFavoriteIds(
                  ids.skip(i).take(PublicAvatarService.favoritePageSize),
                ),
            ]
          : const <String>[];
      _favorites.acceptProfile(doc);
      // Remember the full membership even when the changed star is already
      // in Home. A later directory or ownership change can move it out.
      final orderChanged =
          !listEquals(_swipeFavorites, favoriteOrder) &&
          !_favoriteWindow.sameOrder(favoriteOrder);
      _swipeFavorites = favoriteOrder;
      if (firstProfile ||
          !setEquals(_heroPhotoIds, photoIds) ||
          !setEquals(_heroVideoIds, videoIds) ||
          orderChanged) {
        setState(() {
          _heroPhotoIds = photoIds;
          _heroVideoIds = videoIds;
        });
      }
    }

    final profiles = AccountProfileDocuments.instance;
    final confirmed = profiles.confirmed(user.uid);
    if (confirmed != null) accept(confirmed);
    _favoriteChanges = profiles
        .watch(user.uid)
        .listen(
          accept,
          onError: (Object _) {
            if (!current()) return;
            _favorites.bind(user);
            setState(() => _profileUnavailable = true);
          },
        );
  }

  Future<void> _toggleFavorite(String avatarId) =>
      _favorites.toggleForViewer(context, avatarId);

  void _syncExplorerImages(AvatarData avatar) {
    final images = avatar.imageUrls;
    final current =
        _currentImage[avatar.id] ??
        widget.ownerCard?.mediaPosition.photoUrl ??
        (widget.ownerPreview
            ? web.ownerReloadPhoto(avatar.id, images)
            : null) ??
        (_guestVisit?.avatarId == avatar.id
            ? _guestVisit?.position.photoUrl
            : null) ??
        (widget.startPrivate ? web.privateReloadPhoto(avatar.id) : null);
    _explorerImages[avatar.id] = images;
    final index = current == null ? -1 : images.indexOf(current);
    _currentIndex[avatar.id] = index < 0 ? 0 : index;
    _currentImage[avatar.id] = images.isEmpty
        ? null
        : images[_currentIndex[avatar.id]!];
  }

  // LRU Cache Management: Füge Avatar hinzu und lösche ältesten wenn Limit erreicht
  void _manageLRUCache(String newAvatarId) {
    // Entferne Avatar aus Liste wenn bereits vorhanden (wird neu hinzugefügt am Ende)
    _cachedAvatarIds.remove(newAvatarId);

    // Füge aktuellen Avatar am Ende hinzu (= zuletzt verwendet)
    _cachedAvatarIds.add(newAvatarId);

    // Wenn Limit überschritten: Lösche ÄLTESTEN Avatar (Index 0)
    if (_cachedAvatarIds.length > _maxCachedAvatars) {
      final oldestAvatarId = _cachedAvatarIds.removeAt(0);

      // Other cards and list portraits can still use the same decoded URL.
      // Release only this card's local position, leaving Flutter's LRU intact.
      _explorerImages.remove(oldestAvatarId);
      _currentIndex.remove(oldestAvatarId);
      _currentImage.remove(oldestAvatarId);
    }
  }

  bool _ownerStorageSource(AvatarData avatar, Object? source) =>
      widget.ownerPreview &&
      avatar.isPublic != true &&
      source is String &&
      Uri.tryParse(source)?.scheme == 'gs';

  bool _showsPhotos(AvatarData avatar) {
    if (!avatar.hasFeedVideo || liveVoiceChat || _heroPlayable(avatar) == false)
      return true;
    return _prefersHeroPhotos(avatar);
  }

  bool _prefersHeroPhotos(AvatarData avatar) {
    return _knownHeroPhotos(avatar.id) ?? false;
  }

  bool? _knownHeroPhotos(String id) {
    final pending = _heroWrites[id];
    if (pending != null) return pending.photos;
    if (widget.embeddedPages != null) return false;
    if (!_heroModeReady) return _restoredHeroPhotos(id);
    if (FirebaseAuth.instance.currentUser == null) {
      return _guestModes?.getBool(HeroMediaPreference.guestKey(id)) ?? false;
    }
    return _heroPhotoIds?.contains(id);
  }

  bool get _heroModeReady =>
      widget.embeddedPages != null ||
      (FirebaseAuth.instance.currentUser == null
          ? _guestModes != null
          : _heroPhotoIds != null);

  bool? _restoredHeroPhotos(String id) {
    final transfer = widget.favoriteAccessHandoff;
    final mode = widget.favoriteSwipeMode;
    if (mode != null &&
        transfer != null &&
        transfer.target == id &&
        transfer.owner == currentOwnerLogin()) {
      return mode.choice.confirmed;
    }
    final visit = _guestVisit;
    if (visit == null) return null;
    if (visit.directAvatar == id ||
        (visit.directAvatar == null && visit.avatarId == id)) {
      if (visit.restoredPhotos != null) return visit.restoredPhotos;
    }
    if (!visit.memberHome) return null;
    return (web.guestFeedResume(id, scope: visit.browserScope)?['photos']
            as bool?) ??
        (_heroVideoIds.contains(id) ? false : null);
  }

  Future<void> _toggleFeedHero(
    AvatarData avatar, {
    bool? targetPhotos,
    String? grantScope,
  }) async {
    if (targetPhotos == null && !_heroModeReady) return;
    _guestVisit?.keepCurrentMediaChoice(avatar.id);
    if (grantScope != null) {
      final previous = _heroGrantScopes[avatar.id];
      if (previous != null && previous != grantScope) {
        web.removeSessionStorage('private.mode.$previous');
      }
      _heroGrantScopes[avatar.id] = grantScope;
    }
    final pending = _heroWrites[avatar.id];
    final choice =
        pending ??
        HeroMediaChoice(
          targetPhotos == null ? _showsPhotos(avatar) : !targetPhotos,
        );
    setState(() {
      choice.photos = targetPhotos ?? !choice.photos;
      _heroWrites[avatar.id] = choice;
      _photoBeforeVideo = avatar.isPublic == true && !choice.photos
          ? avatar
          : null;
      final url = _heroUrl(avatar);
      _videoAwaitingPhoto =
          choice.photos &&
              url != null &&
              avatar.hasFeedVideo &&
              _heroPlayable(avatar) != false
          ? (avatar.id, url)
          : null;
    });
    final visit = _guestVisit;
    final publicScope = avatar.isPublic == true && visit?.memberHome == true
        ? visit?.browserScope
        : null;
    if (publicScope != null) {
      web.pendingPublicFeedMedia(avatar.id, choice.photos, scope: publicScope);
    }
    final privateOwner = widget.ownerPreview && avatar.isPublic != true;
    if (privateOwner) web.ownerMediaPreference(avatar.id, choice.photos);
    if (!choice.photos) _explorerTimer?.cancel();
    // Inside an embed the media choice belongs to the frame only.
    if (widget.embeddedPages != null || pending != null) return;
    final uid = FirebaseAuth.instance.currentUser?.uid;
    final version = _accountVersion;
    final login = publicScope == null ? null : currentOwnerLogin();
    try {
      final saving = choice.persist((photos) {
        if (version != _accountVersion ||
            FirebaseAuth.instance.currentUser?.uid != uid) {
          throw StateError('Account changed');
        }
        return HeroMediaPreference.save(uid, avatar.id, photos);
      });
      await saving;
    } catch (_) {
      if (mounted && version == _accountVersion) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              context.read<LocalizationService>().t(
                'avatars.details.saveFailed',
              ),
            ),
          ),
        );
      }
    } finally {
      if (version == _accountVersion &&
          FirebaseAuth.instance.currentUser?.uid == uid) {
        final scope = _heroGrantScopes.remove(avatar.id);
        if (scope != null &&
            PrivateAvatarScreen.pendingMode(scope) == choice.photos) {
          web.removeSessionStorage('private.mode.$scope');
        }
      }
      if (publicScope != null &&
          version == _accountVersion &&
          currentOwnerLogin() == login) {
        web.pendingPublicFeedMedia(
          avatar.id,
          choice.confirmed,
          scope: publicScope,
          settled: true,
        );
      }
      if (mounted && version == _accountVersion) {
        if (privateOwner) web.ownerMediaPreference(avatar.id, null);
        setState(() {
          _applyHeroMode(avatar.id, choice.confirmed);
          _heroWrites.remove(avatar.id);
        });
      }
    }
  }

  void _applyHeroMode(String id, bool photos) {
    if (photos) {
      _heroPhotoIds?.add(id);
      _heroVideoIds.remove(id);
    } else {
      _heroPhotoIds?.remove(id);
      _heroVideoIds.add(id);
    }
  }

  void _homeContentReady([String? avatarId]) {
    if (!kIsWeb || !widget.inHomeNavigation || !web.hasSectionStart) return;
    final viewer = _observedAccount;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted ||
          viewer != _observedAccount ||
          !TickerMode.valuesOf(context).enabled ||
          ModalRoute.isCurrentOf(context) != true) {
        return;
      }
      if (avatarId != null &&
          (_restorePrivateHome ?? _currentAvatarId) != avatarId) {
        return;
      }
      web.finishSectionStart(homeReady: true);
    });
  }

  void _presentHeroPhoto(AvatarData avatar) {
    _homeContentReady(avatar.id);
    final clip = (avatar.id, _heroUrl(avatar));
    if (_videoAwaitingPhoto != clip) return;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && _videoAwaitingPhoto == clip) {
        setState(() => _videoAwaitingPhoto = null);
      }
    });
  }

  // Explorer Timeline: Starte 2-Sekunden-Loop
  void _startExplorerTimer(String avatarId) {
    _explorerTimer?.cancel();

    final images = _explorerImages[avatarId];
    final avatar = _cachedAvatars.where((a) => a.id == avatarId).firstOrNull;
    if (avatar == null ||
        _videoAwaitingPhoto == (avatar.id, _heroUrl(avatar)) ||
        !_showsPhotos(avatar) ||
        images == null ||
        images.length <= 1)
      return;

    var ready = false;
    var failed = false;
    var next = ((_currentIndex[avatarId] ?? 0) + 1) % images.length;
    void prepare() {
      ready = false;
      failed = false;
      final visit = _guestVisit;
      void onError(Object error, StackTrace? stack) => failed = true;
      final preload = visit != null
          ? visit.precacheGalleryPhoto(
              context,
              avatarId,
              images[next],
              onError: onError,
            )
          : precacheImage(
              NetworkImage(images[next]),
              context,
              onError: onError,
            );
      preload.then((_) => ready = true);
    }

    prepare();

    _explorerTimer = Timer.periodic(const Duration(seconds: 2), (timer) {
      if (!mounted || _currentAvatarId != avatarId || !_showsPhotos(avatar)) {
        timer.cancel();
        return;
      }

      if (!identical(_explorerImages[avatarId], images)) {
        _startExplorerTimer(avatarId);
        return;
      }
      if (!ready) return;
      if (!failed) {
        _currentIndex[avatarId] = next;
        _currentImage[avatarId] = images[next];
        widget.ownerCard?.mediaPosition.photoUrl = images[next];
        if (_guestVisit?.avatarId == avatarId) {
          _guestVisit?.position.photoUrl = images[next];
        }
        _imageTick.value++;
      }
      next = (next + 1) % images.length;
      prepare();
    });
  }

  FavoriteAvatarReturn? _favoriteReturn(OwnerLogin owner, String id) {
    if (widget.ownerPreview) return null;
    return FavoriteAvatarReturn(
      owner,
      id,
      _publicProfiles,
      labels: MaterialLocalizations.of(context),
    );
  }

  Future<void> _selectPublicTab(int index) async {
    if (widget.embeddedPages != null || _openingTab) return;
    if (index == 0 && !widget.publicEntry) {
      restartHomeAtCurrentCard();
      return;
    }
    final nav = Navigator.of(context);
    final route = ModalRoute.of(context);
    _openingTab = true;
    try {
      if (index != 0 &&
          FirebaseAuth.instance.currentUser?.isAnonymous != false) {
        await nav.pushNamed('/sign-in');
        if (FirebaseAuth.instance.currentUser?.isAnonymous != false) return;
      }
      if (!nav.mounted || route?.isCurrent != true) return;
      final owner = currentOwnerLogin();
      final id = widget.initialAvatarId;
      final source =
          index == 2 &&
              owner != null &&
              id != null &&
              widget.publicEntry &&
              !widget.startPrivate &&
              widget.ownerCard == null
          ? _favoriteReturn(owner, id)
          : null;
      if (source != null) {
        if (HomeNavigationScreenState.returnToFavorites(nav, route!, source)) {
          return;
        }
        try {
          if (nav.mounted && route.isCurrent && owner == currentOwnerLogin()) {
            await nav.pushNamed(HomeTabBar.routes[index], arguments: source);
          }
        } finally {
          source.release();
        }
        return;
      }
      if (HomeNavigationScreenState.returnToTab(nav, index)) return;
      await nav.pushNamed(
        index == 0 && FirebaseAuth.instance.currentUser == null
            ? '/'
            : HomeTabBar.routes[index],
      );
    } finally {
      _openingTab = false;
    }
  }

  void _showSearch() {
    if (_searchOpen || widget.embeddedPages != null) return;
    final route = ModalRoute.of(context);
    if (route == null) return;
    final entry = LocalHistoryEntry(
      onRemove: () {
        if (!mounted) return;
        _searchOverlay.hide();
        setState(() => _searchHistory = null);
      },
    );
    setState(() => _searchHistory = entry);
    route.addLocalHistoryEntry(entry);
    _searchOverlay.show();
  }

  Widget _buildSearch(BuildContext context) => CallbackShortcuts(
    bindings: {
      const SingleActivator(LogicalKeyboardKey.escape): () =>
          _searchHistory?.remove(),
    },
    child: Stack(
      children: [
        ModalBarrier(
          color: Colors.transparent,
          onDismiss: () => _searchHistory?.remove(),
          semanticsLabel: MaterialLocalizations.of(
            context,
          ).modalBarrierDismissLabel,
        ),
        AvatarDirectorySearch(
          favorites: _favorites,
          onClose: () => _searchHistory?.remove(),
          onSelect: (id) {
            _searchHistory?.remove();
            if (id == _currentAvatarId) closePrivate();
            if (id != _currentAvatarId) {
              Navigator.of(context).pushNamed(publicFeedPath(id));
            }
          },
          toggleFavorite: _toggleFavorite,
        ),
      ],
    ),
  );

  void _clearProfiles({bool keepImagePosition = false}) {
    _visibleClipRow = null;
    _homeNeighbor.select(const []);
    _countWindow.clear();
    _heroWindow.clear();
    _videoAwaitingPhoto = null;
    _photoBeforeVideo = null;
    _prepareTimeline(null);
    _timelines.clear();
    _chatExpiry.cancel();
    _activePanel = null;
    _restoreAvatarId ??= _currentAvatarId;
    _currentAvatarId = null;
    _cachedAvatars = [];
    _syncCircleNav(null);
    _explorerTimer?.cancel();
    _explorerImages.clear();
    if (!keepImagePosition) _currentImage.clear();
    _currentIndex.clear();
    _cachedAvatarIds.clear();
    _socialOverlayUrl = null;
  }

  void _prepareHomeAvatar(AvatarData? avatar) {
    final cache = widget.videos;
    if (identical(avatar, _preparedHomeAvatar)) return;
    _preparedHomeAvatar = avatar;
    if (cache == null || avatar == null) return;
    if (avatar.setupPhotoUrl case final photo? when photo.isNotEmpty) {
      precacheImage(NetworkImage(photo), context, onError: (_, _) {});
    }
    if (liveVoiceChat || !avatar.hasFeedVideo) return;
    final clip = _feedClip(avatar);
    clip.then((url) {
      if (mounted &&
          identical(avatar, _preparedHomeAvatar) &&
          url != null &&
          url.isNotEmpty) {
        cache.prepare(avatar.id, url);
      }
    }).ignore();
  }

  @override
  Widget build(BuildContext context) {
    final tabActive = TickerMode.valuesOf(context).enabled;
    final visible = tabActive && ModalRoute.isCurrentOf(context) != false;
    if (_isHomeFeed) {
      // Rebase once on entry, never while swiping through the deck.
      if (tabActive && !_homeTabActive) {
        _homeEntryId =
            _pendingHomeId ??
            _restorePrivateHome ??
            _currentAvatarId ??
            _restoreAvatarId;
      }
      _homeTabActive = tabActive;
    }
    // The tab stack owns one bounded Home window for this login. Changing tabs
    // pauses the foreground player but keeps the confirmed neighbours available.
    final prepareMedia =
        visible ||
        (widget.inHomeNavigation &&
            _signedIn &&
            currentOwnerLogin() != null &&
            !web.browserIsOffline);
    if (visible) _hasBeenVisible = true;
    if (!visible) {
      _visibleClipRow = null;
      if (!prepareMedia) {
        _homeNeighbor.select(const []);
        _heroWindow.clear();
        _countWindow.clear();
      }
    }
    void finishStart() {
      if (visible && web.hasHomeStart) _finishGuestStart();
    }

    if (_guestVisit == null) finishStart();
    final profiles = AvatarFeedProfiles(
      pages: _publicProfiles,
      ownerCard: _activeOwnerCard,
      restoredOwnerRows: _restoredOwnerRows,
      initialOwnerRows: _openingOwnerRows,
      builder: (context, snapshot) {
        if (snapshot.connectionState == ConnectionState.active ||
            snapshot.hasError) {
          _openingOwnerRows = null;
        }
        if (!visible) {
          _explorerTimer?.cancel();
          if (!_hasBeenVisible && !prepareMedia) {
            if (widget.inHomeNavigation && _directVisit?.memberHome != true) {
              _prepareHomeAvatar(snapshot.data?.firstOrNull);
            }
            return const SizedBox.shrink();
          }
        }
        if (snapshot.hasData || snapshot.hasError) {
          _receivedFavoriteDetail = true;
        }
        // The live owner query does not depend on the public directory.
        // Begin access checks immediately, even if its first page is still pending.
        final ownedIds = _homeOwnerPages?.privateIds ?? const <String>[];
        final restoringPrivateCard =
            widget.inHomeNavigation &&
            _signedIn &&
            (_pendingHomeId != null ||
                _extraHomeRow != null ||
                _restorePrivateHome != null ||
                _homePrivateCards.containsKey(_currentAvatarId) ||
                ownedIds.isNotEmpty ||
                _swipeFavorites.isNotEmpty ||
                _homeFavoriteHints.isNotEmpty);
        if (snapshot.hasError && !restoringPrivateCard) {
          if (visible) _homeContentReady();
          finishStart();
          _directVisit?.prepare(context, null);
          if (widget.startPrivate) web.dismissPrivateStart();
          _clearProfiles(keepImagePosition: true);
          return Scaffold(
            backgroundColor: Colors.black,
            body: Center(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    snapshot.error is PrivateChatOffline
                        ? context.watch<LocalizationService>().t(
                            'auth.errorNetworkFailed',
                          )
                        : context.watch<LocalizationService>().t(
                            'avatars.errorLoad',
                            params: {
                              'msg': context.watch<LocalizationService>().t(
                                'campaignShop.retryTranslation',
                              ),
                            },
                          ),
                  ),
                  IconButton(
                    onPressed: _publicProfiles.retry,
                    icon: const Icon(Icons.refresh),
                    tooltip: MaterialLocalizations.of(
                      context,
                    ).refreshIndicatorSemanticLabel,
                  ),
                ],
              ),
            ),
          );
        }

        final opening = widget.favoriteOpening;
        final candidate =
            !_receivedFavoriteDetail &&
                opening != null &&
                opening.owner == currentOwnerLogin()
            ? opening.visibleRow(opening.id)
            : null;
        final openingRow = candidate?.isPublic == true ? candidate : null;
        if (!snapshot.hasData && openingRow == null && !restoringPrivateCard) {
          _directVisit?.prepare(context, null);
          _clearProfiles(keepImagePosition: true);
          final id = widget.initialAvatarId;
          if (widget.publicEntry &&
              widget.embeddedPages == null &&
              id != null &&
              !widget.ownerPreview &&
              (widget.favoriteSwipeFrame?.available == true ||
                  PrivateAvatarScreen.hasWarmVisit(id))) {
            finishStart();
            return _privateEntry(id);
          }
          // The guest worker owns the cover until it publishes a live row.
          // Keep the Flutter loader for native visits and the worker fallback.
          if (kIsWeb &&
              !_signedIn &&
              !widget.publicEntry &&
              !widget.inHomeNavigation &&
              web.guestOpening) {
            return const _DelayedGuestStatus();
          }
          if (!widget.publicEntry || widget.ownerCard != null) {
            return Center(
              child: Text(
                context.watch<LocalizationService>().t('creatorAd.loading'),
              ),
            );
          }
          return SizedBox.expand(child: _openingPortrait(loading: true));
        }
        if (widget.embeddedPages != null &&
            (snapshot.data?.length != 1 ||
                snapshot.data!.single.id != widget.initialAvatarId ||
                snapshot.data!.single.isPublic != true ||
                !snapshot.data!.single.offersPrivateChat)) {
          _clearProfiles();
          return const SizedBox.shrink();
        }
        final directoryPage =
            snapshot.data ??
            (_cachedAvatars.length == 1 &&
                    identical(_cachedAvatars.first, openingRow)
                ? _cachedAvatars
                : <AvatarData>[?openingRow]);
        // A private owner snapshot can arrive before the restored public
        // page. Don't let its first row overwrite the selected card.
        final restore = _restoreAvatarId;
        if (widget.inHomeNavigation &&
            restore != null &&
            _restorePrivateHome == null &&
            _pendingHomeId == null &&
            _currentAvatarId == null &&
            !snapshot.hasError &&
            !directoryPage.any((row) => row.id == restore)) {
          if (!_publicProfiles.hasLoadedPage && web.hasHomeStart) {
            return const SizedBox.expand();
          }
          final owner = currentOwnerLogin();
          if (owner != null &&
              !ownedIds.contains(restore) &&
              (!_publicProfiles.hasLoadedPage || _publicProfiles.hasMore)) {
            _pendingHomeId = restore;
            unawaited(_includeListTarget(owner, restore, lookup: true));
          }
        }
        // A public snapshot can lag a visibility change. The confirmed
        // owner query wins and the private grant must be current first.
        var directoryRows =
            ownedIds.isEmpty ||
                !directoryPage.any((row) => ownedIds.contains(row.id))
            ? directoryPage
            : directoryPage.where((row) => !ownedIds.contains(row.id)).toList();
        final extra = _extraHomeRow;
        if (extra != null && !directoryRows.any((row) => row.id == extra.id)) {
          // A private reference contains only an ID until access is confirmed.
          final entry = ownedIds.contains(extra.id) && extra.isPublic == true
              ? AvatarData.fromMap({'id': extra.id, 'isPublic': false})
              : extra;
          directoryRows = [...directoryRows, entry]
            ..sort((a, b) => a.id.compareTo(b.id));
        }
        var avatars = directoryRows;
        String? restoredPrivate;
        bool Function(String)? firstHomeStepPending;
        if (widget.inHomeNavigation && _signedIn) {
          // Hints only start access checks. The current profile and owner
          // query determine which approved private cards actually enter Home.
          final candidates = _favoritesReady
              ? _swipeFavorites
              : _homeFavoriteHints;
          final selectedPrivate =
              _pendingHomeId ?? _restorePrivateHome ?? _currentAvatarId;
          final login = currentOwnerLogin();
          final verifiedOwner =
              login != null &&
              selectedPrivate != null &&
              PrivateFavoriteAccess.confirmedGallery(
                    login,
                    selectedPrivate,
                  )?['isOwner'] ==
                  true;
          // Own private cards belong to the account, even beyond the current
          // public page. The live grant still controls admission to the feed.
          final owned = <String>{
            ...ownedIds,
            if (verifiedOwner) selectedPrivate,
          };
          final ownerIds = owned.toList()..sort();
          final listed = {
            for (final row in directoryRows)
              if (row.isPublic == false) row.id,
          };
          final published = {
            for (final row in directoryRows)
              if (!listed.contains(row.id) && !owned.contains(row.id)) row.id,
          };
          final publicEnd = _publicProfiles.hasMore
              ? directoryPage.lastOrNull?.id
              : null;
          final selected =
              _pendingHomeId ??
              _restorePrivateHome ??
              _currentAvatarId ??
              _restoreAvatarId ??
              directoryRows.firstOrNull?.id ??
              ownerIds.firstOrNull;
          final entry =
              _pendingHomeId ??
              _restorePrivateHome ??
              _homeEntryId ??
              _restoreAvatarId ??
              _currentAvatarId;
          final prefix = {...published, ...listed, ...ownerIds};
          final inPrefix = prefix.contains(selected);
          final publicAhead = inPrefix && selected != null
              ? published
                    .where((id) => id.compareTo(selected) > 0)
                    .take(feedHeroLookahead)
                    .length
              : 0;
          final window = _favoriteWindow.select(
            publicAhead == feedHeroLookahead ? const [] : candidates,
            inPrefix ? null : selected,
            (id) => _favoriteAccess[id],
            prefix: prefix,
          );
          // A still-unresolved predecessor may be the previous swipe. Keep
          // the public/owner prefix reachable once this window reaches it.
          final shortList =
              _favoriteWindow.additionalCount <= feedHeroCardCount;
          final includePrefix = shortList || inPrefix || window.reachesStart;
          bool candidate(String id) =>
              _favoriteAccess[id] == null || _favoriteAccess[id] == 'granted';
          final nearby = memberHomeNeighborIds(
            includePrefix ? directoryRows : const [],
            includePrefix ? ownerIds.where(candidate) : const [],
            window.candidates,
            selected,
            preferPrevious: web.checksHomeWheelFrame,
            entry: entry,
            order: _homeOrder,
          ).toList();
          if (_homeOwnerPages?.awaitingFirstPage != true) {
            _earlyPrivateNeighbor = null;
          }
          final early = _earlyPrivateNeighbor;
          _homeNeighbor.select(
            prepareMedia && web.supportsPrivateGallerySurface
                ? [?early, ...nearby.where((id) => id != early)]
                : const [],
            visible: prepareMedia ? selected : null,
            retain: prepareMedia && web.checksHomeWheelFrame
                ? homeRetained(
                    _cachedAvatars,
                    _currentPageIndex,
                  ).map((row) => row.id)
                : const [],
          );
          _watchPrivateFavorites(
            {
              ...window.watch,
              ...ownerIds,
              ?early,
              ?_restorePrivateHome,
              if (listed.contains(selected)) selected!,
              if (directoryRows.length <= feedHeroCardCount) ...listed,
              ...nearby.where(listed.contains),
            }.where(
              (id) =>
                  id.isNotEmpty && !id.contains('/') && !published.contains(id),
            ),
          );
          if (kIsWeb && visible && includePrefix && !web.browserIsOffline) {
            firstHomeStepPending = (entry) =>
                _homeOwnerPages?.firstStepPending(
                  entry: entry,
                  directory: directoryRows,
                  favorites: window.candidates,
                  watching: _favoriteAccessSubs.containsKey,
                  access: _favoriteAccess,
                  order: _homeOrder,
                ) ??
                false;
          }
          if (_restorePrivateHome case final id? when visible) {
            final state = _favoriteAccess[id];
            final eligible =
                _swipeFavorites.contains(id) ||
                owned.contains(id) ||
                listed.contains(id);
            final pending =
                !published.contains(id) &&
                (eligible
                    ? state == null
                    : !_favoritesReady || _homeOwnerPages?.waiting == true);
            // The authorized startup card is already on screen. Mounting a
            // different page underneath would also start that page's player.
            if (state == null &&
                !published.contains(id) &&
                !_profileUnavailable &&
                !web.browserIsOffline &&
                web.hasVisiblePrivateHomeStart(id)) {
              return const SizedBox.expand();
            }
            // Wait offscreen only when a verified browser frame actually
            // covers the viewport. Otherwise mount the real gate immediately.
            if (pending && listed.contains(id)) restoredPrivate = id;
            if ((eligible && _homePrivateCards.containsKey(id)) ||
                published.contains(id)) {
              restoredPrivate = id;
              _restorePrivateHome = null;
            } else if (pending || state == 'error') {
              // Flutter can draw while the worker is preparing this private
              // card. Keep its selection and let a valid handoff finish.
              if (state == 'error' ||
                  _profileUnavailable ||
                  web.browserIsOffline ||
                  !web.isRestoringPrivateHome(id)) {
                web.dismissPrivateGalleryStart(id, homeOnly: true);
              }
            } else {
              _restorePrivateHome = null;
              web.dismissPrivateGalleryStart(id, homeOnly: true);
              if (_homePrivateStorageKey != null)
                web.removeSessionStorage(_homePrivateStorageKey!);
            }
          }
          // Only a selected destination may need a password/error gate.
          // Directory references alone are not usable swipe neighbours.
          final combined = memberHomeCards(
            includePrefix
                ? [
                    for (final row in directoryRows)
                      if (row.isPublic == true ||
                          _homePrivateCards.containsKey(row.id) ||
                          row.id == selectedPrivate)
                        row,
                  ]
                : const [],
            includePrefix ? ownerIds : const [],
            !_favoritesReady
                ? const []
                : shortList
                ? window.candidates
                : window.reachable,
            _homePrivateCards,
          );
          avatars = _homeOrder?.arrange(combined, (row) => row.id) ?? combined;
          if (visible && avatars.isEmpty) {
            final checkingOwned = owned.any(
              (id) => _favoriteAccess[id] == null,
            );
            if (!checkingOwned) {
              _homeOwnerPages?.prepare(
                null,
                publicEnd: publicEnd,
                lookahead: 1,
              );
            }
            if (checkingOwned ||
                (!snapshot.hasData && !snapshot.hasError) ||
                _homeOwnerPages?.waiting == true ||
                _favoriteAccessSubs.keys.any(
                  (id) => _favoriteAccess[id] == null,
                )) {
              return const Center(child: CircularProgressIndicator());
            }
          }
        }
        if (visible && _enterShuffledHome && avatars.isNotEmpty) {
          // A direct visit to the list can precede the first feed snapshot.
          // A revoked selection can also disappear during media preparation.
          if (!avatars.any((row) => row.id == _pendingHomeId)) {
            _pendingHomeId = avatars.first.id;
          }
          _enterShuffledHome = false;
        }
        var requested = visible ? _pendingHomeId : null;
        if (requested == null &&
            visible &&
            widget.inHomeNavigation &&
            avatars.isNotEmpty &&
            _guestVisit?.memberHome == true) {
          final swipe = web.takeStartupHomeSwipe(
            wheelOnly: widget.deferHomeSwipeHandoff,
          );
          if (swipe != null) {
            final previous = _startupPageMotion;
            final origin =
                previous?.origin ??
                swipe.avatar ??
                restoredPrivate ??
                _restorePrivateHome ??
                _currentAvatarId ??
                _restoreAvatarId ??
                avatars.first.id;
            _startupPageMotion = (
              origin: origin,
              steps: [...?previous?.steps, ...swipe.steps],
              account: _accountVersion,
            );
          }
          if (_startupPageMotion case final motion?) {
            if (avatars.any((row) => row.id == motion.origin)) {
              requested = motion.origin;
            } else if (motion.origin != _restorePrivateHome &&
                _publicProfiles.hasLoadedPage &&
                !_publicProfiles.hasMore &&
                _favoritesReady &&
                _homeOwnerPages?.waiting != true) {
              // Access was declined or the origin was removed.
              _startupPageMotion = null;
            }
          }
        }
        requested ??= restoredPrivate;
        if (requested != null && avatars.any((row) => row.id == requested)) {
          _pendingHomeId = null;
        } else {
          requested = null;
        }
        final previousId =
            requested ??
            _currentAvatarId ??
            _restoreAvatarId ??
            (_guestVisit == null
                ? null
                : web.guestFeedSelected(_guestVisit!.browserScope));
        // The HTML startup gesture and browser selection can resolve later
        // than the directory. Use that actual card as the first page.
        if (_isHomeFeed && avatars.isNotEmpty) {
          final entry =
              requested ??
              (_currentAvatarId == null ? previousId : null) ??
              _homeEntryId ??
              previousId;
          if (entry != null && avatars.any((row) => row.id == entry)) {
            _homeEntryId = entry;
          } else {
            _homeEntryId = avatars.first.id;
          }
          final ordered = _stableHomeOrder(
            homeEntryFirst(avatars, _homeEntryId, (row) => row.id),
          );
          avatars = listEquals(ordered, _cachedAvatars)
              ? _cachedAvatars
              : ordered;
        }
        if (!identical(avatars, _cachedAvatars) || requested != null) {
          final restoring = _restoreAvatarId != null;
          _cachedAvatars = avatars;
          _restoreAvatarId = null;
          final ids = avatars.map((a) => a.id).toSet();
          _timelines.removeWhere((id, _) => !ids.contains(id));
          _privateDrafts.removeWhere((id, _) => !ids.contains(id));
          _explorerImages.removeWhere((id, _) => !ids.contains(id));
          _currentImage.removeWhere((id, _) => !ids.contains(id));
          _currentIndex.removeWhere((id, _) => !ids.contains(id));
          _cachedAvatarIds.removeWhere((id) => !ids.contains(id));
          if (!ids.contains(previousId)) _socialOverlayUrl = null;
          if (avatars.isEmpty) {
            _clearProfiles();
            _restoreAvatarId = null;
            _currentPageIndex = 0;
          } else {
            final found = avatars.indexWhere((a) => a.id == previousId);
            final target = found >= 0
                ? found
                : _isHomeFeed && _currentAvatarId == null
                ? 0
                : _currentPageIndex.clamp(0, avatars.length - 1);
            final reposition =
                restoring ||
                requested != null ||
                target != _currentPageIndex ||
                (previousId != null && found < 0);
            if (visible && requested != null && widget.inHomeNavigation) {
              _adoptPreparedPrivate(avatars[target].id);
            }
            _currentPageIndex = target;
            _currentAvatarId = avatars[target].id;
            final visit = _guestVisit;
            final discovery = visit?.memberHome == true ? null : visit;
            final id = avatars[target].id;
            discovery?.select(
              id,
              favoriteDetailConfirmed:
                  snapshot.hasData &&
                  avatars[target].isPublic == true &&
                  opening != null &&
                  opening.id == id &&
                  opening.owner == currentOwnerLogin(),
            );
            for (final avatar in avatars) {
              _syncExplorerImages(avatar);
            }
            discovery?.prepare(
              context,
              avatars,
              feedWindow: !widget.publicEntry,
            );
            WidgetsBinding.instance.addPostFrameCallback((_) {
              if (!mounted ||
                  !identical(_cachedAvatars, avatars) ||
                  target != _currentPageIndex ||
                  !_pageController.hasClients) {
                return;
              }
              if (reposition && _pageController.page != target.toDouble()) {
                final pager = _homePagesKey.currentState;
                if (pager == null) {
                  _pageController.jumpToPage(target);
                } else {
                  pager.alignToPage(target, keepSteps: requested == null);
                }
              }
              _loadUpcomingPages(target, directoryPage);
            });
          }
        }
        if (_currentAvatarId case final id?) {
          if (visible &&
              _explorerTimer?.isActive != true &&
              (_explorerImages[id]?.length ?? 0) > 1) {
            _startExplorerTimer(id);
          }
        }

        if (avatars.isEmpty) {
          _countWindow.clear();
          _heroWindow.clear();
          finishStart();
          if (widget.startPrivate) web.dismissPrivateStart();
          if (widget.ownerTestView case final ownerTest?) return ownerTest;
          if (widget.embeddedPages != null) return const SizedBox.shrink();
          if (widget.publicEntry && widget.initialAvatarId != null) {
            return _privateEntry(widget.initialAvatarId!);
          }
          if (visible) _homeContentReady();
          return HomeDirectoryIntro(
            confirmedEmpty: true,
            showSignIn: FirebaseAuth.instance.currentUser == null,
          );
        }

        final current = avatars[_currentPageIndex];
        if (visible && !identical(current, _visibleClipRow)) {
          _visibleClipRow = current;
          _feedClips[current]?.retryFailure();
        }
        bool directoryGallery(AvatarData row) =>
            !widget.ownerPreview && row.isPublic == false;
        bool awaitingGallery(AvatarData row) =>
            directoryGallery(row) && !_homePrivateCards.containsKey(row.id);
        if (visible && !widget.publicEntry) {
          _countWindow.update(
            _countRows(
              avatars,
              _currentPageIndex,
            ).where((row) => !awaitingGallery(row)).map((row) => row.id),
            private: _homePrivateCards.containsKey,
          );
        }
        if (prepareMedia && !widget.publicEntry) {
          final neighbors =
              (widget.inHomeNavigation && _signedIn) || (kIsWeb && !_signedIn)
              ? homeFeedNeighbors(
                  avatars,
                  _currentPageIndex,
                  preferPrevious:
                      widget.inHomeNavigation &&
                      _signedIn &&
                      web.checksHomeWheelFrame,
                )
              : upcomingFeedHeroes(avatars, _currentPageIndex);
          final next = neighbors.where((row) => !awaitingGallery(row));
          // Only the merged deck knows where private cards occur. Hand the
          // public reader the public subset of these exact three positions.
          if (visible &&
              widget.inHomeNavigation &&
              _signedIn &&
              web.checksHomeWheelFrame) {
            final viewer = currentOwnerLogin();
            if (viewer != null && viewer.login != null) {
              web.setHomeVideoWindow(
                _homeLogin(viewer),
                current.isPublic == true ? current.id : '',
                [
                  for (final row in next)
                    if (row.isPublic == true) row.id,
                ],
              );
            }
          }
          if (visible && _privateSwipeMedia.containsKey(current.id)) {
            _adoptPreparedPrivate(current.id);
          }
          final rows = {
            if (current.isPublic == true ||
                (!visible &&
                    !_hasBeenVisible &&
                    _homePrivateCards.containsKey(current.id)))
              current.id: current,
            for (final row in next) row.id: row,
          };
          _prepareUpcoming(rows.keys, (id) => rows[id]);
        }
        if (!visible && !_hasBeenVisible) return const SizedBox.shrink();
        if (visible &&
            widget.ownerPreview &&
            current.isPublic == true &&
            widget.initialAvatarId == current.id &&
            Uri.tryParse(
                  ModalRoute.of(context)?.settings.name ?? '',
                )?.queryParameters['view'] ==
                'owner') {
          // A published avatar on a shared owner link uses the public playback
          // session, including its decoder and the next document's warm start.
          final account = _accountVersion;
          WidgetsBinding.instance.addPostFrameCallback((_) {
            if (!mounted ||
                account != _accountVersion ||
                ModalRoute.isCurrentOf(context) != true ||
                !_cachedAvatars.any(
                  (row) => row.id == current.id && row.isPublic == true,
                ))
              return;
            Navigator.of(context).pushReplacementNamed(
              publicFeedPath(current.id),
              arguments: widget.favoriteOpening,
            );
          });
        }
        _syncCircleNav(_signedIn && current.hasCircles ? current.id : null);
        final visit = _guestVisit;
        final personalHome = widget.inHomeNavigation && _signedIn;
        if (visible && personalHome) {
          final upcoming = directoryPage
              .where((card) => card.id.compareTo(current.id) > 0)
              .take(feedHeroLookahead);
          final bound = upcoming.length == feedHeroLookahead
              ? upcoming.last.id
              : _publicProfiles.hasMore
              ? directoryPage.lastOrNull?.id
              : null;
          _homeOwnerPages?.prepare(
            current.id,
            publicEnd: bound,
            lookahead: feedHeroLookahead,
          );
        }
        final currentPrivate = personalHome && directoryGallery(current);
        if (visible && visit != null && visit.memberHome) {
          if (!currentPrivate) visit.select(current.id);
          visit.prepare(
            context,
            currentPrivate ? null : directoryRows,
            feedWindow: true,
          );
        }
        final storageKey = _homePrivateStorageKey;
        if (visible && storageKey != null && _restorePrivateHome == null) {
          final previousPrivate = web.getSessionStorage(storageKey);
          final shownId = _visibleHomePageId;
          final shown = shownId == null || requested != null
              ? current
              : avatars.where((row) => row.id == shownId).firstOrNull ??
                    current;
          if (previousPrivate != null && previousPrivate != shown.id) {
            web.dismissPrivateGalleryStart(previousPrivate, homeOnly: true);
          }
          _rememberHomePage(shown);
        }
        _prepareTimeline(
          visible && !currentPrivate && !directoryGallery(current)
              ? _timelineFor(current)
              : null,
        );
        final awaitingHomeNeighbors =
            personalHome &&
            (!_publicProfiles.hasLoadedPage ||
                !_favoritesReady ||
                _homeOwnerPages?.waiting == true ||
                _favoriteAccessSubs.keys.any(
                  (id) => _favoriteAccess[id] == null,
                ));
        final pageAccount = _accountVersion;
        final homeWheel =
            kIsWeb &&
            personalHome &&
            !widget.publicEntry &&
            web.checksHomeWheelFrame;
        final wheelOwner = homeWheel && visible ? currentOwnerLogin() : null;
        final homeViewer = wheelOwner != null && wheelOwner.login != null
            ? _homeLogin(wheelOwner)
            : null;
        final guestWheel =
            kIsWeb &&
            visible &&
            !_signedIn &&
            !widget.publicEntry &&
            !widget.inHomeNavigation &&
            web.checksGuestWheelFrame;
        int? galleryProof(AvatarData row) =>
            wheelOwner != null &&
                directoryGallery(row) &&
                web.supportsPrivateGallerySurface &&
                _favoriteAccess[row.id] == 'granted'
            ? PrivateFavoriteAccess.mediaProof(wheelOwner, row.id)
            : null;
        Key homePageKey(int index) {
          final row = avatars[index];
          return ValueKey((
            pageAccount,
            row.id,
            row.isPublic,
            row.publicationEpoch,
          ));
        }

        Widget pagedFeed(Widget currentBody) => AvatarMediaPages(
          key: personalHome || !_signedIn ? _homePagesKey : null,
          controller: _pageController,
          index: _currentPageIndex,
          itemCount: avatars.length,
          pageKey: personalHome && kIsWeb ? homePageKey : null,
          waitingForWheelFile: homeViewer == null
              ? null
              : (index) {
                  final row = avatars[index];
                  if (directoryGallery(row) &&
                      web.supportsPrivateGallerySurface) {
                    if (galleryProof(row) == null) return true;
                    return _homePreviewKeys[row.id]
                        ?.currentState
                        ?.waitingForFile;
                  }
                  if (row.isPublic != true || !row.hasFeedVideo) return false;
                  // At gesture start the request may not have begun yet.
                  // At the deadline only a confirmed download extends the wait.
                  return web.wheelVideoLoading(row.id, homeViewer)
                      ? true
                      : null;
                },
          paintWheelNeighbors: homeWheel,
          homeWheelInput: personalHome,
          nativeHomeScroll:
              personalHome &&
              visible &&
              !_privateOpen &&
              !_searchOpen &&
              _activePanel == null &&
              _socialOverlayUrl == null &&
              !liveVoiceChat &&
              web.supportsHomeScrollEnd,
          wheelPhase: personalHome ? web.homeInputPhase : web.avatarWheelPhase,
          atHomeEntry: _isHomeFeed && current.id == _homeEntryId,
          cancelWheelPreview: homeViewer == null
              ? web.cancelGuestWheel
              : _cancelHomeWheel,
          wheelTarget: guestWheel || homeViewer != null
              ? (from, to) {
                  final row = avatars[to];
                  if (pageAccount != _accountVersion ||
                      _signedIn != personalHome ||
                      _currentAvatarId != avatars[from].id ||
                      liveVoiceChat ||
                      (guestWheel && _prefersHeroPhotos(row)) ||
                      _activePanel != null ||
                      _searchOpen ||
                      _privateOpen ||
                      ModalRoute.isCurrentOf(context) == false) {
                    return null;
                  }
                  if (homeViewer != null) {
                    if (currentOwnerLogin() != wheelOwner) return null;
                    if (directoryGallery(row) &&
                        web.supportsPrivateGallerySurface) {
                      // Keep the same wheel request through the first grant.
                      // The frame itself must match the current proof below.
                      final identity = (homePageKey(from), homePageKey(to));
                      final proof = galleryProof(row);
                      if (proof == null)
                        return (identity: identity, ready: false);
                      if (_homeMedia.hasFrame(
                        wheelOwner!,
                        row.id,
                        _homePrivatePhotos(row.id),
                      )) {
                        return (identity: identity, ready: true);
                      }
                      final entry = _privateSwipeMedia[row.id];
                      final prepared = entry?.lease.active == true
                          ? entry!.medium
                          : null;
                      final state = _homePreviewKeys[row.id]?.currentState;
                      if (_privateWheel != state) {
                        _privateWheel?.cancelHomeWheel();
                        _privateWheel = state;
                      }
                      return (
                        identity: identity,
                        ready: state?.prepareHomeWheel(proof, prepared) == true,
                      );
                    }
                  }
                  if (row.isPublic != true || !row.hasFeedVideo) return null;
                  final url = _heroUrl(row);
                  final playable = _heroPlayable(row);
                  if (homeViewer != null) {
                    final identity = (homePageKey(from), homePageKey(to));
                    final photos = _knownHeroPhotos(row.id);
                    if (photos == null || _heroWrites.containsKey(row.id)) {
                      return (identity: identity, ready: false);
                    }
                    if (photos ||
                        playable == false ||
                        _feedClips[row]?.failed == true) {
                      _cancelHomeWheel();
                      return (identity: identity, ready: true);
                    }
                    if (url == null) return (identity: identity, ready: false);
                    if (_keepSwipePlayer(row.id, url)) {
                      web.cancelHomeWheel();
                      return (
                        identity: identity,
                        ready:
                            _feedVideos?.prepareHomeWheel(row.id, url, row) ==
                            true,
                      );
                    }
                    // A missing JS decoder and a decoded still do not confirm
                    // motion. Require both the lease and Flutter's matching row.
                    return (
                      identity: identity,
                      ready:
                          web.homeWheelReady(
                                row.id,
                                row.publicationEpoch,
                                url,
                                homeViewer,
                              ) ==
                              true &&
                          playable == true,
                    );
                  }
                  // Mac Safari can prime the next decoder while PageView
                  // moves. Never hold the gesture for metadata or a frame.
                  if (web.primesGuestWheelVideo) {
                    if (_knownHeroPhotos(row.id) == false && url != null) {
                      web.guestWheelReady(row.id, row.publicationEpoch, url);
                    }
                    return null;
                  }
                  final ready = web.guestWheelReady(
                    row.id,
                    row.publicationEpoch,
                    url,
                  );
                  final fallback =
                      _guestFallbackFrame[row] ==
                      (pageAccount, _feedImageUrl(row));
                  return (
                    identity: (homePageKey(from), homePageKey(to)),
                    ready:
                        ready ??
                        (playable == true ||
                            (playable == false && fallback) ||
                            _feedClips[row]?.failed == true),
                  );
                }
              : null,
          scrollable: !_privateOpen,
          awaitingPreviousPage:
              personalHome && _homeEntryId == null && awaitingHomeNeighbors,
          awaitingNextPage:
              personalHome &&
              (awaitingHomeNeighbors || _publicProfiles.hasMore),
          canReplayStartupStep: personalHome && kIsWeb
              ? (from, to) => _readyForStartupSwipe(avatars[from], avatars[to])
              : null,
          takeStartupSteps:
              !personalHome ||
                  !kIsWeb ||
                  !visible ||
                  (widget.deferHomeSwipeHandoff && homeViewer == null) ||
                  (_homeSwipeAttached && _startupPageMotion == null)
              ? null
              : () {
                  // Keep both capture and the original step until its direct
                  // neighbor is known. A later grant rebuilds this same pager.
                  if (firstHomeStepPending?.call(current.id) == true) {
                    return null;
                  }
                  if (!_homeSwipeAttached &&
                      (avatars.length > 1 || !awaitingHomeNeighbors)) {
                    _homeSwipeAttached = web.releaseStartupHomeSwipeCapture(
                      wheelOnly: widget.deferHomeSwipeHandoff,
                    );
                  }
                  final motion = _startupPageMotion;
                  if (motion == null || motion.origin != current.id)
                    return null;
                  _startupPageMotion = null;
                  return motion.account == _accountVersion
                      ? motion.steps
                      : null;
                },
          onVisiblePageChanged: (i) {
            if (!visible || _pendingHomeId != null || i >= avatars.length)
              return;
            final row = avatars[i];
            final id = row.id;
            if (personalHome) {
              if (_rememberHomePage(row) == '') {
                _homePreviewKeys[id]?.currentState?.rememberHomeSelection();
              }
            } else if (kIsWeb && !widget.publicEntry && !_signedIn) {
              web.markVisibleGuestPage(id);
            }
            _showSwipeActions(id, current.id);
          },
          onSettled: (index) {
            if (!visible ||
                _pendingHomeId != null ||
                index >= avatars.length ||
                _cachedAvatars.elementAtOrNull(index)?.id !=
                    avatars[index].id) {
              return;
            }
            _restorePrivateHome = null;
            _incomingHome.value = null;
            _lastHomePage = null;
            _currentPageIndex = index; // Position speichern
            _homeOrder?.reached(_cachedAvatars, index);
            _visibleSwipe.value = null;
            final avatarId = _cachedAvatars[index].id;
            final previous = _currentAvatarId;
            if (_extraHomeRow?.id == previous &&
                previous != avatarId &&
                _extraHomeRow?.isPublic != true &&
                !_homePrivateCards.containsKey(previous)) {
              _forgetListSelection();
            }
            if (personalHome &&
                previous != null &&
                previous != avatarId &&
                _homePrivateCards.containsKey(previous)) {
              web.dismissPrivateGalleryStart(previous, homeOnly: true);
            }
            if (avatarId != _currentAvatarId) {
              _adoptPreparedPrivate(avatarId);
              if (_videoAwaitingPhoto?.$1 != avatarId) {
                _videoAwaitingPhoto = null;
              }
              if (_photoBeforeVideo?.id != avatarId) _photoBeforeVideo = null;
            }
            _activePanel = null;
            _currentAvatarId = avatarId;
            _circleNav.value = _signedIn && _cachedAvatars[index].hasCircles
                ? avatarId
                : null;
            if (!_homePrivateCards.containsKey(avatarId)) {
              _guestVisit?.select(avatarId);
              _guestVisit?.prepare(
                context,
                directoryRows,
                feedWindow: !widget.publicEntry,
              );
            }
            _loadUpcomingPages(index, directoryPage, swiped: true);
            widget.onCurrentAvatarChanged?.call(avatarId);

            // LRU Cache Management
            _manageLRUCache(avatarId);

            // Timeline laden & starten (nur wenn noch nicht geladen)
            _startExplorerTimer(avatarId);

            // Nur setState für das Herz-Icon, nicht den ganzen PageView
            if (mounted) setState(() {});
          },
          itemBuilder: (context, index) {
            final avatar = avatars[index];
            Widget preview(BuildContext context) => avatar.id == current.id
                ? currentBody
                : directoryGallery(avatar)
                ? _privateSwipePreview(avatar.id) ??
                      const ColoredBox(color: Colors.black)
                : _buildAvatarPage(avatar).body;
            if (!kIsWeb || !_isHomeFeed) return preview(context);
            return _HomeNeighborPreview(
              id: avatar.id,
              incoming: _incomingHome,
              builder: preview,
            );
          },
        );
        if (directoryGallery(current)) {
          if (!web.isRestoringPrivateHome(current.id)) finishStart();
          return _privateEntry(
            current.id,
            pages: widget.publicEntry ? null : pagedFeed,
          );
        }
        // A verified owner row can carry a directly playable URL. Storage
        // references and an incoming private frame use the live gallery grant.
        // Both readers supply the same fullscreen page and controls.
        if (widget.ownerPreview && current.isPublic != true) {
          final photos = _showsPhotos(current);
          final source = photos
              ? current.setupPhotoUrl
              : current.training?['heroVideoUrl'];
          if (source == null || _ownerStorageSource(current, source)) {
            return _privateEntry(current.id, ownerRow: current);
          }
        }
        return _buildFullscreenAvatarPage(
          current,
          pages: widget.publicEntry ? null : pagedFeed,
        );
      },
    );
    final directory = OverlayPortal(
      controller: _searchOverlay,
      overlayChildBuilder: _buildSearch,
      child: profiles,
    );
    if (widget.onClose case final close?) {
      return PopScope(
        canPop: false,
        onPopInvokedWithResult: (didPop, _) {
          if (!didPop) close();
        },
        child: Stack(
          fit: StackFit.expand,
          children: [
            directory,
            Align(
              alignment: Alignment.bottomCenter,
              child: CircleNavigation(avatar: _localCircleAvatar),
            ),
            if (!_privateOpen && _activePanel == null && !_searchOpen)
              PositionedDirectional(
                start: 0,
                top: 0,
                child: SafeArea(
                  child: BackButton(color: Colors.white, onPressed: close),
                ),
              ),
          ],
        ),
      );
    }
    final nav =
        widget.embeddedPages != null ||
            widget.inHomeNavigation ||
            FirebaseAuth.instance.currentUser?.isAnonymous != false
        ? null
        : HomeTabBar(selected: 0, onSelect: _selectPublicTab);
    final bottom = widget.inHomeNavigation || widget.embeddedPages != null
        ? null
        : CircleNavigation(avatar: _localCircleAvatar, navigation: nav);
    if (widget.publicEntry)
      return Scaffold(body: directory, bottomNavigationBar: bottom);
    return Scaffold(
      key: _homeScaffold,
      bottomNavigationBar: bottom,
      drawer: const AppDrawer(),
      body: Stack(
        fit: StackFit.expand,
        children: [
          directory,
          if (_activePanel == null && !_searchOpen)
            PositionedDirectional(
              top: 0,
              start: 0,
              child: SafeArea(
                bottom: false,
                child: SizedBox.square(
                  dimension: kToolbarHeight,
                  child: Center(child: DrawerButton(color: Colors.white)),
                ),
              ),
            ),
        ],
      ),
    );
  }

  String _publicName(AvatarData avatar) {
    final nameParts = <String>[];
    if (avatar.firstNamePublic == true) {
      nameParts.add(avatar.firstName);
    }
    if (avatar.nicknamePublic == true && avatar.nickname != null) {
      nameParts.add(avatar.nickname!);
    }
    if (avatar.lastNamePublic == true && avatar.lastName != null) {
      nameParts.add(avatar.lastName!);
    }
    return nameParts.isEmpty ? 'Avatar' : nameParts.join(' ');
  }

  String? _privateOwnerPortrait(String id) {
    final owner = currentOwnerLogin();
    if (owner == null) return null;
    final home = _homeOwnerPages;
    if (home != null && home.privateIds.contains(id)) return home.portrait(id);
    final opening = widget.favoriteOpening;
    final favorite = opening?.owner == owner ? opening?.visibleRow(id) : null;
    if (favorite != null &&
        favorite.userId == owner.uid &&
        favorite.isPublic == false) {
      return favorite.setupPhotoUrl;
    }
    if (widget.ownerPreview) {
      final photo = _cachedAvatars
          .where((row) => row.id == id && row.isPublic == false)
          .firstOrNull
          ?.setupPhotoUrl;
      if (photo != null) return photo;
    }
    return null;
  }

  Widget _withFeedActions(
    Widget content,
    AvatarData avatar, {
    required bool swipe,
    PrivateAvatarFeed? grant,
  }) => Stack(
    fit: StackFit.expand,
    children: [
      ExcludeSemantics(excluding: _activePanel != null, child: content),
      if (_socialOverlayUrl == null)
        Builder(
          builder: (feedContext) {
            final actions = _feedActions(
              avatar,
              inSwipeFeed: swipe || (grant != null && widget.inHomeNavigation),
              grant: grant,
              feedContext: feedContext,
            );
            return swipe ? _actionsForVisibleCard(avatar, actions) : actions;
          },
        ),
    ],
  );

  Widget _feedActions(
    AvatarData current, {
    required bool inSwipeFeed,
    bool privatePreview = false,
    PrivateAvatarFeed? grant,
    BuildContext? feedContext,
  }) {
    final portrait = grant != null
        ? (grant.isOwner ? _privateOwnerPortrait(current.id) : null)
        : privatePreview && _favoriteAccess[current.id] == 'granted'
        ? _privateOwnerPortrait(current.id)
        : null;
    final thumbnail = portrait == null && grant?.isOwner == true
        ? grant?.ownerThumbnail
        : null;
    final view = grant != null
        ? _timelineFor(current, accessScope: grant.accessScope)
        : null;
    void openTimeline() {
      if (grant == null) {
        _openTimelineOverlay(current, _publicName(current));
      } else if (view != null) {
        // Keep this sheet on the grant's Scaffold so revocation removes it.
        // A persistent sheet has no modal barrier of its own.
        late final PersistentBottomSheetController sheet;
        sheet = Scaffold.of(feedContext!).showBottomSheet(
          (context) => Stack(
            fit: StackFit.expand,
            children: [
              ModalBarrier(
                color: Colors.transparent,
                onDismiss: () => sheet.close(),
                semanticsLabel: MaterialLocalizations.of(
                  context,
                ).modalBarrierDismissLabel,
              ),
              Align(
                alignment: Alignment.bottomCenter,
                child: Material(
                  color: const Color(0xFF121212),
                  borderRadius: const BorderRadius.vertical(
                    top: Radius.circular(28),
                  ),
                  child: TimelineItemsSheet(
                    avatarId: current.id,
                    avatarName: current.firstName,
                    view: view,
                    onClose: () => sheet.close(),
                  ),
                ),
              ),
            ],
          ),
          backgroundColor: Colors.transparent,
          elevation: 0,
          showDragHandle: false,
        );
      }
    }

    void openFanclub() {
      if (grant == null) {
        _openFanclub(current);
      } else {
        Scaffold.of(feedContext!).showBottomSheet(
          (_) => AvatarFanclubProfile(
            avatarId: current.id,
            name: current.firstName,
            photo: _feedPortrait(
              current,
              verifiedOwnerPhoto: portrait ?? thumbnail?.value,
            ),
            bio: current.shortBio ?? '',
          ),
          showDragHandle: true,
        );
      }
    }

    void onPanel(String? panel) {
      if (mounted && (grant != null || _currentAvatarId == current.id)) {
        setState(() {
          _activePanel = panel == null
              ? null
              : (avatarId: current.id, pausesVideo: panel != 'caption');
        });
      }
    }

    if (widget.embeddedPages != null) {
      return EmbedCommunity(
        key: ValueKey((current.id, current.publicationEpoch)),
        avatarId: current.id,
        heading: current.displayName,
        bio: current.shortBio ?? '',
        timeline: _timelineButton(current, onPressed: openTimeline),
        onPanel: onPanel,
      );
    }

    final discussionScope = current.isPublic == true
        ? 'public:${current.publicationEpoch}'
        : grant?.accessScope ??
              'private:${current.updatedAt.millisecondsSinceEpoch}';
    return CommunityActions(
      key: ValueKey((current.id, _accountVersion, discussionScope)),
      discussionScope: discussionScope,
      avatarId: current.id,
      publicationEpoch: current.isPublic == true
          ? current.publicationEpoch
          : null,
      heading: current.displayName,
      inSwipeFeed: inSwipeFeed,
      privateVisitor: grant != null || privatePreview,
      timeline: _timelineButton(current, view: view, onPressed: openTimeline),
      whiteLabels: current.ghostGallery
          ? IconButton(
              icon: const Icon(Icons.album_outlined),
              tooltip: context.watch<LocalizationService>().t(
                'ghost.whiteLabels',
              ),
              onPressed: () => openGhostGallery(context, current.id),
            )
          : null,
      favorite: grant != null && !inSwipeFeed
          ? grant.favorite
          : _favoriteButton(current.id),
      socialButton: _buildSocialDropupButton(current.id, height: 40),
      fanclubButton: thumbnail == null
          ? _fanclubButton(current, portrait: portrait, onPressed: openFanclub)
          : ValueListenableBuilder<String?>(
              valueListenable: thumbnail,
              builder: (_, photo, _) => _fanclubButton(
                current,
                portrait: photo,
                onPressed: openFanclub,
              ),
            ),
      openFanclub: openFanclub,
      openTimeline: openTimeline,
      bio: current.shortBio?.trim() ?? '',
      privateChat: grant == null && _privateOpen,
      onComposerReturn: grant != null
          ? null
          : () {
              if (_currentAvatarId == current.id && !_showsPhotos(current)) {
                web.reattachComposerVideo(current.id, _heroUrl(current));
              }
            },
      onPanel: onPanel,
    );
  }

  void _loadUpcomingPages(
    int index,
    List<AvatarData> directory, {
    bool swiped = false,
  }) {
    if (widget.publicEntry || !_publicProfiles.hasMore) return;
    if (_homeOrder != null) {
      if (index + feedHeroLookahead >= _cachedAvatars.length &&
          (swiped || directory.length < feedHeroCardCount)) {
        _publicProfiles.loadMore();
      }
      return;
    }
    if (_homeOwnerPages != null) {
      final id = _cachedAvatars.elementAtOrNull(index)?.id;
      if (id == null) return;
      final position = directory.indexWhere((row) => row.id.compareTo(id) >= 0);
      // One swipe may advance one page. A distant owner selection must
      // never cause an automatic scan through all intervening public pages.
      if (position < 0 && !swiped && directory.length >= feedHeroCardCount) {
        return;
      }
      index = position < 0 ? directory.length : position;
    }
    if (index + feedHeroLookahead >= directory.length)
      _publicProfiles.loadMore();
  }

  Widget _privateEntry(
    String id, {
    Widget Function(Widget)? pages,
    AvatarData? ownerRow,
  }) => PrivateAvatarScreen(
    key: ValueKey((id, _observedAccount)),
    id: id,
    ownerPhotos: ownerRow != null && _heroModeReady
        ? _showsPhotos(ownerRow)
        : null,
    ownerPortrait: _privateOwnerPortrait(id),
    homePhotos: _homePrivatePhotos(id),
    homeMedia:
        pages != null &&
            widget.inHomeNavigation &&
            _signedIn &&
            web.checksHomeWheelFrame
        ? _homeMedia
        : null,
    onHomeContentReady: () => _homeContentReady(id),
    onMemberMode: (avatar, target, scope) =>
        _toggleFeedHero(avatar, targetPhotos: target, grantScope: scope),
    inHomeNavigation: widget.inHomeNavigation,
    swipeFrame:
        pages != null &&
            id == _selectedPreviewId &&
            _selectedPreview?.available == true &&
            PrivateFavoriteAccess.confirmedGrant(_selectedPreview!.owner, id) !=
                null
        ? _selectedPreview
        : widget.favoriteSwipeFrame?.id == id
        ? widget.favoriteSwipeFrame
        : null,
    gateWrapper: pages,
    feedBuilder: (grant) => _buildFullscreenAvatarPage(
      grant.isOwner && ownerRow != null
          ? ownerRow.copyWith(
              firstName: grant.avatar.firstName,
              // The grant already resolves nickname versus first name.
              nickname: '',
              shortBio: grant.avatar.shortBio,
            )
          : grant.avatar,
      grant: grant,
      pages: pages,
    ),
  );

  void _closeSocialOverlay() => setState(() => _socialOverlayUrl = null);

  void _finishGuestStart({bool Function()? stillSelected}) {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted ||
          ModalRoute.isCurrentOf(context) != true ||
          !web.hasHomeStart ||
          stillSelected?.call() == false)
        return;
      final selected = _restorePrivateHome ?? _currentAvatarId;
      if (selected != null && web.isRestoringPrivateHome(selected)) return;
      final row = _cachedAvatars.elementAtOrNull(_currentPageIndex);
      final wheel =
          !_signedIn &&
              !widget.inHomeNavigation &&
              !widget.publicEntry &&
              row != null &&
              row.id == selected &&
              row.isPublic == true
          ? web.takeGuestWheel(row.id, row.publicationEpoch)
          : 0.0;
      if (web.finishHomeStart()) {
        _homeScaffold.currentState?.openDrawer();
      } else {
        if (wheel != 0) _homePagesKey.currentState?.resumeGuestWheel(wheel);
        if (_directVisit != null) setState(() {});
      }
    });
  }

  Widget _openingPortrait({bool loading = false}) {
    final card = widget.ownerCard;
    final fallback = ColoredBox(
      color: Colors.grey.shade900,
      child: Center(
        child: loading
            ? const CircularProgressIndicator()
            : const Icon(Icons.person_outline, size: 48, color: Colors.white38),
      ),
    );
    if (card == null ||
        card.portrait == null ||
        card.owner != currentOwnerLogin() ||
        !card.stillVisible())
      return fallback;
    return ListenableBuilder(
      listenable: card.changes,
      builder: (_, _) =>
          card.owner == currentOwnerLogin() && card.stillVisible()
          ? Image(
              image: card.portrait!,
              width: double.infinity,
              height: double.infinity,
              fit: BoxFit.cover,
              errorBuilder: (_, _, _) => fallback,
            )
          : fallback,
    );
  }

  String? _feedPortrait(AvatarData avatar, {String? verifiedOwnerPhoto}) {
    if (verifiedOwnerPhoto != null &&
        (verifiedOwnerPhoto.startsWith('data:image/') ||
            verifiedOwnerPhoto.startsWith('blob:'))) {
      return verifiedOwnerPhoto;
    }
    final url = verifiedOwnerPhoto ?? avatar.setupPhotoUrl;
    if (kIsWeb &&
        (widget.ownerPreview || verifiedOwnerPhoto != null) &&
        avatar.isPublic != true &&
        url != null) {
      final key = OwnerAvatarRow.photoKeyFor(
        currentOwnerLogin(),
        avatar.id,
        url,
      );
      final thumbnail = key == null ? null : web.getSessionStorage(key);
      if (thumbnail != null && thumbnail.startsWith('data:image/')) {
        return thumbnail;
      }
    }
    return url != null && avatar.isPublic == true
        ? _guestVisit?.portrait(avatar, url) ?? url
        : url;
  }

  Widget _fanclubButton(
    AvatarData avatar, {
    String? portrait,
    VoidCallback? onPressed,
  }) {
    final label = context.watch<LocalizationService>().t('feed.fanclub');
    return IconButton(
      tooltip: '$label · ${_publicName(avatar)}',
      padding: const EdgeInsets.all(3),
      constraints: const BoxConstraints.tightFor(width: 48, height: 48),
      icon: FanclubPortrait(
        avatarId: avatar.id,
        sourcePhoto: portrait ?? avatar.setupPhotoUrl,
        photo: _feedPortrait(avatar, verifiedOwnerPhoto: portrait),
        diameter: 28,
      ),
      onPressed: onPressed ?? () => _openFanclub(avatar),
    );
  }

  Future<void> _openFanclub(AvatarData avatar) async {
    if (_fanclubAvatarId != null) return;
    setState(() => _fanclubAvatarId = avatar.id);
    try {
      await showModalBottomSheet<void>(
        context: context,
        showDragHandle: true,
        useSafeArea: true,
        isScrollControlled: true,
        builder: (sheet) => AvatarFeedProfiles(
          pages: _publicProfiles,
          ownerCard: _activeOwnerCard,
          restoredOwnerRows: _restoredOwnerRows,
          builder: (_, snapshot) {
            final profile = snapshot.data
                ?.where((a) => a.id == avatar.id)
                .firstOrNull;
            if (profile == null) {
              if (snapshot.hasData || snapshot.hasError) {
                WidgetsBinding.instance.addPostFrameCallback((_) {
                  if (sheet.mounted && ModalRoute.isCurrentOf(sheet) == true) {
                    Navigator.of(sheet).pop();
                  }
                });
              }
              return const SizedBox(height: 72);
            }
            return AvatarFanclubProfile(
              avatarId: profile.id,
              name: _publicName(profile),
              photo: _feedPortrait(profile),
              bio: _signedIn ? profile.shortBio?.trim() ?? '' : '',
              onRefresh: _privateOpen
                  ? _privateDrafts[profile.id]?.refresh
                  : null,
            );
          },
        ),
      );
    } finally {
      if (mounted) setState(() => _fanclubAvatarId = null);
    }
  }

  AvatarTimelineView _timelineFor(AvatarData avatar, {String? accessScope}) {
    final version =
        accessScope ??
        '${avatar.publicationEpoch}.${avatar.updatedAt.millisecondsSinceEpoch}.${avatar.isPublic}';
    final existing = _timelines.remove(avatar.id);
    if (_timelines.length >= _maxCachedAvatars) {
      _timelines.remove(_timelines.keys.first);
    }
    return _timelines[avatar.id] =
        existing != null && existing.version == version
        ? existing
        : AvatarTimelineView(avatar.id, version: version);
  }

  void _prepareTimeline(AvatarTimelineView? view) {
    if (identical(view, _preparedTimeline)) return;
    _timelineTimer?.cancel();
    _preparedTimeline = view;
    if (view == null) return;
    // Skip cards the viewer scrolls past. A tap or hover shares this request.
    _timelineTimer = Timer(const Duration(milliseconds: 180), () {
      view.load().ignore();
    });
  }

  Widget _timelineButton(
    AvatarData avatar, {
    AvatarTimelineView? view,
    VoidCallback? onPressed,
  }) => MouseRegion(
    onEnter: (_) => (view ?? _timelineFor(avatar)).load().ignore(),
    child: IconButton(
      tooltip: context.read<LocalizationService>().t('timeline.current'),
      color: Colors.white,
      icon: const Icon(Icons.timeline),
      onPressed:
          onPressed ?? () => _openTimelineOverlay(avatar, _publicName(avatar)),
    ),
  );

  AvatarFavoriteButton _favoriteButton(String id) => AvatarFavoriteButton(
    id: id,
    favorites: _favorites,
    signedIn: FirebaseAuth.instance.currentUser?.isAnonymous == false,
    onPressed: () => _toggleFavorite(id),
  );

  Future<void> _openTimelineOverlay(
    AvatarData avatar,
    String displayName,
  ) async {
    if (!mounted) return;
    await showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: const Color(0xFF121212),
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(16)),
      ),
      builder: (ctx) => TimelineItemsSheet(
        avatarId: avatar.id,
        view: _timelineFor(avatar),
        avatarName: displayName,
        avatarPhoto: avatar.setupPhotoUrl,
      ),
    );
  }

  Widget _buildSocialDropupButton(String avatarId, {double height = 48}) =>
      AvatarSocialMenu(
        key: ValueKey((
          avatarId,
          _accountVersion,
          FirebaseFirestore.instance.app.name,
        )),
        avatarId: avatarId,
        height: height,
        onOpenEmbed: (url) => setState(() => _socialOverlayUrl = url),
      );
}
