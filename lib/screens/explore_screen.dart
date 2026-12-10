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
import '../web/web_helpers.dart' as web;
import 'package:firebase_auth/firebase_auth.dart';
import '../models/avatar_data.dart';
import '../widgets/app_drawer.dart';
import '../widgets/avatar_community.dart';
import '../widgets/avatar_bookmark.dart';
import '../widgets/avatar_directory_search.dart';
import '../widgets/avatar_fanclub.dart';
import '../widgets/vertical_media_feed.dart';
import '../widgets/avatar_feed_toolbar.dart';
import '../services/timeline_cart.dart';
import 'circles_screen.dart';
import 'ghost_labels_screen.dart';
import '../widgets/timeline_cart_sheet.dart';
import '../widgets/chat_hero_video.dart';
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
  final bool fromFavorites;
  final bool inHomeNavigation;
  final String? Function(Iterable<String> ids)? takeHomeSelection;
  final HeroVideoCache? videos;
  final GuestAvatarDiscovery? discovery;
  final Widget? ownerTestView;
  final OwnerCardVisit? ownerCard;
  final bool ownerPreview;
  final FavoriteFeedOpening? favoriteOpening;
  final PrivateFeedPreview? favoriteSwipeFrame;
  final PrivateChatVisit? resumePrivate;
  final bool startPrivate;
  final VoidCallback? onClose;

  const ExploreScreen({
    super.key,
    this.onCurrentAvatarChanged,
    this.circleAvatar,
    this.initialAvatarId,
    this.publicEntry = false,
    this.fromFavorites = false,
    this.inHomeNavigation = false,
    this.takeHomeSelection,
    this.videos,
    this.discovery,
    this.ownerTestView,
    this.ownerCard,
    this.ownerPreview = false,
    this.favoriteOpening,
    this.favoriteSwipeFrame,
    this.resumePrivate,
    this.startPrivate = false,
    this.onClose,
  });

  @override
  State<ExploreScreen> createState() => ExploreScreenState();
}

// Consecutive favorite routes may overlap while one replaces the other.
class _FavoriteVideoCache {
  final clips = HeroVideoCache();
  int users = 0;
}

typedef _UpcomingHero = ({
  String id,
  OwnerLogin? viewer,
  bool private,
  bool photos,
  bool? hasVideo,
  String? portrait,
  String? photo,
  String? video,
});

class ExploreScreenState extends State<ExploreScreen> {
  final _homeScaffold = GlobalKey<ScaffoldState>();
  GlobalKey _favoriteBodyKey = GlobalKey();
  final _feedClips = Expando<Future<String?>>();
  final _resolvedClips = Expando<String>();
  (String, String?, bool)? _currentHeroPlayback;
  (String, String?)? _videoAwaitingPhoto;

  Future<String?> _feedClip(AvatarData avatar) => _feedClips[avatar] ??=
      (_guestVisit?.clip(avatar) ?? PublicAvatarService.feedVideo(avatar.id))
          .then(
            (source) {
              final url = heroVideoSourceUrl(source);
              _resolvedClips[avatar] = url;
              if (url == null) _heroPlaybackChanged(avatar, null, false);
              return url;
            },
            onError: (Object _) {
              _heroPlaybackChanged(avatar, null, false);
              return null;
            },
          );

  void _heroPlaybackChanged(AvatarData avatar, String? url, bool playable) {
    if (!mounted ||
        !identical(avatar, _cachedAvatars.elementAtOrNull(_currentPageIndex))) {
      return;
    }
    setState(() => _currentHeroPlayback = (avatar.id, url, playable));
  }

  String? _heroUrl(AvatarData avatar) =>
      heroVideoSourceUrl(avatar.training?['heroVideoUrl']) ??
      _resolvedClips[avatar];
  final _timelines = <String, AvatarTimelineView>{};
  AvatarTimelineView? _preparedTimeline;
  Timer? _timelineTimer;
  SharedPreferences? _guestModes;
  Set<String>? _heroPhotoIds;
  final _heroWrites = <String, HeroMediaChoice>{};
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
  static final _favoriteVideos = <OwnerLogin, _FavoriteVideoCache>{};
  OwnerLogin? _videoViewer;

  HeroVideoCache? get _feedVideos {
    final session = widget.videos ?? _guestVisit?.videos;
    if (session != null || !widget.fromFavorites) return session;
    final owner = currentOwnerLogin();
    if (owner != _videoViewer) {
      _leaveFavoriteVideos();
      if (owner != null) {
        _favoriteVideos.putIfAbsent(owner, _FavoriteVideoCache.new).users++;
        _videoViewer = owner;
      }
    }
    return _favoriteVideos[owner]?.clips;
  }

  void _leaveFavoriteVideos() {
    final owner = _videoViewer;
    _videoViewer = null;
    final cache = _favoriteVideos[owner];
    if (cache == null || --cache.users != 0) return;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (cache.users == 0 && identical(_favoriteVideos[owner], cache)) {
        _favoriteVideos.remove(owner);
        cache.clips.clear();
      }
    });
  }

  final _heroWindow = FeedHeroWindow<_UpcomingHero>();
  final _countWindow = FeedCountWindow();

  Iterable<T> _countRows<T>(List<T> rows, int index) sync* {
    if (index < 0 || rows.length < 2) return;
    if (index > 0) yield rows[index - 1];
    yield rows[index];
    yield* upcomingFeedHeroes(rows, index);
  }

  final _privateSwipeMedia =
      <String, ({FeedHeroLease lease, Future<PrivateFeedPreview?> medium})>{};
  final _homePreviewKeys = <String, GlobalKey<PrivateFeedSwipePreviewState>>{};
  PrivateFeedPreview? _selectedPreview;
  String? _selectedPreviewId;

  void _releaseSelectedPreview() {
    _selectedPreview?.finishSwipe();
    _selectedPreview = null;
    _selectedPreviewId = null;
  }

  Widget? _privateSwipePreview(String id) {
    final owner = currentOwnerLogin();
    if (owner == null ||
        _favoriteAccess[id] != 'granted' ||
        !web.supportsPrivateGallerySurface) {
      return null;
    }
    final entry = _privateSwipeMedia[id];
    return PrivateFeedSwipePreview(
      key: _homePreviewKeys.putIfAbsent(
        id,
        () => GlobalKey<PrivateFeedSwipePreviewState>(),
      ),
      id: id,
      owner: owner,
      prepared: entry != null && entry.lease.active ? entry.medium : null,
    );
  }

  void _prepareUpcoming(
    Iterable<String> ids,
    AvatarData? Function(String) rowFor,
  ) {
    if (!_heroModeReady) {
      _heroWindow.clear();
      return;
    }
    final viewer = currentOwnerLogin();
    _warmedCaptions.removeWhere((_, item) => !item.lease.active);
    _privateSwipeMedia.removeWhere((_, item) => !item.lease.active);
    _UpcomingHero describe(String id) {
      final row = rowFor(id);
      return (
        id: id,
        viewer: viewer,
        private: _favoriteAccess[id] == 'granted' && row?.isPublic != true,
        photos:
            _heroWrites[id]?.photos ??
            (_heroPhotoIds?.contains(id) ??
                _guestModes?.getBool(HeroMediaPreference.guestKey(id)) ??
                false),
        hasVideo: row?.hasFeedVideo,
        portrait: row?.isPublic == true ? row?.setupPhotoUrl : null,
        photo:
            _currentImage[id] ??
            row?.imageUrls.firstOrNull ??
            row?.avatarImageUrl,
        video: heroVideoSourceUrl(row?.training?['heroVideoUrl']),
      );
    }

    _heroWindow.update(ids.map(describe), (entry, lease) async {
      bool current() =>
          mounted && lease.active && currentOwnerLogin() == entry.viewer;
      void rememberCaption(AvatarData row) {
        if (current()) {
          _warmedCaptions[row.id] = (lease: lease, row: row);
        }
      }

      if (entry.private) {
        if (entry.viewer != null) {
          final medium = preparePrivateFeedHero(
            entry.id,
            entry.viewer!,
            lease,
            rememberCaption,
          );
          _privateSwipeMedia[entry.id] = (lease: lease, medium: medium);
          await medium;
        }
        return;
      }
      var photo = entry.photo;
      var portrait = entry.portrait;
      var video = entry.video;
      var hasVideo = entry.hasVideo;
      if (hasVideo == null) {
        final row = await PublicAvatarService.publicHero(entry.id);
        if (!current() || row == null) return;
        rememberCaption(row);
        hasVideo = row.hasFeedVideo;
        portrait = row.setupPhotoUrl;
        photo = row.imageUrls.firstOrNull ?? row.avatarImageUrl;
      }
      if (kIsWeb &&
          mounted &&
          lease.active &&
          currentOwnerLogin() == entry.viewer &&
          portrait != null) {
        final source = widget.fromFavorites
            ? portrait
            : web.guestFeedPoster(
                portrait,
                portraitOnly: true,
                scope: _guestVisit?.browserScope,
              );
        unawaited(
          precacheImage(NetworkImage(source), context, onError: (_, _) {}),
        );
      }
      if (!entry.photos && !liveVoiceChat && hasVideo) {
        video ??= await PublicAvatarService.feedVideo(entry.id);
        if (!current()) return;
        if (video != null) {
          final release = web.prepareUpcomingVideo(entry.id, video);
          if (release != null) {
            lease.onRelease = release;
          } else {
            _feedVideos?.prepare(entry.id, video);
          }
          return;
        }
      }
      if (mounted &&
          lease.active &&
          currentOwnerLogin() == entry.viewer &&
          photo != null) {
        final image = _guestVisit?.fullPhoto(photo) ?? NetworkImage(photo);
        await precacheImage(image, context, onError: (_, _) {});
      }
    });
  }

  GuestAvatarDiscovery? _directVisit;
  bool get _signedIn => FirebaseAuth.instance.currentUser?.isAnonymous == false;
  GuestAvatarDiscovery? get _guestVisit {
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

  PublicAvatarPages _entryProfiles() => widget.startPrivate
      ? PublicAvatarService.privateEntry(widget.initialAvatarId!)
      : _guestVisit?.pages ??
            PublicAvatarService.pages(
              id: widget.publicEntry ? widget.initialAvatarId ?? '' : null,
            );
  late PublicAvatarPages _publicProfiles = _entryProfiles();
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
  final _favoriteAccess = <String, String?>{};
  final _homePrivateCards = <String, AvatarData>{};
  final _homePagesKey = GlobalKey();
  final _homeToolbarKey = GlobalKey();
  final _warmedCaptions = <String, ({FeedHeroLease lease, AvatarData row})>{};
  final _visibleSwipeId = ValueNotifier<String?>(null);

  // Only the caption follows the visible page. Actions and playback keep their
  // settled avatar until the gesture finishes.
  SwipeCaption? _readSwipeCaption(String id) {
    final opening = widget.favoriteOpening;
    final warm = _warmedCaptions[id];
    var row =
        _cachedAvatars
            .where((a) => a.id == id && a.isPublic == true)
            .firstOrNull ??
        (opening != null && opening.owner == currentOwnerLogin()
            ? opening.visibleRow(id)
            : null) ??
        (warm != null && warm.lease.active ? warm.row : null);
    // A favorite deep link loses the list route on refresh. Its confirmed
    // public swipe preview already has the directory row for this avatar.
    if (row == null &&
        widget.fromFavorites &&
        _favoriteAccess[id] == 'public') {
      row = PublicAvatarService.discovery(
        id: id,
      ).initialData?.where((a) => a.id == id && a.isPublic == true).firstOrNull;
    }
    if (row == null ||
        (row.isPublic != true && _favoriteAccess[id] != 'granted')) {
      return null;
    }
    return (heading: row.displayName, bio: row.shortBio?.trim() ?? '');
  }

  void _showSwipeCaption(String id, String settled) {
    // When the next caption still awaits its access check, leave the last
    // visible name in place until the destination presents its own caption.
    if (id == settled || _readSwipeCaption(id) != null) {
      _visibleSwipeId.value = id;
    }
  }

  SwipeCaptionSource get _swipeCaption =>
      (visibleId: _visibleSwipeId, read: _readSwipeCaption);

  ({String origin, List<int> steps, int account})? _startupPageMotion;
  String? _restorePrivateHome;
  Timer? _privateStartWait;
  bool _privateStartExpired = false;

  void _clearPrivateStartWait() {
    _privateStartWait?.cancel();
    _privateStartWait = null;
    _privateStartExpired = false;
  }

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
      _homePrivateCards.remove(id);
      _homePreviewKeys.remove(id);
      if (_selectedPreviewId == id) _releaseSelectedPreview();
    }
    if (owner == null) return;
    for (final id in needed) {
      _favoriteAccessSubs.putIfAbsent(
        id,
        () => PrivateFavoriteAccess.watch(owner, id).listen((state) {
          if (!mounted ||
              currentOwnerLogin() != owner ||
              !_favoriteAccessSubs.containsKey(id) ||
              (_favoriteAccess.containsKey(id) && _favoriteAccess[id] == state))
            return;
          setState(() {
            _favoriteAccess[id] = state;
            if (state == 'granted') {
              _homePrivateCards.putIfAbsent(
                id,
                () => AvatarData.fromMap({'id': id, 'isPublic': false}),
              );
            } else {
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

  // PageController für persistente Scroll-Position
  late PageController _pageController;
  String? _incomingHomeAvatar;

  void _trackHomeSwipe() {
    if (_pageController.positions.length != 1 ||
        !_pageController.position.isScrollingNotifier.value ||
        !_pageController.position.hasContentDimensions) {
      return;
    }
    final page = _pageController.page;
    if (page == null) return;
    final next = page > _currentPageIndex ? page.ceil() : page.floor();
    final id = next == _currentPageIndex
        ? null
        : _cachedAvatars.elementAtOrNull(next)?.id;
    if (id != _incomingHomeAvatar) setState(() => _incomingHomeAvatar = id);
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
  String? _panelAvatarId;
  String? _fanclubAvatarId;

  // LRU Cache: Behalte letzte 5 Avatare im Speicher
  static const int _maxCachedAvatars = 5;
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
    if (kIsWeb && widget.inHomeNavigation) {
      _pageController.addListener(_trackHomeSwipe);
    }
    if (widget.fromFavorites || widget.inHomeNavigation) {
      _startupSwipes = web.startupHomeSwipes.listen((_) {
        if (mounted) setState(() {});
      });
    }
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_accounts != null ||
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
    _countWindow.clear();
    widget.favoriteSwipeFrame?.finishSwipe();
    _releaseSelectedPreview();
    _heroWindow.clear();
    _leaveFavoriteVideos();
    _timelineTimer?.cancel();
    _startupSwipes?.cancel();
    _clearPrivateStartWait();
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
    _visibleSwipeId.dispose();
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
      _currentHeroPlayback = null;
      _publicProfiles = _entryProfiles();
    }
    _observedAccount = account;
    _favoriteBodyKey = GlobalKey();
    if (widget.ownerPreview) {
      _clearProfiles();
      _restoredOwnerRows =
          user != null && !user.isAnonymous && _activeOwnerCard == null
          ? AvatarService().watchPrivateOwnerFeed(
              widget.initialAvatarId!,
              user.uid,
            )
          : null;
    }
    final version = ++_accountVersion;
    _incomingHomeAvatar = null;
    _visibleSwipeId.value = null;
    _warmedCaptions.clear();
    _privateSwipeMedia.clear();
    _homePreviewKeys.clear();
    _releaseSelectedPreview();
    closePrivate();
    _keptChatId = null;
    _privateDrafts.clear();
    _panelAvatarId = null;
    _favoriteChanges?.cancel();
    _favorites.reset();
    _swipeFavorites = const [];
    _profileUnavailable = false;
    _clearPrivateStartWait();
    _watchPrivateFavorites(const []);
    final owner = currentOwnerLogin();
    _startupPageMotion = null;
    _homeFavoriteHints = widget.inHomeNavigation && owner != null
        ? OwnerStartSession.forOwner(owner.uid)?.favoriteIds ?? const []
        : const [];
    _homePrivateStorageKey =
        widget.inHomeNavigation && owner != null && user?.isAnonymous == false
        ? 'hauau.home.private.${jsonEncode({'project': owner.project, 'uid': owner.uid, 'login': owner.login})}'
        : null;
    _restorePrivateHome = _homePrivateStorageKey == null
        ? null
        : web.getSessionStorage(_homePrivateStorageKey!);
    _heroPhotoIds = user == null
        ? null
        : OwnerStartSession.forOwner(user.uid)?.heroPhotoIds?.toSet();
    _heroWrites.clear();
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
      final photoIds = AccountProfileDocuments.heroPhotoIds(doc);
      if (doc.metadata.hasPendingWrites) {
        if (!setEquals(_heroPhotoIds, photoIds)) {
          setState(() => _heroPhotoIds = photoIds);
        }
        return;
      }
      final firstProfile = !_favoritesReady || _profileUnavailable;
      _profileUnavailable = false;
      final ids = doc.data()?['favoriteAvatarIds'];
      final favoriteOrder =
          (widget.fromFavorites || widget.inHomeNavigation) && ids is List
          ? [
              for (
                var i = 0;
                i < ids.length;
                i += PublicAvatarService.favoritePageSize
              )
                ...PublicAvatarService.orderedFavoriteIds(
                  ids
                      .skip(i)
                      .take(PublicAvatarService.favoritePageSize)
                      .whereType<String>(),
                ),
            ]
          : const <String>[];
      _favorites.acceptProfile(doc);
      if (firstProfile ||
          !setEquals(_heroPhotoIds, photoIds) ||
          !listEquals(_swipeFavorites, favoriteOrder)) {
        setState(() {
          _heroPhotoIds = photoIds;
          _swipeFavorites = favoriteOrder;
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
            _favorites.reset();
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

      // Cleanup für ältesten Avatar
      final oldImages = _explorerImages[oldestAvatarId];
      if (oldImages != null) {
        for (final url in oldImages) {
          NetworkImage(url).evict();
        }

        // Entferne aus Maps
        _explorerImages.remove(oldestAvatarId);
        _currentIndex.remove(oldestAvatarId);
        _currentImage.remove(oldestAvatarId);
      }
    } else {}
  }

  bool _ownerStorageSource(AvatarData avatar, Object? source) =>
      widget.ownerPreview &&
      avatar.isPublic != true &&
      source is String &&
      Uri.tryParse(source)?.scheme == 'gs';

  bool _showsPhotos(AvatarData avatar) {
    if (!avatar.hasFeedVideo ||
        liveVoiceChat ||
        _currentHeroPlayback == (avatar.id, _heroUrl(avatar), false))
      return true;
    return _prefersHeroPhotos(avatar);
  }

  bool _prefersHeroPhotos(AvatarData avatar) {
    final pending = _heroWrites[avatar.id];
    if (pending != null) return pending.photos;
    final restored = _guestVisit?.restoredPhotos;
    if (!_heroModeReady && _canRestoreMode(avatar.id) && restored != null) {
      return restored;
    }
    if (FirebaseAuth.instance.currentUser == null) {
      return _guestModes?.getBool(HeroMediaPreference.guestKey(avatar.id)) ??
          false;
    }
    return _heroPhotoIds?.contains(avatar.id) ?? false;
  }

  bool get _heroModeReady => FirebaseAuth.instance.currentUser == null
      ? _guestModes != null
      : _heroPhotoIds != null;

  bool _canRestoreMode(String id) {
    final visit = _guestVisit;
    return visit != null &&
        (visit.directAvatar == id ||
            (visit.directAvatar == null && visit.avatarId == id));
  }

  Future<void> _toggleFeedHero(AvatarData avatar) async {
    if (!_heroModeReady) return;
    final pending = _heroWrites[avatar.id];
    final choice = pending ?? HeroMediaChoice(_showsPhotos(avatar));
    setState(() {
      choice.photos = !choice.photos;
      _heroWrites[avatar.id] = choice;
      final url = _heroUrl(avatar);
      _videoAwaitingPhoto =
          choice.photos &&
              url != null &&
              _currentHeroPlayback == (avatar.id, url, true)
          ? (avatar.id, url)
          : null;
    });
    final privateOwner = widget.ownerPreview && avatar.isPublic != true;
    if (privateOwner) web.ownerMediaPreference(avatar.id, choice.photos);
    if (!choice.photos) _explorerTimer?.cancel();
    if (pending != null) return;
    final uid = FirebaseAuth.instance.currentUser?.uid;
    final version = _accountVersion;
    try {
      await choice.persist((photos) {
        if (version != _accountVersion ||
            FirebaseAuth.instance.currentUser?.uid != uid) {
          throw StateError('Account changed');
        }
        return HeroMediaPreference.save(uid, avatar.id, photos);
      });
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
      if (mounted && version == _accountVersion) {
        if (privateOwner) web.ownerMediaPreference(avatar.id, null);
        setState(() {
          if (choice.confirmed) {
            _heroPhotoIds?.add(avatar.id);
          } else {
            _heroPhotoIds?.remove(avatar.id);
          }
          _heroWrites.remove(avatar.id);
        });
      }
    }
  }

  void _presentHeroPhoto(AvatarData avatar) {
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

  Future<void> _selectPublicTab(int index) async {
    if (_openingTab || (index == 0 && !widget.publicEntry)) return;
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
      if (index == 2 &&
          owner != null &&
          id != null &&
          widget.publicEntry &&
          !widget.startPrivate &&
          widget.ownerCard == null &&
          !widget.ownerPreview) {
        final source = FavoriteAvatarReturn(owner, id, _publicProfiles);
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
    if (_searchOpen) return;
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
    _countWindow.clear();
    _heroWindow.clear();
    _videoAwaitingPhoto = null;
    _prepareTimeline(null);
    _timelines.clear();
    _chatExpiry.cancel();
    _panelAvatarId = null;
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
    final visible =
        TickerMode.valuesOf(context).enabled &&
        ModalRoute.isCurrentOf(context) != false;
    if (visible) _hasBeenVisible = true;
    if (!visible) {
      _heroWindow.clear();
      _countWindow.clear();
    }
    void finishStart() {
      if (visible && web.hasHomeStart) _finishGuestStart();
    }

    if (_guestVisit == null) finishStart();
    final profiles = AvatarFeedProfiles(
      pages: _publicProfiles,
      ownerCard: _activeOwnerCard,
      restoredOwnerRows: _restoredOwnerRows,
      builder: (context, snapshot) {
        if (!visible) {
          _explorerTimer?.cancel();
          if (!_hasBeenVisible) {
            if (widget.inHomeNavigation && _directVisit?.memberHome != true) {
              _prepareHomeAvatar(snapshot.data?.firstOrNull);
            }
            return const SizedBox.shrink();
          }
        }
        if (snapshot.hasData || snapshot.hasError) {
          _receivedFavoriteDetail = true;
        }
        if (snapshot.hasError) {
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
                            params: {'msg': '${snapshot.error}'},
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
        if (!snapshot.hasData && openingRow == null) {
          _directVisit?.prepare(context, null);
          _clearProfiles(keepImagePosition: true);
          final id = widget.initialAvatarId;
          if (widget.publicEntry &&
              !widget.ownerPreview &&
              id != null &&
              (widget.favoriteSwipeFrame?.available == true ||
                  PrivateAvatarScreen.hasWarmVisit(id))) {
            finishStart();
            return _privateEntry(id);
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
        final directoryRows =
            snapshot.data ??
            (_cachedAvatars.length == 1 &&
                    identical(_cachedAvatars.first, openingRow)
                ? _cachedAvatars
                : [openingRow!]);
        var avatars = directoryRows;
        String? restoredPrivate;
        if (widget.inHomeNavigation && _signedIn) {
          final published = directoryRows.map((row) => row.id).toSet();
          // Start checking known candidates while the account profile loads.
          // Only the current server profile contributes IDs to the actual pages.
          final candidates = _favoritesReady
              ? _swipeFavorites
              : _homeFavoriteHints;
          _watchPrivateFavorites(
            candidates.where((id) => !published.contains(id)),
          );
          if (_restorePrivateHome case final id?) {
            final state = _favoriteAccess[id];
            final pending =
                !_favoritesReady ||
                (_swipeFavorites.contains(id) &&
                    !published.contains(id) &&
                    state == null);
            if (!pending) _clearPrivateStartWait();
            if (pending &&
                !_profileUnavailable &&
                !web.browserIsOffline &&
                (!_privateStartExpired || web.hasVisiblePrivateHomeStart(id))) {
              _privateStartWait ??= Timer(
                const Duration(milliseconds: 800),
                () {
                  if (mounted) setState(() => _privateStartExpired = true);
                },
              );
              // The warm private cover owns the first paint until access is confirmed.
              return const SizedBox.expand();
            }
            if ((_swipeFavorites.contains(id) &&
                    _homePrivateCards.containsKey(id)) ||
                published.contains(id)) {
              restoredPrivate = id;
              _restorePrivateHome = null;
            } else if (pending || state == 'error') {
              // Only public content can be shown during a connection failure.
              // Keep the intended ID so a successful retry can restore it.
              web.dismissPrivateGalleryStart(id);
            } else {
              _restorePrivateHome = null;
              web.dismissPrivateGalleryStart(id);
              if (_homePrivateStorageKey != null)
                web.removeSessionStorage(_homePrivateStorageKey!);
            }
          }
          if (_homePrivateCards.isNotEmpty) {
            final combined = [
              ...directoryRows,
              for (final id in _swipeFavorites) ?_homePrivateCards[id],
            ];
            avatars = listEquals(combined, _cachedAvatars)
                ? _cachedAvatars
                : combined;
          }
        }
        var requested = visible
            ? widget.takeHomeSelection?.call(avatars.map((row) => row.id))
            : null;
        if (requested == null &&
            visible &&
            widget.inHomeNavigation &&
            avatars.isNotEmpty &&
            _guestVisit?.memberHome == true) {
          final swipe = web.takeStartupHomeSwipe();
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
            } else if (motion.origin != _restorePrivateHome) {
              // Access was declined or the origin was removed.
              _startupPageMotion = null;
            }
          }
        }
        requested ??= restoredPrivate;
        if (requested != null && !avatars.any((row) => row.id == requested)) {
          return const SizedBox.expand();
        }
        if (!identical(avatars, _cachedAvatars) || requested != null) {
          final previousId =
              requested ??
              _currentAvatarId ??
              _restoreAvatarId ??
              (_guestVisit == null
                  ? null
                  : web.guestFeedSelected(_guestVisit!.browserScope));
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
            final target = found < 0
                ? _currentPageIndex.clamp(0, avatars.length - 1)
                : found;
            final reposition = restoring || target != _currentPageIndex;
            _currentPageIndex = target;
            _currentAvatarId = avatars[target].id;
            final visit = _guestVisit;
            final discovery = visit?.memberHome == true ? null : visit;
            discovery?.select(avatars[target].id);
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
              if (reposition && _pageController.page?.round() != target) {
                _pageController.jumpToPage(target);
              }
              if (!widget.publicEntry &&
                  target < directoryRows.length &&
                  target + feedHeroLookahead >= directoryRows.length &&
                  _publicProfiles.hasMore) {
                _publicProfiles.loadMore();
              }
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
          if (widget.publicEntry && widget.initialAvatarId != null) {
            return _privateEntry(widget.initialAvatarId!);
          }
          return HomeDirectoryIntro(
            confirmedEmpty: true,
            showSignIn: FirebaseAuth.instance.currentUser == null,
          );
        }

        final current = avatars[_currentPageIndex];
        if (visible && !widget.publicEntry) {
          _countWindow.update(
            _countRows(avatars, _currentPageIndex).map((row) => row.id),
            private: _homePrivateCards.containsKey,
          );
          final next = upcomingFeedHeroes(avatars, _currentPageIndex);
          final rows = {for (final row in next) row.id: row};
          _prepareUpcoming(rows.keys, (id) => rows[id]);
        }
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
              widget.fromFavorites
                  ? favoriteFeedPath(current.id)
                  : publicFeedPath(current.id),
              arguments: widget.favoriteOpening,
            );
          });
        }
        _syncCircleNav(_signedIn && current.hasCircles ? current.id : null);
        final visit = _guestVisit;
        final personalHome = widget.inHomeNavigation && _signedIn;
        final currentPrivate =
            personalHome && _homePrivateCards.containsKey(current.id);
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
          if (previousPrivate != null && previousPrivate != current.id) {
            web.dismissPrivateGalleryStart(previousPrivate);
          }
          if (currentPrivate) {
            web.setSessionStorage(storageKey, current.id);
          } else {
            web.removeSessionStorage(storageKey);
          }
        }
        _prepareTimeline(
          visible && !currentPrivate ? _timelineFor(current) : null,
        );
        Widget pagedFeed(Widget currentBody) => AvatarMediaPages(
          key: personalHome ? _homePagesKey : null,
          controller: _pageController,
          index: _currentPageIndex,
          itemCount: avatars.length,
          scrollable: !_privateOpen,
          awaitingNextPage:
              personalHome &&
              (!_favoritesReady ||
                  _favoriteAccessSubs.keys.any(
                    (id) => _favoriteAccess[id] == null,
                  ) ||
                  _publicProfiles.hasMore),
          takeStartupSteps: _startupPageMotion?.origin != current.id
              ? null
              : () {
                  final motion = _startupPageMotion;
                  _startupPageMotion = null;
                  return motion?.account == _accountVersion &&
                          motion?.origin == current.id
                      ? motion?.steps
                      : null;
                },
          onVisiblePageChanged: (i) =>
              _showSwipeCaption(avatars[i].id, current.id),
          onSettled: (index) async {
            if (index >= _cachedAvatars.length) return;
            if (_guestVisit?.memberHome == true && !visible) return;
            _restorePrivateHome = null;
            _clearPrivateStartWait();
            _currentPageIndex = index; // Position speichern
            final avatarId = _cachedAvatars[index].id;
            if (avatarId != _currentAvatarId) {
              _releaseSelectedPreview();
              if (_favoriteAccess[avatarId] == 'granted') {
                _selectedPreview = _homePreviewKeys[avatarId]?.currentState
                    ?.takeVisible();
                if (_selectedPreview != null) _selectedPreviewId = avatarId;
              }
            }
            if (avatarId != _currentAvatarId) _videoAwaitingPhoto = null;
            _panelAvatarId = null;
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
            if (!widget.publicEntry &&
                index < directoryRows.length &&
                index + feedHeroLookahead >= directoryRows.length &&
                _publicProfiles.hasMore) {
              _publicProfiles.loadMore();
            }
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
            return avatar.id == current.id
                ? currentBody
                : _homePrivateCards.containsKey(avatar.id)
                ? _privateSwipePreview(avatar.id) ??
                      const ColoredBox(color: Colors.black)
                : _buildAvatarPage(avatar).body;
          },
        );
        Widget withCommunity(Widget content) => Stack(
          fit: StackFit.expand,
          children: [
            ExcludeSemantics(excluding: _panelAvatarId != null, child: content),
            if (_socialOverlayUrl == null)
              CommunityActions(
                key: ValueKey((current.id, _accountVersion, current.isPublic)),
                avatarId: current.id,
                heading: current.displayName,
                swipeCaption: widget.publicEntry && !widget.fromFavorites
                    ? null
                    : _swipeCaption,
                inHomeFeed: personalHome,
                timeline: _timelineButton(current),
                whiteLabels: current.ghostGallery
                    ? IconButton(
                        icon: const Icon(Icons.album_outlined),
                        tooltip: 'GHOST · White Labels',
                        onPressed: () => openGhostGallery(context, current.id),
                      )
                    : null,
                favorite: _favoriteButton(current.id),
                socialButton: _buildSocialDropupButton(current.id, height: 40),
                fanclubButton: _fanclubButton(current),
                openFanclub: () => _openFanclub(current),
                openTimeline: () =>
                    _openTimelineOverlay(current, _publicName(current)),
                bio: current.shortBio?.trim() ?? '',
                privateChat: _privateOpen,
                onComposerReturn: () {
                  if (_currentAvatarId == current.id &&
                      !_showsPhotos(current)) {
                    web.reattachComposerVideo(current.id, _heroUrl(current));
                  }
                },
                onPanel: (open) {
                  if (mounted && _currentAvatarId == current.id) {
                    setState(() => _panelAvatarId = open ? current.id : null);
                  }
                },
              ),
          ],
        );
        if (currentPrivate) {
          finishStart();
          return _privateEntry(current.id, pages: pagedFeed);
        }
        final photos = _showsPhotos(current);
        final source = photos
            ? current.setupPhotoUrl
            : current.training?['heroVideoUrl'];
        if (_ownerStorageSource(current, source)) {
          if (!_heroModeReady) return const SizedBox.expand();
          // Storage references need the authenticated private reader. Keep the
          // owner profile, actions and account-backed media preference here.
          return PrivateAvatarScreen(
            key: ValueKey((current.id, _observedAccount, current.updatedAt)),
            id: current.id,
            ownerPhotos: photos,
            feedBuilder: (media) => _buildFullscreenAvatarPage(
              current,
              withCommunity: withCommunity,
              grant: PrivateAvatarFeed(
                current,
                media.photos,
                !liveVoiceChat &&
                        current.setupPhotoUrl != null &&
                        current.hasFeedVideo
                    ? () => _toggleFeedHero(current)
                    : null,
                media.hero,
                media.favorite,
              ),
            ),
          );
        }
        // The public page's drawer must cover its caption and action rail too.
        return _buildFullscreenAvatarPage(
          current,
          withCommunity: withCommunity,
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
            if (!_privateOpen && _panelAvatarId == null && !_searchOpen)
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
        widget.inHomeNavigation ||
            FirebaseAuth.instance.currentUser?.isAnonymous != false
        ? null
        : HomeTabBar(selected: 0, onSelect: _selectPublicTab);
    final bottom = widget.inHomeNavigation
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
          if (_panelAvatarId == null && !_searchOpen)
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

  Widget _privateEntry(String id, {Widget Function(Widget)? pages}) =>
      PrivateAvatarScreen(
        key: ValueKey((id, _observedAccount)),
        id: id,
        swipeFrame:
            pages != null &&
                id == _selectedPreviewId &&
                _favoriteAccess[id] == 'granted'
            ? _selectedPreview
            : widget.fromFavorites && widget.favoriteSwipeFrame?.id == id
            ? widget.favoriteSwipeFrame
            : null,
        gateWrapper:
            pages ??
            (widget.fromFavorites
                ? (child) => _favoritePages(id, child)
                : null),
        feedBuilder: (grant) => _buildFullscreenAvatarPage(
          grant.avatar,
          grant: grant,
          pages: pages,
          withCommunity: (hero) => Stack(
            fit: StackFit.expand,
            children: [
              ExcludeSemantics(excluding: _panelAvatarId == id, child: hero),
              Builder(
                builder: (feedContext) {
                  void openFanclub() {
                    Scaffold.of(feedContext).showBottomSheet(
                      (_) => AvatarFanclubProfile(
                        avatarId: id,
                        name: grant.avatar.firstName,
                        photo: null,
                        bio: grant.avatar.shortBio ?? '',
                      ),
                      showDragHandle: true,
                    );
                  }

                  final view = _timelineFor(
                    grant.avatar,
                    accessScope: grant.accessScope,
                  );
                  void openTimeline() {
                    Scaffold.of(feedContext).showBottomSheet(
                      (_) => TimelineItemsSheet(
                        avatarId: id,
                        avatarName: grant.avatar.firstName,
                        view: view,
                      ),
                      backgroundColor: const Color(0xFF121212),
                    );
                  }

                  return CommunityActions(
                    key: ValueKey((id, _accountVersion)),
                    avatarId: id,
                    privateVisitor: true,
                    privateChat: false,
                    timeline: _timelineButton(
                      grant.avatar,
                      view: view,
                      onPressed: openTimeline,
                    ),
                    openTimeline: openTimeline,
                    socialButton: _buildSocialDropupButton(id, height: 40),
                    fanclubButton: _fanclubButton(
                      grant.avatar,
                      onPressed: openFanclub,
                    ),
                    openFanclub: openFanclub,
                    onComposerReturn: null,
                    heading: grant.avatar.firstName,
                    swipeCaption: pages != null || widget.fromFavorites
                        ? _swipeCaption
                        : null,
                    inHomeFeed: widget.inHomeNavigation,
                    bio: grant.avatar.shortBio ?? '',
                    favorite: pages != null || widget.fromFavorites
                        ? _favoriteButton(id)
                        : grant.favorite,
                    onPanel: (open) {
                      if (mounted)
                        setState(() => _panelAvatarId = open ? id : null);
                    },
                  );
                },
              ),
            ],
          ),
        ),
      );

  Widget _favoritePages(String id, Widget content) {
    // The active card is visible before its swipe neighbours are confirmed.
    // Move that card into the pager without disposing its live player.
    final body = KeyedSubtree(key: _favoriteBodyKey, child: content);
    final owner = currentOwnerLogin();
    final opening = widget.favoriteOpening;
    final visibleRow = opening?.owner == owner ? opening?.visibleRow : null;
    _watchPrivateFavorites(
      _swipeFavorites.where((item) => visibleRow?.call(item)?.isPublic != true),
    );
    final ids = _swipeFavorites
        .where(
          (item) =>
              item == id ||
              visibleRow?.call(item)?.isPublic == true ||
              _favoriteAccess[item] == 'granted' ||
              _favoriteAccess[item] == 'public',
        )
        .toList();
    final index = ids.indexOf(id);
    if (owner != null &&
        ModalRoute.isCurrentOf(context) == true &&
        TickerMode.valuesOf(context).enabled) {
      _prepareUpcoming(
        upcomingFeedHeroes(ids, index),
        (id) => visibleRow?.call(id),
      );
      _countWindow.update(
        _countRows(ids, index),
        private: (id) =>
            visibleRow?.call(id)?.isPublic != true &&
            _favoriteAccess[id] != 'public',
      );
    }
    final awaitingFavorites =
        !_favoritesReady ||
        _favoriteAccessSubs.keys.any((key) => _favoriteAccess[key] == null);
    if (owner == null ||
        index < 0 ||
        ids.length < 2 ||
        _privateOpen ||
        _searchOpen ||
        _panelAvatarId != null) {
      if (ModalRoute.isCurrentOf(context) == true) {
        if (awaitingFavorites &&
            owner != null &&
            !_privateOpen &&
            !_searchOpen &&
            _panelAvatarId == null) {
          web.allowStartupFavoriteTaps(id);
        } else {
          web.takeStartupHomeSwipe(favoriteId: id);
        }
      }
      return body;
    }
    void select(String next) {
      if (!mounted ||
          currentOwnerLogin() != owner ||
          ModalRoute.isCurrentOf(context) != true ||
          !_swipeFavorites.contains(next) ||
          (visibleRow?.call(next)?.isPublic != true &&
              _favoriteAccess[next] != 'granted' &&
              _favoriteAccess[next] != 'public')) {
        return;
      }
      final row = visibleRow?.call(next);
      if (row?.isPublic == true || _favoriteAccess[next] == 'public') {
        web.warmFavorite(next);
      }
      final owned =
          row?.isPublic != true &&
          (row?.userId == owner.uid ||
              OwnerStartSession.forOwner(owner.uid)?.listPublication(next) ==
                  false);
      final FavoriteFeedOpening? opening = visibleRow == null
          ? null
          : (owner: owner, id: next, visibleRow: visibleRow);
      final frame = !owned && _favoriteAccess[next] == 'granted'
          ? _homePreviewKeys[next]?.currentState?.takeVisible()
          : null;
      Navigator.of(context).pushReplacementNamed(
        favoriteFeedPath(next, owned: owned),
        arguments: frame == null ? opening : (opening: opening, frame: frame),
      );
    }

    return FavoriteMediaPages(
      key: ValueKey((id, _accountVersion, index)),
      index: index,
      ids: ids,
      takeStartupSteps: () {
        if (ModalRoute.isCurrentOf(context) != true) return null;
        return web.takeStartupHomeSwipe(favoriteId: id)?.steps;
      },
      preview: (id) {
        if (visibleRow?.call(id)?.isPublic != true &&
            _favoriteAccess[id] != 'public') {
          return _privateSwipePreview(id);
        }
        final login = jsonEncode({
          'project': owner.project,
          'uid': owner.uid,
          'login': owner.login,
        });
        final photos = _heroWrites[id]?.photos ?? _heroPhotoIds?.contains(id);
        return web.favoriteSwipePreview(id, login, photos);
      },
      portrait: (id) {
        final row = visibleRow?.call(id);
        return row?.isPublic == true ? row?.setupPhotoUrl : null;
      },
      onVisibleChanged: (next) => _showSwipeCaption(next, id),
      onSelected: select,
      child: body,
    );
  }

  void _closeSocialOverlay() => setState(() => _socialOverlayUrl = null);

  void _finishGuestStart() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted ||
          ModalRoute.isCurrentOf(context) != true ||
          !web.hasHomeStart)
        return;
      if (web.finishHomeStart()) {
        _homeScaffold.currentState?.openDrawer();
      } else if (_directVisit != null) {
        setState(() {});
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

  String? _feedPortrait(AvatarData avatar) {
    final url = avatar.setupPhotoUrl;
    if (kIsWeb &&
        avatar.isPublic == true &&
        url != null &&
        PaintingBinding.instance.imageCache
            .statusForKey(NetworkImage(url))
            .keepAlive) {
      return url;
    }
    if (kIsWeb &&
        widget.ownerPreview &&
        avatar.isPublic != true &&
        url != null) {
      final key = OwnerAvatarRow.live(avatar).photoKey(currentOwnerLogin());
      final thumbnail = key == null ? null : web.getSessionStorage(key);
      if (thumbnail != null && thumbnail.startsWith('data:image/')) {
        return thumbnail;
      }
    }
    return url != null && _guestVisit != null
        ? web.guestFeedPoster(
            url,
            portraitOnly: true,
            scope: _guestVisit?.browserScope,
          )
        : url;
  }

  Widget _fanclubButton(AvatarData avatar, {VoidCallback? onPressed}) {
    final label = context.watch<LocalizationService>().t('feed.fanclub');
    return IconButton(
      tooltip: '$label · ${_publicName(avatar)}',
      padding: const EdgeInsets.all(3),
      constraints: const BoxConstraints.tightFor(width: 48, height: 48),
      icon: FanclubPortrait(
        avatarId: avatar.id,
        sourcePhoto: avatar.setupPhotoUrl,
        photo: _feedPortrait(avatar),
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
