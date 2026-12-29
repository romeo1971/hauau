import 'dart:async';
import 'dart:convert';
import 'package:flutter/foundation.dart' show kIsWeb;
import '../models/avatar_data.dart';
import '../services/admin_navigation.dart';
import '../services/auth_service.dart';
import '../services/avatar_service.dart';
import '../services/owner_start_session.dart';
import '../services/localization_service.dart';
import '../services/language_service.dart';
import '../services/public_avatar_service.dart';
import '../services/media_purchase_service.dart';
import 'package:flutter/material.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:provider/provider.dart';
import '../web/web_helpers.dart' as web;
import '../services/media_checkout_return.dart';
import 'explore_screen.dart';
import 'favorites_screen.dart';
import 'avatar_list_screen.dart';
import 'moments_screen.dart';
import 'deferred_avatar_chat.dart';
import 'circles_screen.dart';
import '../theme/app_theme.dart';
import '../widgets/purchase_success_dialog.dart';
import '../widgets/first_avatar_intro.dart';
import '../widgets/prepared_answers.dart' deferred as file_faq;
import 'media_gallery_screen.dart' deferred as gallery_upload;
import '../widgets/app_drawer.dart';
import '../widgets/home_tab_bar.dart';
import '../widgets/vertical_media_feed.dart' show HomePreviewInput;
import '../widgets/chat_hero_video.dart';
import 'user_profile_screen.dart';

/// Home Navigation mit TikTok-Style Bottom Bar
class HomeNavigationScreen extends StatefulWidget {
  static const int _momentsIndex = 3;
  static const int _profileIndex = 6;
  final int initialIndex;
  final String? initialHomeAvatarId;
  final Uri? initialOwnerPage;
  final bool prepareAvatarReturn;
  final FavoriteAvatarReturn? initialFavoriteAvatar;
  final FirebaseAuth? auth;
  final Future<bool> Function()? checkAdminRole;
  final Widget? memberDestination;
  final bool writeMemberAddress;

  const HomeNavigationScreen({
    super.key,
    this.initialIndex = 0,
    this.initialHomeAvatarId,
    this.prepareAvatarReturn = false,
    this.initialFavoriteAvatar,
    this.initialOwnerPage,
    this.auth,
    this.checkAdminRole,
    this.memberDestination,
    this.writeMemberAddress = false,
  });
  const HomeNavigationScreen.moments({
    super.key,
    this.auth,
    this.checkAdminRole,
  }) : initialIndex = _momentsIndex,
       initialHomeAvatarId = null,
       memberDestination = null,
       writeMemberAddress = false,
       prepareAvatarReturn = false,
       initialFavoriteAvatar = null,
       initialOwnerPage = null;

  const HomeNavigationScreen.profile({
    super.key,
    this.auth,
    this.checkAdminRole,
  }) : initialIndex = _profileIndex,
       initialHomeAvatarId = null,
       memberDestination = null,
       writeMemberAddress = false,
       prepareAvatarReturn = false,
       initialFavoriteAvatar = null,
       initialOwnerPage = null;

  @override
  State<HomeNavigationScreen> createState() => HomeNavigationScreenState();
}

class HomeNavigationScreenState extends State<HomeNavigationScreen> {
  // A drawer on a pushed route can return to the mounted home
  // in its own Navigator, including its open editor and profile fields.
  static final _lastHome = Expando<HomeNavigationScreenState>();
  NavigatorState? _homeNavigator;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (widget.memberDestination != null) return;
    final navigator = Navigator.of(context);
    if (ModalRoute.isCurrentOf(context) == true ||
        _lastHome[navigator]?.mounted != true) {
      _homeNavigator = navigator;
      _lastHome[_homeNavigator!] = this;
    }
  }

  static bool showsAdminReturn(NavigatorState navigator) =>
      _lastHome[navigator]?.canReturnToAdmin == true;

  static bool returnToHome(
    NavigatorState navigator,
    ValueChanged<HomeNavigationScreenState> select, {
    bool allowPendingRole = false,
  }) {
    final home = _lastHome[navigator];
    if (home == null ||
        !home.mounted ||
        home._owner == null ||
        home._owner != home._currentOwner ||
        (home._checkingRole && !allowPendingRole) ||
        home._roleCheckFailed ||
        home._adminEntry) {
      return false;
    }
    final route = ModalRoute.of(home.context);
    if (route == null || !route.isActive || route.navigator != navigator) {
      return false;
    }
    navigator.popUntil((entry) => entry == route);
    select(home);
    return true;
  }

  late int _currentIndex;
  static bool returnToTab(NavigatorState navigator, int index) => returnToHome(
    navigator,
    (home) => home._selectTab(index),
    allowPendingRole: index == 1,
  );

  static bool returnToFavorites(
    NavigatorState navigator,
    Route<dynamic> from,
    FavoriteAvatarReturn avatar,
  ) {
    final home = _lastHome[navigator];
    if (home == null || !home.mounted || home._owner != avatar.owner) {
      return false;
    }
    final route = ModalRoute.of(home.context);
    if (route == null || !route.isActive || route.navigator != navigator) {
      return false;
    }
    if (!home.mounted ||
        !from.isCurrent ||
        avatar.owner != home._currentOwner) {
      avatar.release();
      return true;
    }
    if (home._roleCheckFailed || home._adminEntry) {
      avatar.release();
      navigator.popUntil((entry) => entry == route);
      return true;
    }
    return returnToHome(navigator, (home) {
      home._favoriteReturn?.release();
      home._favoriteReturn = avatar;
      home._selectTab(2);
    }, allowPendingRole: true);
  }

  static void returnToAvatars(BuildContext context) {
    final navigator = Navigator.of(context);
    if (!returnToHome(
      navigator,
      (home) => home._selectTab(1),
      allowPendingRole: true,
    )) {
      // A reloaded section can have only the bootstrap route underneath.
      navigator.pushNamedAndRemoveUntil(
        '/avatar-list',
        (route) => route.isFirst,
      );
    }
  }

  late final _auth = widget.auth ?? FirebaseAuth.instance;
  late final _avatarService = AvatarService();
  OwnerLogin? get _currentOwner => ownerLoginFor(_auth.currentUser, _auth);
  OwnerLogin? _owner;
  bool _authResolved = false;
  // This selects a destination. The backend verifies account ownership and role.
  bool _adminEntry = false;
  bool _canManage = false;
  bool get canReturnToAdmin =>
      _canManage && !_adminEntry && _owner == _currentOwner;
  void returnToAdmin() {
    final owner = _currentOwner;
    if (!canReturnToAdmin || owner == null) return;
    clearAdminUserView(owner);
    setState(() => _adminEntry = true);
    if (!kIsWeb) unawaited(_openAdmin());
  }

  bool _checkingRole = false;
  FavoriteAvatarReturn? _favoriteReturn;
  bool _openedDuringRoleCheck = false;
  bool _roleCheckFailed = false;
  int _accountRevision = 0;
  bool _openingAdmin = false;
  bool _selectedTabInAddress = false;
  bool _routeWasCurrent = false;
  bool? _initialOnboarding;
  Stream<bool>? _onboarding;
  String? _activeChatAvatarId; // Für Chat-Overlay
  final GlobalKey<ExploreScreenState> _exploreKey =
      GlobalKey<ExploreScreenState>();

  final _circleAvatar = ValueNotifier<String?>(null);
  final _visitedTabs = <int>{};
  final _videos = HeroVideoCache();
  late final List<Widget> _screens;
  static const _creator = 4, _offers = 5;
  static const _profile = HomeNavigationScreen._profileIndex;
  final _toolPages = <int, Uri>{};
  final _toolLocations = <int, Uri>{};
  int _profileReturn = 0;
  LocalHistoryEntry? _profileHistory;
  LocalHistoryEntry? _avatarListReturn;

  ExploreScreen _homeFeed({bool deferSwipes = false}) => ExploreScreen(
    key: _exploreKey,
    inHomeNavigation: true,
    deferHomeSwipeHandoff: deferSwipes,
    initialAvatarId: widget.initialHomeAvatarId,
    videos: _videos,
    circleAvatar: _circleAvatar,
  );

  // Keep the same pager and video leases when the role check releases taps.
  late final _homePreview = _homeFeed(deferSwipes: true);

  @override
  void initState() {
    super.initState();
    _currentIndex = widget.initialIndex;

    _screens = [
      _homeFeed(),
      ScaffoldMessenger(
        child: AvatarListScreen(
          showOnHome: _showAvatarOnHome,
          onOpenStartupCard: () => _openedDuringRoleCheck = _checkingRole,
          onOpenMoments: () => _selectTab(HomeNavigationScreen._momentsIndex),
          onSelectTab: _selectTab,
        ),
      ),
      _favoritesTab(),
      MomentsScreen(onHeaderReady: (open) => _finishStartupSection(3, open)),
    ];

    final user = _auth.currentUser;
    if (user != null) _onAccountChanged(user);
    _authReturn = _auth.authStateChanges().listen(_onAccountChanged);
  }

  StreamSubscription<User?>? _authReturn;
  final _receipts = <StreamSubscription<Map<String, dynamic>>>[];
  Timer? _retry;
  int _returnVersion = 0;

  void _onAccountChanged(User? user) {
    final owner = ownerLoginFor(user, _auth);
    if (!mounted || owner != _currentOwner) return;
    final startLogin = web.homeStartLogin;
    if (startLogin != null &&
        (owner == null ||
            startLogin !=
                jsonEncode({
                  'project': owner.project,
                  'uid': owner.uid,
                  'login': owner.login,
                }))) {
      web.finishHomeStart();
    }
    if (web.hasAvatarListStart &&
        (owner == null || (_owner != null && owner != _owner))) {
      _dismissAvatarListStart();
    }
    if (_authResolved && owner == _owner) return;
    final firstAccount = !_authResolved;
    _favoriteReturn?.release();
    _favoriteReturn =
        firstAccount && widget.initialFavoriteAvatar?.owner == owner
        ? widget.initialFavoriteAvatar
        : null;
    if (!firstAccount) _videos.clear();
    if (!firstAccount) _finishProvisionalNavigation(allow: false);
    final revision = ++_accountRevision;
    if (_openingOwnerCard != null) {
      web.removeSessionStorage('hauau.home.opening');
    }
    ++_ownerCardRequest;
    _openingOwnerCard = null;
    _preparingHomeTab = null;
    _profileHistory?.remove();
    _avatarListReturn?.remove();
    if (!firstAccount) web.takeStartupTab();
    setState(() {
      _authResolved = true;
      _owner = owner;
      _canManage = false;
      _adminEntry = false;
      _checkingRole = owner != null;
      _roleCheckFailed = false;
      _initialOnboarding = owner == null
          ? null
          : OwnerStartSession.forOwner(owner.uid)?.profile?.onboarded;
      _visitedTabs.clear();
      _toolPages.clear();
      _toolLocations.clear();
      _onboarding = null;
      _profileReturn = 0;
      _selectedTabInAddress =
          owner != null && (!firstAccount || widget.initialIndex != 0);
      _routeWasCurrent = false;
      _currentIndex = firstAccount ? widget.initialIndex : 0;
      final page = firstAccount ? widget.initialOwnerPage : null;
      if (owner != null && page != null) {
        _currentIndex = _toolIndex(page);
        _toolPages[_currentIndex] = page;
        _toolLocations[_currentIndex] = page;
      }
      _activeChatAvatarId = null;
    });
    unawaited(_resumeCheckout(null));
    if (user != null && owner != null) {
      unawaited(_resolveEntry(user, owner, revision));
    }
  }

  Future<void> _resolveEntry(User user, OwnerLogin owner, int revision) async {
    bool current() => revision == _accountRevision && owner == _currentOwner;
    bool admin;
    try {
      final signingIn = AuthService.pendingSignIn;
      if (signingIn != null) {
        await signingIn;
        if (!mounted || !current()) return;
      }
      // An unverified principal can open the email confirmation screen only.
      admin =
          !user.emailVerified && isPrincipalAdminEmail(user.email) ||
          await (widget.checkAdminRole ?? serverAdminRole)();
    } catch (_) {
      if (mounted && current()) {
        _finishProvisionalNavigation(allow: false);
        _favoriteReturn?.release();
        setState(() {
          _checkingRole = false;
          _roleCheckFailed = true;
        });
      }
      return;
    }
    if (!mounted || !current()) return;
    _canManage =
        admin && user.emailVerified && isPrincipalAdminEmail(user.email);
    final mode = adminUserView(owner);
    final userView = _canManage && (mode == '1' || mode == 'create');
    admin = admin && !userView;
    if (admin) _favoriteReturn?.release();
    _finishProvisionalNavigation(allow: !admin);
    final creator = _toolPages[_creator];
    if (!admin &&
        creator != null &&
        !creator.queryParameters.containsKey('lang')) {
      final language = await context
          .read<LanguageService>()
          .languageForOwnerPage(user.uid);
      if (!mounted || !current()) return;
      final localized = creator.replace(
        queryParameters: {
          ...creator.queryParameters,
          'lang': language ?? Localizations.localeOf(context).toLanguageTag(),
        },
      );
      _toolPages[_creator] = localized;
      _toolLocations[_creator] = localized;
    }
    final offers = _toolPages[_offers];
    if (!admin && offers != null) {
      final localized = _localizedOwnerPage(offers);
      _toolPages[_offers] = localized;
      _toolLocations[_offers] = localized;
    }
    setState(() {
      _checkingRole = false;
      _adminEntry = admin;
      if (!admin && widget.memberDestination == null) {
        if (widget.writeMemberAddress) {
          _selectedTabInAddress = true;
          _routeWasCurrent = false;
        }
        _onboarding = _avatarService.watchAvatarOnboarding(user.uid);
      }
    });
    if (admin || widget.memberDestination != null) return;
    if (userView && mode == 'create') {
      setAdminUserView(owner, '1');
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && current() && ModalRoute.isCurrentOf(context) == true) {
          unawaited(_createFirstAvatar());
        }
      });
    }
    unawaited(_resumeCheckout(user));
  }

  void _finishProvisionalNavigation({required bool allow}) {
    if (!_openedDuringRoleCheck) return;
    _openedDuringRoleCheck = false;
    final home = ModalRoute.of(context);
    if (!allow && home != null && home.isActive && !home.isCurrent) {
      Navigator.of(context).popUntil((route) => route == home);
    }
  }

  void _dismissAvatarListStart() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && ModalRoute.isCurrentOf(context) == true) {
        web.finishAvatarListStart();
      }
    });
  }

  void _returnToLogin() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted ||
          _currentOwner != null ||
          ModalRoute.isCurrentOf(context) != true) {
        return;
      }
      web.finishHomeStart();
      web.finishSectionStart();
      final navigator = Navigator.of(context);
      var foundGate = false;
      navigator.popUntil((route) {
        foundGate = route.settings.name == '/';
        return foundGate || route.isFirst;
      });
      if (!foundGate) navigator.pushReplacementNamed('/');
    });
  }

  Future<void> _createFirstAvatar() async {
    final owner = _owner;
    if (owner == null || owner != _currentOwner) return;
    final avatar = await Navigator.pushNamed(context, '/avatar-creation');
    if (mounted && avatar != null && _currentOwner == owner) {
      _selectTab(1);
    }
  }

  Future<void> _resumeCheckout(User? user) async {
    final version = ++_returnVersion;
    _retry?.cancel();
    for (final sub in _receipts) {
      unawaited(sub.cancel());
    }
    _receipts.clear();
    final buyer = ownerLoginFor(user, _auth);
    if (user == null || buyer == null || _currentOwner != buyer) return;
    bool current() =>
        mounted && version == _returnVersion && _currentOwner == buyer;
    final sessions = await MediaCheckoutReturn.pending();
    if (!current()) return;
    for (final session in sessions) {
      _receipts.add(
        MediaPurchaseService()
            .stripeReceipts(user.uid, session)
            .listen(
              (data) async {
                if (!current()) return;
                final issue = MediaCardPaymentIssue.fromReceipt(data);
                if (issue != null) {
                  if (await MediaCheckoutReturn.confirm(session) &&
                      mounted &&
                      current()) {
                    ScaffoldMessenger.of(context).showSnackBar(
                      SnackBar(
                        content: Text(
                          context.read<LocalizationService>().t(issue.label),
                        ),
                      ),
                    );
                  }
                  return;
                }
                final avatar = data['avatarId'] as String?;
                final url = data['downloadUrl'] as String?;
                if (avatar == null || url == null || url.isEmpty) return;
                final name = data['mediaName'] as String? ?? 'Media';
                final profile = await PublicAvatarService.readable(
                  avatar,
                ).catchError((_) => null);
                if (!current()) return;
                if (!await MediaCheckoutReturn.confirm(session) || !current()) {
                  return;
                }
                openChat(avatar);
                try {
                  if (mediaOrderDownloadPage(url) == null) {
                    await _triggerBrowserDownload(url, filename: name);
                  }
                } finally {
                  if (mounted && current()) {
                    await showPurchaseSuccessDialog(
                      context: context,
                      buyer: buyer,
                      data: PurchaseSuccessData(
                        mediaName: name,
                        avatarName:
                            profile?['nickname'] ??
                            profile?['firstName'] ??
                            'Avatar',
                        source: 'home',
                        variant: 'cash',
                        transactionId: session,
                        downloadUrl: url,
                      ),
                    );
                  }
                }
              },
              onError: (Object error) {
                if (current()) {
                  _retry?.cancel();
                  _retry = Timer(
                    const Duration(seconds: 30),
                    () => _resumeCheckout(user),
                  );
                }
              },
            ),
      );
    }
  }

  @override
  void dispose() {
    if (_openingOwnerCard != null) {
      web.removeSessionStorage('hauau.home.opening');
    }
    _circleAvatar.dispose();
    _favoriteReturn?.release();
    final navigator = _homeNavigator;
    if (navigator != null && _lastHome[navigator] == this) {
      _lastHome[navigator] = null;
    }
    ++_returnVersion;
    _videos.clear();
    _authReturn?.cancel();
    for (final sub in _receipts) {
      unawaited(sub.cancel());
    }
    _retry?.cancel();
    super.dispose();
  }

  Future<void> _toggleFavoriteInExplore(
    String? avatarId,
    bool isFavorite,
  ) async {
    final userId = _auth.currentUser?.uid;
    if (userId == null) return;

    if (avatarId == null) {
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(const SnackBar(content: Text('Kein Avatar ausgewählt')));
      return;
    }

    try {
      final userRef = FirebaseFirestore.instance
          .collection('users')
          .doc(userId);

      if (isFavorite) {
        // Entfernen (HOOK-Button)
        await userRef.update({
          'favoriteAvatarIds': FieldValue.arrayRemove([avatarId]),
        });
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('Aus Favoriten entfernt')),
          );
        }
      } else {
        // Hinzufügen (PLUS-Button)
        await userRef.update({
          'favoriteAvatarIds': FieldValue.arrayUnion([avatarId]),
        });
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('Favorit hinzugefügt ✓')),
          );
        }
      }
    } catch (e) {
      debugPrint('Fehler beim Favoriten-Toggle: $e');
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Fehler: $e'), backgroundColor: Colors.red),
        );
      }
    }
  }

  // ignore: unused_element
  Future<void> _removeFavoriteInFavorites() async {
    // FEHLT NOCH: Im Favoriten-Screen aktuellen Avatar ermitteln und entfernen
    ScaffoldMessenger.of(
      context,
    ).showSnackBar(const SnackBar(content: Text('Favorit entfernt ✓')));
  }

  void openChat(String avatarId) {
    if (kIsWeb) {
      pushAvatarChat(context, avatarId);
      return;
    }
    setState(() => _activeChatAvatarId = avatarId);
  }

  void closeChat() {
    setState(() => _activeChatAvatarId = null);
  }

  static const _tabPaths = HomeTabBar.routes;

  int _toolIndex(Uri page) =>
      page.path == '/creator-landing.html' ? _creator : _offers;

  Uri _localizedOwnerPage(Uri page) {
    if (page.queryParameters.containsKey('lang')) {
      return page;
    }
    return page.replace(
      queryParameters: {
        ...page.queryParameters,
        'lang': context.read<LocalizationService>().activeCode,
      },
    );
  }

  void openOwnerTool(Uri page) {
    if (!kIsWeb ||
        _owner == null ||
        _owner != _currentOwner ||
        !const {
          '/promotion.html',
          '/creator-landing.html',
        }.contains(page.path)) {
      return;
    }
    page = _localizedOwnerPage(page);
    final index = _toolIndex(page);
    final previous = _toolLocations[index];
    final keep =
        previous != null &&
        (page.queryParameters['page'] == null ||
            previous.queryParameters['page'] == page.queryParameters['page']) &&
        previous.queryParameters['offer'] == page.queryParameters['offer'] &&
        previous.queryParameters['sponsor'] ==
            page.queryParameters['sponsor'] &&
        (page.queryParameters['lang'] == null ||
            page.queryParameters['lang'] == previous.queryParameters['lang']) &&
        !page.queryParameters.containsKey('session_id');
    if (!keep) {
      _toolPages[index] = page;
      _toolLocations[index] = page;
    }
    _selectTab(index);
  }

  void openProfile() {
    if (_owner == null ||
        _owner != _currentOwner ||
        _currentIndex == _profile) {
      return;
    }
    _profileReturn = _currentIndex;
    final revision = _accountRevision;
    _profileHistory = LocalHistoryEntry(
      onRemove: () {
        _profileHistory = null;
        if (mounted &&
            revision == _accountRevision &&
            _currentIndex == _profile &&
            _owner == _currentOwner) {
          _selectTab(_profileReturn);
        }
      },
    );
    ModalRoute.of(context)?.addLocalHistoryEntry(_profileHistory!);
    _selectTab(_profile);
  }

  void _finishStartupSection(int index, VoidCallback openMenu) {
    if (!web.hasSectionStart || _currentIndex != index) return;
    final owner = _owner;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted ||
          !web.hasSectionStart ||
          _currentIndex != index ||
          owner != _currentOwner ||
          ModalRoute.isCurrentOf(context) != true) {
        return;
      }
      web.finishSectionStart();
      final action = web.takeStartupTab();
      if (action == 'menu') {
        openMenu();
      } else {
        final tab = _tabPaths.indexOf(action ?? '');
        if (tab >= 0) _selectTab(tab);
      }
    });
    WidgetsBinding.instance.ensureVisualUpdate();
  }

  void _closeProfile() {
    final history = _profileHistory;
    if (history != null) {
      history.remove();
    } else {
      _selectTab(_profileReturn);
    }
  }

  void _writeAddress() {
    if (_currentIndex == _profile) {
      web.replaceHomeTabRoute('/my-profile');
    } else if (_currentIndex < _tabPaths.length) {
      web.replaceHomeTabRoute(_tabPaths[_currentIndex]);
    } else {
      final page = _toolLocations[_currentIndex];
      if (page != null) web.replaceOwnerToolRoute(page);
    }
  }

  int _ownerCardRequest = 0;
  int? _preparingHomeTab;
  String? _openingOwnerCard;
  bool _checkedListReload = false;

  void _resumeListClick(OwnerLogin owner) {
    if (!kIsWeb || _checkedListReload) return;
    _checkedListReload = true;
    final raw = web.getSessionStorage('hauau.home.listReload');
    if (raw == null) return;
    web.removeSessionStorage('hauau.home.listReload');
    final source = _currentIndex;
    if ((source != 1 && source != 2) || _openingOwnerCard != null) return;
    try {
      final saved = jsonDecode(raw);
      if (saved is! Map ||
          saved['project'] != owner.project ||
          saved['uid'] != owner.uid ||
          saved['login'] != owner.login ||
          owner.login == null ||
          saved['route'] != '#${_tabPaths[source]}' ||
          saved['id'] is! String) {
        return;
      }
      final request = _ownerCardRequest;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted ||
            request != _ownerCardRequest ||
            _currentIndex != source ||
            owner != _currentOwner ||
            ModalRoute.isCurrentOf(context) != true) {
          return;
        }
        // The handoff contains only a navigation intent. Home resolves the
        // current publication or the private gate just like a fresh tap.
        unawaited(_showAvatarOnHome(saved['id'] as String, null, () => true));
      });
    } on FormatException {
      // Discard an incomplete handoff and leave the list usable.
    }
  }

  Future<void> _showAvatarOnHome(
    String id,
    AvatarData? row,
    bool Function() stillVisible,
  ) async {
    final owner = _currentOwner;
    final source = _currentIndex;
    if (owner == null ||
        _owner != owner ||
        (source != 1 && source != 2) ||
        id.isEmpty ||
        id.contains('/') ||
        _openingOwnerCard == id) {
      return;
    }
    final revision = _accountRevision;
    final request = ++_ownerCardRequest;
    _preparingHomeTab = null;
    _openingOwnerCard = id;
    _openedDuringRoleCheck = _checkingRole;
    if (kIsWeb && owner.login != null) {
      web.setSessionStorage(
        'hauau.home.opening',
        jsonEncode({
          'project': owner.project,
          'uid': owner.uid,
          'login': owner.login,
          'route': '#${_tabPaths[source]}',
          'id': id,
        }),
      );
    }
    bool selected() =>
        mounted &&
        request == _ownerCardRequest &&
        revision == _accountRevision &&
        _currentOwner == owner &&
        _currentIndex == source &&
        stillVisible() &&
        ModalRoute.isCurrentOf(context) == true;
    try {
      if (_exploreKey.currentState == null) {
        setState(() => _visitedTabs.add(0));
        await WidgetsBinding.instance.endOfFrame;
      }
      if (!selected()) return;
      final feed = _exploreKey.currentState;
      if (feed == null) return;
      final ready = await feed.selectFromList(
        owner,
        id,
        row: row,
        fromOwnerList: source == 1,
        selected: selected,
      );
      if (!ready || !selected() || feed != _exploreKey.currentState) return;

      _avatarListReturn = LocalHistoryEntry(
        onRemove: () {
          _avatarListReturn = null;
          if (mounted &&
              revision == _accountRevision &&
              _currentIndex == 0 &&
              owner == _currentOwner) {
            _selectTab(source);
          }
        },
      );
      ModalRoute.of(context)?.addLocalHistoryEntry(_avatarListReturn!);
      if (source == 1 && web.hasAvatarListStart) {
        web.finishAvatarListStart(keepForReturn: true);
      }
      await _selectTab(0, selectingAvatar: true);
    } finally {
      if (request == _ownerCardRequest) {
        _openingOwnerCard = null;
        web.removeSessionStorage('hauau.home.opening');
        if (mounted &&
            source == 2 &&
            _currentIndex == source &&
            web.hasSectionStart) {
          web.finishSectionStart();
        }
      }
    }
  }

  Future<void> _selectTab(int index, {bool selectingAvatar = false}) async {
    if (index == 0 && _preparingHomeTab != null && !selectingAvatar) return;
    if (_openingOwnerCard != null) {
      web.removeSessionStorage('hauau.home.opening');
    }
    final request = ++_ownerCardRequest;
    _preparingHomeTab = null;
    _openingOwnerCard = null;
    final owner = _currentOwner;
    if (kIsWeb &&
        !selectingAvatar &&
        (_currentIndex == 1 ||
            _currentIndex == 2 ||
            _currentIndex == HomeNavigationScreen._momentsIndex) &&
        index == 0 &&
        owner != null) {
      final source = _currentIndex;
      // Preserve the destination on an immediate browser reload. The mounted
      // list stays interactive while Home prepares its actual selected medium.
      _preparingHomeTab = request;
      web.replaceHomeTabRoute(_tabPaths[index]);
      bool current() =>
          mounted &&
          _ownerCardRequest == request &&
          owner == _currentOwner &&
          _currentIndex == source &&
          ModalRoute.isCurrentOf(context) == true;
      try {
        if (_exploreKey.currentState == null) {
          setState(() => _visitedTabs.add(0));
          await WidgetsBinding.instance.endOfFrame;
        }
        if (!current()) return;
        await _exploreKey.currentState?.prepareShuffledHome(owner, current);
      } finally {
        if (_preparingHomeTab == request) _preparingHomeTab = null;
      }
      if (!current()) return;
    }
    if (index == 2) _screens[2] = _favoritesTab();
    if (index != 2) _favoriteReturn?.release();
    if (index != 0 && web.homeStartLogin != null) web.finishHomeStart();
    _exploreKey.currentState?.closePrivate();
    if (index == 0 && _currentIndex == 0 && !selectingAvatar) {
      _exploreKey.currentState?.restartHomeAtCurrentCard();
    }
    _selectedTabInAddress = true;
    setState(() {
      _activeChatAvatarId = null;
      _currentIndex = index;
    });
    if (index != _profile) _profileHistory?.remove();
    if (index != 0) {
      _avatarListReturn?.remove();
    }
    _writeAddress();
    if (index == 0) _exploreKey.currentState?.commitListSelection();
  }

  FavoritesScreen _favoritesTab({bool browseOnly = false}) => FavoritesScreen(
    directory: () => _exploreKey.currentState?.memberDirectory,
    returningAvatar: () => _favoriteReturn,
    onHeaderReady: (open) => _finishStartupSection(2, open),
    browseOnly: browseOnly,
    showOnHome: _showAvatarOnHome,
  );

  Future<void> _openAdmin() async {
    if (_openingAdmin || !_adminEntry || _currentOwner != _owner) return;
    final owner = _owner!;
    _openingAdmin = true;
    try {
      // Firebase emits the signed-in user before registration has finished.
      try {
        await AuthService.pendingSignIn;
      } on Exception {
        /* Recheck the account below. */
      }
      if (!mounted ||
          !_adminEntry ||
          _currentOwner != owner ||
          ModalRoute.isCurrentOf(context) != true) {
        return;
      }
      await openAdminPage(
        owner,
        language: context.read<LocalizationService>().activeCode,
        verifyEmail: _auth.currentUser?.emailVerified == false,
      );
    } finally {
      _openingAdmin = false;
    }
  }

  @override
  Widget build(BuildContext context) {
    final memberDestination = widget.memberDestination;
    if (memberDestination != null && !_adminEntry && !_roleCheckFailed) {
      if (_checkingRole || _owner != _currentOwner) {
        return const Scaffold(body: Center(child: CircularProgressIndicator()));
      }
      return memberDestination;
    }
    // On a returning owner's direct avatar route the existing, read-only list
    // subscriptions can start while the server resolves the destination.
    final prepareAvatarList =
        _checkingRole &&
        (_currentIndex == 1 || _openedDuringRoleCheck) &&
        _initialOnboarding == true &&
        _owner == _currentOwner &&
        (ModalRoute.isCurrentOf(context) == true || _openedDuringRoleCheck);
    // A fresh login has no member-preview marker yet. Start its account
    // readers offstage while the server resolves the destination. Visibility
    // and interaction still require the existing role/preview checks.
    final prepareHome =
        _owner != null &&
        (_currentIndex == 2 ||
            _currentIndex == 0 &&
                (canPreviewMemberHome(_owner!) ||
                    (_auth.currentUser?.isAnonymous == false &&
                        !isPrincipalAdminEmail(_auth.currentUser?.email)))) &&
        _owner == _currentOwner &&
        (ModalRoute.isCurrentOf(context) == true ||
            (_currentIndex == 2 && _openedDuringRoleCheck));
    if (_checkingRole && !prepareAvatarList && !prepareHome) {
      if (_currentIndex == 1 && _owner != null && _owner == _currentOwner) {
        return Scaffold(
          appBar: AppBar(
            title: Text(
              context.watch<LocalizationService>().t('avatars.title'),
            ),
          ),
          body: const Center(child: CircularProgressIndicator()),
          bottomNavigationBar: HomeTabBar(selected: 1, onSelect: _selectTab),
        );
      }
      return const Scaffold(body: Center(child: CircularProgressIndicator()));
    }
    if (_roleCheckFailed) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted ||
            !_roleCheckFailed ||
            ModalRoute.isCurrentOf(context) != true) {
          return;
        }
        web.finishHomeStart();
        web.finishAvatarListStart();
        web.finishSectionStart();
      });
      final locale = context.watch<LocalizationService>();
      return Scaffold(
        body: Center(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                locale.t('auth.errorNetworkFailed'),
                textAlign: TextAlign.center,
              ),
              TextButton.icon(
                icon: const Icon(Icons.refresh),
                label: Text(locale.t('campaignShop.retryTranslation')),
                onPressed: () {
                  final user = _auth.currentUser;
                  final owner = _currentOwner;
                  if (user == null ||
                      owner == null ||
                      owner != _owner ||
                      _checkingRole) {
                    return;
                  }
                  setState(() {
                    _roleCheckFailed = false;
                    _checkingRole = true;
                  });
                  unawaited(_resolveEntry(user, owner, _accountRevision));
                },
              ),
            ],
          ),
        ),
      );
    }
    if (_adminEntry && _currentOwner == _owner) {
      if (ModalRoute.isCurrentOf(context) == true) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (!mounted ||
              !_adminEntry ||
              ModalRoute.isCurrentOf(context) != true) {
            return;
          }
          web.finishHomeStart();
          web.finishAvatarListStart();
          web.finishSectionStart();
          if (kIsWeb) unawaited(_openAdmin());
        });
      }
      return Scaffold(
        body: Center(
          child: Wrap(
            alignment: WrapAlignment.center,
            children: [
              FilledButton.icon(
                onPressed: _openAdmin,
                icon: const Icon(Icons.admin_panel_settings),
                label: Text(
                  context.watch<LocalizationService>().t('profile.manage'),
                ),
              ),
              if (_canManage && !kIsWeb)
                TextButton(
                  onPressed: () {
                    final owner = _currentOwner;
                    final user = _auth.currentUser;
                    if (owner == null || user == null) return;
                    setAdminUserView(owner, '1');
                    unawaited(_resolveEntry(user, owner, _accountRevision));
                  },
                  child: Text(
                    context.watch<LocalizationService>().t('ghost.userView'),
                  ),
                ),
            ],
          ),
        ),
      );
    }
    return StreamBuilder<bool>(
      key: ValueKey(_owner),
      stream: _onboarding,
      initialData: _initialOnboarding,
      builder: _buildHome,
    );
  }

  Widget _buildHome(BuildContext context, AsyncSnapshot<bool> onboarding) {
    final owner = _owner;
    final authenticated = owner != null && _currentOwner == owner;
    final showTabs =
        authenticated &&
        (_currentIndex == 0 ||
            _currentIndex == 2 ||
            _currentIndex == HomeNavigationScreen._momentsIndex ||
            onboarding.data == true) &&
        (!_checkingRole ||
            (_openedDuringRoleCheck &&
                (_currentIndex == 1 ||
                    _currentIndex == HomeNavigationScreen._momentsIndex)));
    final currentRoute = ModalRoute.isCurrentOf(context) == true;
    // Both views already read their data through the active account's readers.
    // The administrative destination still comes exclusively from _resolveEntry.
    final previewMemberTab =
        (currentRoute || (_currentIndex == 2 && _openedDuringRoleCheck)) &&
        authenticated &&
        _checkingRole &&
        (_currentIndex == 2 ||
            _currentIndex == 0 && canPreviewMemberHome(owner)) &&
        (!isPrincipalAdminEmail(_auth.currentUser?.email) ||
            (_auth.currentUser?.emailVerified == true &&
                adminUserView(owner) == '1'));
    final previewHomeWheel =
        previewMemberTab && currentRoute && _currentIndex == 0
        ? () {
            if (!_checkingRole ||
                _roleCheckFailed ||
                _currentIndex != 0 ||
                owner != _currentOwner) {
              return null;
            }
            return _exploreKey.currentState?.previewWheelPager;
          }
        : null;
    if (_routeWasCurrent && !currentRoute && web.homeStartLogin != null) {
      web.finishHomeStart();
    }
    if (currentRoute && !_routeWasCurrent && _selectedTabInAddress) {
      // Navigator restores the enclosing route's name when a detail page pops.
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted &&
            _selectedTabInAddress &&
            ModalRoute.isCurrentOf(context) == true) {
          _writeAddress();
        }
      });
    }
    _routeWasCurrent = currentRoute;
    if (_authResolved &&
        owner == null &&
        currentRoute &&
        ModalRoute.of(context)?.settings.name != '/') {
      _returnToLogin();
    }
    // The requested list and its live readers keep the same widget state
    // through onboarding confirmation. Hidden routes never start their tabs.
    final preparingTab =
        (currentRoute || _openedDuringRoleCheck) &&
        _currentIndex <= 1 &&
        authenticated &&
        (_checkingRole ||
            (!onboarding.hasData &&
                onboarding.connectionState == ConnectionState.waiting));
    final listPreview =
        preparingTab &&
        _currentIndex == 1 &&
        !onboarding.hasError &&
        onboarding.data != false;
    if ((web.hasVisibleAvatarListStart && showTabs && _currentIndex != 1) ||
        (web.hasAvatarListStart && authenticated && onboarding.hasError)) {
      _dismissAvatarListStart();
    }
    // Bei einem Direktlink kann die Home-Route darunter bereits existieren.
    final showOwner = authenticated && _currentIndex >= _creator;
    if (currentRoute &&
        authenticated &&
        !_checkingRole &&
        (showTabs || showOwner || onboarding.hasError || onboarding.hasData)) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted ||
            owner != _currentOwner ||
            ModalRoute.isCurrentOf(context) != true) {
          return;
        }
        // Sections with their own drawer consume startup input when the real
        // header is mounted. A role or onboarding failure must uncover its UI.
        if (web.hasSectionStart &&
            (showTabs || showOwner) &&
            _currentIndex >= 2 &&
            _currentIndex <= _offers) {
          return;
        }
        web.finishSectionStart();
        final queued = _tabPaths.indexOf(web.takeStartupTab() ?? '');
        if (queued >= 0 && (showTabs || showOwner)) _selectTab(queued);
      });
    }
    if (((showTabs || showOwner) && currentRoute) ||
        preparingTab ||
        previewMemberTab) {
      _visitedTabs.add(_currentIndex);
    }
    if (authenticated &&
        currentRoute &&
        (showTabs || previewMemberTab || listPreview)) {
      _resumeListClick(owner);
    }
    final preparingReturn =
        widget.prepareAvatarReturn && onboarding.data == true;
    if ((showTabs && (currentRoute || preparingReturn)) ||
        previewMemberTab ||
        (preparingTab && currentRoute)) {
      // Start the three account-scoped page readers together. IndexedStack
      // retains their pages and scroll positions, only the active tab plays.
      _visitedTabs.addAll(const [0, 1, 2]);
    }
    if (web.hasHomeStart &&
        currentRoute &&
        (showTabs && _currentIndex != 0 ||
            authenticated && onboarding.hasError)) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && ModalRoute.isCurrentOf(context) == true) {
          web.finishHomeStart();
        }
      });
    }
    final showFirstAvatarIntro =
        authenticated &&
        !previewMemberTab &&
        !showTabs &&
        !showOwner &&
        !onboarding.hasError &&
        onboarding.data == false;
    final adminReturn = canReturnToAdmin ? returnToAdmin : null;
    final adminIntro = showFirstAvatarIntro && adminReturn != null;
    final navigation = HomeTabBar(
      selected: _currentIndex,
      onSelect: _selectTab,
      onAdmin: adminReturn,
      adminIntro: adminIntro,
    );
    return Scaffold(
      backgroundColor: Colors.black,
      drawer: showFirstAvatarIntro ? const AppDrawer() : null,
      body: Stack(
        children: [
          // Haupt-Content: IndexedStack verhindert Neuaufbau beim Tab-Wechsel
          if (showTabs ||
              previewMemberTab ||
              showOwner ||
              preparingTab ||
              // Keep visited tabs mounted but paused behind the admin intro.
              (adminIntro && _visitedTabs.isNotEmpty) ||
              (authenticated &&
                  (_visitedTabs.contains(_profile) || _toolPages.isNotEmpty)))
            Visibility(
              visible: showTabs || showOwner || listPreview || previewMemberTab,
              maintainState: true,
              child: IndexedStack(
                index: _currentIndex,
                children: [
                  for (var i = 0; i < _screens.length; i++)
                    if (_visitedTabs.contains(i))
                      TickerMode(
                        enabled:
                            (showTabs || previewMemberTab) &&
                            i == _currentIndex,
                        child: i == 0 && web.checksHomeWheelFrame
                            ? HomePreviewInput(
                                locked: !showTabs,
                                previewPager: previewHomeWheel,
                                child: showTabs ? _screens[i] : _homePreview,
                              )
                            : i <= 2
                            ? AbsorbPointer(
                                absorbing:
                                    !showTabs && !(i == 2 && previewMemberTab),
                                child: ExcludeFocus(
                                  excluding:
                                      !showTabs &&
                                      !(i == 2 && previewMemberTab),
                                  child: i == 2 && previewMemberTab
                                      ? _favoritesTab(browseOnly: true)
                                      : _screens[i],
                                ),
                              )
                            : _screens[i],
                      )
                    else
                      const SizedBox.shrink(),
                  for (final index in [_creator, _offers])
                    if (_toolPages[index] case final page?)
                      _OwnerTool(
                        key: ValueKey((owner, page)),
                        page: page,
                        selected: _currentIndex == index,
                        onOpen: openOwnerTool,
                        onHeaderReady: (open) =>
                            _finishStartupSection(index, open),
                        onLocation: (url) {
                          _toolLocations[index] = url;
                          if (_currentIndex == index && currentRoute) {
                            _writeAddress();
                          }
                        },
                      )
                    else
                      const SizedBox.shrink(),
                  if (_visitedTabs.contains(_profile))
                    UserProfileScreen(
                      key: ValueKey(owner),
                      onBack: _closeProfile,
                    )
                  else
                    const SizedBox.shrink(),
                ],
              ),
            ),
          if (!showTabs && authenticated && onboarding.hasError)
            Center(
              child: Padding(
                padding: const EdgeInsets.all(24),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(
                      context.watch<LocalizationService>().t(
                        'avatars.errorLoad',
                        params: {'msg': onboarding.error.toString()},
                      ),
                      textAlign: TextAlign.center,
                    ),
                    IconButton(
                      tooltip: context.watch<LocalizationService>().t(
                        'avatars.refreshTooltip',
                      ),
                      icon: const Icon(Icons.refresh),
                      onPressed: () => setState(() {
                        _onboarding = _avatarService.watchAvatarOnboarding(
                          owner.uid,
                        );
                      }),
                    ),
                  ],
                ),
              ),
            )
          else if (showFirstAvatarIntro)
            FirstAvatarIntro(
              onCreate: _createFirstAvatar,
              onReady: web.hasHomeStart || web.hasAvatarListStart
                  ? () {
                      web.finishHomeStart();
                      web.finishAvatarListStart();
                    }
                  : null,
            )
          else if (!showTabs && !showOwner && !listPreview && !previewMemberTab)
            const Center(
              child: CircularProgressIndicator(color: AppColors.lightBlue),
            ),

          if (showFirstAvatarIntro)
            const PositionedDirectional(
              top: 0,
              start: 0,
              child: SafeArea(
                child: SizedBox(
                  width: 56,
                  height: 56,
                  child: Center(child: DrawerButton(color: Colors.white)),
                ),
              ),
            ),

          // Chat-Overlay (wenn aktiv)
          if (authenticated && _activeChatAvatarId != null)
            buildAvatarChatOverlay(
              context,
              avatarId: _activeChatAvatarId!,
              onClose: closeChat,
            ),
        ],
      ),
      bottomNavigationBar: authenticated
          ? (_currentIndex == 0 && _activeChatAvatarId == null && showTabs
                ? CircleNavigation(
                    avatar: _circleAvatar,
                    navigation: navigation,
                  )
                : navigation)
          : null,
    );
  }

  Future<void> _triggerBrowserDownload(String url, {String? filename}) async {
    // Erzwinge Download-Header für Firebase-URLs
    try {
      if (url.contains('firebasestorage.googleapis.com')) {
        final hasQuery = url.contains('?');
        final encoded = Uri.encodeComponent(
          'attachment; filename="${filename ?? 'download'}"',
        );
        final param = 'response-content-disposition=$encoded';
        if (!url.contains('response-content-disposition=')) {
          url = url + (hasQuery ? '&' : '?') + param;
        }
      }
    } catch (_) {}
    // Übergib Download an Web-Helper (Web) bzw. Launcher (Mobile)
    await web.downloadUrlCompat(url, filename: filename);
  }

  // ignore: unused_element
  Widget _buildMiddleButton() {
    // In Home (Index 0): PLUS oder HOOK (je nach Favoriten-Status)
    // In Favoriten (Index 2): HOOK Button (Remove from Favorites)
    if (_currentIndex == 0) {
      // Home: Prüfe ob aktueller Avatar favorisiert ist
      final avatarId = _exploreKey.currentState?.getCurrentAvatarId();
      final isFavorite =
          _exploreKey.currentState?.isAvatarFavorite(avatarId) ?? false;

      return GestureDetector(
        onTap: () => _toggleFavoriteInExplore(avatarId, isFavorite),
        child: Container(
          width: 32,
          height: 32,
          decoration: BoxDecoration(
            gradient: LinearGradient(
              colors: [
                Color(0xFFE91E63), // Magenta
                AppColors.lightBlue, // Blue
                Color(0xFF00E5FF), // Cyan
              ],
            ),
            borderRadius: BorderRadius.circular(8),
          ),
          child: Icon(
            isFavorite ? Icons.check : Icons.add,
            color: Colors.white,
            size: 20,
          ),
        ),
      );
    } else {
      // Anderen Tabs: Unsichtbar
      return const SizedBox(width: 32, height: 32);
    }
  }
}

class _OwnerTool extends StatefulWidget {
  const _OwnerTool({
    super.key,
    required this.page,
    required this.selected,
    required this.onOpen,
    required this.onLocation,
    required this.onHeaderReady,
  });
  final Uri page;
  final bool selected;
  final ValueChanged<VoidCallback> onHeaderReady;
  final ValueChanged<Uri> onOpen, onLocation;
  @override
  State<_OwnerTool> createState() => _OwnerToolState();
}

class _OwnerToolState extends State<_OwnerTool> {
  final _scaffold = GlobalKey<ScaffoldState>();
  bool _drawerOpen = false;
  bool _mediaDialogOpen = false;
  bool get _inFront =>
      widget.selected && ModalRoute.isCurrentOf(context) == true;

  Future<List<Map<String, String>>> _openMediaDialog(
    Map<String, String> item, {
    required bool upload,
  }) async {
    final owner = currentOwnerLogin();
    if (owner == null ||
        owner.uid != item['uid'] ||
        _mediaDialogOpen ||
        !_inFront ||
        _drawerOpen) {
      return const [];
    }
    setState(() => _mediaDialogOpen = true);
    try {
      if (upload) {
        await gallery_upload.loadLibrary();
      } else {
        await file_faq.loadLibrary();
      }
      if (!mounted ||
          !_inFront ||
          _drawerOpen ||
          currentOwnerLogin() != owner) {
        return const [];
      }
      if (upload) {
        final saved = await gallery_upload.showGalleryUpload(
          context,
          avatarId: item['avatarId']!,
          uid: owner.uid,
        );
        return mounted && currentOwnerLogin() == owner ? saved : const [];
      }
      await file_faq.showFileFaqEditor(
        context,
        avatarId: item['avatarId']!,
        fileName: item['name']!,
        fileVersion: item['version']!,
        preview: item['preview'] == null
            ? null
            : NetworkImage(item['preview']!),
        scope: {
          for (final key in ['mediaId', 'documentId', 'mediaType'])
            key: item[key]!,
        },
      );
      return const [];
    } catch (_) {
      if (!upload) rethrow;
      if (mounted && _inFront && currentOwnerLogin() == owner) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              context.read<LocalizationService>().t('errorUploadFailed'),
            ),
          ),
        );
      }
      return const [];
    } finally {
      if (mounted) setState(() => _mediaDialogOpen = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    key: _scaffold,
    drawer: const AppDrawer(),
    onDrawerChanged: (open) => setState(() => _drawerOpen = open),
    body: web.OwnerToolFrame(
      page: widget.page,
      // Media dialogs cover the current route. Keep its HTML backdrop and
      // WebKit layer positioning in place, but route input to the sheet only.
      active: _inFront || (widget.selected && _mediaDialogOpen),
      interactive: !_drawerOpen && !_mediaDialogOpen,
      onHeaderReady: () =>
          widget.onHeaderReady(() => _scaffold.currentState?.openDrawer()),
      onMenu: () => _scaffold.currentState?.openDrawer(),
      onOpen: widget.onOpen,
      onLocation: widget.onLocation,
      onMediaUpload: (item) => _openMediaDialog(item, upload: true),
      onFileFaq: (item) async {
        await _openMediaDialog(item, upload: false);
      },
    ),
  );
}
