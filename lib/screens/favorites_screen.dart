import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart' show kIsWeb, listEquals;
import 'package:flutter/material.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import '../models/avatar_data.dart';
import '../services/account_profile_documents.dart';
import '../services/feed_count_window.dart';
import '../services/avatar_service.dart';
import '../services/owner_start_session.dart';
import '../services/public_avatar_service.dart';
import '../services/private_favorite_access.dart';
import '../services/ghost_credit_service.dart';
import 'package:provider/provider.dart';
import '../services/localization_service.dart';
import '../widgets/avatar_bookmark.dart';
import '../widgets/app_drawer.dart';
import '../web/web_helpers.dart' as web;
import '../widgets/avatar_list_portraits.dart';
import 'circles_screen.dart' show showGhostJournal;
import 'private_avatar_screen.dart' show PrivateFavoritePortrait;

Map<String, dynamic> _favoriteReloadRow(AvatarData row, OwnerLogin owner) => {
  'id': row.id,
  'isPublic': row.isPublic == true,
  if (row.isPublic != true && row.userId == owner.uid) 'owned': true,
  'firstName': row.isPublic == true ? row.displayName : 'Avatar',
  if (row.isPublic == true) ...{
    'avatarImageUrl': row.setupPhotoUrl,
    'publicationEpoch': row.publicationEpoch,
  },
  'hasFeedVideo': row.hasFeedVideo,
};

/// Keeps the verified public detail subscribed between popping its route and
/// the first frame of the favorites list. Membership still comes from users/{uid}.
class FavoriteAvatarReturn {
  FavoriteAvatarReturn(
    this.owner,
    this.id,
    this.pages, {
    MaterialLocalizations? labels,
  }) : _readOwnerRow = null {
    _hold = pages!.results.listen(null, onError: (Object _) {});
    final login = owner.login;
    if (kIsWeb && login != null) {
      _releaseReload = web.bindFavoriteReload(
        owner.project,
        owner.uid,
        login,
        () => _returnPage(labels ?? const DefaultMaterialLocalizations()),
        null,
        true,
      );
    }
  }
  FavoriteAvatarReturn.ownerRow(
    this.owner,
    AvatarData row, {
    required Object grant,
    required Object? Function() currentGrant,
    required Stream<String?> changes,
  }) : id = row.id,
       _readOwnerRow = (() =>
           row.userId == owner.uid &&
               row.isPublic != true &&
               currentGrant() == grant
           ? row
           : null),
       pages = null {
    _hold = changes.listen(
      (_) => _ownerUpdates.add(visibleOwnerRow),
      onError: (Object _) => _ownerUpdates.add(null),
    );
  }
  final OwnerLogin owner;
  final String id;
  final PublicAvatarPages? pages;
  final AvatarData? Function()? _readOwnerRow;
  AvatarData? get visibleOwnerRow =>
      _hold == null ? null : _readOwnerRow?.call();
  final _ownerUpdates = StreamController<AvatarData?>.broadcast(sync: true);
  StreamSubscription<dynamic>? _hold;
  VoidCallback? _releaseReload;

  String _returnPage(MaterialLocalizations labels) {
    if (_hold == null || currentOwnerLogin() != owner) return '';
    final profile = AccountProfileDocuments.instance.confirmed(owner.uid);
    final live = pages?.initialData;
    if (profile == null || live == null) return '';
    final ids = AccountProfileDocuments.favoriteIds(profile);
    final size = PublicAvatarService.favoritePageSize;
    final count = (ids.length + size - 1) ~/ size;
    if (count == 0) return '';
    final page = (OwnerStartSession.forOwner(owner.uid)?.favoritePage ?? 0)
        .clamp(0, count - 1);
    final visible = PublicAvatarService.orderedFavoriteIds(
      ids.skip(page * size),
    );
    final rows = {
      for (final row in live)
        if (row.isPublic == true) row.id: row,
    };
    if (!visible.contains(id) || !visible.every(rows.containsKey)) return '';
    return jsonEncode({
      'page': page,
      'pages': count,
      'previousLabel': labels.previousPageTooltip,
      'nextLabel': labels.nextPageTooltip,
      'rows': [
        for (final avatar in visible) _favoriteReloadRow(rows[avatar]!, owner),
      ],
    });
  }

  final _neighbors =
      <
        String,
        ({int proof, FavoriteGrantHandoff grant, String? portraitRevision})
      >{};

  void keepConfirmedNeighbors(
    Iterable<String> visibleIds, {
    String? Function(String)? ownerPortrait,
  }) {
    for (final neighbor in visibleIds) {
      if (neighbor == id || _neighbors.containsKey(neighbor)) continue;
      final proof = PrivateFavoriteAccess.mediaProof(owner, neighbor);
      final gallery = PrivateFavoriteAccess.confirmedGallery(owner, neighbor);
      if (proof != null && gallery?['name'] is String) {
        // The source is already subscribed. Pin that same revision across the pop.
        _neighbors[neighbor] = (
          proof: proof,
          grant: FavoriteGrantHandoff.forTap(owner, neighbor),
          portraitRevision: gallery?['isOwner'] == true
              ? OwnerAvatarRow.photoRevision(
                  neighbor,
                  ownerPortrait?.call(neighbor),
                )
              : null,
        );
      }
    }
  }

  Map<String, dynamic>? _neighborGallery(String neighbor) {
    final entry = _neighbors[neighbor];
    if (entry == null ||
        entry.proof != PrivateFavoriteAccess.mediaProof(owner, neighbor)) {
      return null;
    }
    return PrivateFavoriteAccess.confirmedGallery(owner, neighbor);
  }

  String? confirmedName(String neighbor) =>
      _neighborGallery(neighbor)?['name'] as String?;

  String? confirmedPortraitRevision(String neighbor) {
    final gallery = _neighborGallery(neighbor);
    if (gallery == null || gallery['isOwner'] != true) return null;
    if (gallery.containsKey('ownerPortraitRevision')) {
      return gallery['ownerPortraitRevision'] as String?;
    }
    final rowRevision = _neighbors[neighbor]?.portraitRevision;
    if (rowRevision != null) return rowRevision;
    final source = PrivateFavoriteAccess.ownerSourceStamp(owner, neighbor);
    final first = (gallery['media'] as List?)?.firstOrNull;
    if (source == null ||
        first is! Map ||
        first['type'] != 'image' ||
        first['key'] is! String) {
      return null;
    }
    final scope = jsonEncode([
      owner.project,
      owner.uid,
      owner.login,
      neighbor,
      gallery['version'],
    ]);
    return web.privatePortraitRevision(scope, source, first['key'] as String);
  }

  void _keepUnresolvedNeighbors(Set<String> unresolved) {
    _neighbors.removeWhere((id, entry) {
      if (unresolved.contains(id)) return false;
      entry.grant.release();
      return true;
    });
  }

  void release() {
    _keepUnresolvedNeighbors(const {});
    _releaseDetail();
  }

  void _releaseDetail() {
    _releaseReload?.call();
    _releaseReload = null;
    _hold?.cancel();
    _hold = null;
    if (_readOwnerRow != null && !_ownerUpdates.isClosed) {
      _ownerUpdates.add(null);
      _ownerUpdates.close();
    }
  }

  void releaseAfterBuild() {
    if (_hold != null && _readOwnerRow == null) {
      WidgetsBinding.instance.addPostFrameCallback((_) => _releaseDetail());
    }
  }
}

/// Favoriten Screen - Gespeicherte Lieblings-Avatare
class FavoritesScreen extends StatefulWidget {
  const FavoritesScreen({
    super.key,
    this.directory,
    this.returningAvatar,
    this.documents,
    this.onHeaderReady,
    this.browseOnly = false,
    this.showOnHome,
  });
  final PublicAvatarPages? Function()? directory;
  final FavoriteAvatarReturn? Function()? returningAvatar;
  final AccountProfileDocuments? documents;
  final ValueChanged<VoidCallback>? onHeaderReady;
  final bool browseOnly;
  final Future<void> Function(
    String id,
    AvatarData? row,
    bool Function() stillVisible,
  )?
  showOnHome;

  @override
  State<FavoritesScreen> createState() => _FavoritesScreenState();
}

enum _FavoriteOption { all, privateOnly, publicOnly, ascending, descending }

typedef _FavoriteView = ({_FavoriteOption filter, _FavoriteOption? sort});
const _defaultFavoriteView = (filter: _FavoriteOption.all, sort: null);

bool _matchesFavorite(_FavoriteOption filter, bool? published) =>
    switch (filter) {
      _FavoriteOption.publicOnly => published == true,
      _FavoriteOption.privateOnly => published == false,
      _ => true,
    };

String _favoriteName(
  OwnerLogin? owner,
  String id,
  bool? published,
  String fallback,
) {
  final gallery = owner == null || published != false
      ? null
      : PrivateFavoriteAccess.confirmedGallery(owner, id);
  return ((gallery?['name'] as String?) ?? fallback).trim().toLowerCase();
}

int _compareFavorites(
  _FavoriteOption? sort,
  String a,
  String b,
  String aId,
  String bId,
) {
  final result = a.compareTo(b);
  if (result == 0) return aId.compareTo(bId);
  return sort == _FavoriteOption.ascending ? result : -result;
}

class _FavoritesScreenState extends State<FavoritesScreen>
    with WidgetsBindingObserver {
  StreamSubscription<User?>? _accounts;
  OwnerLogin? _owner;
  bool _authReady = false;
  AccountProfileDocuments get _documents =>
      widget.documents ?? AccountProfileDocuments.instance;
  static const _pageSize = PublicAvatarService.favoritePageSize;
  int _favoritePage = 0, _favoritePages = 0;
  List<String>? _memberFavorites;
  Stream<DocumentSnapshot<Map<String, dynamic>>>? _userChanges;
  final _removing = <String>{};
  bool _credits = false, _openedCredits = false;
  Future<String>? _walletReady;
  List<AvatarData>? _reloadRows, _shownRows;
  // Page and access confirmations can change the StreamBuilder ancestors.
  // Keep the displayed row widgets and their decoded images through that move.
  final _visibleList = GlobalKey();
  // Presentation only. Keep the page, its access checks and reload order intact.
  final _view = ValueNotifier<_FavoriteView>(_defaultFavoriteView);
  final _choosing = ValueNotifier(false);
  final _profileList = GlobalKey<_FavoriteAvatarProfilesState>();
  bool _pageResolved = false;
  bool _onScreen = false;
  final _warmMarks = FeedCountWindow();
  final _privatePageMarks = AvatarPageFeedCounts();
  Set<String> _resolvedPrivateFavorites = {};
  VoidCallback? _unbindMarks, _releaseFavoriteReload;

  String _publicFavoriteMarks(String id, int epoch, String login) {
    final owner = _owner;
    if (!mounted ||
        owner == null ||
        owner != currentOwnerLogin() ||
        login !=
            jsonEncode({
              'project': owner.project,
              'uid': owner.uid,
              'login': owner.login,
            }) ||
        !_onScreen ||
        _credits ||
        _removing.contains(id)) {
      return '';
    }
    final row = _shownRows?.where((r) => r.id == id).firstOrNull;
    if (row?.isPublic != true || row!.publicationEpoch != epoch) return '';
    final marks = _warmMarks.livePublicMarks(id);
    final profile = _documents.confirmed(owner.uid);
    return jsonEncode({
      if (marks?.hearts case final hearts?) 'hearts': hearts,
      if (marks?.liked case final liked?) 'liked': liked,
      if (profile != null)
        'favoriteSelected': AccountProfileDocuments.favoriteIds(
          profile,
        ).contains(id),
    });
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _onScreen =
        ModalRoute.isCurrentOf(context) != false &&
        TickerMode.valuesOf(context).enabled;
    _syncFavoriteReload();
    _prepareVisibleWallet();
    _warmVisibleFavorite();
  }

  void _prepareVisibleWallet() {
    final owner = _owner;
    if (_onScreen &&
        owner != null &&
        FirebaseAuth.instance.currentUser?.isAnonymous == false &&
        _walletReady == null) {
      _walletReady = GhostCreditService.prepare(owner.uid)..ignore();
    }
  }

  void _warmPrivateFavorites() {
    final owner = _owner;
    final lifecycle = WidgetsBinding.instance.lifecycleState;
    if (owner == null ||
        !_onScreen ||
        _credits ||
        (lifecycle != null && lifecycle != AppLifecycleState.resumed)) {
      _privatePageMarks.clear();
      return;
    }
    _privatePageMarks.updatePrivateFavorites(owner, [
      for (final row in _shownRows ?? const <AvatarData>[])
        if (_resolvedPrivateFavorites.contains(row.id) &&
            !_removing.contains(row.id))
          row.id,
    ]);
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) =>
      _warmPrivateFavorites();

  void _warmVisibleFavorite() {
    _warmPrivateFavorites();
    final visible = _onScreen && !_credits ? _shownRows : null;
    if (kIsWeb) {
      _warmMarks.update([
        for (final row in visible ?? const <AvatarData>[])
          if (row.isPublic == true) row.id,
      ], private: (_) => false);
    }
  }

  void _syncFavoriteReload() {
    final owner = _owner;
    final login = owner?.login;
    if (!_onScreen ||
        owner == null ||
        login == null ||
        owner != currentOwnerLogin()) {
      _releaseFavoriteReload?.call();
      _releaseFavoriteReload = null;
      return;
    }
    _releaseFavoriteReload ??= web.bindFavoriteReload(
      owner.project,
      owner.uid,
      login,
      readReloadPage,
      _openTappedRow,
    );
  }

  void _unbindReload() {
    _privatePageMarks.clear();
    _resolvedPrivateFavorites = {};
    _warmMarks.clear();
    _releaseFavoriteReload?.call();
    _releaseFavoriteReload = null;
    _shownRows = _reloadRows = null;
    _memberFavorites = null;
  }

  String readReloadPage({OwnerStartSession? session}) {
    final owner = _owner;
    if (!mounted ||
        !_onScreen ||
        _credits ||
        owner == null ||
        owner != currentOwnerLogin()) {
      return '';
    }
    final profile = _documents.confirmed(owner.uid);
    if (profile == null) session ??= OwnerStartSession.forOwner(owner.uid);
    final membership = profile != null
        ? AccountProfileDocuments.favoriteIds(profile)
        : session != null && session.owner == owner && session.isCurrent
        ? session.favoriteIds
        : null;
    if (membership == null) return '';
    // During a second immediate reload, leave the original handoff and its
    // deadline intact until this page has its own confirmed rows.
    if (_reloadRows != null && web.hasSectionStart) return '';
    final pages = (membership.length + _pageSize - 1) ~/ _pageSize;
    final page = pages == 0 ? 0 : _favoritePage.clamp(0, pages - 1);
    final ids = PublicAvatarService.orderedFavoriteIds(
      membership.skip(page * _pageSize),
    );
    final currentProfiles = _profileList.currentState;
    final published = {
      for (final row
          in currentProfiles?.publicReloadRows ??
              widget.directory?.call()?.initialData ??
              const <AvatarData>[])
        if (row.isPublic == true && ids.contains(row.id)) row.id: row,
    };
    // The warm owner reader can restore a private row itself. Its routing
    // hint carries no private name, media fields or stale ownership.
    final owned = {
      if (owner.login != null && ids.any((id) => !published.containsKey(id)))
        for (final row in web.ownedFavoriteRows(
          owner.project,
          owner.uid,
          owner.login!,
        ))
          if (row['userId'] == owner.uid && row['isPublic'] == false) row['id'],
    };
    return jsonEncode({
      'page': page,
      'pages': pages,
      'previousLabel': MaterialLocalizations.of(context).previousPageTooltip,
      'nextLabel': MaterialLocalizations.of(context).nextPageTooltip,
      'rows': [
        for (final id in ids)
          if (published[id] case final row?)
            {
              ..._favoriteReloadRow(row, owner),
              if (_warmMarks.livePublicMarks(row.id) case final marks?) ...{
                'hearts': ?marks.hearts,
                'liked': ?marks.liked,
              },
            }
          else
            {'id': id, if (owned.contains(id)) 'owned': true},
      ],
    });
  }

  void _reportPagePaint([List<AvatarData> rows = const []]) {
    if (!kIsWeb || !_onScreen || !web.hasSectionStart) return;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted ||
          !_onScreen ||
          rows.isNotEmpty && !identical(rows, _shownRows)) {
        return;
      }
      web.favoritePagePainted({
        for (final row in rows)
          row.id:
              (row.isPublic == true || row.userId == _owner?.uid) &&
              row.setupPhotoUrl?.isNotEmpty == true,
      });
    });
  }

  Widget _cards(
    List<AvatarData> rows,
    Map<String, int> balances, {
    bool confirmed = true,
    bool resolvedProfiles = false,
    List<String>? pendingOrder,
    int? resultPage,
  }) {
    _resolvedPrivateFavorites = {
      if (confirmed && resolvedProfiles)
        for (final row in rows)
          if (row.isPublic != true) row.id,
    };
    // A partial reply can cover only one part of the current membership.
    // Keep the same-login public handoff for missing slots until resolution.
    final byId = {
      if (!resolvedProfiles && !web.browserIsOffline)
        for (final row in _reloadRows ?? const <AvatarData>[])
          if (row.isPublic == true) row.id: row,
      for (final row in rows) row.id: row,
    };
    final slots = pendingOrder ?? rows.map((row) => row.id).toList();
    final owner = _owner;
    final unresolved = slots.where((id) {
      final row = byId[id];
      return row == null || (row.isPublic != true && row.userId.isEmpty);
    }).toSet();
    var usesStartupOwnerRows = false;
    if (unresolved.isNotEmpty && owner != null && owner.login != null) {
      for (final row in web.ownedFavoriteRows(
        owner.project,
        owner.uid,
        owner.login!,
      )) {
        if (row['userId'] == owner.uid && unresolved.contains(row['id'])) {
          final avatar = AvatarData.fromMap(row);
          byId[avatar.id] = avatar;
          usesStartupOwnerRows = true;
        }
      }
    }
    widget.returningAvatar?.call()?._keepUnresolvedNeighbors(unresolved);
    // Membership owns the list and its links. Until the authorized profile
    // arrives, its saved identifier is enough to render and open the row.
    final visible = _shownRows = [
      for (final id in slots)
        byId[id] ?? AvatarData.fromMap({'id': id, 'firstName': 'Avatar'}),
    ];
    if (confirmed && owner != null && !_credits) {
      // Start each confirmed portrait as its row arrives. Other favorites
      // can still be awaiting the directory or a private access decision.
      preloadListPortraits(
        context,
        owner,
        rows.where(
          (row) =>
              row.isPublic == true || row.ownerFeedSource?.deleting == false,
        ),
        ownerList: false,
      );
    }
    _pageResolved =
        resolvedProfiles ||
        (slots.isNotEmpty &&
            unresolved.isEmpty &&
            slots.every((id) => rows.any((row) => row.id == id)));
    if (_pageResolved) {
      // Removing the startup list releases the reader supplying these rows.
      // Transfer the display once the interactive list has its own live data.
      if (!usesStartupOwnerRows) _reportPagePaint(visible);
      widget.returningAvatar?.call()?.releaseAfterBuild();
    }
    _warmVisibleFavorite();
    if (_onScreen && kIsWeb) {
      WidgetsBinding.instance.addPostFrameCallback((_) => _openTappedRow());
    }
    return KeyedSubtree(
      key: _visibleList,
      child: ValueListenableBuilder<_FavoriteView>(
        valueListenable: _view,
        builder: (context, view, _) {
          bool matches(AvatarData row) =>
              _matchesFavorite(view.filter, row.isPublic);
          final ordered = visible.toList();
          // A multi-page selection already supplies the global name order.
          if (view.sort != null && _favoritePages <= 1) {
            String name(AvatarData row) =>
                _favoriteName(owner, row.id, row.isPublic, row.displayName);
            ordered.sort(
              (a, b) =>
                  _compareFavorites(view.sort, name(a), name(b), a.id, b.id),
            );
          }
          return Stack(
            fit: StackFit.expand,
            children: [
              ListView.builder(
                key: resultPage == null
                    ? ValueKey((owner, _favoritePage))
                    : ValueKey((owner, view, resultPage)),
                padding: const EdgeInsets.all(16),
                itemCount: ordered.length,
                findChildIndexCallback: (key) {
                  final index = ordered.indexWhere(
                    (row) => ValueKey(row.id) == key,
                  );
                  return index < 0 ? null : index;
                },
                itemBuilder: (_, i) {
                  final row = ordered[i];
                  // A filter change must not dispose and re-open a private grant.
                  return Offstage(
                    key: ValueKey(row.id),
                    offstage: !matches(row),
                    child: _buildFavoriteCard(
                      row,
                      balance: balances[row.id] ?? 0,
                      confirmed: confirmed,
                      resolving: !byId.containsKey(row.id),
                    ),
                  );
                },
              ),
              if (view.filter != _FavoriteOption.all && !ordered.any(matches))
                Center(
                  child: _pageResolved
                      ? Text(
                          context.watch<LocalizationService>().t(
                            'moments.noMatchesYet',
                          ),
                          textAlign: TextAlign.center,
                          style: const TextStyle(color: Colors.white70),
                        )
                      : const CircularProgressIndicator(),
                ),
            ],
          );
        },
      ),
    );
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _unbindMarks = web.bindPublicFavoriteMarks(_publicFavoriteMarks);
    _watchOwner(FirebaseAuth.instance.currentUser);
    _accounts = FirebaseAuth.instance.authStateChanges().listen(_watchOwner);
  }

  void _watchOwner(User? user, {bool retry = false}) {
    if (!mounted) return;
    final owner = ownerLoginFor(user);
    if (owner != currentOwnerLogin() ||
        (!retry && _authReady && _owner == owner)) {
      return;
    }
    _unbindReload();
    setState(() {
      _authReady = true;
      _choosing.value = false;
      if (_owner != owner) _view.value = _defaultFavoriteView;
      _owner = owner;
      _userChanges = owner == null
          ? null
          : _documents
                .watch(owner.uid)
                .where(
                  (doc) =>
                      !doc.metadata.isFromCache &&
                      !doc.metadata.hasPendingWrites,
                );
      _removing.clear();
      _favoritePage = _favoritePages = 0;
      if (owner?.login case final int login) {
        final session = OwnerStartSession.forOwner(owner!.uid);
        _favoritePage = session?.favoritePage ?? 0;
        _memberFavorites = session?.favoriteIds;
        final saved = web.favoriteReload(owner.project, owner.uid, login);
        if (saved != null && saved['rows'] is List && saved['page'] is int) {
          final rows = (saved['rows'] as List)
              .whereType<Map<String, dynamic>>();
          _reloadRows = rows.map(AvatarData.fromMap).toList();
          _favoritePages = saved['pages'] as int? ?? 0;
          _favoritePage = saved['page'] as int;
        }
      }
      _credits = false;
      _openedCredits = false;
      _walletReady = null;
      _prepareVisibleWallet();
    });
    _syncFavoriteReload();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _unbindMarks?.call();
    _unbindReload();
    _accounts?.cancel();
    _choosing.dispose();
    _view.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (!_authReady) {
      return const Scaffold(body: Center(child: CircularProgressIndicator()));
    }
    final userId = _owner?.uid;

    if (userId == null) {
      return const Scaffold(
        backgroundColor: Colors.black,
        body: Center(
          child: Text(
            'Nicht angemeldet',
            style: TextStyle(color: Colors.white),
          ),
        ),
      );
    }

    return Scaffold(
      backgroundColor: Colors.black,
      drawer: widget.browseOnly ? null : const AppDrawer(),
      // Keep every selection target in the header, clear of the row actions.
      appBar: PreferredSize(
        preferredSize: const Size.fromHeight(kToolbarHeight),
        child: ValueListenableBuilder<bool>(
          valueListenable: _choosing,
          builder: (_, choosing, header) => choosing && !widget.browseOnly
              ? AppBar(
                  automaticallyImplyLeading: false,
                  backgroundColor: Colors.black,
                  titleSpacing: 6,
                  title: _favoriteMenu(expanded: true),
                )
              : header!,
          child: AppBar(
            backgroundColor: Colors.black,
            elevation: 0,
            leading: Builder(
              builder: (context) {
                final openMenu = Scaffold.of(context).openDrawer;
                widget.onHeaderReady?.call(openMenu);
                return IconButton(
                  icon: const Icon(Icons.menu, color: Colors.white),
                  onPressed: widget.browseOnly ? null : openMenu,
                );
              },
            ),
            title: FittedBox(
              fit: BoxFit.scaleDown,
              child: Text(
                _credits
                    ? context.watch<LocalizationService>().t('circles.credits')
                    : context.watch<LocalizationService>().t(
                        'navigation.favorites',
                      ),
              ),
            ),
            actions: [
              if (!_credits) _favoriteMenu(),
              if (_credits && !widget.browseOnly)
                IconButton(
                  icon: const Icon(Icons.receipt_long_outlined),
                  tooltip: context.watch<LocalizationService>().t(
                    'payment.history',
                  ),
                  onPressed: () => showGhostJournal(context, userId),
                ),
              if (_walletReady != null)
                IconButton(
                  icon: Icon(
                    _credits
                        ? Icons.star_outline
                        : Icons.account_balance_wallet_outlined,
                  ),
                  tooltip: _credits
                      ? context.watch<LocalizationService>().t(
                          'navigation.favorites',
                        )
                      : context.watch<LocalizationService>().t(
                          'circles.credits',
                        ),
                  onPressed: widget.browseOnly
                      ? null
                      : () => setState(() {
                          _credits = !_credits;
                          _openedCredits = true;
                        }),
                ),
            ],
          ),
        ),
      ),
      body: StreamBuilder<DocumentSnapshot<Map<String, dynamic>>>(
        key: ValueKey(_owner),
        stream: _userChanges,
        initialData: _documents.confirmed(userId),
        builder: (context, snapshot) {
          if (_owner != currentOwnerLogin()) return const SizedBox.shrink();
          // A temporary disconnect invalidates writes. The shared profile
          // reconnects and the same login may keep its read-only list meanwhile.
          if (snapshot.hasError &&
              !AccountProfileDocuments.isTransientError(snapshot.error!)) {
            _reportPagePaint();
            _memberFavorites = null;
            _reloadRows = _shownRows = null;
            _warmVisibleFavorite();
            return Center(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    context.watch<LocalizationService>().t(
                      'avatars.errorLoad',
                      params: {
                        'msg': context.watch<LocalizationService>().t(
                          'campaignShop.retryTranslation',
                        ),
                      },
                    ),
                    style: const TextStyle(color: Colors.white),
                  ),
                  IconButton(
                    onPressed: () => _watchOwner(
                      FirebaseAuth.instance.currentUser,
                      retry: true,
                    ),
                    icon: const Icon(Icons.refresh),
                    tooltip: MaterialLocalizations.of(
                      context,
                    ).refreshIndicatorSemanticLabel,
                  ),
                ],
              ),
            );
          }

          if (!snapshot.hasData && _memberFavorites == null) {
            if (_reloadRows case final rows? when rows.isNotEmpty) {
              return Column(
                children: [
                  Expanded(child: _cards(rows, const {}, confirmed: false)),
                  if (_favoritePages > 0) _pager(),
                ],
              );
            }
            return const Center(child: CircularProgressIndicator());
          }

          final membershipConfirmed = snapshot.hasData;
          final returning = widget.returningAvatar?.call();
          final allFavoriteIds = membershipConfirmed
              ? AccountProfileDocuments.favoriteIds(snapshot.requireData)
              : _memberFavorites!;
          if (!listEquals(_memberFavorites, allFavoriteIds)) {
            _memberFavorites = allFavoriteIds;
            OwnerStartSession.forOwner(
              userId,
            )?.retainFavoritePortraits(allFavoriteIds.toSet());
          }
          _favoritePages = (allFavoriteIds.length + _pageSize - 1) ~/ _pageSize;
          final page = _favoritePages == 0
              ? 0
              : _favoritePage.clamp(0, _favoritePages - 1);
          if (page != _favoritePage) {
            _favoritePage = page;
            OwnerStartSession.forOwner(userId)?.rememberFavoritePage(page);
          }
          final originalIds = allFavoriteIds
              .skip(page * _pageSize)
              .take(_pageSize)
              .toList();
          _reloadRows?.removeWhere((row) => !originalIds.contains(row.id));

          Widget content(
            List<String> favoriteIds,
            Widget? pager, {
            int? resultPage,
          }) {
            final selected = resultPage != null;
            final order = selected
                ? favoriteIds
                : PublicAvatarService.orderedFavoriteIds(favoriteIds);
            _shownRows = _shownRows
                ?.where((row) => favoriteIds.contains(row.id))
                .toList();

            Widget favorites(Map<String, int> balances) {
              if (favoriteIds.isEmpty) {
                _pageResolved = membershipConfirmed;
                _reportPagePaint();
                _reloadRows = null;
                _shownRows = const [];
                _warmVisibleFavorite();
                if (selected) {
                  return Center(
                    child: Text(
                      context.watch<LocalizationService>().t(
                        'moments.noMatchesYet',
                      ),
                      textAlign: TextAlign.center,
                      style: const TextStyle(color: Colors.white70),
                    ),
                  );
                }
                return Center(
                  child: Column(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      Icon(
                        Icons.star_border,
                        size: 64,
                        color: Colors.white.withValues(alpha: 0.3),
                      ),
                      const SizedBox(height: 16),
                      Text(
                        context.watch<LocalizationService>().t(
                          'favorites.empty',
                        ),
                        style: TextStyle(
                          color: Colors.white.withValues(alpha: 0.6),
                          fontSize: 16,
                        ),
                      ),
                    ],
                  ),
                );
              }

              return FavoriteAvatarProfiles(
                key: _profileList,
                ids: favoriteIds,
                directory: widget.directory?.call(),
                returningAvatar: returning,
                owner: _owner,
                publishedRowsOnly: !membershipConfirmed,
                retainOwnerPage: true,
                builder: (context, avatarSnapshot, retry) {
                  if (avatarSnapshot.hasError) {
                    _reportPagePaint();
                    _shownRows = _reloadRows = null;
                    _warmVisibleFavorite();
                    return Center(
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text(
                            context.watch<LocalizationService>().t(
                              'avatars.errorLoad',
                              params: {
                                'msg': context.watch<LocalizationService>().t(
                                  'campaignShop.retryTranslation',
                                ),
                              },
                            ),
                          ),
                          IconButton(
                            onPressed: retry,
                            icon: const Icon(Icons.refresh),
                            tooltip: MaterialLocalizations.of(
                              context,
                            ).refreshIndicatorSemanticLabel,
                          ),
                        ],
                      ),
                    );
                  }
                  if (!avatarSnapshot.hasData) {
                    return _cards(
                      _reloadRows ?? const [],
                      balances,
                      confirmed: membershipConfirmed,
                      pendingOrder: order,
                      resultPage: resultPage,
                    );
                  }

                  final resolved =
                      avatarSnapshot.connectionState != ConnectionState.waiting;
                  if (resolved) _reloadRows = null;
                  return _cards(
                    avatarSnapshot.data!,
                    balances,
                    confirmed: membershipConfirmed,
                    resolvedProfiles: resolved,
                    pendingOrder: order,
                    resultPage: resultPage,
                  );
                },
              );
            }

            return _FavoriteCreditBalances(
              key: ValueKey(_owner),
              uid: userId,
              ids: membershipConfirmed && _walletReady != null
                  ? favoriteIds
                  : const [],
              builder: (balances) => IndexedStack(
                index: _credits ? 1 : 0,
                children: [
                  Column(
                    children: [
                      Expanded(child: favorites(balances)),
                      ?pager,
                    ],
                  ),
                  if (_openedCredits)
                    ListView(
                      key: PageStorageKey(('ghost', _owner)),
                      padding: const EdgeInsets.all(16),
                      children: [
                        FutureBuilder<String>(
                          future: _walletReady,
                          builder: (ctx, s) {
                            if (s.hasError) {
                              return IconButton(
                                icon: const Icon(Icons.refresh),
                                onPressed: () => setState(
                                  () => _walletReady =
                                      GhostCreditService.prepare(userId),
                                ),
                              );
                            }
                            return s.data == 'review'
                                ? Text(
                                    ctx.watch<LocalizationService>().t(
                                      'ghost.balanceReview',
                                    ),
                                  )
                                : const SizedBox.shrink();
                          },
                        ),
                        _ghostRows(
                          favoriteIds
                              .where((id) => (balances[id] ?? 0) > 0)
                              .toList(),
                          balances,
                        ),
                        _OtherGhostBalances(
                          uid: userId,
                          favorites: favoriteIds.toSet(),
                          rows: _ghostRows,
                          hasFavorites: balances.values.any((v) => v > 0),
                        ),
                      ],
                    ),
                ],
              ),
            );
          }

          Widget original() =>
              content(originalIds, _favoritePages > 0 ? _pager() : null);
          if (_favoritePages <= 1) return original();
          return ValueListenableBuilder<_FavoriteView>(
            valueListenable: _view,
            builder: (_, view, child) {
              if (view == _defaultFavoriteView) return original();
              return _FavoriteSelection(
                owner: _owner!,
                ids: allFavoriteIds,
                view: view,
                confirmed: membershipConfirmed,
                directory: widget.directory?.call(),
                builder: (ids, selectedPage, pages, change) => content(
                  ids,
                  pages == 0
                      ? null
                      : _pager(
                          selectedPage: selectedPage,
                          selectedPages: pages,
                          change: change,
                        ),
                  resultPage: selectedPage,
                ),
              );
            },
          );
        },
      ),
    );
  }

  Widget _ghostRows(List<String> ids, Map<String, int> balances) {
    if (ids.isEmpty) return const SizedBox.shrink();
    return FavoriteAvatarProfiles(
      ids: ids,
      owner: _owner,
      directory: widget.directory?.call(),
      returningAvatar: widget.returningAvatar?.call(),
      builder: (ctx, s, retry) {
        if (s.hasError) {
          return IconButton(onPressed: retry, icon: const Icon(Icons.refresh));
        }
        if (!s.hasData) return const LinearProgressIndicator();
        final lookup = {for (final a in s.data!) a.id: a};
        return Column(
          children: [
            for (final id in ids)
              if (lookup[id] case final AvatarData avatar)
                _buildFavoriteCard(
                  avatar,
                  balance: balances[id]!,
                  overview: true,
                )
              else
                ListTile(
                  leading: const Icon(Icons.person_outline),
                  title: Text(
                    ctx.watch<LocalizationService>().t('campaign.unavailable'),
                  ),
                  subtitle: Text(id),
                  trailing: _creditCount(balances[id]!),
                ),
          ],
        );
      },
    );
  }

  Widget _creditCount(int balance) => Column(
    mainAxisSize: MainAxisSize.min,
    children: [
      Text('$balance', style: const TextStyle(fontWeight: FontWeight.w600)),
      Text(
        context.watch<LocalizationService>().t('circles.credits'),
        style: const TextStyle(fontSize: 10),
      ),
    ],
  );

  Widget _cardPortrait(AvatarData avatar, {required bool overview}) {
    final photo = avatar.setupPhotoUrl;
    if (photo == null || photo.isEmpty) return const Icon(Icons.person_outline);
    final owner = _owner;
    if (!overview &&
        owner != null &&
        avatar.isPublic != true &&
        avatar.userId == owner.uid) {
      if (owner.login != null) {
        final image = web.favoritePortrait(
          owner.project,
          owner.uid,
          owner.login!,
          avatar.id,
          photo,
          ownerKey: OwnerAvatarRow.photoKeyFor(owner, avatar.id, photo),
        );
        if (image != null) return image;
      }
      final revision = OwnerAvatarRow.photoRevision(avatar.id, photo);
      final pixels = revision == null
          ? null
          : OwnerStartSession.forOwner(owner.uid)?.confirmedPortrait(revision);
      if (pixels != null) return Image.memory(pixels, fit: BoxFit.cover);
    }
    if (!overview && avatar.isPublic == true && owner?.login != null) {
      final portrait = web.favoritePortrait(
        owner!.project,
        owner.uid,
        owner.login!,
        avatar.id,
        photo,
      );
      if (portrait != null) return portrait;
    }
    return Image.network(
      photo,
      key: ValueKey(photo),
      fit: BoxFit.cover,
      gaplessPlayback: true,
      errorBuilder: (_, _, _) => const Icon(Icons.person_outline),
    );
  }

  Widget _buildFavoriteCard(
    AvatarData avatar, {
    required int balance,
    bool overview = false,
    bool confirmed = true,
    bool resolving = false,
  }) {
    final removing = _removing.contains(avatar.id);
    final owner = _owner;
    final owned = owner != null && avatar.userId == owner.uid;
    final returning =
        !overview &&
            (resolving ||
                (avatar.isPublic != true &&
                    avatar.userId.isEmpty &&
                    avatar.displayName == 'Avatar'))
        ? widget.returningAvatar?.call()
        : null;
    String? neighborName() =>
        returning?.owner == owner ? returning?.confirmedName(avatar.id) : null;
    Widget card(String? access) {
      final gallery = owner != null && !owned && access == 'granted'
          ? PrivateFavoriteAccess.confirmedGallery(owner, avatar.id)
          : null;
      final grant = owner == null || gallery == null
          ? null
          : PrivateFavoriteAccess.confirmedGrant(owner, avatar.id);
      final photoKey = (gallery?['media'] as List?)
          ?.whereType<Map>()
          .where((item) => item['type'] == 'image')
          .firstOrNull?['key'];
      final showProfile =
          avatar.isPublic == true || owned || access == 'granted';
      final revision =
          returning != null &&
              returning.owner == owner &&
              (access == null || access == 'granted') &&
              avatar.setupPhotoUrl == null
          ? returning.confirmedPortraitRevision(avatar.id)
          : null;
      final pixels = revision == null
          ? null
          : OwnerStartSession.forOwner(owner!.uid)?.confirmedPortrait(revision);
      return Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: Material(
          color: access == 'password'
              ? const Color(0xFF382327)
              : const Color(0xFF1A1A1A),
          borderRadius: BorderRadius.circular(12),
          clipBehavior: Clip.antiAlias,
          child: InkWell(
            onTap: () => _openOnHome(avatar),
            child: Padding(
              padding: const EdgeInsetsDirectional.fromSTEB(10, 4, 4, 4),
              child: Row(
                children: [
                  ClipRRect(
                    borderRadius: BorderRadius.circular(6),
                    child: SizedBox.square(
                      dimension: 36,
                      child: pixels != null
                          ? Image.memory(pixels, fit: BoxFit.cover)
                          : owner != null && grant != null && photoKey is String
                          ? PrivateFavoritePortrait(
                              key: ValueKey((
                                owner,
                                avatar.id,
                                grant,
                                photoKey,
                              )),
                              owner: owner,
                              id: avatar.id,
                              grant: grant,
                              version: gallery?['version'],
                              file: photoKey,
                            )
                          : showProfile
                          ? _cardPortrait(avatar, overview: overview)
                          : const Icon(Icons.person_outline),
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: access == 'password'
                        ? Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              web.favoriteName(context, 'Avatar', avatar.id),
                              Text(
                                context.watch<LocalizationService>().t(
                                  'access.passwordAgain',
                                ),
                                style: const TextStyle(
                                  color: Color(0xFFFFB4B7),
                                  fontSize: 12,
                                ),
                              ),
                            ],
                          )
                        : web.favoriteName(
                            context,
                            (access == null || access == 'granted'
                                    ? neighborName()
                                    : null) ??
                                (gallery?['name'] as String?) ??
                                (showProfile && avatar.displayName.isNotEmpty
                                    ? avatar.displayName
                                    : 'Avatar'),
                            avatar.id,
                          ),
                  ),
                  if (!overview && avatar.isPublic != null)
                    _visibilityBadge(avatar.isPublic!, compact: balance > 0),
                  if (balance > 0)
                    Padding(
                      padding: const EdgeInsetsDirectional.only(end: 8),
                      child: _creditCount(balance),
                    ),
                  if (!overview)
                    Semantics(
                      container: true,
                      toggled: !removing,
                      child: IconButton(
                        visualDensity: VisualDensity.standard,
                        constraints: const BoxConstraints.tightFor(
                          width: 48,
                          height: 48,
                        ),
                        tooltip: context.watch<LocalizationService>().t(
                          'avatars.details.removeTooltip',
                        ),
                        onPressed: removing || !confirmed || widget.browseOnly
                            ? null
                            : () => _removeFavorite(avatar.id),
                        icon: AvatarFavoriteStar(selected: !removing),
                      ),
                    ),
                ],
              ),
            ),
          ),
        ),
      );
    }

    if (owner == null ||
        avatar.isPublic == true ||
        owned ||
        (resolving && neighborName() == null)) {
      return card(null);
    }
    return _PrivateFavoriteCard(
      key: ValueKey((owner, avatar.id)),
      owner: owner,
      id: avatar.id,
      builder: card,
    );
  }

  Widget _favoriteMenu({bool expanded = false}) {
    final loc = context.watch<LocalizationService>();
    final owner = _owner;
    final labels = {
      _FavoriteOption.all: loc.t('access.all'),
      _FavoriteOption.privateOnly: loc.t('feed.private'),
      _FavoriteOption.publicOnly: loc.t('feed.public'),
      _FavoriteOption.ascending: 'A–Z',
      _FavoriteOption.descending: 'Z–A',
    };
    return ValueListenableBuilder<_FavoriteView>(
      valueListenable: _view,
      builder: (context, view, _) {
        final active = view.filter != _FavoriteOption.all || view.sort != null;
        void select(_FavoriteOption choice) {
          if (!mounted || owner != _owner || owner != currentOwnerLogin()) {
            return;
          }
          final sort =
              choice == _FavoriteOption.ascending ||
              choice == _FavoriteOption.descending;
          _choosing.value = false;
          _view.value = sort
              ? (filter: view.filter, sort: view.sort == choice ? null : choice)
              : (filter: choice, sort: view.sort);
        }

        if (expanded) {
          Widget choice(_FavoriteOption option, int flex) {
            final selected = view.filter == option || view.sort == option;
            return Expanded(
              flex: flex,
              child: TextButton(
                onPressed: () => select(option),
                style: TextButton.styleFrom(
                  padding: const EdgeInsets.symmetric(horizontal: 4),
                  minimumSize: const Size(0, 40),
                  foregroundColor: selected
                      ? const Color(0xFFFFAFE9)
                      : Colors.white,
                  backgroundColor: selected
                      ? const Color(0xFF372239)
                      : Colors.transparent,
                ),
                child: Semantics(
                  selected: selected,
                  child: FittedBox(
                    fit: BoxFit.scaleDown,
                    child: Text(
                      labels[option]!,
                      style: const TextStyle(fontSize: 13),
                    ),
                  ),
                ),
              ),
            );
          }

          return Row(
            children: [
              choice(_FavoriteOption.all, 5),
              choice(_FavoriteOption.privateOnly, 6),
              choice(_FavoriteOption.publicOnly, 9),
              const SizedBox(
                height: 22,
                child: VerticalDivider(width: 8, color: Colors.white30),
              ),
              choice(_FavoriteOption.ascending, 5),
              choice(_FavoriteOption.descending, 5),
              IconButton(
                tooltip: MaterialLocalizations.of(context).closeButtonTooltip,
                icon: const Icon(Icons.close, size: 20),
                onPressed: () => _choosing.value = false,
              ),
            ],
          );
        }

        return InkWell(
          key: const ValueKey('favorite-options'),
          onTap: widget.browseOnly ? null : () => _choosing.value = true,
          child: SizedBox(
            height: 48,
            child: Center(
              child: Container(
                constraints: const BoxConstraints(maxWidth: 96),
                padding: const EdgeInsetsDirectional.fromSTEB(10, 5, 5, 5),
                decoration: BoxDecoration(
                  color: active
                      ? const Color(0xFF372239)
                      : const Color(0xFF202020),
                  borderRadius: BorderRadius.circular(16),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Flexible(
                      child: FittedBox(
                        fit: BoxFit.scaleDown,
                        child: Text(
                          labels[view.filter]!,
                          style: const TextStyle(
                            fontSize: 12,
                            color: Colors.white,
                          ),
                        ),
                      ),
                    ),
                    Icon(
                      switch (view.sort) {
                        _FavoriteOption.ascending => Icons.arrow_upward,
                        _FavoriteOption.descending => Icons.arrow_downward,
                        _ => Icons.expand_more,
                      },
                      size: 16,
                      color: active ? const Color(0xFFFF98E8) : Colors.white70,
                    ),
                  ],
                ),
              ),
            ),
          ),
        );
      },
    );
  }

  Widget _visibilityBadge(bool published, {required bool compact}) {
    final label = context.watch<LocalizationService>().t(
      published ? 'feed.public' : 'feed.private',
    );
    final ink = published ? const Color(0xFFA0EDB3) : const Color(0xFFE0B5FF);
    return Tooltip(
      message: label,
      excludeFromSemantics: true,
      child: Semantics(
        label: label,
        excludeSemantics: true,
        child: Container(
          margin: const EdgeInsets.symmetric(horizontal: 4),
          constraints: const BoxConstraints(maxWidth: 84),
          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 3),
          decoration: BoxDecoration(
            color: ink.withValues(alpha: .1),
            borderRadius: BorderRadius.circular(12),
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(
                published ? Icons.public : Icons.lock_outline,
                color: ink,
                size: 13,
              ),
              if (!compact) ...[
                const SizedBox(width: 4),
                Flexible(
                  child: FittedBox(
                    fit: BoxFit.scaleDown,
                    child: Text(
                      label,
                      style: TextStyle(color: ink, fontSize: 11),
                    ),
                  ),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }

  Widget _pager({
    int? selectedPage,
    int? selectedPages,
    ValueChanged<int>? change,
  }) {
    final page = selectedPage ?? _favoritePage;
    final pages = selectedPages ?? _favoritePages;
    final go = change ?? _showPage;
    return Row(
      mainAxisAlignment: MainAxisAlignment.center,
      children: [
        IconButton(
          visualDensity: VisualDensity.standard,
          constraints: const BoxConstraints.tightFor(width: 48, height: 48),
          onPressed: page == 0 ? null : () => go(page - 1),
          tooltip: MaterialLocalizations.of(context).previousPageTooltip,
          icon: const Icon(Icons.chevron_left),
        ),
        Text('${page + 1} / $pages'),
        IconButton(
          visualDensity: VisualDensity.standard,
          constraints: const BoxConstraints.tightFor(width: 48, height: 48),
          onPressed: page + 1 >= pages ? null : () => go(page + 1),
          tooltip: MaterialLocalizations.of(context).nextPageTooltip,
          icon: const Icon(Icons.chevron_right),
        ),
      ],
    );
  }

  void _showPage(int page) {
    if (page < 0 || page >= _favoritePages || page == _favoritePage) return;
    setState(() {
      _favoritePage = page;
      _reloadRows = _shownRows = null;
    });
    _warmPrivateFavorites();
    final owner = _owner;
    if (owner != null && owner == currentOwnerLogin()) {
      OwnerStartSession.forOwner(owner.uid)?.rememberFavoritePage(page);
    }
  }

  void _openTappedRow() {
    final rows = _shownRows;
    if (!mounted || !_onScreen || _owner != currentOwnerLogin()) {
      return;
    }
    final page = web.takeFavoritePage();
    if (page != null) {
      _showPage(page);
      return;
    }
    if (rows == null || rows.isEmpty) return;
    final id = web.takeFavoriteOpen();
    if (id == null || id.isEmpty) return;
    final row = rows.where((a) => a.id == id).firstOrNull;
    if (row != null) _openOnHome(row);
  }

  void _openOnHome(AvatarData avatar) {
    final owner = _owner;
    if (!_onScreen || owner == null || owner != currentOwnerLogin()) return;
    if (_removing.contains(avatar.id)) return;
    final page = _favoritePage;
    unawaited(
      widget.showOnHome?.call(
        avatar.id,
        avatar,
        () =>
            mounted &&
            _onScreen &&
            _owner == owner &&
            _favoritePage == page &&
            !_removing.contains(avatar.id) &&
            _shownRows?.any((row) => row.id == avatar.id) == true,
      ),
    );
  }

  Future<void> _removeFavorite(String avatarId) async {
    final owner = _owner;
    if (owner == null || owner != currentOwnerLogin()) return;
    final profile = _documents.confirmed(owner.uid);
    if (profile == null ||
        !AccountProfileDocuments.favoriteIds(profile).contains(avatarId) ||
        !_removing.add(avatarId)) {
      return;
    }
    setState(() {});

    try {
      await FirebaseFirestore.instance
          .collection('users')
          .doc(owner.uid)
          .update({
            'favoriteAvatarIds': FieldValue.arrayRemove([avatarId]),
          });

      if (mounted && owner == _owner && owner == currentOwnerLogin()) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(const SnackBar(content: Text('Aus Favoriten entfernt')));
      }
    } catch (_) {
      if (mounted && owner == _owner && owner == currentOwnerLogin()) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              context.read<LocalizationService>().t(
                'avatars.details.deleteFailed',
              ),
            ),
            backgroundColor: Colors.red,
          ),
        );
      }
    } finally {
      if (mounted && owner == _owner) {
        setState(() => _removing.remove(avatarId));
      }
    }
  }
}

/// Exists only for an explicit multi-page selection. The unfiltered page and
/// its saved position remain independent from the pages of the result set.
class _FavoriteSelection extends StatefulWidget {
  const _FavoriteSelection({
    required this.owner,
    required this.ids,
    required this.view,
    required this.confirmed,
    required this.directory,
    required this.builder,
  });

  final OwnerLogin owner;
  final List<String> ids;
  final _FavoriteView view;
  final bool confirmed;
  final PublicAvatarPages? directory;
  final Widget Function(List<String>, int, int, ValueChanged<int>) builder;

  @override
  State<_FavoriteSelection> createState() => _FavoriteSelectionState();
}

class _FavoriteSelectionState extends State<_FavoriteSelection> {
  int _page = 0;
  late var _changes = PublicAvatarService.favoriteRevisions;
  PublicAvatarRevision? _revision;
  Future<Map<String, FavoriteLabel>>? _loading;
  List<String> _missing = const [];
  int _request = 0;
  List<String>? _lastMatches;

  @override
  void didUpdateWidget(_FavoriteSelection oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.view != widget.view) _page = 0;
    final changed =
        oldWidget.owner != widget.owner ||
        !listEquals(oldWidget.ids, widget.ids);
    if (changed || oldWidget.view != widget.view) _lastMatches = null;
    if (changed || !widget.confirmed) {
      _request++;
      _loading = null;
    }
  }

  Widget _retry() => Center(
    child: IconButton(
      tooltip: MaterialLocalizations.of(context).refreshIndicatorSemanticLabel,
      icon: const Icon(Icons.refresh),
      onPressed: () => setState(() {
        _request++;
        _loading = null;
        _changes = PublicAvatarService.favoriteRevisions;
      }),
    ),
  );

  Widget _results(Map<String, FavoriteLabel> labels) {
    final view = widget.view;
    final ids = widget.ids
        .where((id) => _matchesFavorite(view.filter, labels[id]?.published))
        .toList();
    if (view.sort != null) {
      final names = {
        for (final id in ids)
          id: _favoriteName(
            widget.owner,
            id,
            labels[id]?.published,
            labels[id]?.name ?? 'Avatar',
          ),
      };
      ids.sort(
        (a, b) => _compareFavorites(view.sort, names[a]!, names[b]!, a, b),
      );
    }
    if (widget.confirmed) _lastMatches = ids;
    return _resultPage(ids);
  }

  Widget _resultPage(List<String> ids) {
    const size = PublicAvatarService.favoritePageSize;
    final pages = (ids.length + size - 1) ~/ size;
    _page = pages == 0 ? 0 : _page.clamp(0, pages - 1);
    return widget.builder(
      ids.skip(_page * size).take(size).toList(),
      _page,
      pages,
      (page) => setState(() => _page = page),
    );
  }

  @override
  Widget build(BuildContext context) {
    if (currentOwnerLogin() != widget.owner) return const SizedBox.shrink();
    // A reconnect can retain the result order, never the private labels.
    if (!widget.confirmed && _lastMatches != null) {
      return _resultPage(_lastMatches!);
    }
    final directory = widget.directory;
    if (directory == null) return _resolve(const []);
    return StreamBuilder<List<AvatarData>?>(
      stream: directory.results,
      initialData: directory.initialData,
      builder: (_, snapshot) => _resolve(snapshot.data ?? const []),
    );
  }

  Widget _resolve(List<AvatarData> rows) {
    final wanted = widget.ids.toSet();
    final known = {
      for (final row in rows)
        if (wanted.contains(row.id) &&
            (row.isPublic == true ||
                (widget.confirmed &&
                    row.userId == widget.owner.uid &&
                    row.isPublic == false)))
          row.id: (published: row.isPublic == true, name: row.displayName),
    };
    final missing = wanted.difference(known.keys.toSet()).toList();
    if (missing.isEmpty || !widget.confirmed) {
      if (_loading != null) {
        _request++;
        _loading = null;
      }
      return _results(known);
    }
    const loading = Center(child: CircularProgressIndicator());
    return StreamBuilder<PublicAvatarRevision>(
      stream: _changes,
      builder: (_, edition) {
        if (edition.hasError) return _retry();
        if (!edition.hasData) return loading;
        final changed = edition.requireData.affects(_revision, missing);
        _revision = edition.requireData;
        if (_loading == null || changed || !listEquals(_missing, missing)) {
          final request = ++_request;
          _missing = missing;
          _loading = PublicAvatarService.favoriteLabels(
            missing,
            owner: widget.owner,
            stillCurrent: () => mounted && _request == request,
          );
        }
        return FutureBuilder<Map<String, FavoriteLabel>>(
          key: ObjectKey(_loading),
          future: _loading,
          builder: (_, snapshot) {
            if (snapshot.hasError) return _retry();
            if (!snapshot.hasData) return loading;
            return _results({...known, ...snapshot.requireData});
          },
        );
      },
    );
  }
}

class _FavoriteCreditBalances extends StatefulWidget {
  const _FavoriteCreditBalances({
    super.key,
    required this.uid,
    required this.ids,
    required this.builder,
  });
  final String uid;
  final List<String> ids;
  final Widget Function(Map<String, int>) builder;
  @override
  State<_FavoriteCreditBalances> createState() =>
      _FavoriteCreditBalancesState();
}

class _FavoriteCreditBalancesState extends State<_FavoriteCreditBalances> {
  Stream<QuerySnapshot<Map<String, dynamic>>>? stream;
  void bind() {
    stream = widget.ids.isEmpty
        ? null
        : FirebaseFirestore.instance
              .collection('ghostWallets')
              .doc(widget.uid)
              .collection('avatars')
              .where(FieldPath.documentId, whereIn: widget.ids)
              .snapshots();
  }

  @override
  void initState() {
    super.initState();
    bind();
  }

  @override
  void didUpdateWidget(covariant _FavoriteCreditBalances old) {
    super.didUpdateWidget(old);
    if (!listEquals(old.ids, widget.ids) || old.uid != widget.uid) bind();
  }

  @override
  Widget build(BuildContext context) =>
      StreamBuilder<QuerySnapshot<Map<String, dynamic>>>(
        stream: stream,
        builder: (ctx, s) => widget.builder({
          for (final d in s.data?.docs ?? [])
            if (widget.ids.contains(d.id))
              d.id: (d.data()['balance'] as int?) ?? 0,
        }),
      );
}

class _OtherGhostBalances extends StatefulWidget {
  const _OtherGhostBalances({
    super.key,
    required this.uid,
    required this.favorites,
    required this.rows,
    required this.hasFavorites,
    this.after,
  });
  final String uid;
  final String? after;
  final Set<String> favorites;
  final bool hasFavorites;
  final Widget Function(List<String>, Map<String, int>) rows;
  @override
  State<_OtherGhostBalances> createState() => _OtherGhostBalancesState();
}

class _OtherGhostBalancesState extends State<_OtherGhostBalances> {
  bool expanded = false;
  late final page = load();
  Stream<QuerySnapshot<Map<String, dynamic>>> load() {
    var q = FirebaseFirestore.instance
        .collection('ghostWallets')
        .doc(widget.uid)
        .collection('avatars')
        .orderBy(FieldPath.documentId);
    if (widget.after != null) q = q.startAfter([widget.after]);
    return q.limit(11).snapshots();
  }

  @override
  Widget build(BuildContext context) =>
      StreamBuilder<QuerySnapshot<Map<String, dynamic>>>(
        stream: page,
        builder: (ctx, s) {
          if (s.hasError) {
            return Text(
              context.watch<LocalizationService>().t(
                'campaignAdmin.previewUnavailable',
              ),
            );
          }
          if (!s.hasData) return const LinearProgressIndicator();
          final docs = s.data!.docs;
          final balances = {
            for (final d in docs.take(10))
              if (!widget.favorites.contains(d.id) &&
                  (d.data()['balance'] ?? 0) > 0)
                d.id: d.data()['balance'] as int,
          };
          if (docs.isEmpty && !widget.hasFavorites && widget.after == null) {
            return Center(
              child: Text(
                context.watch<LocalizationService>().t('ghost.emptyBalance'),
              ),
            );
          }
          return Column(
            children: [
              widget.rows(balances.keys.toList(), balances),
              if (docs.length > 10)
                if (expanded)
                  _OtherGhostBalances(
                    key: ValueKey(docs[9].id),
                    uid: widget.uid,
                    favorites: widget.favorites,
                    rows: widget.rows,
                    hasFavorites: widget.hasFavorites,
                    after: docs[9].id,
                  )
                else
                  IconButton(
                    onPressed: () => setState(() => expanded = true),
                    icon: const Icon(Icons.expand_more),
                    tooltip: MaterialLocalizations.of(ctx).moreButtonTooltip,
                  ),
            ],
          );
        },
      );
}

class _PrivateFavoriteCard extends StatefulWidget {
  const _PrivateFavoriteCard({
    super.key,
    required this.owner,
    required this.id,
    required this.builder,
  });
  final OwnerLogin owner;
  final String id;
  final Widget Function(String?) builder;
  @override
  State<_PrivateFavoriteCard> createState() => _PrivateFavoriteCardState();
}

class _PrivateFavoriteCardState extends State<_PrivateFavoriteCard> {
  late final status = PrivateFavoriteAccess.watch(
    widget.owner,
    widget.id,
    neighbor: PrivateHomeNeighbor()..select(const [], visible: widget.id),
  );
  @override
  Widget build(BuildContext context) => StreamBuilder<String?>(
    stream: status,
    builder: (_, snapshot) => widget.builder(snapshot.data),
  );
}

/// Reuses the active directory's published rows and resolves favorites outside
/// its loaded pages through the same revision-aware public profile lookup.
class FavoriteAvatarProfiles extends StatefulWidget {
  const FavoriteAvatarProfiles({
    super.key,
    required this.ids,
    required this.directory,
    this.returningAvatar,
    this.owner,
    required this.builder,
    this.lookup,
    this.publishedRowsOnly = false,
    this.retainOwnerPage = false,
  });
  final List<String> ids;
  final PublicAvatarPages? directory;
  final FavoriteAvatarReturn? returningAvatar;
  final OwnerLogin? owner;
  final PublicAvatarPages Function(Iterable<String>)? lookup;
  final bool publishedRowsOnly;
  final bool retainOwnerPage;
  final Widget Function(
    BuildContext,
    AsyncSnapshot<List<AvatarData>?>,
    VoidCallback?,
  )
  builder;

  @override
  State<FavoriteAvatarProfiles> createState() => _FavoriteAvatarProfilesState();
}

class _FavoriteAvatarProfilesState extends State<FavoriteAvatarProfiles> {
  List<String> _missing = const [];
  PublicAvatarPages? _lookup;
  PublicAvatarPages? _reloadLookup;
  late var _revisions = PublicAvatarService.favoriteRevisions;
  PublicAvatarRevision? _seen;
  ({bool exists, String? revision})? _edition;
  OwnerLogin? _lookupOwner;
  OwnerLogin? _privateOwner;
  List<String> _ownerIds = const [];
  Stream<List<AvatarData>?>? _ownedRows;

  Iterable<AvatarData> get publicReloadRows sync* {
    final detail = widget.returningAvatar;
    final detailId = detail?.owner == widget.owner ? detail?.id : null;
    for (final row in widget.directory?.initialData ?? const <AvatarData>[]) {
      if (row.id != detailId) yield row;
    }
    for (final row in _reloadLookup?.initialData ?? const <AvatarData>[]) {
      if (row.id != detailId && _missing.contains(row.id)) yield row;
    }
    if (detail != null && detail.owner == widget.owner) {
      yield* detail.pages?.initialData?.where((row) => row.id == detail.id) ??
          const <AvatarData>[];
    }
  }

  @override
  Widget build(BuildContext context) {
    final ids = PublicAvatarService.orderedFavoriteIds(widget.ids);
    var awaitingDirectory = false;
    var awaitingOwners = false;
    Widget fromRows(
      List<AvatarData>? rows, {
      String? detailId,
      bool awaitingDetail = false,
    }) {
      _reloadLookup = null;
      final byId = {
        for (final row in rows ?? const <AvatarData>[])
          if (ids.contains(row.id) &&
              (!widget.publishedRowsOnly ||
                  row.isPublic == true ||
                  identical(row, widget.returningAvatar?.visibleOwnerRow)))
            row.id: row,
      };
      final missing = ids
          .where((id) => id != detailId && !byId.containsKey(id))
          .toList();
      Widget resolved(List<AvatarData> extra, {bool pending = false}) {
        final all = {...byId, for (final row in extra) row.id: row};
        if (all.isEmpty && (awaitingDetail || pending)) {
          return widget.builder(context, const AsyncSnapshot.waiting(), null);
        }
        return widget.builder(
          context,
          AsyncSnapshot.withData(
            pending || awaitingDetail
                ? ConnectionState.waiting
                : ConnectionState.active,
            [for (final id in ids) ?all[id]],
          ),
          null,
        );
      }

      final waiting = awaitingDirectory || awaitingOwners;
      if (missing.isEmpty) return resolved(const [], pending: waiting);
      Widget lookupRows(
        ({bool exists, String? revision})? edition, {
        PublicAvatarRevision? change,
        PublicAvatarRevision? prior,
      }) {
        if (!listEquals(missing, _missing) ||
            _edition != edition ||
            _lookupOwner != widget.owner ||
            _lookup == null) {
          final oldRevision = _edition?.revision;
          final unchanged =
              change != null &&
                  oldRevision != null &&
                  _lookupOwner?.login != null &&
                  _lookupOwner == widget.owner &&
                  _lookupOwner == currentOwnerLogin()
              ? change.unchangedFavorites(
                  prior,
                  _lookup?.initialData ?? const [],
                  missing,
                )
              : const <String, AvatarData>{};
          _missing = missing;
          _edition = edition;
          _lookupOwner = widget.owner;
          _lookup =
              widget.lookup?.call(missing) ??
              PublicAvatarService.favorites(
                missing,
                directory: edition,
                unchanged: unchanged,
                priorRevision: oldRevision,
                stillCurrent: () =>
                    mounted &&
                    _edition == edition &&
                    identical(_missing, missing),
              );
        }
        final lookup = _lookup!;
        _reloadLookup = lookup;
        // While membership is being confirmed, read only local public rows
        // matched to the current edition. Subscribing starts missing lookups.
        if (widget.publishedRowsOnly || waiting) {
          final published = lookup.initialData?.where(
            (row) => row.isPublic == true,
          );
          return resolved(published?.toList() ?? const [], pending: true);
        }
        return StreamBuilder<List<AvatarData>?>(
          key: ObjectKey(lookup),
          stream: lookup.results,
          initialData: lookup.initialData,
          builder: (_, snapshot) {
            if (snapshot.hasData) {
              return resolved(snapshot.data!, pending: !lookup.hasLoadedPage);
            }
            if (!snapshot.hasError && byId.isNotEmpty) {
              return resolved(const [], pending: true);
            }
            return widget.builder(context, snapshot, lookup.retry);
          },
        );
      }

      if (widget.lookup != null) return lookupRows(null);
      // Changing pages keeps this revision listener. Known rows can be drawn
      // synchronously, while only genuinely missing records need a lookup.
      return StreamBuilder<PublicAvatarRevision>(
        stream: _revisions,
        builder: (_, snapshot) {
          if (snapshot.hasError) {
            return widget.builder(
              context,
              AsyncSnapshot.withError(ConnectionState.active, snapshot.error!),
              () => setState(() {
                _edition = null;
                _lookup = null;
                _revisions = PublicAvatarService.favoriteRevisions;
              }),
            );
          }
          if (!snapshot.hasData) {
            return byId.isEmpty
                ? widget.builder(context, const AsyncSnapshot.waiting(), null)
                : resolved(const [], pending: true);
          }
          final change = snapshot.requireData;
          final prior = _seen;
          final changed = change.affects(prior, missing);
          _seen = change;
          // A different page needs the actual current edition, even if its
          // last update did not affect the previously visible favorites.
          return lookupRows(
            changed ||
                    _lookup == null ||
                    _lookupOwner != widget.owner ||
                    !listEquals(_missing, missing)
                ? change.edition
                : _edition,
            change: change,
            prior: prior,
          );
        },
      );
    }

    Widget includeDetail(
      List<AvatarData>? rows, {
      bool ownerPageReady = false,
    }) {
      final detail = widget.returningAvatar;
      if (detail == null ||
          detail.owner != widget.owner ||
          !ids.contains(detail.id)) {
        return fromRows(rows);
      }
      if (detail._readOwnerRow != null) {
        if (ownerPageReady) {
          WidgetsBinding.instance.addPostFrameCallback(
            (_) => detail._releaseDetail(),
          );
          return fromRows(rows);
        }
        return StreamBuilder<AvatarData?>(
          key: ObjectKey(detail),
          stream: detail._ownerUpdates.stream,
          initialData: detail.visibleOwnerRow,
          builder: (_, snapshot) => fromRows([
            ...?rows,
            if (snapshot.data case final row?
                when identical(row, detail.visibleOwnerRow))
              row,
          ]),
        );
      }
      final pages = detail.pages!;
      return StreamBuilder<List<AvatarData>?>(
        key: ObjectKey(pages),
        stream: pages.results,
        initialData: pages.initialData,
        builder: (_, snapshot) {
          if (snapshot.hasError) {
            return widget.builder(context, snapshot, pages.retry);
          }
          return fromRows(
            [
              for (final row in rows ?? const <AvatarData>[])
                if (!snapshot.hasData ||
                    row.id != detail.id ||
                    row.isPublic != true)
                  row,
              ...?snapshot.data,
            ],
            detailId: snapshot.hasData && snapshot.data!.isEmpty
                ? null
                : detail.id,
            awaitingDetail: !snapshot.hasData,
          );
        },
      );
    }

    final owner = widget.owner;
    final privateOwner =
        owner != null &&
            ids.isNotEmpty &&
            widget.lookup == null &&
            !widget.publishedRowsOnly &&
            owner == currentOwnerLogin()
        ? owner
        : null;
    Widget includeOwned(List<AvatarData>? published) {
      final publicIds = {
        for (final row in published ?? const <AvatarData>[])
          if (row.isPublic == true) row.id,
      };
      // The visible page keeps the same bounded owner query as public profiles
      // resolve, including when a detail temporarily covers its list.
      final candidates = privateOwner == null || ids.every(publicIds.contains)
          ? const <String>[]
          : widget.retainOwnerPage
          ? ids
          : ids.where((id) => !publicIds.contains(id)).toList();
      if (privateOwner != _privateOwner || !listEquals(candidates, _ownerIds)) {
        _privateOwner = privateOwner;
        _ownerIds = candidates;
        _ownedRows = privateOwner == null || candidates.isEmpty
            ? null
            : AvatarService().watchOwnedFavoriteRows(
                privateOwner,
                candidates,
                retainOnReload: widget.retainOwnerPage,
              );
      }
      if (_ownedRows == null) {
        awaitingOwners = false;
        return includeDetail(published);
      }
      return StreamBuilder<List<AvatarData>?>(
        key: ObjectKey(_ownedRows),
        stream: _ownedRows,
        builder: (_, snapshot) {
          awaitingOwners = snapshot.connectionState == ConnectionState.waiting;
          return includeDetail([
            ...?published,
            for (final row in snapshot.data ?? const <AvatarData>[])
              if (row.userId == privateOwner?.uid &&
                  row.isPublic != true &&
                  row.ownerFeedSource?.deleting == false &&
                  ids.contains(row.id))
                row,
          ], ownerPageReady: snapshot.hasData || snapshot.hasError);
        },
      );
    }

    final directory = widget.directory;
    if (directory == null) return includeOwned(null);
    return StreamBuilder<List<AvatarData>?>(
      key: ObjectKey(directory),
      stream: directory.results,
      initialData: directory.initialData,
      builder: (_, snapshot) {
        awaitingDirectory =
            !snapshot.hasData &&
            !snapshot.hasError &&
            snapshot.connectionState != ConnectionState.done;
        return includeOwned(snapshot.data);
      },
    );
  }
}
