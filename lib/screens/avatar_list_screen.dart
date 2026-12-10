import 'dart:async';
import 'deferred_avatar_chat.dart';
import 'package:flutter/material.dart';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:firebase_auth/firebase_auth.dart';
import '../theme/app_theme.dart';
import '../models/avatar_data.dart' as model;
import '../widgets/app_drawer.dart';
import '../widgets/chat_hero_video.dart';
import '../services/avatar_service.dart';
import '../services/ghost_avatar_share.dart';
import '../services/chat_capabilities.dart';
import '../services/avatar_guide_draft.dart';
import '../services/owner_start_session.dart';
import '../services/localization_service.dart';
// import '../services/fact_review_service.dart';
import '../services/avatar_section_session.dart';
import 'package:provider/provider.dart';
import '../widgets/custom_text_field.dart';
import '../widgets/first_avatar_intro.dart';
import '../web/web_helpers.dart' as web;
import 'avatar_details_screen.dart' deferred as details;
import 'package:flutter/services.dart';

// Keep the existing creation order within each group. Paginate only after
// grouping so an unfinished avatar cannot precede a finished one on page 2.
({int page, int pages, List<OwnerAvatarRow> cards, OwnerAvatarRow? guide})
avatarListPage(
  Iterable<OwnerAvatarRow> filtered,
  String? guideId,
  int requestedPage,
) {
  const pageSize = 4;
  final finished = <OwnerAvatarRow>[];
  final unfinished = <OwnerAvatarRow>[];
  OwnerAvatarRow? matchingGuide;
  for (final row in filtered) {
    if (row.id == guideId) {
      matchingGuide = row;
    } else if (row.needsMediaSetup) {
      unfinished.add(row);
    } else {
      finished.add(row);
    }
  }
  final ordered = [...finished, ...unfinished, ?matchingGuide];
  final pages = (ordered.length / pageSize).ceil();
  final page = pages == 0 ? 0 : requestedPage.clamp(0, pages - 1);
  final cards = ordered.skip(page * pageSize).take(pageSize).toList();
  final guideOnPage = matchingGuide != null && cards.remove(matchingGuide);
  return (
    page: page,
    pages: pages,
    cards: cards,
    guide: guideOnPage ? matchingGuide : null,
  );
}

class AvatarListScreen extends StatefulWidget {
  final HeroVideoCache? videos;
  final VoidCallback? onOpenMoments;
  final ValueChanged<int>? onSelectTab;
  final VoidCallback? onOpenStartupCard;
  final ValueChanged<String>? showOnHome;

  const AvatarListScreen({
    super.key,
    this.onOpenMoments,
    this.onSelectTab,
    this.onOpenStartupCard,
    this.showOnHome,
    this.videos,
  });

  @override
  State<AvatarListScreen> createState() => _AvatarListScreenState();
}

class _AvatarListScreenState extends State<AvatarListScreen>
    with AutomaticKeepAliveClientMixin {
  final AvatarService _avatarService = AvatarService();
  StreamSubscription<User?>? _accounts;
  StreamSubscription<List<model.AvatarData>?>? _updates;
  StreamSubscription<int>? _premiumSubscription;
  final _premiumTerm = ValueNotifier<AsyncSnapshot<int>>(
    const AsyncSnapshot.waiting(),
  );
  int get _paidUntil => _premiumTerm.value.data ?? 0;
  bool get _embedReady =>
      _premiumTerm.value.connectionState == ConnectionState.active;
  List<model.AvatarData> _avatars = [];
  List<model.AvatarData> _filteredAvatars = [];
  final _listChanges = ValueNotifier<int>(0);
  OwnerCardVisit? _lastVisit;
  int get _listRevision => _listChanges.value;
  bool _isLoading = true;
  bool _refreshing = false;
  Timer? _refreshConfirmation;
  final _listScaffold = GlobalKey<ScaffoldState>();
  bool _openingGuide = false;
  String? _resumeId;
  String? _displayedGuideId;
  bool _openingCreation = false;
  bool _drawerOpen = false;
  OwnerLogin? _owner;

  bool _ownsScreen(OwnerLogin? owner) =>
      mounted &&
      owner != null &&
      _owner == owner &&
      currentOwnerLogin() == owner;
  Object? _loadError;
  Stream<String?>? _guideChanges;
  final TextEditingController _searchController = TextEditingController();
  final FocusNode _searchFocus = FocusNode();
  String _searchTerm = '';
  int _currentPage = 0;

  Widget _buildEmbedBadge(String avatarId, {required bool enabled}) {
    return MouseRegion(
      cursor: SystemMouseCursors.click,
      child: GestureDetector(
        onTap: enabled ? () => _copyEmbed(avatarId) : null,
        child: Container(
          height: 24,
          constraints: const BoxConstraints(minHeight: 24),
          padding: const EdgeInsets.symmetric(horizontal: 12),
          decoration: BoxDecoration(
            gradient: const LinearGradient(
              colors: [Color(0xFFE91E63), AppColors.lightBlue],
              begin: Alignment.topLeft,
              end: Alignment.bottomRight,
            ),
            borderRadius: BorderRadius.circular(12),
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: const [
              Icon(Icons.link, size: 14, color: Colors.white),
              SizedBox(width: 6),
              Text(
                'Embed-Link',
                style: TextStyle(
                  color: Colors.white,
                  fontSize: 12,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  @override
  bool get wantKeepAlive => true;

  @override
  void initState() {
    super.initState();
    final auth = FirebaseAuth.instance;
    final user = auth.currentUser;
    if (user != null) _bindAccount(user);
    _accounts = auth.authStateChanges().listen(_bindAccount);
  }

  void _bindAccount(User? user) {
    final owner = ownerLoginFor(user);
    if (!mounted || owner != currentOwnerLogin() || owner == _owner) return;
    _updates?.cancel();
    _lastVisit = null;
    _premiumSubscription?.cancel();
    _premiumTerm.value = const AsyncSnapshot.waiting();
    _refreshConfirmation?.cancel();
    _refreshConfirmation = null;
    final position = owner == null
        ? null
        : OwnerStartSession.forOwner(owner.uid)?.listPosition;
    setState(() {
      _owner = owner;
      _refreshing = false;
      _openingGuide = false;
      _resumeId = null;
      _openingCreation = false;
      _visibilityPending.clear();
      _guideChanges = user == null
          ? null
          : _avatarService.watchActiveGuide(user.uid);
      _loadError = null;
      _avatars = [];
      _filteredAvatars = [];
      _listChanges.value++;
      _currentPage = position?.page ?? 0;
      _searchTerm = position?.search ?? '';
      _searchController.text = _searchTerm;
      _isLoading = user != null;
    });
    if (user == null) return;
    if (owner != null) _watchPremium(owner);
    if (owner != null) {
      unawaited(
        AvatarGuideDraft.read(owner).then((draft) {
          if (_ownsScreen(owner) && draft?.open == true && !_openingGuide) {
            setState(() => _resumeId = draft!.avatarId);
          }
        }),
      );
    }
    _updates = _avatarService.getUserAvatarsStream().listen(
      (avatars) {
        if (!_ownsScreen(owner)) return;
        _avatars = avatars ?? [];
        if (avatars != null) _reconcileVisibility();
        _loadError = null;
        _isLoading = avatars == null;
        _listChanges.value++;
        _applyFilter();
      },
      onError: (Object error) {
        if (!_ownsScreen(owner)) return;
        setState(() {
          _avatars = [];
          _filteredAvatars = [];
          _loadError = error;
          _isLoading = false;
          _listChanges.value++;
        });
      },
    );
  }

  @override
  void dispose() {
    _premiumTerm.dispose();
    _listChanges.dispose();
    _accounts?.cancel();
    _updates?.cancel();
    _premiumSubscription?.cancel();
    _refreshConfirmation?.cancel();
    _searchController.dispose();
    _searchFocus.dispose();
    super.dispose();
  }

  void _watchPremium(OwnerLogin owner) {
    void update(AsyncSnapshot<int> term) {
      if (_ownsScreen(owner)) setState(() => _premiumTerm.value = term);
    }

    _premiumSubscription?.cancel();
    _premiumSubscription = _avatarService
        .watchOwnerPaidUntil(owner.uid)
        .listen(
          (until) =>
              update(AsyncSnapshot.withData(ConnectionState.active, until)),
          onError: (Object error) =>
              update(AsyncSnapshot.withError(ConnectionState.active, error)),
        );
  }

  Future<void> _loadAvatars({bool retryGuide = false}) async {
    final owner = _owner;
    final revision = _listRevision;
    if (_refreshing || owner == null || !_ownsScreen(owner)) return;
    _refreshConfirmation?.cancel();
    setState(() {
      _refreshing = true;
      _refreshConfirmation = null;
      _isLoading = _isLoading || _loadError != null;
      _loadError = null;
      if (retryGuide) {
        _guideChanges = _avatarService.watchActiveGuide(owner.uid);
      }
    });

    try {
      final avatars = await _avatarService.getUserAvatars(requireServer: true);
      if (!_ownsScreen(owner) ||
          (revision != _listRevision && (_isLoading || _loadError != null))) {
        return;
      }
      setState(() {
        if (revision == _listRevision) {
          _avatars = avatars;
          _reconcileVisibility();
          _isLoading = false;
          _listChanges.value++;
        }
        _refreshConfirmation = Timer(const Duration(seconds: 2), () {
          if (_ownsScreen(owner)) setState(() => _refreshConfirmation = null);
        });
      });
      if (mounted) _applyFilter(resetPage: true);
    } on FirebaseException catch (e) {
      if (!_ownsScreen(owner) || revision != _listRevision) return;
      if (e.code == 'permission-denied' || e.code == 'unauthenticated') {
        OwnerStartSession.forOwner(owner.uid)?.clear();
      }
      if (mounted) {
        final loc = context.read<LocalizationService>();
        final msg = e.code == 'failed-precondition'
            ? loc.t('avatars.errorIndexMissing')
            : (e.message ?? e.toString());
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(loc.t('avatars.errorLoad', params: {'msg': msg})),
          ),
        );
      }
      setState(() {
        _loadError = e;
        _isLoading = false;
      });
    } catch (e) {
      if (!_ownsScreen(owner) || revision != _listRevision) return;
      setState(() {
        _loadError = e;
        _isLoading = false;
      });
      if (mounted) {
        final loc = context.read<LocalizationService>();
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              loc.t('avatars.errorLoad', params: {'msg': e.toString()}),
            ),
          ),
        );
      }
    } finally {
      if (_ownsScreen(owner)) setState(() => _refreshing = false);
    }
  }

  void _applyFilter({bool resetPage = false}) {
    final term = _searchTerm.trim().toLowerCase();
    if (resetPage) _currentPage = 0;
    List<model.AvatarData> filtered;
    if (term.isEmpty) {
      filtered = List.from(_avatars);
    } else {
      filtered = _avatars.where((avatar) {
        final searchable = [
          avatar.firstName,
          avatar.nickname ?? '',
          avatar.lastName ?? '',
          avatar.city ?? '',
          avatar.postalCode ?? '',
          avatar.country ?? '',
        ].join(' ').toLowerCase();
        return searchable.contains(term);
      }).toList();
    }
    setState(() {
      _filteredAvatars = filtered;
    });
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    return StreamBuilder<String?>(
      key: ValueKey(_owner),
      stream: _guideChanges,
      builder: _buildScreen,
    );
  }

  Widget _buildScreen(BuildContext context, AsyncSnapshot<String?> guide) {
    final owner = _owner;
    final rows = _avatars.map(OwnerAvatarRow.live).toList();
    final pending = AvatarService.selectGuide(
      rows,
      guide.data,
      (row) => row.id,
      (row) => row.needsMediaSetup,
    );
    final error = _loadError ?? guide.error;
    Future<void> refresh() => _loadAvatars(retryGuide: guide.hasError);
    final loading = _isLoading || !_ownsScreen(owner);
    final guideReady = guide.connectionState == ConnectionState.active;
    _displayedGuideId = !loading && error == null && guideReady
        ? pending?.id
        : null;
    final loc = context.watch<LocalizationService>();
    if (pending != null &&
        _resumeId == _displayedGuideId &&
        _resumeId == pending.id &&
        guide.data == pending.id &&
        TickerMode.valuesOf(context).enabled &&
        ModalRoute.isCurrentOf(context) == true) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (_ownsScreen(owner) &&
            _resumeId == pending.id &&
            TickerMode.valuesOf(context).enabled &&
            ModalRoute.isCurrentOf(context) == true) {
          _resumeId = null;
          unawaited(_openGuide(pending));
        }
      });
    }
    if (web.usesHtmlAvatarList && widget.onSelectTab != null) {
      return Scaffold(
        key: _listScaffold,
        drawer: const AppDrawer(),
        onDrawerChanged: (open) => setState(() => _drawerOpen = open),
        body: _browserList(
          owner,
          rows,
          pending,
          loc,
          guideReady,
          loading,
          error,
          refresh,
        ),
      );
    }
    if (((!loading && guideReady && loc.hasLoaded(loc.activeCode)) ||
            error != null) &&
        web.hasAvatarListStart &&
        TickerMode.valuesOf(context).enabled &&
        ModalRoute.isCurrentOf(context) == true) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!context.mounted ||
            !_ownsScreen(owner) ||
            !web.hasAvatarListStart ||
            !TickerMode.valuesOf(context).enabled ||
            ModalRoute.isCurrentOf(context) != true) {
          return;
        }
        final action = web.avatarListStartAction;
        final requestedGuide = web.avatarListStartGuide;
        if (requestedGuide != null &&
            !guideReady &&
            error == null &&
            rows.isNotEmpty) {
          return;
        }
        final (search, focused) = web.finishAvatarListStart(
          locale: loc.hasLoaded(loc.activeCode) ? loc.activeCode : null,
        );
        if (action == 'menu') _listScaffold.currentState?.openDrawer();
        if (action == 'refresh') unawaited(refresh());
        if (error != null || rows.isEmpty) {
          return;
        }
        if (search.isNotEmpty) {
          _searchController.value = TextEditingValue(
            text: search,
            selection: TextSelection.collapsed(offset: search.length),
          );
          _searchTerm = search;
          _applyFilter(resetPage: true);
        }
        if (focused) _searchFocus.requestFocus();
        if (pending != null &&
            requestedGuide == pending.id &&
            requestedGuide == _displayedGuideId) {
          unawaited(_openGuide(pending));
        }
      });
    }
    return Scaffold(
      key: _listScaffold,
      drawer: const AppDrawer(),
      appBar: AppBar(
        title: FittedBox(
          fit: BoxFit.scaleDown,
          child: Text(loc.t('avatars.title')),
        ),
        backgroundColor: Colors.black,
        foregroundColor: Colors.white,
        scrolledUnderElevation: 0,
        surfaceTintColor: Colors.transparent,
        leading: Builder(
          builder: (context) => IconButton(
            style: IconButton.styleFrom(
              overlayColor: Colors.white.withValues(alpha: 0.1),
            ),
            icon: const Icon(Icons.menu, color: Colors.white),
            onPressed: () => Scaffold.of(context).openDrawer(),
          ),
        ),
        actions: [
          // Refresh Icon mit GMBC Gradient
          IconButton(
            onPressed: _refreshing ? null : refresh,
            style: IconButton.styleFrom(
              overlayColor: Colors.white.withValues(alpha: 0.1),
            ),
            icon: ShaderMask(
              shaderCallback: (bounds) => const LinearGradient(
                colors: [
                  Color(0xFFE91E63),
                  AppColors.lightBlue,
                  Color(0xFF00E5FF),
                ],
              ).createShader(bounds),
              child: _refreshing
                  ? const SizedBox.square(
                      dimension: 20,
                      child: CircularProgressIndicator(
                        strokeWidth: 2,
                        color: Colors.white,
                      ),
                    )
                  : Icon(
                      _refreshConfirmation == null
                          ? Icons.refresh
                          : Icons.check,
                      color: Colors.white,
                    ),
            ),
            tooltip: loc.t('avatars.refreshTooltip'),
          ),
          // Add Icon mit GMBC Gradient
          if (!loading &&
              guideReady &&
              error == null &&
              _avatars.isNotEmpty &&
              pending == null)
            IconButton(
              onPressed: _openingCreation ? null : _createNewAvatar,
              style: IconButton.styleFrom(
                overlayColor: Colors.white.withValues(alpha: 0.1),
              ),
              icon: ShaderMask(
                shaderCallback: (bounds) => const LinearGradient(
                  colors: [
                    Color(0xFFE91E63),
                    AppColors.lightBlue,
                    Color(0xFF00E5FF),
                  ],
                ).createShader(bounds),
                child: const Icon(Icons.add, color: Colors.white),
              ),
              tooltip: loc.t('avatars.createTooltip'),
            ),
        ],
      ),
      body: error != null
          ? Center(
              child: Text(
                loc.t('avatars.errorLoad', params: {'msg': error.toString()}),
              ),
            )
          : loading
          ? const Center(
              child: CircularProgressIndicator(color: AppColors.lightBlue),
            )
          : RefreshIndicator(
              onRefresh: refresh,
              child: rows.isEmpty
                  ? ListView(
                      physics: const AlwaysScrollableScrollPhysics(),
                      children: [_buildEmptyState()],
                    )
                  : _buildAvatarList(pending, loc, guideReady),
            ),
      // Kein zusätzliches FAB: im Empty-State führt der zentrale Button,
      // bei bestehenden Avataren reicht das Plus-Symbol in der AppBar.
      floatingActionButton: null,
    );
  }

  Widget _buildEmptyState() {
    final loc = context.watch<LocalizationService>();
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(32.0),
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            FirstAvatarButton(onPressed: _createNewAvatar),
            const SizedBox(height: 24),
            Text(
              loc.t('avatars.emptyTitle'),
              style: TextStyle(
                fontSize: 24,
                fontWeight: FontWeight.w600,
                color: Colors.grey.shade700,
              ),
            ),
            const SizedBox(height: 12),
            Text(
              loc.t('avatars.emptySubtitle'),
              style: TextStyle(fontSize: 16, color: Colors.grey.shade600),
              textAlign: TextAlign.center,
            ),
          ],
        ),
      ),
    );
  }

  void _prepareCard(List<OwnerAvatarRow> cards) {
    final owner = _owner;
    if (liveVoiceChat ||
        widget.videos == null ||
        owner == null ||
        !_ownsScreen(owner) ||
        _isLoading ||
        _loadError != null ||
        !TickerMode.valuesOf(context).enabled ||
        ModalRoute.isCurrentOf(context) != true) {
      return;
    }
    final candidate =
        cards.where((row) => row.id == _lastVisit?.id).firstOrNull ??
        cards.firstOrNull;
    final row = candidate?.source;
    final url = row?.training?['heroVideoUrl'];
    if (row != null &&
        row.userId == owner.uid &&
        row.ownerFeedSource?.deleting == false &&
        url is String &&
        url.trim().isNotEmpty) {
      widget.videos!.prepare(row.id, url);
    }
  }

  Widget _browserList(
    OwnerLogin? owner,
    List<OwnerAvatarRow> rows,
    OwnerAvatarRow? pending,
    LocalizationService loc,
    bool guideReady,
    bool loading,
    Object? error,
    Future<void> Function() refresh,
  ) {
    final visible =
        TickerMode.valuesOf(context).enabled &&
        ModalRoute.isCurrentOf(context) == true &&
        _ownsScreen(owner);
    final listReady = !loading && loc.hasLoaded(loc.activeCode);
    final (:page, :pages, :cards, :guide) = avatarListPage(
      _filteredAvatars.map(OwnerAvatarRow.live),
      pending?.id,
      _currentPage,
    );
    _prepareCard(cards);
    Map<String, Object?> card(OwnerAvatarRow r) => {
      'id': r.id,
      'name': r.fullName,
      'nickname': r.nickname,
      'public': _visibilityPending[r.id]?.visible ?? r.isPublic,
      'needsSetup': r.needsMediaSetup,
      'canResume': r.source?.openOptionalGuideStep != null,
      'photoUrl': r.photoUrl,
      'photoKey': r.photoKey(owner),
      'live': r.source != null,
      'message': r.source?.lastMessage,
      'busy': _visibilityPending.containsKey(r.id),
      'chatLabel': '${loc.t('access.openAvatar')} · ${r.displayName}',
      'visibilityLabel': loc.t(
        _visibilityPending.containsKey(r.id)
            ? 'avatars.details.savingData'
            : r.visibilityActionKey,
        params: {'name': r.displayName},
      ),
    };
    final showData = error == null && !loading;
    return web.BrowserAvatarList(
      key: ValueKey(owner),
      data: {
        'live': true,
        if ((web.hasAvatarListStart || loading) &&
            owner?.login != null &&
            _ownsScreen(owner) &&
            ModalRoute.isCurrentOf(context) == true &&
            error == null)
          'previewOwner': {
            'project': owner!.project,
            'uid': owner.uid,
            'login': owner.login,
          },
        'takeStart': visible && (listReady || error != null),
        'interactive': visible && !_drawerOpen,
        'embedReady': _embedReady,
        'locale': loc.activeCode,
        'term': _searchTerm,
        'labels': {
          for (final k in const [
            'avatars.title',
            'feed.private',
            'feed.public',
            'avatars.searchHint',
            'access.openAvatar',
            'avatars.setup.start',
            'avatars.setup.next',
            'avatars.setup.intro',
            'avatars.setup.photoHint',
            'avatars.setup.videoHint',
            'avatars.emptyTitle',
            'avatars.emptySubtitle',
            'navigation.home',
            'navigation.favorites',
            'navigation.moments',
          ])
            k: loc.t(k),
        },
        'titles': {
          'refresh': loc.t('avatars.refreshTooltip'),
          'create': loc.t('avatars.createTooltip'),
          'gallery': loc.t('gallery.title'),
          'edit': loc.t('avatars.editTooltip'),
          'members': loc.t('access.members'),
          'reports': loc.t('access.reports'),
          'moments': loc.t('sharedMoments.title'),
          'playlists': loc.t('playlists.title'),
          'facts': 'Fakten prüfen',
          'embed': 'Embed-Link',
          'resume': loc.t('avatars.setup.resume'),
        },
        'glyphs': {
          'facts': Icons.fact_check.codePoint,
          'gallery': Icons.photo_library_outlined.codePoint,
          'playlists': Icons.playlist_play.codePoint,
          'moments': Icons.collections_bookmark_outlined.codePoint,
          'edit': Icons.edit.codePoint,
          'members': Icons.group_outlined.codePoint,
          'reports': Icons.flag_outlined.codePoint,
          'create': Icons.person_add.codePoint,
          'check': Icons.check.codePoint,
        },
        'guide': showData && guideReady && guide != null ? card(guide) : null,
        'rows': showData ? cards.map(card).toList() : [],
        'page': page,
        'pages': showData ? pages : 0,
        'unknown': loading && error == null,
        'empty': showData && rows.isEmpty,
        'error': error == null
            ? ''
            : loc.t('avatars.errorLoad', params: {'msg': error.toString()}),
        'noResults': showData && rows.isNotEmpty && pages == 0,
        'noResultsLabel': loc.t('avatars.noSearchResults'),
        'guideBusy': _openingGuide || !guideReady,
        'canCreate':
            showData && guideReady && _avatars.isNotEmpty && pending == null,
        'createBusy': _openingCreation,
        'refreshing': _refreshing,
        'refreshed': _refreshConfirmation != null,
        'photoConfirmed': showData,
      },
      onAction: (action, value) {
        if (!_ownsScreen(owner) ||
            ModalRoute.isCurrentOf(context) != true ||
            _drawerOpen) {
          return;
        }
        if (action.startsWith('open:') &&
            (web.hasAvatarListStart || (visible && loading)) &&
            error == null) {
          final page = action.substring(5);
          if (!_openingPages.contains(page) ||
              value.isEmpty ||
              (!loading &&
                  !_avatars.any(
                    (a) => a.id == value && a.userId == owner!.uid,
                  ))) {
            return;
          }
          if (web.hasAvatarListStart) {
            widget.onOpenStartupCard?.call();
            final (term, _) = web.finishAvatarListStart(keepForReturn: true);
            _searchTerm = term;
            _searchController.text = term;
            _applyFilter(resetPage: true);
          }
          _openCardPage(page, value);
          return;
        }
        if (!TickerMode.valuesOf(context).enabled) return;
        switch (action) {
          case 'menu':
            _listScaffold.currentState?.openDrawer();
          case 'refresh':
            unawaited(refresh());
          case 'create':
            if (showData && pending == null) unawaited(_createNewAvatar());
          case 'search':
            _searchTerm = value;
            _applyFilter(resetPage: true);
          case 'guide':
            if (listReady &&
                guideReady &&
                pending != null &&
                pending.id == value &&
                _displayedGuideId == value) {
              unawaited(_openGuide(pending));
            }
          case 'previous':
            if (page > 0) setState(() => _currentPage = page - 1);
          case 'next':
            if (page + 1 < pages) setState(() => _currentPage = page + 1);
          case 'tab':
            final index = const [
              '#/home',
              '#/avatar-list',
              '#/favorites',
              '#/moments',
            ].indexOf(value);
            if (index >= 0) widget.onSelectTab?.call(index);
          default:
            final avatar = _avatars
                .where((a) => a.id == value && a.userId == owner?.uid)
                .firstOrNull;
            if (avatar != null && showData) _cardAction(action, avatar);
        }
      },
    );
  }

  void _showPremium() {
    final messenger = ScaffoldMessenger.of(context);
    messenger.showSnackBar(
      SnackBar(
        content: Text(
          context.read<LocalizationService>().t('avatars.premiumEmbed'),
        ),
        action: SnackBarAction(
          label: 'Premium',
          onPressed: () => Navigator.pushNamed(context, '/payment-overview'),
        ),
      ),
    );
  }

  Future<void> _copyEmbed(String id) async {
    final owner = _owner;
    if (owner == null || !_ownsScreen(owner) || !_embedReady) return;
    final loc = context.read<LocalizationService>();
    if (_premiumTerm.value.error case final error?) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            loc.t('avatars.errorLoad', params: {'msg': error.toString()}),
          ),
        ),
      );
      setState(() => _premiumTerm.value = const AsyncSnapshot.waiting());
      _watchPremium(owner);
      return;
    }
    if (_paidUntil <= DateTime.now().millisecondsSinceEpoch) {
      _showPremium();
      return;
    }
    final origin = kIsWeb
        ? Uri.base.origin
        : 'https://${owner.project}.web.app';
    final url = GhostAvatarShare.url(origin, id, null);
    try {
      await Clipboard.setData(ClipboardData(text: url));
    } on PlatformException {
      if (mounted && _ownsScreen(owner)) {
        await showDialog<void>(
          context: context,
          builder: (ctx) => AlertDialog(
            title: const Text('Embed-Link'),
            content: SelectableText(url),
          ),
        );
      }
      return;
    }
    if (mounted && _ownsScreen(owner)) {
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text(loc.t('creatorLanding.copied'))));
    }
  }

  void _cardAction(String action, model.AvatarData avatar) {
    switch (action) {
      case 'embed':
        unawaited(_copyEmbed(avatar.id));
      case 'resume':
        if (avatar.openOptionalGuideStep != null) {
          unawaited(_openGuide(OwnerAvatarRow.live(avatar), optional: true));
        }
      case 'set-live':
      case 'set-test':
        unawaited(_setPublic(avatar, action == 'set-live'));
      default:
        _openCardPage(action, avatar.id, avatar);
    }
  }

  static const _openingPages = {
    'members',
    'reports',
    'chat',
    'moments',
    'edit',
    'facts',
    'gallery',
    'playlists',
  };

  void _openCardPage(String action, String id, [model.AvatarData? avatar]) {
    final owner = _owner;
    if (owner != null) {
      OwnerStartSession.forOwner(
        owner.uid,
      )?.rememberListPosition(_searchTerm, _currentPage);
    }
    switch (action) {
      case 'chat':
        if (!_ownsScreen(owner) || owner == null) return;
        final row =
            avatar ??
            _avatars
                .where((a) => a.id == id && a.userId == owner.uid)
                .firstOrNull;
        final published = row == null
            ? OwnerStartSession.forOwner(owner.uid)?.listPublication(id)
            : row.isPublic == true;
        if (published == true) {
          if (widget.showOnHome case final show?) {
            show(id);
          } else {
            Navigator.of(context).pushNamed(publicFeedPath(id));
          }
          return;
        }
        final previous = _lastVisit;
        if (previous != null &&
            previous.owner == owner &&
            previous.id == id &&
            previous.stillVisible()) {
          Navigator.of(
            context,
          ).pushNamed(ownerFeedPath(id), arguments: previous);
          return;
        }
        var revision = -1;
        model.AvatarData? current;
        model.AvatarData? currentCard() {
          if (revision != _listRevision) {
            revision = _listRevision;
            current = _avatars
                .where((a) => a.id == id && a.userId == owner.uid)
                .firstOrNull;
          }
          return current;
        }
        final photo = row?.setupPhotoUrl;
        final cached = OwnerStartSession.forOwner(owner.uid)?.listPortrait(id);
        bool matches(model.AvatarData live) =>
            !live.needsMediaSetup &&
            (row != null
                ? live.setupPhotoUrl == photo
                : cached != null &&
                      OwnerAvatarRow.live(live).photoKey(owner) == cached.key);
        final cachedMatches =
            cached != null &&
            (row == null ||
                OwnerAvatarRow.live(row).photoKey(owner) == cached.key);
        model.AvatarData? projectedRow;
        int? projectedTerm;
        List<model.AvatarData>? profiles;
        final OwnerCardVisit visit = (
          owner: owner,
          id: id,
          portrait: cachedMatches
              ? MemoryImage(cached.bytes)
              : photo == null || photo.isEmpty
              ? null
              : NetworkImage(photo),
          changes: Listenable.merge([_listChanges, _premiumTerm]),
          mediaPosition: HeroMediaPosition(videos: widget.videos),
          profiles: () {
            if (!_ownsScreen(owner)) return null;
            final live = currentCard();
            if (!identical(projectedRow, live) || projectedTerm != _paidUntil) {
              projectedRow = live;
              projectedTerm = _paidUntil;
              profiles = live?.ownerFeed(
                owner.uid,
                _paidUntil,
                includePrivate: true,
              );
            }
            return profiles;
          },
          stillVisible: () {
            if (!_ownsScreen(owner)) return false;
            final live = currentCard();
            return live == null
                ? row == null && _isLoading && _loadError == null
                : matches(live);
          },
        );
        _lastVisit = visit;
        Navigator.of(context).pushNamed(ownerFeedPath(id), arguments: visit);
      case 'moments':
        if (widget.onOpenMoments case final open?) {
          open();
        } else {
          Navigator.pushNamed(
            context,
            '/moments',
            arguments: {'avatarId': id, 'fromScreen': 'avatar-list'},
          );
        }
      case 'edit':
        AvatarSectionSession.forCurrentOwner(id);
        Navigator.pushNamed(
          context,
          '/avatar-details',
          arguments: {
            'avatarId': id,
            'avatar': ?avatar,
            'fromScreen': 'avatar-list',
          },
        );
      case 'facts' || 'gallery' || 'playlists' || 'members' || 'reports':
        final route = switch (action) {
          'members' || 'reports' => '/avatar-$action',
          'facts' => '/avatar-review-facts',
          'gallery' => '/media-gallery',
          _ => '/playlist-list',
        };
        AvatarSectionSession.forCurrentOwner(id);
        Navigator.pushNamed(
          context,
          route,
          arguments: {'avatarId': id, 'fromScreen': 'avatar-list'},
        );
    }
  }

  Widget _buildAvatarList(
    OwnerAvatarRow? pending,
    LocalizationService loc,
    bool guideReady,
  ) {
    final (:page, :pages, :cards, :guide) = avatarListPage(
      _filteredAvatars.map(OwnerAvatarRow.live),
      pending?.id,
      _currentPage,
    );
    _prepareCard(cards);

    return Column(
      children: [
        Expanded(
          child: ListView(
            padding: const EdgeInsets.all(16),
            children: [
              _buildSearchField(),
              const SizedBox(height: 12),
              if (pages == 0)
                Container(
                  padding: const EdgeInsets.symmetric(vertical: 48),
                  alignment: Alignment.center,
                  child: Text(
                    context.read<LocalizationService>().t(
                      'avatars.noSearchResults',
                    ),
                    style: TextStyle(color: Colors.grey.shade500, fontSize: 16),
                  ),
                )
              else
                ...cards.map(_buildAvatarCard),
              if (guide != null && guideReady)
                _buildSetupCard(guide, loc, guideReady),
              const SizedBox(height: 12),
            ],
          ),
        ),
        // Pagination fixed am Ende
        Container(
          padding: EdgeInsets.zero,
          decoration: BoxDecoration(
            color: Colors.black.withValues(alpha: 0.95),
            border: Border(
              top: BorderSide(
                color: Colors.white.withValues(alpha: 0.1),
                width: 1,
              ),
            ),
          ),
          child: _buildPagination(page, pages),
        ),
      ],
    );
  }

  Widget _buildSearchField() {
    final loc = context.watch<LocalizationService>();
    return CustomTextField(
      label: loc.t('avatars.searchHint'),
      controller: _searchController,
      focusNode: _searchFocus,
      prefixIcon: const Icon(Icons.search, color: Colors.white70),
      suffixIcon: _searchTerm.isNotEmpty
          ? IconButton(
              icon: const Icon(Icons.clear, color: Colors.white70),
              onPressed: () {
                _searchController.clear();
                _searchTerm = '';
                _applyFilter(resetPage: true);
              },
            )
          : null,
      onChanged: (value) {
        _searchTerm = value;
        _applyFilter(resetPage: true);
      },
    );
  }

  Widget _buildPagination(int page, int pages) {
    if (pages <= 1) return const SizedBox.shrink();
    return SizedBox(
      height: 36,
      child: Row(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          IconButton(
            icon: const Icon(
              Icons.chevron_left,
              color: Colors.white70,
              size: 20,
            ),
            padding: EdgeInsets.zero,
            constraints: const BoxConstraints(minWidth: 36, minHeight: 36),
            onPressed: page > 0
                ? () => setState(() => _currentPage = page - 1)
                : null,
          ),
          Text(
            '${page + 1} / $pages',
            style: const TextStyle(color: Colors.white70, fontSize: 14),
          ),
          IconButton(
            icon: const Icon(
              Icons.chevron_right,
              color: Colors.white70,
              size: 20,
            ),
            padding: EdgeInsets.zero,
            constraints: const BoxConstraints(minWidth: 36, minHeight: 36),
            onPressed: page < pages - 1
                ? () => setState(() => _currentPage = page + 1)
                : null,
          ),
        ],
      ),
    );
  }

  Widget _buildSetupCard(
    OwnerAvatarRow avatar,
    LocalizationService loc,
    bool guideReady,
  ) {
    final nickname = avatar.nickname?.trim();
    return Card(
      margin: const EdgeInsets.only(bottom: 12),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Padding(
                  padding: const EdgeInsetsDirectional.only(end: 12),
                  child: ClipRRect(
                    borderRadius: BorderRadius.circular(8),
                    child: SizedBox(
                      width: 48,
                      height: 64,
                      child: _buildCardPhoto(avatar.photoUrl),
                    ),
                  ),
                ),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        nickname?.isNotEmpty == true
                            ? nickname!
                            : avatar.fullName,
                        style: Theme.of(context).textTheme.titleLarge,
                      ),
                      if (nickname?.isNotEmpty == true)
                        Text(
                          avatar.fullName,
                          style: const TextStyle(color: Colors.white70),
                        ),
                    ],
                  ),
                ),
                _publicationToggle(avatar, loc),
              ],
            ),
            const SizedBox(height: 12),
            DecoratedBox(
              decoration: BoxDecoration(
                gradient: Theme.of(
                  context,
                ).extension<AppGradients>()!.magentaBlue,
                borderRadius: BorderRadius.circular(24),
              ),
              child: TextButton(
                style: TextButton.styleFrom(
                  foregroundColor: Colors.white,
                  textStyle: Theme.of(context).textTheme.labelLarge,
                  padding: const EdgeInsets.symmetric(
                    horizontal: 20,
                    vertical: 10,
                  ),
                ),
                onPressed: _openingGuide || !guideReady
                    ? null
                    : () => _openGuide(avatar),
                child: Text(
                  loc.t(
                    avatar.needsMediaSetup
                        ? 'avatars.setup.start'
                        : 'avatars.setup.next',
                  ),
                ),
              ),
            ),
            const SizedBox(height: 16),
            Text(
              loc.t('avatars.setup.intro'),
              style: Theme.of(context).textTheme.titleMedium,
            ),
            for (final (index, kind) in ['photo', 'video'].indexed)
              Padding(
                padding: const EdgeInsets.only(top: 16),
                child: Row(
                  children: [
                    Icon(
                      const [
                        Icons.portrait_outlined,
                        Icons.videocam_outlined,
                      ][index],
                      size: 48,
                      color: AppColors.lightBlue,
                    ),
                    const SizedBox(width: 16),
                    Expanded(child: Text(loc.t('avatars.setup.${kind}Hint'))),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
  }

  Widget _buildAvatarCard(OwnerAvatarRow avatar) {
    final loc = context.watch<LocalizationService>();
    final source = avatar.source;
    return Card(
      margin: const EdgeInsets.only(bottom: 12),
      elevation: 4,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
      child: Stack(
        children: [
          Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    // Avatar-Bild 9:16 (ca. 2.5x höher) - MIT Chat-Klick
                    Builder(
                      builder: (context) {
                        const double h = 150; // ~2.5 * 60
                        const double w = h * 9 / 16;
                        return Tooltip(
                          message:
                              '${loc.t('access.openAvatar')} · ${avatar.displayName}',
                          child: InkWell(
                            onTap: source == null
                                ? null
                                : () =>
                                      _openCardPage('chat', source.id, source),
                            borderRadius: BorderRadius.circular(12),
                            child: Container(
                              width: w,
                              height: h,
                              decoration: BoxDecoration(
                                borderRadius: BorderRadius.circular(12),
                                border: Border.all(
                                  color: Colors.white,
                                  width: 1,
                                ),
                              ),
                              child: ClipRRect(
                                borderRadius: BorderRadius.circular(11),
                                child: _buildCardPhoto(avatar.photoUrl),
                              ),
                            ),
                          ),
                        );
                      },
                    ),
                    const SizedBox(width: 16),
                    // Avatar-Info
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Align(
                            alignment: AlignmentDirectional.centerEnd,
                            child: _publicationToggle(avatar, loc),
                          ),
                          // Nickname (falls vorhanden)
                          if (avatar.nickname != null &&
                              avatar.nickname!.isNotEmpty)
                            Text(
                              avatar.nickname!,
                              style: const TextStyle(
                                fontSize: 20,
                                fontWeight: FontWeight.w600,
                                color: Colors.white,
                              ),
                              maxLines: 2,
                              overflow: TextOverflow.ellipsis,
                            ),
                          // Vorname + Nachname (immer anzeigen)
                          Text(
                            avatar.fullName,
                            style: TextStyle(
                              fontSize:
                                  (avatar.nickname != null &&
                                      avatar.nickname!.isNotEmpty)
                                  ? 16
                                  : 20,
                              fontWeight:
                                  (avatar.nickname != null &&
                                      avatar.nickname!.isNotEmpty)
                                  ? FontWeight.normal
                                  : FontWeight.w600,
                              color:
                                  (avatar.nickname != null &&
                                      avatar.nickname!.isNotEmpty)
                                  ? Colors.grey.shade600
                                  : Colors.white,
                            ),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                          const SizedBox(height: 6),
                          _buildEmbedBadge(
                            avatar.id,
                            enabled: source != null && _embedReady,
                          ),
                          if (source?.openOptionalGuideStep != null)
                            TextButton(
                              onPressed: _openingGuide
                                  ? null
                                  : () => _openGuide(avatar, optional: true),
                              child: Text(loc.t('avatars.setup.resume')),
                            ),
                          // "Noch keine Nachrichten" ENTFERNT - nur wenn tatsächlich eine Message da ist
                          if (source?.lastMessage?.isNotEmpty == true) ...[
                            const SizedBox(height: 4),
                            Text(
                              source!.lastMessage!,
                              style: TextStyle(
                                fontSize: 14,
                                color: Colors.grey.shade400,
                              ),
                              maxLines: 2,
                              overflow: TextOverflow.ellipsis,
                            ),
                          ],
                        ],
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                LayoutBuilder(
                  builder: (context, constraints) {
                    final width = ((constraints.maxWidth - 12) / 7)
                        .clamp(0.0, 40.0)
                        .toDouble();
                    final tools = [
                      ('facts', Icons.fact_check, 'Fakten prüfen'),
                      (
                        'gallery',
                        Icons.photo_library_outlined,
                        loc.t('gallery.title'),
                      ),
                      (
                        'playlists',
                        Icons.playlist_play,
                        loc.t('playlists.title'),
                      ),
                      (
                        'moments',
                        Icons.collections_bookmark_outlined,
                        loc.t('sharedMoments.title'),
                      ),
                      ('edit', Icons.edit, loc.t('avatars.editTooltip')),
                      (
                        'members',
                        Icons.group_outlined,
                        loc.t('access.members'),
                      ),
                      ('reports', Icons.flag_outlined, loc.t('access.reports')),
                    ];
                    return Row(
                      children: [
                        for (final (action, icon, title) in tools) ...[
                          if (action == 'members') ...[
                            const Spacer(),
                            const SizedBox(width: 12),
                          ],
                          SizedBox(
                            width: width,
                            height: 40,
                            child: IconButton(
                              tooltip: title,
                              padding: EdgeInsets.zero,
                              style: IconButton.styleFrom(
                                overlayColor: Colors.white.withValues(
                                  alpha: 0.1,
                                ),
                              ),
                              icon: Icon(
                                icon,
                                size: action == 'playlists' ? 20 : 18,
                                color: Colors.white,
                              ),
                              onPressed: source == null
                                  ? null
                                  : () => _cardAction(action, source),
                            ),
                          ),
                        ],
                      ],
                    );
                  },
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _publicationToggle(OwnerAvatarRow avatar, LocalizationService loc) {
    final source = avatar.source;
    final pending = _visibilityPending[avatar.id];
    final isPublic = pending?.visible ?? avatar.isPublic;
    final onPressed = source != null && pending == null
        ? () => unawaited(_setPublic(source, !isPublic))
        : null;
    const green = Color(0xFFA0EDB3);
    const privateInk = LinearGradient(
      colors: [Color(0xFFB51B67), Color(0xFF4058A1)],
    );
    final label = Text(loc.t(isPublic ? 'feed.public' : 'feed.private'));
    return Tooltip(
      message: loc.t(
        pending != null
            ? 'avatars.details.savingData'
            : avatar.visibilityActionKey,
        params: {'name': avatar.displayName},
      ),
      child: Semantics(
        excludeSemantics: true,
        toggled: isPublic,
        enabled: onPressed != null,
        label: '${avatar.displayName} · ${loc.t('feed.public')}',
        onTap: onPressed,
        child: TextButton(
          onPressed: onPressed,
          style: TextButton.styleFrom(
            minimumSize: const Size(80, 22),
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 2),
            foregroundColor: isPublic ? green : Colors.white,
            disabledForegroundColor: isPublic ? green : Colors.white,
            backgroundColor: isPublic ? Colors.transparent : Colors.white,
            disabledBackgroundColor: isPublic
                ? Colors.transparent
                : Colors.white,
            shape: const StadiumBorder(),
            side: BorderSide(
              color: isPublic ? const Color(0xFF497656) : Colors.white,
            ),
            textStyle: const TextStyle(
              fontWeight: FontWeight.w600,
              fontSize: 12,
            ),
          ),
          child: isPublic
              ? label
              : ShaderMask(
                  shaderCallback: privateInk.createShader,
                  blendMode: BlendMode.srcIn,
                  child: label,
                ),
        ),
      ),
    );
  }

  Widget _buildCardPhoto(String? url) {
    const placeholder = ColoredBox(
      color: Color(0xFF202020),
      child: Center(
        child: Icon(Icons.person, size: 30, color: Color(0xFF9E9E9E)),
      ),
    );
    if (url == null || url.isEmpty) return placeholder;
    return Image.network(
      url,
      key: ValueKey(url),
      fit: BoxFit.cover,
      excludeFromSemantics: true,
      frameBuilder: (_, image, frame, synchronous) =>
          synchronous || frame != null ? image : placeholder,
      errorBuilder: (_, _, _) => placeholder,
    );
  }

  // Entfernt: Zeitstempelanzeige wird aktuell nicht verwendet

  void _invalidateAvatar(String id, OwnerLogin owner) {
    if (!_ownsScreen(owner)) return;
    OwnerStartSession.forOwner(owner.uid)?.invalidateAvatar(id);
  }

  Future<void> _openGuide(OwnerAvatarRow row, {bool optional = false}) async {
    final owner = _owner;
    if (_openingGuide || owner == null || !_ownsScreen(owner)) return;
    setState(() => _openingGuide = true);
    try {
      // Regular cards already carry the live owner-authorized avatar. Reopening
      // an optional step must not occupy another avatar's onboarding slot.
      final guide = optional
          ? null
          : await _avatarService.beginGuide(row.id, owner.uid);
      final avatar = optional ? row.source : guide?.avatar;
      if (avatar == null) {
        _invalidateAvatar(row.id, owner);
        return;
      }
      final (draft, _) = await (
        AvatarGuideDraft.read(
          owner,
          avatarId: row.id,
          checkpoint: guide?.checkpoint,
          optional: optional,
        ),
        details.loadLibrary(),
      ).wait;
      if (!mounted ||
          !_ownsScreen(owner) ||
          (optional
              ? !_avatars.any((a) => a.id == row.id && a.userId == owner.uid)
              : _displayedGuideId != row.id) ||
          !TickerMode.valuesOf(context).enabled ||
          ModalRoute.isCurrentOf(context) != true ||
          avatar.userId != owner.uid) {
        return;
      }
      if (optional && draft != null) {
        draft.step ??= avatar.openOptionalGuideStep;
      }
      final done = await Navigator.push<bool>(
        context,
        MaterialPageRoute<bool>(
          builder: (_) => details.AvatarDetailsScreen(
            guideAvatar: avatar,
            guideDraft: draft,
            guideConfirmed: true,
          ),
        ),
      );
      if (draft != null && _ownsScreen(owner)) {
        if (done == true) {
          await draft.clear();
        } else {
          draft.open = false;
          await draft.save();
        }
      }
      if (mounted &&
          _ownsScreen(owner) &&
          done == true &&
          _avatars.any(
            (a) =>
                a.id == row.id &&
                a.openOptionalGuideStep == null &&
                !a.needsMediaSetup,
          )) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              context.read<LocalizationService>().t('avatars.setup.ready'),
            ),
          ),
        );
      }
    } catch (error) {
      if (error is FirebaseException &&
          (error.code == 'permission-denied' || error.code == 'not-found')) {
        _invalidateAvatar(row.id, owner);
      }
      if (mounted && _ownsScreen(owner)) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              context.read<LocalizationService>().t(
                error is AvatarGuideInProgress
                    ? 'avatars.setup.creationBlocked'
                    : 'avatars.errorLoad',
                params: {'msg': error.toString()},
              ),
            ),
          ),
        );
      }
    } finally {
      if (_ownsScreen(owner)) setState(() => _openingGuide = false);
    }
  }

  Future<void> _createNewAvatar() async {
    final owner = _owner;
    if (_openingCreation || !_ownsScreen(owner)) return;
    setState(() => _openingCreation = true);
    try {
      final result = await Navigator.pushNamed(context, '/avatar-creation');
      if (_ownsScreen(owner) && result != null) await _loadAvatars();
    } finally {
      if (_ownsScreen(owner)) setState(() => _openingCreation = false);
    }
  }

  // Only the switch uses this selection. Navigation and access use confirmed rows.
  final _visibilityPending =
      <String, ({bool visible, DateTime? previousVersion})>{};

  void _reconcileVisibility() {
    _visibilityPending.removeWhere((id, change) {
      if (change.previousVersion == null) return false; // Write in flight.
      final row = _avatars.where((a) => a.id == id).firstOrNull;
      return row == null ||
          (row.isPublic == true) == change.visible ||
          row.updatedAt != change.previousVersion;
    });
  }

  Future<void> _setPublic(model.AvatarData avatar, bool visible) async {
    final owner = _owner;
    if (!_ownsScreen(owner) || avatar.userId != owner?.uid) return;
    final selected = _avatars.where((item) => item.id == avatar.id).firstOrNull;
    if (selected == null || (selected.isPublic == true) == visible) return;
    if (_visibilityPending.containsKey(avatar.id)) return;
    setState(
      () => _visibilityPending[avatar.id] = (
        visible: visible,
        previousVersion: null,
      ),
    );
    try {
      await _avatarService.updateVisibility(avatar.id, visible);
      if (!mounted || !_ownsScreen(owner)) return;
      setState(() {
        _visibilityPending[avatar.id] = (
          visible: visible,
          previousVersion: selected.updatedAt,
        );
        _reconcileVisibility();
      });
      final status = context.read<LocalizationService>().t(
        visible ? 'avatars.modeLive' : 'avatars.modeTest',
      );
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text('${selected.fullName} · $status'),
          duration: const Duration(seconds: 2),
        ),
      );
    } catch (e) {
      debugPrint('Fehler beim Toggle isPublic: $e');
      if (mounted && _ownsScreen(owner)) {
        setState(() => _visibilityPending.remove(avatar.id));
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Fehler: $e'), backgroundColor: Colors.red),
        );
      }
    }
  }
}
