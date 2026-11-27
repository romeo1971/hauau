import 'dart:async';
import 'package:flutter/foundation.dart' show kIsWeb;
import '../services/auth_service.dart';
import '../services/avatar_service.dart';
import '../services/avatar_guide_draft.dart';
import '../services/owner_start_session.dart';
import '../services/localization_service.dart';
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
import '../theme/app_theme.dart';
import '../widgets/purchase_success_dialog.dart';
import '../widgets/first_avatar_intro.dart';

/// Home Navigation mit TikTok-Style Bottom Bar
class HomeNavigationScreen extends StatefulWidget {
  static const int _momentsIndex = 3;
  final int initialIndex;
  final FirebaseAuth? auth;

  const HomeNavigationScreen({super.key, this.initialIndex = 0, this.auth});
  const HomeNavigationScreen.moments({super.key, this.auth})
    : initialIndex = _momentsIndex;

  @override
  State<HomeNavigationScreen> createState() => HomeNavigationScreenState();
}

class HomeNavigationScreenState extends State<HomeNavigationScreen> {
  late int _currentIndex;
  late final _auth = widget.auth ?? FirebaseAuth.instance;
  late final _avatarService = AvatarService();
  OwnerLogin? get _currentOwner => ownerLoginFor(_auth.currentUser, _auth);
  OwnerLogin? _owner;
  bool _authResolved = false;
  // This selects a destination. The backend verifies account ownership and role.
  bool _adminEntry = false;
  bool _openingAdmin = false;
  bool _selectedTabInAddress = false;
  bool _routeWasCurrent = false;
  bool? _initialOnboarding;
  Stream<bool>? _onboarding;
  String? _activeChatAvatarId; // Für Chat-Overlay
  final GlobalKey<ExploreScreenState> _exploreKey =
      GlobalKey<ExploreScreenState>();

  final _visitedTabs = <int>{};
  late final List<Widget> _screens;

  @override
  void initState() {
    super.initState();
    _currentIndex = widget.initialIndex;

    _screens = [
      ExploreScreen(key: _exploreKey),
      AvatarListScreen(
        onOpenMoments: () => _selectTab(HomeNavigationScreen._momentsIndex),
        onSelectTab: _selectTab,
      ),
      const FavoritesScreen(),
      const MomentsScreen(),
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
    if (web.hasAvatarListStart &&
        (owner == null || (_owner != null && owner != _owner))) {
      _dismissAvatarListStart();
    }
    if (_authResolved && owner == _owner) return;
    setState(() {
      _authResolved = true;
      _owner = owner;
      _adminEntry = isPrincipalAdminEmail(user?.email);
      _initialOnboarding = user == null || _adminEntry
          ? null
          : OwnerStartSession.forOwner(user.uid)?.profile?.onboarded;
      _visitedTabs.clear();
      _onboarding = user == null || _adminEntry
          ? null
          : _avatarService.watchAvatarOnboarding(user.uid);
      _currentIndex = widget.initialIndex;
      _activeChatAvatarId = null;
    });
    if (_adminEntry) return;
    unawaited(_resumeCheckout(user));
    if (owner != null && widget.initialIndex == 0 && !_selectedTabInAddress) {
      unawaited(_resumeOpenGuide(owner));
    }
  }

  Future<void> _resumeOpenGuide(OwnerLogin owner) async {
    final draft = await AvatarGuideDraft.read(owner);
    if (!mounted ||
        _currentOwner != owner ||
        draft?.open != true ||
        _currentIndex != 0 ||
        _selectedTabInAddress ||
        _activeChatAvatarId != null ||
        ModalRoute.isCurrentOf(context) != true) {
      return;
    }
    _selectTab(1);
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
    if (user == null) return;
    bool current() =>
        mounted &&
        version == _returnVersion &&
        _auth.currentUser?.uid == user.uid;
    final sessions = await MediaCheckoutReturn.pending();
    if (!current()) return;
    for (final session in sessions) {
      _receipts.add(
        MediaPurchaseService()
            .stripeReceipts(user.uid, session)
            .listen(
              (data) async {
                if (!current()) return;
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
                  await _triggerBrowserDownload(url, filename: name);
                } finally {
                  if (mounted && _auth.currentUser?.uid == user.uid) {
                    await showPurchaseSuccessDialog(
                      context: context,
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
    ++_returnVersion;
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
    setState(() => _activeChatAvatarId = avatarId);
  }

  void closeChat() {
    setState(() => _activeChatAvatarId = null);
  }

  static const _tabPaths = ['/home', '/avatar-list', '/favorites', '/moments'];

  void _selectTab(int index) {
    _selectedTabInAddress = true;
    web.replaceHomeTabRoute(_tabPaths[index]);
    setState(() {
      _activeChatAvatarId = null;
      _currentIndex = index;
    });
  }

  Future<void> _openAdmin() async {
    if (_openingAdmin || !_adminEntry || _currentOwner != _owner) return;
    final owner = _owner!;
    _openingAdmin = true;
    try {
      // Firebase emits the signed-in user before registration has finished.
      try {
        await AuthService().pendingSignIn;
      } on Exception {
        /* Recheck the account below. */
      }
      if (!mounted ||
          !_adminEntry ||
          _currentOwner != owner ||
          ModalRoute.isCurrentOf(context) != true) {
        return;
      }
      if (kIsWeb) {
        web.replaceWithAdminPage();
      } else {
        await web.openNewTab(
          Uri.https(
            '${owner.project}.web.app',
            '/kampagnen-admin.html',
          ).toString(),
        );
      }
    } finally {
      _openingAdmin = false;
    }
  }

  @override
  Widget build(BuildContext context) {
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
          if (kIsWeb) unawaited(_openAdmin());
        });
      }
      return Scaffold(
        body: Center(
          child: FilledButton.icon(
            onPressed: _openAdmin,
            icon: const Icon(Icons.admin_panel_settings),
            label: Text(
              context.watch<LocalizationService>().t('profile.manage'),
            ),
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
    final showTabs = authenticated && onboarding.data == true;
    final currentRoute = ModalRoute.isCurrentOf(context) == true;
    if (currentRoute && !_routeWasCurrent && _selectedTabInAddress) {
      // Navigator restores the enclosing route's name when a detail page pops.
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted &&
            _selectedTabInAddress &&
            ModalRoute.isCurrentOf(context) == true) {
          web.replaceHomeTabRoute(_tabPaths[_currentIndex]);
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
        currentRoute &&
        _currentIndex <= 1 &&
        authenticated &&
        !onboarding.hasData &&
        onboarding.connectionState == ConnectionState.waiting;
    if (web.hasAvatarListStart &&
        (showTabs && _currentIndex != 1 ||
            authenticated && onboarding.hasError)) {
      _dismissAvatarListStart();
    }
    // Bei einem Direktlink kann die Home-Route darunter bereits existieren.
    if ((showTabs && currentRoute) || preparingTab) {
      _visitedTabs.add(_currentIndex);
    }
    if (showTabs && currentRoute && _currentIndex <= 1) {
      // Let the current tab paint before preparing its neighbour's live data.
      final next = 1 - _currentIndex;
      if (!_visitedTabs.contains(next)) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted &&
              owner == _currentOwner &&
              ModalRoute.isCurrentOf(context) == true &&
              !_visitedTabs.contains(next)) {
            setState(() => _visitedTabs.add(next));
          }
        });
      }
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
    return Scaffold(
      backgroundColor: Colors.black,
      body: Stack(
        children: [
          // Haupt-Content: IndexedStack verhindert Neuaufbau beim Tab-Wechsel
          if (showTabs || preparingTab)
            Visibility(
              visible: showTabs,
              maintainState: true,
              child: IndexedStack(
                index: _currentIndex,
                children: [
                  for (var i = 0; i < _screens.length; i++)
                    if (_visitedTabs.contains(i))
                      TickerMode(
                        enabled: showTabs && i == _currentIndex,
                        child: _screens[i],
                      )
                    else
                      const SizedBox.shrink(),
                ],
              ),
            ),
          if (authenticated && onboarding.hasError)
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
          else if (authenticated && onboarding.data == false)
            FirstAvatarIntro(
              onCreate: _createFirstAvatar,
              onReady: web.hasHomeStart || web.hasAvatarListStart
                  ? () {
                      web.finishHomeStart();
                      web.finishAvatarListStart();
                    }
                  : null,
            )
          else if (preparingTab && _currentIndex == 0)
            const HomeDirectoryIntro()
          else if (!showTabs)
            const Center(
              child: CircularProgressIndicator(color: AppColors.lightBlue),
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
      bottomNavigationBar:
          (!showTabs ||
              _activeChatAvatarId != null ||
              (_currentIndex == 1 && web.usesHtmlAvatarList))
          ? null
          : SafeArea(
              top: false,
              child: Container(
                height: 64,
                decoration: BoxDecoration(
                  color: Colors.black,
                  border: Border(
                    top: BorderSide(
                      color: Colors.white.withValues(alpha: 0.1),
                      width: 1,
                    ),
                  ),
                ),
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.spaceAround,
                  children: [
                    // Home
                    _buildNavItem(
                      iconFilled: Icons.home,
                      iconOutlined: Icons.home_outlined,
                      label: context.watch<LocalizationService>().t(
                        'navigation.home',
                      ),
                      index: 0,
                    ),
                    // Meine Avatare
                    _buildNavItem(
                      iconFilled: Icons.people,
                      iconOutlined: Icons.people_outline,
                      label: context.watch<LocalizationService>().t(
                        'avatars.title',
                      ),
                      index: 1,
                    ),
                    // Favoriten
                    _buildNavItem(
                      iconFilled: Icons.favorite,
                      iconOutlined: Icons.favorite_border,
                      label: context.watch<LocalizationService>().t(
                        'navigation.favorites',
                      ),
                      index: 2,
                    ),
                    // Momente (NEU)
                    _buildNavItem(
                      iconFilled: Icons.bookmarks,
                      iconOutlined: Icons.bookmarks_outlined,
                      label: context.watch<LocalizationService>().t(
                        'navigation.moments',
                      ),
                      index: HomeNavigationScreen._momentsIndex,
                    ),
                  ],
                ),
              ),
            ),
    );
  }

  Widget _buildNavItem({
    required IconData iconFilled,
    required IconData iconOutlined,
    required String label,
    required int index,
  }) {
    final isSelected = _currentIndex == index;
    final isChatActive =
        _activeChatAvatarId != null && index == 0; // Chat = Home

    return Expanded(
      child: GestureDetector(
        onTap: () => _selectTab(index),
        behavior: HitTestBehavior.opaque, // WICHTIG: Gesamter Bereich klickbar
        child: Container(
          color: Colors.transparent, // Touch-Target vergrößern
          child: Align(
            alignment: Alignment.topCenter,
            child: Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  if (isChatActive)
                    ShaderMask(
                      shaderCallback: (bounds) => const LinearGradient(
                        colors: [
                          Color(0xFFE91E63), // Magenta
                          AppColors.lightBlue, // Blue
                          Color(0xFF00E5FF), // Cyan
                        ],
                      ).createShader(bounds),
                      child: Icon(iconFilled, color: Colors.white, size: 20),
                    )
                  else
                    Icon(
                      isSelected ? iconFilled : iconOutlined,
                      color: isSelected ? Colors.white : Colors.grey.shade400,
                      size: 20,
                    ),
                  const SizedBox(height: 2),
                  Text(
                    label,
                    style: TextStyle(
                      color: (isSelected || isChatActive)
                          ? Colors.white
                          : Colors.white.withValues(alpha: 0.5),
                      fontSize: 8,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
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
