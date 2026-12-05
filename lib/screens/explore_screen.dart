import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart' show LogicalKeyboardKey;
import 'package:provider/provider.dart';
import '../services/localization_service.dart';
import 'package:flutter/foundation.dart' show kIsWeb, setEquals;
import '../services/account_profile_documents.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import '../services/env_service.dart';
import '../services/public_avatar_service.dart';
import '../web/web_helpers.dart' as web;
import 'package:firebase_auth/firebase_auth.dart';
import 'package:font_awesome_flutter/font_awesome_flutter.dart';
import 'package:flutter_inappwebview/flutter_inappwebview.dart';
import 'package:http/http.dart' as http;
import '../models/avatar_data.dart';
import '../widgets/app_drawer.dart';
import '../widgets/avatar_community.dart';
import '../widgets/avatar_bookmark.dart';
import '../widgets/avatar_directory_search.dart';
import '../widgets/avatar_fanclub.dart';
import '../widgets/avatar_toolbar.dart';
import '../services/timeline_cart.dart';
import 'circles_screen.dart';
import 'ghost_labels_screen.dart';
import '../widgets/timeline_cart_sheet.dart';
import '../widgets/chat_hero_video.dart';
import '../widgets/guest_avatar_discovery.dart';
import '../widgets/home_tab_bar.dart';
import '../services/hero_media_preference.dart';
import '../services/chat_capabilities.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'deferred_avatar_chat.dart';
import 'home_navigation_screen.dart';
import 'favorites_screen.dart' show FavoriteAvatarReturn;
import '../services/owner_start_session.dart' show currentOwnerLogin;
// app_theme not needed here after extraction
// removed unused service/model/purchase imports after extracting widget
import '../widgets/timeline_items_sheet.dart';
import '../widgets/avatar_timeline_player.dart';
import '../widgets/timeline_ad_slot.dart' show showTimelineOfferPopup;

//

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
  final bool inHomeNavigation;
  final HeroVideoCache? videos;
  final GuestAvatarDiscovery? discovery;
  final Widget? ownerTestView;
  final OwnerCardVisit? ownerCard;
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
    this.videos,
    this.discovery,
    this.ownerTestView,
    this.ownerCard,
    this.resumePrivate,
    this.startPrivate = false,
    this.onClose,
  });

  @override
  State<ExploreScreen> createState() => ExploreScreenState();
}

/// Shown after the directory has confirmed that there are no public profiles.
class HomeDirectoryIntro extends StatelessWidget {
  const HomeDirectoryIntro({
    super.key,
    this.confirmedEmpty = false,
    this.showSignIn = false,
  });
  final bool confirmedEmpty, showSignIn;

  @override
  Widget build(BuildContext context) => Scaffold(
    backgroundColor: Colors.black,
    body: Center(
      child: Column(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          Image.asset(
            'assets/logo/logo_hauau.png',
            width: 240,
            height: 240,
            fit: BoxFit.contain,
          ),
          const SizedBox(height: 32),
          Text(
            'Dein Avatar in 2 Minuten',
            style: TextStyle(
              color: Colors.white.withValues(alpha: 0.9),
              fontSize: 24,
              fontWeight: FontWeight.bold,
            ),
            textAlign: TextAlign.center,
          ),
          const SizedBox(height: 16),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 48),
            child: Text(
              context.watch<LocalizationService>().t('avatars.introHint'),
              style: TextStyle(
                color: Colors.white.withValues(alpha: 0.6),
                fontSize: 16,
                height: 1.5,
              ),
              textAlign: TextAlign.center,
            ),
          ),
          const SizedBox(height: 24),
          if (showSignIn)
            IconButton(
              icon: const Icon(Icons.login),
              tooltip: context.watch<LocalizationService>().t(
                'campaignShop.signIn',
              ),
              onPressed: () => Navigator.pushNamed(context, '/sign-in'),
            ),
          Visibility(
            visible: confirmedEmpty,
            maintainState: true,
            maintainSize: true,
            maintainAnimation: true,
            child: Text(
              'Noch keine öffentlichen Avatare',
              style: TextStyle(
                color: Colors.white.withValues(alpha: 0.4),
                fontSize: 14,
                fontStyle: FontStyle.italic,
              ),
              textAlign: TextAlign.center,
            ),
          ),
        ],
      ),
    ),
  );
}

class _InstagramOverviewOverlay extends StatefulWidget {
  final List<String> urls;
  final void Function(int index) onSelect;
  const _InstagramOverviewOverlay({required this.urls, required this.onSelect});
  @override
  State<_InstagramOverviewOverlay> createState() =>
      _InstagramOverviewOverlayState();
}

class _InstagramOverviewOverlayState extends State<_InstagramOverviewOverlay> {
  static const String _ua =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
  final Map<String, String> _thumbByUrl = <String, String>{};

  @override
  void initState() {
    super.initState();
    for (final url in widget.urls) {
      _loadThumb(url);
    }
  }

  String _normalizePermalink(String rawUrl) {
    try {
      final uri = Uri.parse(rawUrl.trim());
      final host = uri.host.toLowerCase();
      if (!host.contains('instagram.com')) return rawUrl.split('?').first;
      final parts = uri.pathSegments;
      final idx = parts.indexWhere((s) => s == 'reel' || s == 'p' || s == 'tv');
      if (idx >= 0 && idx + 1 < parts.length) {
        final kind = parts[idx];
        final id = parts[idx + 1];
        return 'https://www.instagram.com/$kind/$id/';
      }
      final base = rawUrl.split('?').first.split('#').first;
      return base.endsWith('/') ? base : '$base/';
    } catch (_) {
      final base = rawUrl.split('?').first.split('#').first;
      return base.endsWith('/') ? base : '$base/';
    }
  }

  Future<void> _loadThumb(String url) async {
    if (_thumbByUrl.containsKey(url)) return;
    try {
      final normalized = _normalizePermalink(url);
      final o = await http.get(
        Uri.parse(
          'https://www.instagram.com/oembed/?url=${Uri.encodeComponent(normalized)}',
        ),
        headers: {
          'User-Agent': _ua,
          'Accept': 'application/json',
          'Referer': 'https://www.instagram.com/',
        },
      );
      if (o.statusCode == 200) {
        final m = jsonDecode(o.body) as Map<String, dynamic>;
        final thumb = (m['thumbnail_url'] as String?) ?? '';
        if (thumb.isNotEmpty) {
          if (mounted) {
            setState(() {
              _thumbByUrl[url] = thumb;
            });
          }
          return;
        }
      }
    } catch (_) {}
    // Fallback 1: normale Seite scrapen
    try {
      final r = await http.get(
        Uri.parse(url),
        headers: {
          'User-Agent': _ua,
          'Accept': 'text/html',
          'Referer': 'https://www.instagram.com/',
        },
      );
      if (r.statusCode == 200) {
        final html = r.body;
        final regOg = RegExp(
          r'''<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']''',
          caseSensitive: false,
        );
        final regTw = RegExp(
          r'''<meta[^>]+name=["']twitter:image["'][^>]+content=["']([^"']+)["']''',
          caseSensitive: false,
        );
        String img = regOg.firstMatch(html)?.group(1) ?? '';
        if (img.isEmpty) {
          img = regTw.firstMatch(html)?.group(1) ?? '';
        }
        if (img.isNotEmpty && mounted) {
          setState(() {
            _thumbByUrl[url] = img;
          });
          return;
        }
      }
    } catch (_) {}
    // Fallback 2: Embed-Seite scrapen
    try {
      final embedUrl = '${_normalizePermalink(url)}embed';
      final r = await http.get(
        Uri.parse(embedUrl),
        headers: {
          'User-Agent': _ua,
          'Accept': 'text/html',
          'Referer': 'https://www.instagram.com/',
        },
      );
      if (r.statusCode == 200) {
        final html = r.body;
        final regOg = RegExp(
          r'''<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']''',
          caseSensitive: false,
        );
        final regTw = RegExp(
          r'''<meta[^>]+name=["']twitter:image["'][^>]+content=["']([^"']+)["']''',
          caseSensitive: false,
        );
        String img = regOg.firstMatch(html)?.group(1) ?? '';
        if (img.isEmpty) {
          img = regTw.firstMatch(html)?.group(1) ?? '';
        }
        if (img.isNotEmpty && mounted) {
          setState(() {
            _thumbByUrl[url] = img;
          });
          return;
        }
      }
    } catch (_) {}
  }

  @override
  Widget build(BuildContext context) {
    return GridView.builder(
      padding: const EdgeInsets.all(12),
      gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
        crossAxisCount: 3,
        mainAxisSpacing: 12,
        crossAxisSpacing: 12,
        childAspectRatio: 9 / 16,
      ),
      itemCount: widget.urls.length,
      itemBuilder: (context, index) {
        final url = widget.urls[index];
        final thumb = _thumbByUrl[url];
        return GestureDetector(
          onTap: () => widget.onSelect(index),
          child: ClipRRect(
            borderRadius: BorderRadius.circular(8),
            child: Container(
              color: Colors.white10,
              child: thumb == null
                  ? const Center(
                      child: FaIcon(
                        FontAwesomeIcons.instagram,
                        color: Colors.white54,
                        size: 28,
                      ),
                    )
                  : Image.network(
                      thumb,
                      fit: BoxFit.cover,
                      headers: const {
                        'User-Agent': _ua,
                        'Referer': 'https://www.instagram.com/',
                        'Accept':
                            'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
                      },
                    ),
            ),
          ),
        );
      },
    );
  }
}

class AvatarFeedProfiles extends StatelessWidget {
  const AvatarFeedProfiles({
    super.key,
    required this.pages,
    required this.ownerCard,
    required this.builder,
  });
  final PublicAvatarPages pages;
  final OwnerCardVisit? ownerCard;
  final AsyncWidgetBuilder<List<AvatarData>?> builder;

  @override
  Widget build(BuildContext context) {
    Widget publicDirectory() => StreamBuilder<List<AvatarData>?>(
      key: ObjectKey(pages),
      stream: pages.results,
      initialData: pages.initialData,
      builder: builder,
    );
    final card = ownerCard;
    if (card == null) return publicDirectory();
    return ListenableBuilder(
      listenable: card.changes,
      builder: (context, _) {
        final profiles = card.profiles();
        return profiles == null
            ? publicDirectory()
            : builder(
                context,
                AsyncSnapshot.withData(ConnectionState.active, profiles),
              );
      },
    );
  }
}

class ExploreScreenState extends State<ExploreScreen> {
  final _homeScaffold = GlobalKey<ScaffoldState>();
  final _feedClips = Expando<Future<String?>>();
  final _resolvedClips = Expando<String>();
  (String, String?, bool)? _currentHeroPlayback;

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
  Set<String> _heroPhotoIds = {};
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

  String? _restoreAvatarId;
  StreamSubscription<User?>? _accounts;
  bool _hasBeenVisible = false;
  AvatarData? _preparedHomeAvatar;
  (String?, DateTime?, bool)? _observedAccount;

  // PageController für persistente Scroll-Position
  late PageController _pageController;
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
    _pageController = PageController(initialPage: _currentPageIndex);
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

  Future<void> _openInstagramOverview(String avatarId) async {
    final doc = await FirebaseFirestore.instance
        .collection('avatars')
        .doc(avatarId)
        .collection('social_accounts')
        .doc('instagram')
        .get();
    final urls = ((doc.data()?['manualUrls'] as List?) ?? const [])
        .map((e) => e.toString().trim())
        .where((e) => e.isNotEmpty)
        .toList();
    if (urls.isEmpty) return;
    final topInset = MediaQuery.of(context).padding.top + 56;
    final bottomInset = MediaQuery.of(context).padding.bottom + 16 + 48;
    await showDialog(
      context: context,
      barrierDismissible: true,
      barrierColor: Colors.transparent,
      builder: (_) {
        return Stack(
          children: [
            Positioned.fill(
              child: GestureDetector(onTap: () => Navigator.pop(context)),
            ),
            Positioned(
              top: topInset,
              left: 0,
              right: 0,
              bottom: bottomInset,
              child: Container(
                color: const Color(0xFF121212),
                child: _InstagramOverviewOverlay(
                  urls: urls,
                  onSelect: (index) {
                    _openSingleInstagramOverlay(urls[index]);
                  },
                ),
              ),
            ),
            Positioned(
              top: topInset + 4,
              right: 12,
              child: GestureDetector(
                onTap: () => Navigator.pop(context),
                child: Container(
                  width: 36,
                  height: 36,
                  decoration: BoxDecoration(
                    color: Colors.black.withValues(alpha: 0.7),
                    shape: BoxShape.circle,
                    border: Border.all(color: Colors.white24),
                  ),
                  child: const Icon(Icons.close, color: Colors.white, size: 20),
                ),
              ),
            ),
          ],
        );
      },
    );
  }

  Future<void> _openSingleInstagramOverlay(String url) async {
    final topInset = MediaQuery.of(context).padding.top + 56;
    final bottomInset = MediaQuery.of(context).padding.bottom + 16 + 48;
    final html = _buildInstagramOverlayHtml(url);
    await showDialog(
      context: context,
      barrierDismissible: true,
      barrierColor: Colors.transparent,
      builder: (_) {
        InAppWebViewController? controller;
        return Stack(
          children: [
            Positioned.fill(
              child: GestureDetector(
                onTap: () async {
                  try {
                    await controller?.loadUrl(
                      urlRequest: URLRequest(url: WebUri('about:blank')),
                    );
                  } catch (_) {}
                  if (context.mounted) Navigator.pop(context);
                },
              ),
            ),
            Positioned(
              top: topInset,
              left: 0,
              right: 0,
              bottom: bottomInset,
              child: InAppWebView(
                initialData: InAppWebViewInitialData(
                  data: html,
                  mimeType: 'text/html',
                  encoding: 'utf-8',
                ),
                initialSettings: InAppWebViewSettings(
                  transparentBackground: false,
                  javaScriptEnabled: true,
                  mediaPlaybackRequiresUserGesture: false,
                  allowsInlineMediaPlayback: true,
                  disableContextMenu: true,
                  supportZoom: false,
                  verticalScrollBarEnabled: true,
                ),
                onWebViewCreated: (c) {
                  controller = c;
                },
                shouldOverrideUrlLoading: (c, action) async {
                  // Nur echte User-Link-Klicks im Hauptframe blockieren (verhindert Redirect raus aus dem Overlay)
                  final isMain = action.isForMainFrame ?? true;
                  if (isMain &&
                      action.navigationType == NavigationType.LINK_ACTIVATED) {
                    return NavigationActionPolicy.CANCEL;
                  }
                  // Alle internen Ressourcen-Navigationsschritte des Embeds erlauben
                  return NavigationActionPolicy.ALLOW;
                },
                onCreateWindow: (c, action) async {
                  // Blockiere Popups/Neue Fenster von Instagram-Embed
                  return false;
                },
                onConsoleMessage: (c, msg) {
                  // Ignorieren
                },
              ),
            ),
          ],
        );
      },
    );
  }

  String _buildInstagramOverlayHtml(String postUrl) {
    // Verwende iframe-Embed (stabiler in WKWebView), Navigation wird im WebView blockiert
    String permalink = postUrl.trim();
    try {
      final uri = Uri.parse(postUrl);
      final parts = uri.pathSegments;
      final idx = parts.indexWhere((s) => s == 'reel' || s == 'p' || s == 'tv');
      if (idx >= 0 && idx + 1 < parts.length) {
        final kind = parts[idx];
        final id = parts[idx + 1];
        permalink = 'https://www.instagram.com/$kind/$id/';
      } else {
        final base = postUrl.split('?').first.split('#').first;
        permalink = base.endsWith('/') ? base : '$base/';
      }
    } catch (_) {
      final base = postUrl.split('?').first.split('#').first;
      permalink = base.endsWith('/') ? base : '$base/';
    }
    final iframe = '${permalink}embed';
    return '''
<!doctype html>
<html>
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
    <style>
      html, body { margin:0; padding:0; background:#000; height:100%; overflow:hidden; }
      .wrap { width:100%; height:100%; display:flex; align-items:center; justify-content:center; }
      iframe { width:min(540px, 100%); height:90vh; border:none; border-radius:8px; }
    </style>
  </head>
  <body>
    <div class="wrap">
      <iframe src="$iframe" allowfullscreen allow="autoplay; clipboard-write; encrypted-media; picture-in-picture; web-share"></iframe>
    </div>
  </body>
</html>
''';
  }

  String? getCurrentAvatarId() => _currentAvatarId;

  bool isAvatarFavorite(String? avatarId) {
    if (avatarId == null) return false;
    return _favorites.selected(avatarId);
  }

  @override
  void dispose() {
    _timelineTimer?.cancel();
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
    _pageController.dispose();
    _explorerTimer?.cancel();
    _imageTick.dispose();
    _favorites.dispose();

    super.dispose();
  }

  StreamSubscription<DocumentSnapshot<Map<String, dynamic>>>? _favoriteChanges;
  bool get _favoritesReady => _favorites.ready;

  void _watchFavorites(User? user) {
    if (!mounted) return;
    final account = (
      user?.uid,
      user?.metadata.lastSignInTime,
      user?.isAnonymous == false,
    );
    if (_observedAccount == account) return;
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
    final version = ++_accountVersion;
    closePrivate();
    _keptChatId = null;
    _privateDrafts.clear();
    _panelAvatarId = null;
    _favoriteChanges?.cancel();
    _favorites.reset();
    _heroPhotoIds.clear();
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
      if (!current() ||
          doc.metadata.isFromCache ||
          doc.metadata.hasPendingWrites) {
        return;
      }
      final modes = doc.data()?['chatHeroPhotos'];
      final photoIds = modes is Map
          ? modes.entries
                .where((e) => e.value == true)
                .map((e) => e.key.toString())
                .toSet()
          : <String>{};
      final firstProfile = !_favoritesReady;
      _favorites.acceptProfile(doc);
      if (firstProfile || !setEquals(_heroPhotoIds, photoIds)) {
        setState(() => _heroPhotoIds = photoIds);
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
            setState(() {});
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
    final restored = _directVisit?.restoredPhotos;
    if (!_heroModeReady && _canRestoreMode(avatar.id) && restored != null) {
      return restored;
    }
    if (FirebaseAuth.instance.currentUser == null) {
      return _guestModes?.getBool(HeroMediaPreference.guestKey(avatar.id)) ??
          false;
    }
    return _heroPhotoIds.contains(avatar.id);
  }

  bool get _heroModeReady => FirebaseAuth.instance.currentUser == null
      ? _guestModes != null
      : _favoritesReady;

  bool _canRestoreMode(String id) =>
      _directVisit?.directAvatar == id ||
      (_directVisit?.memberHome == true && _directVisit?.avatarId == id);

  Future<void> _toggleFeedHero(AvatarData avatar) async {
    if (!_heroModeReady) return;
    final pending = _heroWrites[avatar.id];
    final choice = pending ?? HeroMediaChoice(_showsPhotos(avatar));
    setState(() {
      choice.photos = !choice.photos;
      _heroWrites[avatar.id] = choice;
    });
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
        setState(() {
          if (choice.confirmed) {
            _heroPhotoIds.add(avatar.id);
          } else {
            _heroPhotoIds.remove(avatar.id);
          }
          _heroWrites.remove(avatar.id);
        });
      }
    }
  }

  // Explorer Timeline: Starte 2-Sekunden-Loop
  void _startExplorerTimer(String avatarId) {
    _explorerTimer?.cancel();

    final images = _explorerImages[avatarId];
    final avatar = _cachedAvatars.where((a) => a.id == avatarId).firstOrNull;
    if (avatar == null ||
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
      precacheImage(
        NetworkImage(images[next]),
        context,
        onError: (_, _) => failed = true,
      ).then((_) => ready = true);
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
          widget.ownerCard == null) {
        final source = FavoriteAvatarReturn(owner, id, _publicProfiles);
        if (await HomeNavigationScreenState.returnToFavorites(
          nav,
          route!,
          source,
        )) {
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
    void finishStart() {
      if (visible && web.hasHomeStart) _finishGuestStart();
    }

    if (_guestVisit == null) finishStart();
    final profiles = AvatarFeedProfiles(
      pages: _publicProfiles,
      ownerCard: widget.ownerCard,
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

        if (!snapshot.hasData) {
          _directVisit?.prepare(context, null);
          _clearProfiles(keepImagePosition: true);
          if (!widget.publicEntry || widget.ownerCard != null) {
            return Center(
              child: Text(
                context.watch<LocalizationService>().t('creatorAd.loading'),
              ),
            );
          }
          return SizedBox.expand(child: _openingPortrait(loading: true));
        }
        final avatars = snapshot.data!;
        if (!identical(avatars, _cachedAvatars)) {
          final previousId =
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
          for (final avatar in avatars) {
            _syncExplorerImages(avatar);
          }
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
            if (_guestVisit?.memberHome != true) {
              _guestVisit?.select(avatars[target].id);
              _guestVisit?.prepare(context, avatars);
            }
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
              if (!widget.publicEntry && target >= avatars.length - 3) {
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
          finishStart();
          if (widget.startPrivate) web.dismissPrivateStart();
          if (widget.ownerTestView case final ownerTest?) return ownerTest;
          return HomeDirectoryIntro(
            confirmedEmpty: true,
            showSignIn: FirebaseAuth.instance.currentUser == null,
          );
        }

        final current = avatars[_currentPageIndex];
        _syncCircleNav(_signedIn && current.hasCircles ? current.id : null);
        final visit = _guestVisit;
        if (visible && visit != null && visit.memberHome) {
          visit.select(current.id);
          visit.prepare(context, avatars);
        }
        _prepareTimeline(visible ? _timelineFor(current) : null);
        Widget pagedFeed() => PageView.builder(
          controller: _pageController,
          scrollDirection: Axis.vertical,
          itemCount: _cachedAvatars.length,
          physics: _privateOpen
              ? const NeverScrollableScrollPhysics()
              : const BouncingScrollPhysics(),
          onPageChanged: (index) async {
            if (index >= _cachedAvatars.length) return;
            if (_guestVisit?.memberHome == true && !visible) return;
            _currentPageIndex = index; // Position speichern
            final avatarId = _cachedAvatars[index].id;
            _panelAvatarId = null;
            _currentAvatarId = avatarId;
            _circleNav.value = _signedIn && _cachedAvatars[index].hasCircles
                ? avatarId
                : null;
            _guestVisit?.select(avatarId);
            _guestVisit?.prepare(context, _cachedAvatars);
            if (!widget.publicEntry && index >= _cachedAvatars.length - 3) {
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
            return _buildFullscreenAvatarPage(_cachedAvatars[index]);
          },
        );
        Widget withCommunity(Widget content) => Stack(
          fit: StackFit.expand,
          children: [
            ExcludeSemantics(excluding: _panelAvatarId != null, child: content),
            if (_socialOverlayUrl == null)
              CommunityActions(
                key: ValueKey((current.id, _accountVersion)),
                avatarId: current.id,
                heading: current.displayName,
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
        // The public page's drawer must cover its caption and action rail too.
        return widget.publicEntry
            ? _buildFullscreenAvatarPage(current, withCommunity: withCommunity)
            : withCommunity(pagedFeed());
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
        : HomeTabBar(
            selected: widget.ownerCard == null ? 0 : 1,
            onSelect: _selectPublicTab,
          );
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

  Widget _buildFullscreenAvatarPage(
    AvatarData avatar, {
    Widget Function(Widget)? withCommunity,
  }) {
    final hasBio = avatar.shortBio?.trim().isNotEmpty == true;
    final panelOpen = _panelAvatarId == avatar.id;
    final photos = _showsPhotos(avatar);
    final current = _currentAvatarId == avatar.id;
    final visit =
        current && _keptChatId == avatar.id && avatar.offersPrivateChat
        ? _privateDrafts[avatar.id]
        : null;
    final private =
        _privateOpen && visit != null && visit.login == currentOwnerLogin();
    final visible =
        TickerMode.valuesOf(context).enabled &&
        ModalRoute.isCurrentOf(context) != false;
    final ownerClip = heroVideoSourceUrl(avatar.training?['heroVideoUrl']);
    final direct =
        _directVisit?.directAvatar == avatar.id ||
        (current && visible && _directVisit?.memberHome == true);
    final playable = (avatar.id, _heroUrl(avatar), true);
    final canSwitchMedia =
        !liveVoiceChat &&
        avatar.setupPhotoUrl != null &&
        (_currentHeroPlayback == playable ||
            (direct &&
                avatar.hasFeedVideo &&
                ownerClip != null &&
                _currentHeroPlayback != (avatar.id, ownerClip, false)));
    void toolbarAction(String action) {
      if (!mounted ||
          _currentAvatarId != avatar.id ||
          ModalRoute.isCurrentOf(context) != true ||
          _privateOpen ||
          _searchOpen ||
          _panelAvatarId != null)
        return;
      switch (action) {
        case 'search':
          _showSearch();
        case 'cart':
          showTimelineCart(
            context,
            cart: TimelineCart.forAuth(FirebaseAuth.instance),
          );
        case 'photos':
        case 'video':
          if (canSwitchMedia &&
              _heroModeReady &&
              (action == 'photos') != _showsPhotos(avatar)) {
            _toggleFeedHero(avatar);
          }
      }
    }

    if (direct &&
        current &&
        visible &&
        !panelOpen &&
        !private &&
        !_searchOpen &&
        !web.hasHomeStart) {
      final action = web.takeAvatarToolbarAction(avatar.id, _heroModeReady);
      if (action.isNotEmpty) {
        final version = _accountVersion;
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (version == _accountVersion) toolbarAction(action);
        });
      }
    }
    Widget? browserActions;
    if (kIsWeb && direct && !private && !panelOpen && !_searchOpen) {
      final cart = TimelineCart.forAuth(FirebaseAuth.instance);
      final loc = context.watch<LocalizationService>();
      final search = MaterialLocalizations.of(context).searchFieldLabel;
      browserActions = ListenableBuilder(
        listenable: cart,
        builder: (_, _) => web.BrowserAvatarTools(
          key: ValueKey(avatar.id),
          avatar: avatar.id,
          photos: photos,
          mediaReady: _heroModeReady,
          count: cart.count,
          labels: {
            if (canSwitchMedia)
              'media': loc.t(
                photos ? 'gallery.menu.video' : 'campaignShop.photos',
              ),
            'search': search,
            'cart': "${loc.t('campaignShop.cart')} (${cart.count})",
          },
          onAction: toolbarAction,
        ),
      );
    }
    final mediaReady =
        _heroModeReady ||
        (_canRestoreMode(avatar.id) && _directVisit?.restoredPhotos != null);
    if (current &&
        visible &&
        !panelOpen &&
        !liveVoiceChat &&
        avatar.hasFeedVideo &&
        ownerClip == null) {
      _feedClip(avatar);
    }
    final clip = _feedClips[avatar];
    final guestStart =
        current && visible && _guestVisit != null && web.hasHomeStart;
    final photoStart =
        current &&
        visible &&
        web.hasHomeStart &&
        (!guestStart || (mediaReady && photos));
    if (guestStart && mediaReady && !photos) {
      final url = _heroUrl(avatar);
      if (url != null && _currentHeroPlayback == (avatar.id, url, true)) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (!mounted ||
              !web.hasHomeStart ||
              _currentAvatarId != avatar.id ||
              _showsPhotos(avatar))
            return;
          web.onGuestVideoFrame(url, () {
            if (mounted &&
                _currentAvatarId == avatar.id &&
                !_showsPhotos(avatar)) {
              _finishGuestStart();
              WidgetsBinding.instance.scheduleFrame();
            }
          });
        });
      }
    }

    final appBar = panelOpen || _searchOpen
        ? null
        : avatarToolbar(
            context: context,
            leading: widget.publicEntry && (widget.onClose == null || private)
                ? const DrawerButton(color: Colors.white)
                : const SizedBox.shrink(),
            browserActions: browserActions,
            switchMedia: canSwitchMedia
                ? HeroMediaToggle(
                    photos: photos,
                    onPressed: _heroModeReady
                        ? () => _toggleFeedHero(avatar)
                        : null,
                  )
                : null,
            onSearch: _showSearch,
          );
    final body = Stack(
      fit: StackFit.expand,
      children: [
        // Hero-Widget für nahtlosen Übergang zum Chat!
        Hero(
          tag: 'avatar-${avatar.id}',
          child: ListenableBuilder(
            listenable: _imageTick,
            builder: (context, _) {
              final imageUrl =
                  _currentImage[avatar.id] ?? avatar.avatarImageUrl;
              if (current && visible && _guestVisit != null && _heroModeReady) {
                final prefersPhotos = _prefersHeroPhotos(avatar);
                web.rememberGuestMedia(
                  avatar.id,
                  imageUrl,
                  prefersPhotos ? null : _heroUrl(avatar),
                  prefersPhotos,
                  scope: _guestVisit?.browserScope,
                );
              }
              if (private && visible && _heroModeReady) {
                web.rememberPrivateHero(
                  avatar.id,
                  imageUrl,
                  _prefersHeroPhotos(avatar)
                      ? null
                      : ownerClip ?? _resolvedClips[avatar],
                );
                if (imageUrl == null) web.privateHeroFrame(avatar.id);
              }
              if (photoStart && imageUrl == null) {
                _finishGuestStart();
              }
              final photo = imageUrl == null
                  ? ColoredBox(color: Colors.grey.shade800)
                  : Image.network(
                      _guestVisit == null
                          ? imageUrl
                          : web.guestFeedPoster(
                              imageUrl,
                              scope: _guestVisit?.browserScope,
                            ),
                      key: _guestVisit == null ? null : ObjectKey(avatar),
                      gaplessPlayback: _guestVisit != null,
                      width: double.infinity,
                      height: double.infinity,
                      fit: BoxFit.cover,
                      frameBuilder: (context, child, frame, synchronous) {
                        if (frame == null && !synchronous)
                          return _openingPortrait();
                        if (private && visible) web.privateHeroFrame(avatar.id);
                        if (photoStart) {
                          _finishGuestStart();
                        }
                        return child;
                      },
                      errorBuilder: (_, _, _) {
                        if (private && visible) web.privateHeroFrame(avatar.id);
                        if (photoStart) {
                          _finishGuestStart();
                        }
                        return _openingPortrait();
                      },
                    );
              // Keep the photo gallery out of the selected video while its
              // own player resolves the public clip or decodes the first frame.
              final heroFallback =
                  (widget.publicEntry || (kIsWeb && _guestVisit != null)) &&
                      widget.ownerCard == null &&
                      !widget.startPrivate &&
                      !private &&
                      !photos
                  ? const SizedBox.expand()
                  : photo;
              Widget video(String url) => TickerMode(
                enabled: visible && current,
                child:
                    (_guestVisit == null && !widget.startPrivate && !private
                        ? null
                        : web.reloadHeroVideo(
                            avatar.id,
                            url,
                            privateChat: widget.startPrivate,
                            scope: _guestVisit?.browserScope,
                            active: !photos && current,
                            paused: panelOpen,
                            modeReady: mediaReady,
                            fallback: heroFallback,
                            onPlayableChanged: (playable) =>
                                _heroPlaybackChanged(avatar, url, playable),
                          )) ??
                    ChatHeroVideo(
                      key: ValueKey((avatar.id, url)),
                      url: url,
                      onPlayableChanged: (playable) =>
                          _heroPlaybackChanged(avatar, url, playable),
                      active: !photos && current,
                      paused: panelOpen,
                      modeReady: mediaReady,
                      videos: widget.videos ?? _guestVisit?.videos,
                      avatarId: avatar.id,
                      fallback: heroFallback,
                      resume:
                          widget.ownerCard?.mediaPosition ??
                          (_guestVisit?.avatarId == avatar.id
                              ? _guestVisit?.position
                              : null),
                    ),
              );
              if (ownerClip != null) return video(ownerClip);
              if (clip == null) return heroFallback;
              return FutureBuilder<String?>(
                key: ObjectKey(clip),
                initialData: _resolvedClips[avatar],
                future: clip,
                builder: (context, data) {
                  final url = data.data;
                  if (url == null || url.isEmpty) {
                    return data.connectionState == ConnectionState.done
                        ? photo
                        : heroFallback;
                  }
                  return video(url);
                },
              );
            },
          ),
        ),
        Stack(
          children: [
            const AvatarHeaderShade(),
            // Social iFrame Overlay (zwischen Header und Footer)
            if (_socialOverlayUrl != null)
              Positioned(
                top: MediaQuery.of(context).padding.top + 56,
                left: 0,
                right: 0,
                // exakt über der unteren Button-Leiste verbleiben
                bottom: MediaQuery.of(context).padding.bottom + 16 + 48,
                child: InAppWebView(
                  initialSettings: InAppWebViewSettings(
                    javaScriptEnabled: true,
                  ),
                  initialUrlRequest: URLRequest(
                    url: WebUri(_socialOverlayUrl!),
                  ),
                ),
              ),
            if (_socialOverlayUrl != null)
              Positioned(
                top: MediaQuery.of(context).padding.top + 56 + 8,
                right: 12,
                child: GestureDetector(
                  onTap: () => setState(() => _socialOverlayUrl = null),
                  child: Container(
                    width: 36,
                    height: 36,
                    decoration: BoxDecoration(
                      color: Colors.black.withValues(alpha: 0.7),
                      shape: BoxShape.circle,
                      border: Border.all(color: Colors.white24),
                    ),
                    child: const Icon(
                      Icons.close,
                      color: Colors.white,
                      size: 20,
                    ),
                  ),
                ),
              ),
            if (!private && hasBio && _socialOverlayUrl == null)
              const Positioned.fill(
                child: IgnorePointer(
                  child: FractionallySizedBox(
                    alignment: Alignment.bottomCenter,
                    heightFactor: .66,
                    child: DecoratedBox(
                      decoration: BoxDecoration(
                        gradient: LinearGradient(
                          begin: Alignment.bottomCenter,
                          end: Alignment.topCenter,
                          stops: [0, .52, 1],
                          colors: [
                            Color(0xF0000000),
                            Color(0x66000000),
                            Colors.transparent,
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            if (_socialOverlayUrl != null && !panelOpen)
              PositionedDirectional(
                end: 8,
                bottom: private ? 12 : CommunityActions.captionHeight,
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    _timelineButton(avatar),
                    if (_signedIn) _favoriteButton(avatar.id),
                    _buildSocialDropupButton(avatar.id, height: 40),
                    _fanclubButton(avatar),
                  ],
                ),
              ),
          ],
        ),
        if (current && !private && widget.ownerCard == null)
          AvatarTimelinePlayer(
            key: ValueKey((
              avatar.id,
              avatar.publicationEpoch,
              _accountVersion,
              avatar.updatedAt,
            )),
            view: _timelineFor(avatar),
            active:
                visible &&
                !panelOpen &&
                !_searchOpen &&
                _socialOverlayUrl == null,
            onOffer: (offer) => showTimelineOfferPopup(
              context,
              offer,
              heroImageUrl: avatar.setupPhotoUrl,
              heroThumbnail: _feedPortrait(avatar),
            ),
          ),
        if (visit != null && visit.login == currentOwnerLogin())
          Visibility(
            key: ObjectKey(visit),
            visible: private && !panelOpen && !_searchOpen,
            maintainState: true,
            child: privateChatForeground(context, avatar.id, visit),
          ),
      ],
    );
    return Scaffold(
      backgroundColor: Colors.black,
      extendBodyBehindAppBar: true,
      drawer: widget.publicEntry && (widget.onClose == null || private)
          ? const AppDrawer()
          : null,
      appBar: appBar,
      body: withCommunity?.call(body) ?? body,
    );
  }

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
    return url != null && _guestVisit != null
        ? web.guestFeedPoster(
            url,
            portraitOnly: true,
            scope: _guestVisit?.browserScope,
          )
        : url;
  }

  Widget _fanclubButton(AvatarData avatar) {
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
      onPressed: () => _openFanclub(avatar),
    );
  }

  Future<void> _openFanclub(AvatarData avatar) => showModalBottomSheet<void>(
    context: context,
    showDragHandle: true,
    useSafeArea: true,
    isScrollControlled: true,
    builder: (sheet) => AvatarFeedProfiles(
      pages: _publicProfiles,
      ownerCard: widget.ownerCard,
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
          name: _publicName(profile),
          photo: _feedPortrait(profile),
          bio: profile.shortBio?.trim() ?? '',
          onRefresh: _privateOpen ? _privateDrafts[profile.id]?.refresh : null,
        );
      },
    ),
  );

  AvatarTimelineView _timelineFor(AvatarData avatar) {
    final version =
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

  Widget _timelineButton(AvatarData avatar) => MouseRegion(
    onEnter: (_) => _timelineFor(avatar).load().ignore(),
    child: IconButton(
      tooltip: context.read<LocalizationService>().t('timeline.current'),
      color: Colors.white,
      icon: const Icon(Icons.timeline),
      onPressed: () => _openTimelineOverlay(avatar, _publicName(avatar)),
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

  Widget _buildSocialDropupButton(String avatarId, {double height = 48}) {
    return _SocialMenuSource(
      key: ValueKey((
        avatarId,
        _accountVersion,
        FirebaseFirestore.instance.app.name,
      )),
      watch: () => _watchConnectedSocials(avatarId),
      builder: (links, updates) {
        if (links.isEmpty) return const SizedBox.shrink();
        return SizedBox(
          width: 56,
          height: height,
          child: ElevatedButton(
            onPressed: () => _openSocialMenu(avatarId, updates),
            style: ElevatedButton.styleFrom(
              backgroundColor: Colors.black.withValues(alpha: 0.7),
              foregroundColor: Colors.white,
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(12),
              ),
              padding: EdgeInsets.zero,
            ),
            child: const FaIcon(
              FontAwesomeIcons.globe,
              size: 20,
              color: Colors.white,
            ),
          ),
        );
      },
    );
  }

  void _openSocialMenu(
    String avatarId,
    Stream<List<Map<String, String>>> updates,
  ) async {
    await showDialog(
      context: context,
      barrierDismissible: true,
      barrierColor: Colors.transparent,
      builder: (_) => StreamBuilder<List<Map<String, String>>>(
        stream: updates,
        builder: (context, snapshot) {
          final links = snapshot.connectionState == ConnectionState.done
              ? const <Map<String, String>>[]
              : snapshot.data ?? const [];
          return Stack(
            children: [
              // Schließen bei Tap außerhalb
              Positioned.fill(
                child: GestureDetector(
                  onTap: () => Navigator.of(context).pop(),
                ),
              ),
              // Dropup Panel
              Positioned(
                right: 12,
                bottom: 88,
                child: Material(
                  color: Colors.transparent,
                  child: Container(
                    width: 200,
                    padding: const EdgeInsets.symmetric(vertical: 8),
                    decoration: BoxDecoration(
                      gradient: const LinearGradient(
                        colors: [
                          Color(0xFFE91E63),
                          Color(0xFF8AB4F8),
                          Color(0xFF00E5FF),
                        ],
                        stops: [0.0, 0.5, 1.0],
                      ),
                      borderRadius: BorderRadius.circular(12),
                      boxShadow: const [
                        BoxShadow(color: Colors.black54, blurRadius: 12),
                      ],
                    ),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: links.map((e) {
                        final provider = e['provider']!;
                        return InkWell(
                          borderRadius: BorderRadius.circular(12),
                          onTap: () {
                            Navigator.of(context).pop();
                            final p = provider.toLowerCase();
                            if (p == 'tiktok') {
                              _openTikTokOverview(avatarId);
                            } else if (p == 'instagram') {
                              _openInstagramProfile(avatarId);
                            } else if (p == 'linkedin') {
                              _openLinkedInOverview(avatarId);
                            } else if (p == 'x' || p == 'twitter') {
                              _openXOverview(avatarId);
                            } else {
                              final embedUrl = _buildSocialEmbedUrl(
                                provider,
                                avatarId,
                              );
                              _openAvatarIframe(embedUrl);
                            }
                          },
                          child: Padding(
                            padding: const EdgeInsets.symmetric(
                              horizontal: 12,
                              vertical: 10,
                            ),
                            child: Row(
                              crossAxisAlignment: CrossAxisAlignment.center,
                              children: [
                                _whiteIcon(provider, size: 18),
                                const SizedBox(width: 10),
                                Expanded(
                                  child: Text(
                                    provider,
                                    textAlign: TextAlign.left,
                                    style: const TextStyle(
                                      color: Colors.white,
                                      fontSize: 14,
                                      fontWeight: FontWeight.w600,
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          ),
                        );
                      }).toList(),
                    ),
                  ),
                ),
              ),
            ],
          );
        },
      ),
    );
  }

  // (Legacy GMBC-Button entfernt – aktuell nicht genutzt)

  Widget _brandBtn(Widget icon, VoidCallback onTap) {
    return SizedBox(
      width: 48,
      height: 48,
      child: ElevatedButton(
        onPressed: onTap,
        style: ElevatedButton.styleFrom(
          backgroundColor: Colors.black.withValues(alpha: 0.7),
          foregroundColor: Colors.white,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(12),
          ),
          padding: EdgeInsets.zero,
        ),
        child: icon,
      ),
    );
  }

  // (Legacy GMBC-Button entfernt – aktuell nicht genutzt)

  String _buildSocialEmbedUrl(String provider, String avatarId) {
    final p = provider.toLowerCase();
    if (p == 'instagram') {
      return '${EnvService.cloudFunctionsBaseUrl()}/socialEmbedPage?provider=instagram&avatarId=$avatarId';
    }
    if (p == 'facebook') {
      return '${EnvService.cloudFunctionsBaseUrl()}/socialEmbedPage?provider=facebook&avatarId=$avatarId';
    }
    if (p == 'tiktok') {
      return '${EnvService.cloudFunctionsBaseUrl()}/socialEmbedPage?provider=tiktok&avatarId=$avatarId';
    }
    return 'about:blank';
  }

  Stream<List<Map<String, String>>> _watchConnectedSocials(String avatarId) {
    return FirebaseFirestore.instance
        .collection('avatars')
        .doc(avatarId)
        .collection('social_accounts')
        .snapshots(includeMetadataChanges: true)
        .map((qs) {
          final items = <Map<String, String>>[];
          if (qs.metadata.isFromCache) return items;
          for (final d in qs.docs) {
            final m = d.data();
            final id = d.id.toLowerCase();

            // 1. Prüfe ON/OFF Switch (connected-Feld)
            final isOn = (m['connected'] as bool?) ?? false;
            if (!isOn) continue; // OFF -> nicht anzeigen

            // 2. Prüfe, ob der jeweilige Provider Daten hat:
            //    - TikTok: manualUrls vorhanden
            //    - Instagram: profileUrl gesetzt
            bool hasData = false;
            if (id == 'tiktok') {
              final manual = ((m['manualUrls'] as List?) ?? const [])
                  .map((e) => e.toString().trim())
                  .where((e) => e.isNotEmpty)
                  .toList();
              hasData = manual.isNotEmpty;
            } else if (id == 'instagram') {
              final profileUrl = (m['profileUrl'] as String?)?.trim() ?? '';
              hasData = profileUrl.isNotEmpty;
            } else {
              final manual = ((m['manualUrls'] as List?) ?? const [])
                  .map((e) => e.toString().trim())
                  .where((e) => e.isNotEmpty)
                  .toList();
              hasData = manual.isNotEmpty;
            }
            if (!hasData) continue;

            // Provider-Name ermitteln
            String providerName = (m['providerName'] as String?) ?? '';
            if (providerName.isEmpty) {
              if (id == 'tiktok') {
                providerName = 'TikTok';
              } else if (id == 'instagram')
                providerName = 'Instagram';
              else if (id == 'facebook')
                providerName = 'Facebook';
              else
                providerName = id;
            }

            items.add({'provider': providerName, 'url': ''});
          }
          return items;
        });
  }

  String _detectProvider(String url) {
    final u = url.toLowerCase();
    if (u.contains('instagram.com')) return 'Instagram';
    if (u.contains('facebook.com')) return 'Facebook';
    if (u.contains('tiktok.com')) return 'TikTok';
    if (u.contains('x.com') || u.contains('twitter.com')) return 'X';
    if (u.contains('linkedin.com')) return 'LinkedIn';
    return 'Website';
  }

  Widget _brandIcon(String provider, {double size = 20}) {
    switch (provider.toLowerCase()) {
      case 'instagram':
        return FaIcon(
          FontAwesomeIcons.instagram,
          color: const Color(0xFFE4405F),
          size: size,
        );
      case 'facebook':
        return FaIcon(
          FontAwesomeIcons.facebook,
          color: const Color(0xFF1877F2),
          size: size,
        );
      case 'x':
        return FaIcon(
          FontAwesomeIcons.xTwitter,
          color: Colors.white,
          size: size,
        );
      case 'tiktok':
        return FaIcon(FontAwesomeIcons.tiktok, color: Colors.white, size: size);
      case 'linkedin':
        return FaIcon(
          FontAwesomeIcons.linkedin,
          color: const Color(0xFF0A66C2),
          size: size,
        );
      default:
        return FaIcon(FontAwesomeIcons.globe, color: Colors.white, size: size);
    }
  }

  Widget _whiteIcon(String provider, {double size = 20}) {
    switch (provider.toLowerCase()) {
      case 'instagram':
        return FaIcon(
          FontAwesomeIcons.instagram,
          color: Colors.white,
          size: size,
        );
      case 'facebook':
        return FaIcon(
          FontAwesomeIcons.facebook,
          color: Colors.white,
          size: size,
        );
      case 'tiktok':
        return FaIcon(FontAwesomeIcons.tiktok, color: Colors.white, size: size);
      case 'linkedin':
        return FaIcon(
          FontAwesomeIcons.linkedin,
          color: Colors.white,
          size: size,
        );
      case 'x':
      case 'twitter':
        return FaIcon(
          FontAwesomeIcons.xTwitter,
          color: Colors.white,
          size: size,
        );
      default:
        return FaIcon(FontAwesomeIcons.globe, color: Colors.white, size: size);
    }
  }

  void _openAvatarIframe(String url) {
    setState(() {
      _socialOverlayUrl = url;
    });
  }

  Future<void> _openInstagramProfile(String avatarId) async {
    final doc = await FirebaseFirestore.instance
        .collection('avatars')
        .doc(avatarId)
        .collection('social_accounts')
        .doc('instagram')
        .get();
    final url0 = (doc.data()?['profileUrl'] as String?)?.trim() ?? '';
    if (url0.isEmpty) return;
    final url = url0.endsWith('/') ? url0 : '$url0/';
    final topInset = MediaQuery.of(context).padding.top + 56;
    final bottomInset = MediaQuery.of(context).padding.bottom + 16 + 48;
    await showDialog(
      context: context,
      barrierDismissible: true,
      barrierColor: Colors.transparent,
      builder: (_) {
        InAppWebViewController? controller;
        return Stack(
          children: [
            Positioned.fill(
              child: GestureDetector(
                onTap: () async {
                  try {
                    await controller?.loadUrl(
                      urlRequest: URLRequest(url: WebUri('about:blank')),
                    );
                  } catch (_) {}
                  if (context.mounted) Navigator.pop(context);
                },
              ),
            ),
            Positioned(
              top: topInset,
              left: 0,
              right: 0,
              bottom: bottomInset,
              child: InAppWebView(
                initialUrlRequest: URLRequest(url: WebUri(url)),
                initialSettings: InAppWebViewSettings(
                  transparentBackground: false,
                  javaScriptEnabled: true,
                  allowsInlineMediaPlayback: true,
                  mediaPlaybackRequiresUserGesture: true,
                  disableContextMenu: true,
                  supportZoom: false,
                  verticalScrollBarEnabled: true,
                ),
                onWebViewCreated: (c) => controller = c,
                shouldOverrideUrlLoading: (c, action) async {
                  // Erlaube Navigation innerhalb IG; blockiere externe neue Fenster
                  return NavigationActionPolicy.ALLOW;
                },
                onCreateWindow: (c, action) async {
                  return false;
                },
              ),
            ),
          ],
        );
      },
    );
  }

  Future<void> _openTikTokOverview(String avatarId) async {
    final doc = await FirebaseFirestore.instance
        .collection('avatars')
        .doc(avatarId)
        .collection('social_accounts')
        .doc('tiktok')
        .get();
    final urls = ((doc.data()?['manualUrls'] as List?) ?? const [])
        .map((e) => e.toString().trim())
        .where((e) => e.isNotEmpty)
        .toList();
    if (urls.isEmpty) return;
    final topInset = MediaQuery.of(context).padding.top + 56;
    final bottomInset = MediaQuery.of(context).padding.bottom + 16 + 48;
    await showDialog(
      context: context,
      barrierDismissible: true,
      barrierColor: Colors.transparent,
      builder: (_) {
        return Stack(
          children: [
            Positioned.fill(
              child: GestureDetector(onTap: () => Navigator.pop(context)),
            ),
            Positioned(
              top: topInset,
              left: 0,
              right: 0,
              bottom: bottomInset,
              child: Container(
                color: const Color(0xFF121212),
                child: _TikTokOverviewOverlay(
                  urls: urls,
                  onSelect: (index) {
                    _openSingleTikTokOverlay(urls[index]);
                  },
                ),
              ),
            ),
            Positioned(
              top: topInset + 4,
              right: 12,
              child: GestureDetector(
                onTap: () => Navigator.pop(context),
                child: Container(
                  width: 36,
                  height: 36,
                  decoration: BoxDecoration(
                    color: Colors.black.withValues(alpha: 0.7),
                    shape: BoxShape.circle,
                    border: Border.all(color: Colors.white24),
                  ),
                  child: const Icon(Icons.close, color: Colors.white, size: 20),
                ),
              ),
            ),
          ],
        );
      },
    );
  }

  Future<void> _openSingleTikTokOverlay(String url) async {
    final topInset = MediaQuery.of(context).padding.top + 56;
    final bottomInset = MediaQuery.of(context).padding.bottom + 16 + 48;
    final html = await _buildTikTokOverlayHtml(url);
    await showDialog(
      context: context,
      barrierDismissible: true,
      barrierColor: Colors.transparent,
      builder: (_) {
        InAppWebViewController? controller;
        return Stack(
          children: [
            Positioned.fill(
              child: GestureDetector(
                onTap: () async {
                  try {
                    await controller?.loadUrl(
                      urlRequest: URLRequest(url: WebUri('about:blank')),
                    );
                  } catch (_) {}
                  if (context.mounted) Navigator.pop(context);
                },
              ),
            ),
            Positioned(
              top: topInset,
              left: 0,
              right: 0,
              bottom: bottomInset,
              child: InAppWebView(
                initialData: InAppWebViewInitialData(
                  data: html,
                  mimeType: 'text/html',
                  encoding: 'utf-8',
                ),
                initialSettings: InAppWebViewSettings(
                  transparentBackground: false,
                  javaScriptEnabled: true,
                  mediaPlaybackRequiresUserGesture: false,
                  disableContextMenu: true,
                  supportZoom: false,
                  verticalScrollBarEnabled: true,
                ),
                onWebViewCreated: (c) {
                  controller = c;
                  c.addJavaScriptHandler(
                    handlerName: 'close',
                    callback: (args) {
                      () async {
                        try {
                          await controller?.loadUrl(
                            urlRequest: URLRequest(url: WebUri('about:blank')),
                          );
                        } catch (_) {}
                        if (context.mounted) Navigator.pop(context);
                      }();
                      return null;
                    },
                  );
                },
              ),
            ),
          ],
        );
      },
    );
  }

  Future<void> _openLinkedInOverview(String avatarId) async {
    final doc = await FirebaseFirestore.instance
        .collection('avatars')
        .doc(avatarId)
        .collection('social_accounts')
        .doc('linkedin')
        .get();
    final urls = ((doc.data()?['manualUrls'] as List?) ?? const [])
        .map((e) => e.toString().trim())
        .where((e) => e.isNotEmpty)
        .toList();
    if (urls.isEmpty || !mounted) return;
    final thumbnails = <String, Future<String?>>{};
    final topInset = MediaQuery.of(context).padding.top + 56;
    final bottomInset = MediaQuery.of(context).padding.bottom + 16 + 48;
    await showDialog(
      context: context,
      barrierDismissible: true,
      barrierColor: Colors.transparent,
      builder: (_) {
        return Stack(
          children: [
            Positioned.fill(
              child: GestureDetector(onTap: () => Navigator.pop(context)),
            ),
            Positioned(
              top: topInset,
              left: 0,
              right: 0,
              bottom: bottomInset,
              child: Container(
                color: const Color(0xFF121212),
                child: GridView.builder(
                  padding: const EdgeInsets.all(12),
                  gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
                    crossAxisCount: 3,
                    mainAxisSpacing: 10,
                    crossAxisSpacing: 10,
                    childAspectRatio: 9 / 16,
                  ),
                  itemCount: urls.length,
                  itemBuilder: (_, i) {
                    final u = urls[i];
                    return _LinkedInTileForOverview(
                      thumbnail: thumbnails.putIfAbsent(
                        u,
                        () => _fetchLinkedInThumb(u),
                      ),
                      onTap: () => _openSingleLinkedInOverlay(u),
                    );
                  },
                ),
              ),
            ),
            Positioned(
              top: topInset + 4,
              right: 12,
              child: GestureDetector(
                onTap: () => Navigator.pop(context),
                child: Container(
                  width: 36,
                  height: 36,
                  decoration: BoxDecoration(
                    color: Colors.black.withValues(alpha: 0.7),
                    shape: BoxShape.circle,
                    border: Border.all(color: Colors.white24),
                  ),
                  child: const Icon(Icons.close, color: Colors.white, size: 20),
                ),
              ),
            ),
          ],
        );
      },
    );
  }

  Future<void> _openXOverview(String avatarId) async {
    final doc = await FirebaseFirestore.instance
        .collection('avatars')
        .doc(avatarId)
        .collection('social_accounts')
        .doc('x')
        .get();
    final urls = ((doc.data()?['manualUrls'] as List?) ?? const [])
        .map((e) => e.toString().trim())
        .where((e) => e.isNotEmpty)
        .toList();
    if (urls.isEmpty) return;
    final topInset = MediaQuery.of(context).padding.top + 56;
    final bottomInset = MediaQuery.of(context).padding.bottom + 16 + 48;
    await showDialog(
      context: context,
      barrierDismissible: true,
      barrierColor: Colors.transparent,
      builder: (_) {
        return Stack(
          children: [
            Positioned.fill(
              child: GestureDetector(onTap: () => Navigator.pop(context)),
            ),
            Positioned(
              top: topInset,
              left: 0,
              right: 0,
              bottom: bottomInset,
              child: Container(
                color: const Color(0xFF121212),
                child: GridView.builder(
                  padding: const EdgeInsets.all(12),
                  gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
                    crossAxisCount: 3,
                    mainAxisSpacing: 10,
                    crossAxisSpacing: 10,
                    childAspectRatio: 9 / 16,
                  ),
                  itemCount: urls.length,
                  itemBuilder: (_, i) {
                    final u = urls[i];
                    return _XTileForOverview(
                      url: u,
                      onTap: () => _openSingleXOverlay(u),
                    );
                  },
                ),
              ),
            ),
            Positioned(
              top: topInset + 4,
              right: 12,
              child: GestureDetector(
                onTap: () => Navigator.pop(context),
                child: Container(
                  width: 36,
                  height: 36,
                  decoration: BoxDecoration(
                    color: Colors.black.withValues(alpha: 0.7),
                    shape: BoxShape.circle,
                    border: Border.all(color: Colors.white24),
                  ),
                  child: const Icon(Icons.close, color: Colors.white, size: 20),
                ),
              ),
            ),
          ],
        );
      },
    );
  }

  String _normalizeLinkedInEmbedUrl(String raw) {
    try {
      final t = (_extractLinkedInUrl(raw) ?? raw).trim();
      if (t.contains('linkedin.com/') && !t.contains('/embed/')) {
        return t.replaceFirst('linkedin.com/', 'linkedin.com/embed/');
      }
      return t;
    } catch (_) {
      return raw.trim();
    }
  }

  Future<void> _openSingleLinkedInOverlay(String url) async {
    final topInset = MediaQuery.of(context).padding.top + 56;
    final bottomInset = MediaQuery.of(context).padding.bottom + 16 + 48;
    final u = _normalizeLinkedInEmbedUrl(url);
    await showDialog(
      context: context,
      barrierDismissible: true,
      barrierColor: Colors.transparent,
      builder: (_) {
        InAppWebViewController? controller;
        return Stack(
          children: [
            Positioned.fill(
              child: GestureDetector(
                onTap: () async {
                  try {
                    await controller?.loadUrl(
                      urlRequest: URLRequest(url: WebUri('about:blank')),
                    );
                  } catch (_) {}
                  if (context.mounted) Navigator.pop(context);
                },
              ),
            ),
            Positioned(
              top: topInset,
              left: 0,
              right: 0,
              bottom: bottomInset,
              child: InAppWebView(
                initialUrlRequest: URLRequest(url: WebUri(u)),
                initialSettings: InAppWebViewSettings(
                  transparentBackground: false,
                  javaScriptEnabled: true,
                  allowsInlineMediaPlayback: true,
                  mediaPlaybackRequiresUserGesture: true,
                  disableContextMenu: true,
                  supportZoom: false,
                  verticalScrollBarEnabled: true,
                ),
                onWebViewCreated: (c) => controller = c,
              ),
            ),
            Positioned(
              top: topInset + 4,
              right: 12,
              child: GestureDetector(
                onTap: () async {
                  try {
                    await controller?.loadUrl(
                      urlRequest: URLRequest(url: WebUri('about:blank')),
                    );
                  } catch (_) {}
                  if (context.mounted) Navigator.pop(context);
                },
                child: Container(
                  width: 36,
                  height: 36,
                  decoration: BoxDecoration(
                    color: Colors.black.withValues(alpha: 0.7),
                    shape: BoxShape.circle,
                    border: Border.all(color: Colors.white24),
                  ),
                  child: const Icon(Icons.close, color: Colors.white, size: 20),
                ),
              ),
            ),
          ],
        );
      },
    );
  }

  Future<void> _openSingleXOverlay(String url) async {
    final topInset = MediaQuery.of(context).padding.top + 56;
    final bottomInset = MediaQuery.of(context).padding.bottom + 16 + 48;
    final html = _buildTwitterOverlayHtml(url);
    await showDialog(
      context: context,
      barrierDismissible: true,
      barrierColor: Colors.transparent,
      builder: (_) {
        InAppWebViewController? controller;
        return Stack(
          children: [
            Positioned.fill(
              child: GestureDetector(
                onTap: () async {
                  try {
                    await controller?.loadUrl(
                      urlRequest: URLRequest(url: WebUri('about:blank')),
                    );
                  } catch (_) {}
                  if (context.mounted) Navigator.pop(context);
                },
              ),
            ),
            Positioned(
              top: topInset,
              left: 0,
              right: 0,
              bottom: bottomInset,
              child: InAppWebView(
                initialData: InAppWebViewInitialData(
                  data: html,
                  mimeType: 'text/html',
                  encoding: 'utf-8',
                ),
                initialSettings: InAppWebViewSettings(
                  transparentBackground: false,
                  javaScriptEnabled: true,
                  allowsInlineMediaPlayback: true,
                  mediaPlaybackRequiresUserGesture: true,
                  disableContextMenu: true,
                  supportZoom: false,
                  verticalScrollBarEnabled: true,
                ),
                onWebViewCreated: (c) => controller = c,
              ),
            ),
            Positioned(
              top: topInset + 4,
              right: 12,
              child: GestureDetector(
                onTap: () async {
                  try {
                    await controller?.loadUrl(
                      urlRequest: URLRequest(url: WebUri('about:blank')),
                    );
                  } catch (_) {}
                  if (context.mounted) Navigator.pop(context);
                },
                child: Container(
                  width: 36,
                  height: 36,
                  decoration: BoxDecoration(
                    color: Colors.black.withValues(alpha: 0.7),
                    shape: BoxShape.circle,
                    border: Border.all(color: Colors.white24),
                  ),
                  child: const Icon(Icons.close, color: Colors.white, size: 20),
                ),
              ),
            ),
          ],
        );
      },
    );
  }

  String _buildTwitterOverlayHtml(String url) {
    final u = url.trim();
    final block =
        '<blockquote class="twitter-tweet"><a href="$u"></a></blockquote>';
    return '''
<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"/>
<style>
html,body{margin:0;padding:0;background:#000;height:100%;overflow:hidden;}
.wrap{width:100%;height:100%;display:flex;align-items:center;justify-content:center;}
.inner{width:min(600px,100%);max-height:90vh;overflow-y:auto;}
blockquote.twitter-tweet{margin:0 !important;}
</style></head><body>
<div class="wrap"><div class="inner">$block</div></div>
<script async src="https://platform.twitter.com/widgets.js"></script>
</body></html>
''';
  }

  // Klein-Embed für Kacheln (ohne Außenabstände, transparenter Hintergrund)
  String _buildTwitterEmbedDoc(String url) {
    final u = url.trim();
    final block =
        '<blockquote class="twitter-tweet"><a href="$u"></a></blockquote>';
    return '''
<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"/>
<style>
html,body{margin:0 !important;padding:0 !important;background:transparent;height:100%;}
.wrap{position:relative;width:100%;height:100%;}
.inner{position:absolute;inset:0;overflow:auto;display:flex;align-items:flex-start;justify-content:flex-start;}
blockquote.twitter-tweet{margin:0 !important;padding:0 !important;}
.twitter-tweet,.twitter-tweet-rendered{margin:0 !important;padding:0 !important;}
body>div{margin:0 !important;padding:0 !important;}
</style></head><body>
<div class="wrap"><div class="inner">$block</div></div>
<script async src="https://platform.twitter.com/widgets.js"></script>
</body></html>
''';
  }

  String _buildLinkedInOverlayHtml(String url) {
    final u = url.trim();
    return '''
<!doctype html>
<html>
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
    <style>
      html, body { margin:0; padding:0; background:#000; height:100%; overflow:hidden; }
      iframe { width:100%; height:100%; border:0; }
    </style>
  </head>
  <body>
    <iframe src="$u" allow="encrypted-media;" allowfullscreen></iframe>
  </body>
</html>
''';
  }

  // Tiles for overviews
  Widget _XTileForOverview({required String url, required VoidCallback onTap}) {
    final u = url.trim();
    final html = _buildTwitterEmbedDoc(u);
    return ClipRRect(
      borderRadius: BorderRadius.circular(8),
      child: Stack(
        children: [
          InAppWebView(
            initialData: InAppWebViewInitialData(
              data: html,
              mimeType: 'text/html',
              encoding: 'utf-8',
            ),
            initialSettings: InAppWebViewSettings(
              transparentBackground: true,
              mediaPlaybackRequiresUserGesture: true,
              disableContextMenu: true,
              supportZoom: false,
              allowsInlineMediaPlayback: true,
            ),
          ),
          Positioned.fill(
            child: GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: onTap,
              child: Container(color: Color.fromARGB(10, 255, 255, 255)),
            ),
          ),
        ],
      ),
    );
  }

  Widget _LinkedInTileForOverview({
    required Future<String?> thumbnail,
    required VoidCallback onTap,
  }) {
    return ClipRRect(
      borderRadius: BorderRadius.circular(8),
      child: FutureBuilder<String?>(
        future: thumbnail,
        builder: (context, snap) {
          final thumb = snap.data;
          return GestureDetector(
            onTap: onTap,
            child: Container(
              color: Colors.white10,
              child: thumb != null && thumb.isNotEmpty
                  ? Image.network(
                      thumb.replaceAll('&amp;', '&'),
                      fit: BoxFit.cover,
                      headers: const {
                        'User-Agent':
                            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
                        'Accept':
                            'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
                        'Referer': 'https://www.linkedin.com/',
                      },
                      errorBuilder: (_, __, ___) => const Center(
                        child: FaIcon(
                          FontAwesomeIcons.linkedin,
                          color: Color(0xFF0A66C2),
                          size: 32,
                        ),
                      ),
                    )
                  : const Center(
                      child: FaIcon(
                        FontAwesomeIcons.linkedin,
                        color: Color(0xFF0A66C2),
                        size: 32,
                      ),
                    ),
            ),
          );
        },
      ),
    );
  }

  Future<String?> _fetchLinkedInThumb(String url) async {
    try {
      // URL normalisieren: /embed/ entfernen und Query-Parameter entfernen
      final effectiveRaw = _extractLinkedInUrl(url) ?? url;
      final effective = effectiveRaw
          .replaceFirst('/embed/', '/')
          .split('?')
          .first;
      final cf = await http.get(
        Uri.parse(
          '${EnvService.cloudFunctionsBaseUrl()}/linkedinThumb?url=${Uri.encodeComponent(effective)}',
        ),
        headers: const {'Accept': 'application/json'},
      );
      if (cf.statusCode == 200) {
        final m = jsonDecode(cf.body) as Map<String, dynamic>;
        return (m['thumb'] as String?) ?? '';
      }
    } catch (_) {}
    return null;
  }

  String? _extractLinkedInUrl(String input) {
    // 1) src="https://www.linkedin.com/embed/feed/update/urn:li:..."
    final reSrc = RegExp(
      r'''src=["'](https?://[^"']*linkedin\.com/[^"']+)["']''',
      caseSensitive: false,
    );
    final m1 = reSrc.firstMatch(input);
    if (m1 != null) return m1.group(1);
    // 2) href="https://www.linkedin.com/..."
    final reHref = RegExp(
      r'''href=["'](https?://[^"']*linkedin\.com/[^"']+)["']''',
      caseSensitive: false,
    );
    final m2 = reHref.firstMatch(input);
    if (m2 != null) return m2.group(1);
    // 3) Plain URL im Text
    final rePlain = RegExp(
      r'''(https?://(?:www\.)?linkedin\.com/[^"'\s<>]+)''',
      caseSensitive: false,
    );
    final m3 = rePlain.firstMatch(input);
    if (m3 != null) return m3.group(1);
    return null;
  }

  Future<String> _buildTikTokOverlayHtml(String postUrl) async {
    String body = '';
    try {
      final resp = await http.get(
        Uri.parse(
          'https://www.tiktok.com/oembed?url=${Uri.encodeComponent(postUrl)}',
        ),
      );
      if (resp.statusCode == 200) {
        final m = jsonDecode(resp.body) as Map<String, dynamic>;
        body = (m['html'] as String?) ?? '';
      }
    } catch (_) {}
    if (body.isEmpty) {
      body =
          '<blockquote class="tiktok-embed" cite="$postUrl" style="max-width:100%;min-width:100%;"></blockquote>';
    }
    return '''
<!doctype html>
<html>
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
    <style>
      * { overscroll-behavior: none; }
      html, body { margin:0; padding:0; background:#000; height:100%; overflow-x:hidden; overflow-y:auto; border-radius:0 !important; }
      body { -webkit-overflow-scrolling: touch; touch-action: pan-y; }
      .wrap { position:relative; width:100%; height:100vh; display:flex; align-items:flex-start; justify-content:center; overflow:hidden; border-radius:0 !important; }
      .inner { width:min(600px, 100%); max-height:100vh; overflow-y:auto; overflow-x:hidden; margin:0; padding:0; border-radius:0 !important; -webkit-overflow-scrolling: touch; }
      ::-webkit-scrollbar { display:none; }
      /* TikTok embed: jegliche Außenabstände/Rundungen entfernen */
      .tiktok-embed { margin:0 !important; padding:0 !important; border-radius:0 !important; }
      .tiktok-embed *, iframe, video, canvas { border-radius:0 !important; }
      .close {
        position: absolute; top: 0px; right: 12px; width: 36px; height: 36px;
        border-radius: 18px; background: rgba(0,0,0,0.6); border: 1px solid rgba(255,255,255,0.2);
        display:flex; align-items:center; justify-content:center; color:#fff; font-size:20px; cursor:pointer; z-index:9999;
      }
    </style>
  </head>
  <body>
    <div class="wrap">
      <div class="close" onclick="window.flutter_inappwebview.callHandler('close')">✕</div>
      <div class="inner">$body</div>
    </div>
    <script async src="https://www.tiktok.com/embed.js"></script>
  </body>
</html>
''';
  }

  Future<void> _openTikTokVerticalViewer(String avatarId) async {
    final doc = await FirebaseFirestore.instance
        .collection('avatars')
        .doc(avatarId)
        .collection('social_accounts')
        .doc('tiktok')
        .get();
    final urls = ((doc.data()?['manualUrls'] as List?) ?? const [])
        .map((e) => e.toString().trim())
        .where((e) => e.isNotEmpty)
        .toList();
    if (urls.isEmpty) return;

    await Navigator.of(context).push(
      MaterialPageRoute(
        fullscreenDialog: true,
        builder: (context) => _TikTokFullscreenViewer(urls: urls),
      ),
    );
  }

  Future<InAppWebViewInitialData> _buildTikTokOEmbed(String postUrl) async {
    String body = '';
    try {
      final resp = await http.get(
        Uri.parse(
          'https://www.tiktok.com/oembed?url=${Uri.encodeComponent(postUrl)}',
        ),
      );
      if (resp.statusCode == 200) {
        final m = jsonDecode(resp.body) as Map<String, dynamic>;
        final html = (m['html'] as String?) ?? '';
        body = html;
      }
    } catch (_) {}
    if (body.isEmpty) {
      body =
          '<blockquote class="tiktok-embed" cite="$postUrl" style="max-width:100%;min-width:100%;"></blockquote><script async src="https://www.tiktok.com/embed.js"></script>';
    } else if (!body.contains('embed.js')) {
      body =
          '$body<script async src="https://www.tiktok.com/embed.js"></script>';
    }
    final doc =
        '''
<!doctype html>
<html>
  <head>
    <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
    <style>html,body{height:100%;margin:0;background:#000;display:flex;align-items:center;justify-content:center} .wrap{width:100%}</style>
  </head>
  <body>
    <div class="wrap">$body</div>
  </body>
</html>
''';
    return InAppWebViewInitialData(
      data: doc,
      mimeType: 'text/html',
      encoding: 'utf-8',
    );
  }
}

/// TikTok Overview Page: Scrollbare Übersicht aller Einträge (Thumbnails)
class _TikTokOverviewPage extends StatefulWidget {
  final List<String> urls;
  final void Function(int index) onSelect;
  const _TikTokOverviewPage({required this.urls, required this.onSelect});
  @override
  State<_TikTokOverviewPage> createState() => _TikTokOverviewPageState();
}

class _TikTokOverviewPageState extends State<_TikTokOverviewPage> {
  static const String _ua =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
  final Map<String, String> _thumbByUrl = <String, String>{};

  @override
  void initState() {
    super.initState();
    for (final url in widget.urls) {
      _loadThumb(url);
    }
  }

  Future<void> _loadThumb(String url) async {
    if (_thumbByUrl.containsKey(url)) return;
    try {
      final o = await http.get(
        Uri.parse(
          'https://www.tiktok.com/oembed?url=${Uri.encodeComponent(url)}',
        ),
        headers: {'User-Agent': _ua, 'Accept': 'application/json'},
      );
      if (o.statusCode == 200) {
        final m = jsonDecode(o.body) as Map<String, dynamic>;
        final thumb = (m['thumbnail_url'] as String?) ?? '';
        if (thumb.isNotEmpty) {
          if (mounted) {
            setState(() {
              _thumbByUrl[url] = thumb;
            });
          }
          return;
        }
      }
    } catch (_) {}
    // Fallback (optional): belasse Platzhalter
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Colors.black,
      body: SafeArea(
        child: Stack(
          children: [
            GridView.builder(
              padding: const EdgeInsets.all(12),
              gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
                crossAxisCount: 3,
                mainAxisSpacing: 12,
                crossAxisSpacing: 12,
                childAspectRatio: 9 / 16,
              ),
              itemCount: widget.urls.length,
              itemBuilder: (context, index) {
                final url = widget.urls[index];
                final thumb = _thumbByUrl[url];
                return GestureDetector(
                  onTap: () => widget.onSelect(index),
                  child: ClipRRect(
                    borderRadius: BorderRadius.circular(8),
                    child: Container(
                      color: Colors.white10,
                      child: thumb == null
                          ? const Center(
                              child: FaIcon(
                                FontAwesomeIcons.tiktok,
                                color: Colors.white54,
                                size: 28,
                              ),
                            )
                          : Image.network(
                              thumb,
                              fit: BoxFit.cover,
                              headers: const {
                                'User-Agent': _ua,
                                'Referer': 'https://www.tiktok.com/',
                                'Accept':
                                    'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
                              },
                            ),
                    ),
                  ),
                );
              },
            ),
            Positioned(
              right: 12,
              top: 12,
              child: GestureDetector(
                onTap: () => Navigator.pop(context),
                child: Container(
                  width: 40,
                  height: 40,
                  decoration: BoxDecoration(
                    color: Colors.black.withValues(alpha: 0.7),
                    shape: BoxShape.circle,
                    border: Border.all(color: Colors.white24),
                  ),
                  child: const Icon(Icons.close, color: Colors.white, size: 24),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Gleiches Grid wie Page-Variante, aber ohne Scaffold/SafeArea – für Dialog-Overlay
class _TikTokOverviewOverlay extends StatefulWidget {
  final List<String> urls;
  final void Function(int index) onSelect;
  const _TikTokOverviewOverlay({required this.urls, required this.onSelect});
  @override
  State<_TikTokOverviewOverlay> createState() => _TikTokOverviewOverlayState();
}

class _TikTokOverviewOverlayState extends State<_TikTokOverviewOverlay> {
  static const String _ua =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
  final Map<String, String> _thumbByUrl = <String, String>{};

  @override
  void initState() {
    super.initState();
    for (final url in widget.urls) {
      _loadThumb(url);
    }
  }

  Future<void> _loadThumb(String url) async {
    if (_thumbByUrl.containsKey(url)) return;
    try {
      final o = await http.get(
        Uri.parse(
          'https://www.tiktok.com/oembed?url=${Uri.encodeComponent(url)}',
        ),
        headers: {'User-Agent': _ua, 'Accept': 'application/json'},
      );
      if (o.statusCode == 200) {
        final m = jsonDecode(o.body) as Map<String, dynamic>;
        final thumb = (m['thumbnail_url'] as String?) ?? '';
        if (thumb.isNotEmpty) {
          if (mounted) {
            setState(() {
              _thumbByUrl[url] = thumb;
            });
          }
          return;
        }
      }
    } catch (_) {}
  }

  @override
  Widget build(BuildContext context) {
    return GridView.builder(
      padding: const EdgeInsets.all(12),
      gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
        crossAxisCount: 3,
        mainAxisSpacing: 12,
        crossAxisSpacing: 12,
        childAspectRatio: 9 / 16,
      ),
      itemCount: widget.urls.length,
      itemBuilder: (context, index) {
        final url = widget.urls[index];
        final thumb = _thumbByUrl[url];
        return GestureDetector(
          onTap: () => widget.onSelect(index),
          child: ClipRRect(
            borderRadius: BorderRadius.circular(8),
            child: Container(
              color: Colors.white10,
              child: thumb == null
                  ? const Center(
                      child: FaIcon(
                        FontAwesomeIcons.tiktok,
                        color: Colors.white54,
                        size: 28,
                      ),
                    )
                  : Image.network(
                      thumb,
                      fit: BoxFit.cover,
                      headers: const {
                        'User-Agent': _ua,
                        'Referer': 'https://www.tiktok.com/',
                        'Accept':
                            'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
                      },
                    ),
            ),
          ),
        );
      },
    );
  }
}

/// TikTok Fullscreen Viewer mit Infinity Scroll IM iFrame
class _TikTokFullscreenViewer extends StatefulWidget {
  final List<String> urls;
  final int? initialIndex;
  const _TikTokFullscreenViewer({required this.urls}) : initialIndex = null;

  @override
  State<_TikTokFullscreenViewer> createState() =>
      _TikTokFullscreenViewerState();
}

class _TikTokFullscreenViewerState extends State<_TikTokFullscreenViewer> {
  // Einfacher Cache: url -> fertiges InAppWebViewInitialData
  static final Map<String, InAppWebViewInitialData> _embedCache = {};

  String get _selectedUrl {
    final idx = (widget.initialIndex ?? 0) % widget.urls.length;
    return widget.urls[idx];
  }

  Future<InAppWebViewInitialData> _buildSingleEmbedHtml(String url) async {
    if (_embedCache.containsKey(url)) {
      return _embedCache[url]!;
    }

    String embedHtml = '';
    try {
      final resp = await http.get(
        Uri.parse(
          'https://www.tiktok.com/oembed?url=${Uri.encodeComponent(url)}',
        ),
      );
      if (resp.statusCode == 200) {
        final m = jsonDecode(resp.body) as Map<String, dynamic>;
        embedHtml = (m['html'] as String?) ?? '';
      }
    } catch (_) {}

    if (embedHtml.isEmpty) {
      embedHtml =
          '<blockquote class="tiktok-embed" cite="$url" style="max-width:100%;min-width:100%;"></blockquote>';
    }

    final doc =
        '''
<!doctype html>
<html>
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
    <style>
      html, body { margin:0; padding:0; background:#000; overflow:hidden; }
      .wrap { width:100%; height:100vh; display:flex; align-items:center; justify-content:center; }
      .inner { width:min(600px, 100%); }
    </style>
  </head>
  <body>
    <div class="wrap">
      <div class="inner">
        $embedHtml
      </div>
    </div>
    <script async src="https://www.tiktok.com/embed.js"></script>
  </body>
</html>
''';
    final data = InAppWebViewInitialData(
      data: doc,
      mimeType: 'text/html',
      encoding: 'utf-8',
    );
    _embedCache[url] = data;
    return data;
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Colors.black,
      body: Stack(
        children: [
          FutureBuilder<InAppWebViewInitialData>(
            future: _buildSingleEmbedHtml(_selectedUrl),
            builder: (context, snap) {
              if (!snap.hasData) {
                return const Center(child: CircularProgressIndicator());
              }
              return SizedBox.expand(
                child: InAppWebView(
                  initialData: snap.data,
                  initialSettings: InAppWebViewSettings(
                    transparentBackground: false,
                    mediaPlaybackRequiresUserGesture: false,
                    disableContextMenu: true,
                    supportZoom: false,
                    verticalScrollBarEnabled: false,
                    javaScriptEnabled: true,
                    javaScriptCanOpenWindowsAutomatically: true,
                  ),
                  onConsoleMessage: (controller, consoleMessage) {
                    // Console-Logs unterdrücken
                  },
                ),
              );
            },
          ),
          SafeArea(
            child: Positioned(
              right: 16,
              top: 16,
              child: GestureDetector(
                onTap: () => Navigator.pop(context),
                child: Container(
                  width: 40,
                  height: 40,
                  decoration: BoxDecoration(
                    color: Colors.black.withValues(alpha: 0.7),
                    shape: BoxShape.circle,
                    border: Border.all(color: Colors.white24),
                  ),
                  child: const Icon(Icons.close, color: Colors.white, size: 24),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _SocialMenuSource extends StatefulWidget {
  const _SocialMenuSource({
    required super.key,
    required this.watch,
    required this.builder,
  });
  final Stream<List<Map<String, String>>> Function() watch;
  final Widget Function(
    List<Map<String, String>>,
    Stream<List<Map<String, String>>>,
  )
  builder;

  @override
  State<_SocialMenuSource> createState() => _SocialMenuSourceState();
}

class _SocialMenuSourceState extends State<_SocialMenuSource> {
  final _updates = StreamController<List<Map<String, String>>>.broadcast();
  late final StreamSubscription<List<Map<String, String>>> _subscription;
  List<Map<String, String>> _links = const [];

  @override
  void initState() {
    super.initState();
    _subscription = widget.watch().listen(
      _update,
      onError: (Object _) => _update(const []),
    );
  }

  void _update(List<Map<String, String>> links) {
    if (!mounted || _updates.isClosed) return;
    _updates.add(links);
    setState(() => _links = links);
  }

  @override
  void dispose() {
    unawaited(_subscription.cancel());
    unawaited(_updates.close());
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => widget.builder(
    _links,
    Stream.multi((listener) {
      if (_updates.isClosed) {
        listener.close();
        return;
      }
      final subscription = _updates.stream.listen(
        listener.addSync,
        onDone: listener.closeSync,
      );
      listener.onCancel = subscription.cancel;
      listener.addSync(_links);
    }),
  );
}
