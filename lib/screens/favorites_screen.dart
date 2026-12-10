import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart' show kIsWeb, listEquals;
import 'package:flutter/material.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import '../models/avatar_data.dart';
import '../services/account_profile_documents.dart';
import '../services/avatar_service.dart';
import '../services/owner_start_session.dart';
import '../services/public_avatar_service.dart';
import '../services/private_favorite_access.dart';
import '../services/ghost_credit_service.dart';
import 'package:provider/provider.dart';
import '../services/localization_service.dart';
import '../widgets/avatar_bookmark.dart';
import '../widgets/app_drawer.dart';
import 'deferred_avatar_chat.dart';
import '../web/web_helpers.dart' as web;

/// Keeps the verified public detail subscribed between popping its route and
/// the first frame of the favorites list. Membership still comes from users/{uid}.
class FavoriteAvatarReturn {
  FavoriteAvatarReturn(this.owner, this.id, this.pages) {
    _hold = pages.results.listen(null, onError: (Object _) {});
  }
  final OwnerLogin owner;
  final String id;
  final PublicAvatarPages pages;
  StreamSubscription<List<AvatarData>?>? _hold;

  void release() {
    _hold?.cancel();
    _hold = null;
  }

  void releaseAfterBuild() {
    if (_hold != null) {
      WidgetsBinding.instance.addPostFrameCallback((_) => release());
    }
  }
}

/// Favoriten Screen - Gespeicherte Lieblings-Avatare
class FavoritesScreen extends StatefulWidget {
  const FavoritesScreen({
    super.key,
    this.directory,
    this.returningAvatar,
    this.onHeaderReady,
    this.browseOnly = false,
    this.onOpenAvatar,
  });
  final PublicAvatarPages? Function()? directory;
  final FavoriteAvatarReturn? Function()? returningAvatar;
  final ValueChanged<VoidCallback>? onHeaderReady;
  final bool browseOnly;
  final VoidCallback? onOpenAvatar;

  @override
  State<FavoritesScreen> createState() => _FavoritesScreenState();
}

class _FavoritesScreenState extends State<FavoritesScreen> {
  StreamSubscription<User?>? _accounts;
  OwnerLogin? _owner;
  bool _authReady = false;
  static const _pageSize = PublicAvatarService.favoritePageSize;
  int _favoritePage = 0, _favoritePages = 0;
  List<String>? _memberFavorites;
  Stream<DocumentSnapshot<Map<String, dynamic>>>? _userChanges;
  final _removing = <String>{};
  bool _credits = false, _openedCredits = false;
  Future<String>? _walletReady;
  List<AvatarData>? _reloadRows, _shownRows;
  String? _warmId, _openingId;
  bool _onScreen = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _onScreen =
        ModalRoute.isCurrentOf(context) != false &&
        TickerMode.valuesOf(context).enabled;
    _warmVisibleFavorite();
  }

  void _warmVisibleFavorite() {
    final first = _onScreen && !_credits ? _shownRows?.firstOrNull : null;
    final id = first?.isPublic == true ? first!.id : null;
    if (_openingId != null || id == _warmId) return;
    _warmId = id;
    web.warmFavorite(id ?? '');
  }

  void _unbindReload() {
    final owner = _owner;
    if (owner?.login case final int login) {
      web.bindFavoriteReload(owner!.project, owner.uid, login, null);
    }
    if (_warmId != null) web.warmFavorite('');
    _warmId = _openingId = null;
    _shownRows = _reloadRows = null;
    _memberFavorites = null;
  }

  String _visiblePage() {
    final rows = _shownRows;
    if (!mounted ||
        !_onScreen ||
        _credits ||
        _owner != currentOwnerLogin() ||
        rows == null ||
        _removing.isNotEmpty) {
      return '';
    }
    return jsonEncode({
      'page': _favoritePage,
      'pages': _favoritePages,
      'previousLabel': MaterialLocalizations.of(context).previousPageTooltip,
      'nextLabel': MaterialLocalizations.of(context).nextPageTooltip,
      'rows': [
        for (final row in rows)
          {
            'id': row.id,
            'isPublic': row.isPublic == true,
            if (row.isPublic != true && row.userId == _owner?.uid)
              'owned': true,
            'firstName': row.isPublic == true ? row.displayName : row.id,
            if (row.isPublic == true) 'avatarImageUrl': row.avatarImageUrl,
            'hasFeedVideo': row.hasFeedVideo,
          },
      ],
    });
  }

  Widget _cards(
    List<AvatarData> rows,
    Map<String, int> balances, {
    bool confirmed = true,
    List<String>? pendingOrder,
  }) {
    final byId = {for (final row in rows) row.id: row};
    final slots = pendingOrder ?? rows.map((row) => row.id).toList();
    final owner = _owner;
    final unresolved = slots.where((id) {
      final row = byId[id];
      return row == null || (row.isPublic != true && row.userId.isEmpty);
    }).toSet();
    if (unresolved.isNotEmpty && owner != null && owner.login != null) {
      for (final row in web.ownedFavoriteRows(
        owner.project,
        owner.uid,
        owner.login!,
      )) {
        if (row['userId'] == owner.uid && unresolved.contains(row['id'])) {
          final avatar = AvatarData.fromMap(row);
          byId[avatar.id] = avatar;
        }
      }
    }
    // Membership owns the list and its links. Until the authorized profile
    // arrives, its saved identifier is enough to render and open the row.
    final visible = _shownRows = [
      for (final id in slots)
        byId[id] ?? AvatarData.fromMap({'id': id, 'firstName': id}),
    ];
    _warmVisibleFavorite();
    if (_onScreen && kIsWeb) {
      WidgetsBinding.instance.addPostFrameCallback((_) => _openTappedRow());
    }
    return ListView.builder(
      key: ValueKey(_favoritePage),
      padding: const EdgeInsets.all(16),
      itemCount: slots.length,
      itemBuilder: (_, i) {
        final row = visible[i];
        return KeyedSubtree(
          key: ValueKey(row.id),
          child: _buildFavoriteCard(
            row,
            balance: balances[row.id] ?? 0,
            confirmed: confirmed,
            resolving: !byId.containsKey(row.id),
          ),
        );
      },
    );
  }

  @override
  void initState() {
    super.initState();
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
      _owner = owner;
      _userChanges = owner == null
          ? null
          : AccountProfileDocuments.instance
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
        web.bindFavoriteReload(
          owner.project,
          owner.uid,
          login,
          _visiblePage,
          _openTappedRow,
        );
      }
      _credits = false;
      _openedCredits = false;
      _walletReady = owner == null || user!.isAnonymous
          ? null
          : GhostCreditService.prepare(owner.uid);
      _walletReady?.ignore();
    });
  }

  @override
  void dispose() {
    _unbindReload();
    _accounts?.cancel();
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
      appBar: AppBar(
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
        title: Text(
          _credits
              ? context.watch<LocalizationService>().t('circles.credits')
              : context.watch<LocalizationService>().t('navigation.favorites'),
        ),
        actions: [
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
                  : context.watch<LocalizationService>().t('circles.credits'),
              onPressed: widget.browseOnly
                  ? null
                  : () => setState(() {
                      _credits = !_credits;
                      _openedCredits = true;
                    }),
            ),
        ],
      ),
      body: StreamBuilder<DocumentSnapshot<Map<String, dynamic>>>(
        key: ValueKey(_owner),
        stream: _userChanges,
        initialData: AccountProfileDocuments.instance.confirmed(userId),
        builder: (context, snapshot) {
          if (snapshot.hasError) {
            _reloadRows = _shownRows = null;
            _warmVisibleFavorite();
            return Center(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    'Fehler: ${snapshot.error}',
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

          final data = snapshot.data?.data();
          final membershipConfirmed = snapshot.hasData;
          final returning = widget.returningAvatar?.call();
          returning?.releaseAfterBuild();
          final allFavoriteIds = membershipConfirmed
              ? (data?['favoriteAvatarIds'] as List<dynamic>?)
                        ?.whereType<String>()
                        .toList() ??
                    <String>[]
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
          final favoriteIds = allFavoriteIds
              .skip(page * _pageSize)
              .take(_pageSize)
              .toList();
          _reloadRows?.removeWhere((row) => !favoriteIds.contains(row.id));
          _shownRows = _shownRows
              ?.where((row) => favoriteIds.contains(row.id))
              .toList();

          Widget favorites(Map<String, int> balances) {
            if (favoriteIds.isEmpty) {
              _reloadRows = null;
              _shownRows = const [];
              _warmVisibleFavorite();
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
                      'Noch keine Favoriten',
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
              ids: favoriteIds,
              directory: widget.directory?.call(),
              returningAvatar: returning,
              owner: _owner,
              publishedRowsOnly: !membershipConfirmed,
              builder: (context, avatarSnapshot, retry) {
                if (avatarSnapshot.hasError) {
                  _shownRows = _reloadRows = null;
                  _warmVisibleFavorite();
                  return Center(
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text('Fehler: ${avatarSnapshot.error}'),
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
                    pendingOrder: PublicAvatarService.orderedFavoriteIds(
                      favoriteIds,
                    ),
                  );
                }

                _reloadRows = null;
                return _cards(
                  avatarSnapshot.data!,
                  balances,
                  confirmed: membershipConfirmed,
                  pendingOrder:
                      avatarSnapshot.connectionState == ConnectionState.waiting
                      ? PublicAvatarService.orderedFavoriteIds(favoriteIds)
                      : null,
                );
              },
            );
          }

          return _FavoriteCreditBalances(
            key: ValueKey(_owner),
            uid: userId,
            ids: membershipConfirmed ? favoriteIds : const [],
            builder: (balances) => IndexedStack(
              index: _credits ? 1 : 0,
              children: [
                Column(
                  children: [
                    Expanded(child: favorites(balances)),
                    if (_favoritePages > 0) _pager(),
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
                                () => _walletReady = GhostCreditService.prepare(
                                  userId,
                                ),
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
    final photo = avatar.avatarImageUrl;
    if (photo == null || photo.isEmpty) return const Icon(Icons.person_outline);
    final owner = _owner;
    if (!overview &&
        owner != null &&
        avatar.isPublic != true &&
        avatar.userId == owner.uid) {
      final portrait = OwnerStartSession.forOwner(
        owner.uid,
      )?.listPortrait(avatar.id);
      if (portrait != null &&
          portrait.key == OwnerAvatarRow.live(avatar).photoKey(owner)) {
        return Image.memory(
          portrait.bytes,
          fit: BoxFit.cover,
          gaplessPlayback: true,
        );
      }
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
    Widget card(String? access) => Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Material(
        color: access == 'password'
            ? const Color(0xFF382327)
            : const Color(0xFF1A1A1A),
        borderRadius: BorderRadius.circular(12),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: () => _startConversation(avatar),
          child: Padding(
            padding: const EdgeInsetsDirectional.fromSTEB(10, 4, 4, 4),
            child: Row(
              children: [
                ClipRRect(
                  borderRadius: BorderRadius.circular(6),
                  child: SizedBox.square(
                    dimension: 36,
                    child: _cardPortrait(avatar, overview: overview),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: access == 'password'
                      ? Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            web.favoriteName(context, 'Avatar'),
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
                      : web.favoriteName(context, avatar.displayName),
                ),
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
    final owner = _owner;
    if (resolving ||
        owner == null ||
        avatar.isPublic == true ||
        avatar.userId == owner.uid ||
        overview)
      return card(null);
    return _PrivateFavoriteCard(
      key: ValueKey((owner, avatar.id)),
      owner: owner,
      id: avatar.id,
      builder: card,
    );
  }

  Widget _pager() {
    final page = _favoritePage;
    return Row(
      mainAxisAlignment: MainAxisAlignment.center,
      children: [
        IconButton(
          onPressed: page == 0 ? null : () => _showPage(page - 1),
          tooltip: MaterialLocalizations.of(context).previousPageTooltip,
          icon: const Icon(Icons.chevron_left),
        ),
        Text('${page + 1} / $_favoritePages'),
        IconButton(
          onPressed: page + 1 >= _favoritePages
              ? null
              : () => _showPage(page + 1),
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
    final owner = _owner;
    if (owner != null && owner == currentOwnerLogin()) {
      OwnerStartSession.forOwner(owner.uid)?.rememberFavoritePage(page);
    }
  }

  void _openTappedRow() {
    final rows = _shownRows;
    if (!mounted ||
        !_onScreen ||
        _openingId != null ||
        _owner != currentOwnerLogin()) {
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
    if (row != null) unawaited(_startConversation(row));
  }

  Future<void> _startConversation(AvatarData avatar) async {
    final owner = _owner;
    if (owner == null || owner != currentOwnerLogin() || _openingId != null) {
      return;
    }
    _openingId = avatar.id;
    final FavoriteFeedOpening opening = (
      owner: owner,
      id: avatar.id,
      visibleRow: (id) => mounted && owner == currentOwnerLogin()
          ? _shownRows?.where((row) => row.id == id).firstOrNull
          : null,
    );
    try {
      if (avatar.isPublic == true && _warmId != avatar.id) {
        _warmId = avatar.id;
        web.warmFavorite(avatar.id);
      }
      // The list header can no longer dismiss its startup view after this push.
      if (web.hasSectionStart) web.finishSectionStart();
      widget.onOpenAvatar?.call();
      final privateOwner =
          avatar.isPublic != true &&
          (avatar.userId == owner.uid ||
              OwnerStartSession.forOwner(
                    owner.uid,
                  )?.listPublication(avatar.id) ==
                  false);
      await Navigator.of(context).pushNamed(
        favoriteFeedPath(avatar.id, owned: privateOwner),
        arguments: opening,
      );
    } finally {
      if (mounted && owner == _owner) {
        _openingId = _warmId = null;
        _warmVisibleFavorite();
      }
    }
  }

  Future<void> _removeFavorite(String avatarId) async {
    final owner = _owner;
    if (owner == null ||
        owner != currentOwnerLogin() ||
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
    } catch (e) {
      debugPrint('Fehler beim Entfernen: $e');
      if (mounted && owner == _owner && owner == currentOwnerLogin()) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Fehler: $e'), backgroundColor: Colors.red),
        );
      }
    } finally {
      if (mounted && owner == _owner) {
        setState(() => _removing.remove(avatarId));
      }
    }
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
  late final status = PrivateFavoriteAccess.watch(widget.owner, widget.id);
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
  });
  final List<String> ids;
  final PublicAvatarPages? directory;
  final FavoriteAvatarReturn? returningAvatar;
  final OwnerLogin? owner;
  final PublicAvatarPages Function(Iterable<String>)? lookup;
  final bool publishedRowsOnly;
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
  late var _revisions = PublicAvatarService.favoriteRevisions;
  ({bool exists, String? revision})? _edition;
  OwnerLogin? _privateOwner;
  Stream<List<AvatarData>?>? _ownedRows;

  @override
  Widget build(BuildContext context) {
    final ids = PublicAvatarService.orderedFavoriteIds(widget.ids);
    Widget fromRows(
      List<AvatarData>? rows, {
      String? detailId,
      bool awaitingDetail = false,
    }) {
      final byId = {
        for (final row in rows ?? const <AvatarData>[])
          if (ids.contains(row.id) &&
              (!widget.publishedRowsOnly || row.isPublic == true))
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

      if (missing.isEmpty) return resolved(const []);
      Widget lookupRows(({bool exists, String? revision})? edition) {
        if (!listEquals(missing, _missing) ||
            _edition != edition ||
            _lookup == null) {
          _missing = missing;
          _edition = edition;
          _lookup =
              widget.lookup?.call(missing) ??
              PublicAvatarService.favorites(
                missing,
                directory: edition,
                stillCurrent: () => mounted && _edition == edition,
              );
        }
        final lookup = _lookup!;
        // While membership is being confirmed, read only local public rows
        // matched to the current edition. Subscribing starts missing lookups.
        if (widget.publishedRowsOnly) {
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
      return StreamBuilder<({bool exists, String? revision})>(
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
          return lookupRows(snapshot.data);
        },
      );
    }

    Widget includeDetail(List<AvatarData>? rows) {
      final detail = widget.returningAvatar;
      if (detail == null ||
          detail.owner != widget.owner ||
          !ids.contains(detail.id)) {
        return fromRows(rows);
      }
      return StreamBuilder<List<AvatarData>?>(
        key: ObjectKey(detail.pages),
        stream: detail.pages.results,
        initialData: detail.pages.initialData,
        builder: (_, snapshot) {
          if (snapshot.hasError) {
            return widget.builder(context, snapshot, detail.pages.retry);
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
    final session =
        widget.lookup == null && owner != null && !widget.publishedRowsOnly
        ? OwnerStartSession.forOwner(owner.uid)
        : null;
    final privateOwner =
        session?.owner == owner &&
            session != null &&
            ids.any((id) => session.listPublication(id) == false)
        ? owner
        : null;
    if (privateOwner != _privateOwner) {
      _privateOwner = privateOwner;
      _ownedRows = privateOwner == null
          ? null
          : AvatarService().getUserAvatarsStream();
    }
    Widget includeOwned(List<AvatarData>? published) {
      if (_ownedRows == null) return includeDetail(published);
      return StreamBuilder<List<AvatarData>?>(
        key: ObjectKey(_ownedRows),
        stream: _ownedRows,
        builder: (_, snapshot) => includeDetail([
          ...?published,
          for (final row in snapshot.data ?? const <AvatarData>[])
            if (row.userId == privateOwner?.uid &&
                row.isPublic != true &&
                row.ownerFeedSource?.deleting == false &&
                ids.contains(row.id))
              row,
        ]),
      );
    }

    final directory = widget.directory;
    if (directory == null) return includeOwned(null);
    return StreamBuilder<List<AvatarData>?>(
      key: ObjectKey(directory),
      stream: directory.results,
      initialData: directory.initialData,
      builder: (_, snapshot) => includeOwned(snapshot.data),
    );
  }
}
