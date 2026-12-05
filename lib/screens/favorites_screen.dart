import 'dart:async';

import 'package:flutter/foundation.dart' show listEquals;
import 'package:flutter/material.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import '../models/avatar_data.dart';
import '../services/account_profile_documents.dart';
import '../services/owner_start_session.dart';
import '../services/public_avatar_service.dart';
import '../services/ghost_credit_service.dart';
import 'package:provider/provider.dart';
import '../services/localization_service.dart';
import '../widgets/avatar_bookmark.dart';
import '../widgets/app_drawer.dart';
import 'deferred_avatar_chat.dart';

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
  });
  final PublicAvatarPages? Function()? directory;
  final FavoriteAvatarReturn? Function()? returningAvatar;
  final ValueChanged<VoidCallback>? onHeaderReady;

  @override
  State<FavoritesScreen> createState() => _FavoritesScreenState();
}

class _FavoritesScreenState extends State<FavoritesScreen> {
  StreamSubscription<User?>? _accounts;
  OwnerLogin? _owner;
  bool _authReady = false;
  Stream<DocumentSnapshot<Map<String, dynamic>>>? _userChanges;
  final _removing = <String>{};
  bool _credits = false, _openedCredits = false;
  Future<String>? _walletReady;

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
      drawer: const AppDrawer(),
      appBar: AppBar(
        backgroundColor: Colors.black,
        elevation: 0,
        leading: Builder(
          builder: (context) {
            final openMenu = Scaffold.of(context).openDrawer;
            widget.onHeaderReady?.call(openMenu);
            return IconButton(
              icon: const Icon(Icons.menu, color: Colors.white),
              onPressed: openMenu,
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
              onPressed: () => setState(() {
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

          if (!snapshot.hasData) {
            return const Center(child: CircularProgressIndicator());
          }

          final data = snapshot.data?.data();
          final returning = widget.returningAvatar?.call();
          returning?.releaseAfterBuild();
          final favoriteIds =
              (data?['favoriteAvatarIds'] as List<dynamic>?)
                  ?.take(10)
                  .whereType<String>()
                  .toList() ??
              <String>[];

          Widget favorites(Map<String, int> balances) {
            if (favoriteIds.isEmpty) {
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
              builder: (context, avatarSnapshot, retry) {
                if (avatarSnapshot.hasError) {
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
                  return const Center(child: CircularProgressIndicator());
                }

                final avatars = avatarSnapshot.data!;

                return ListView.builder(
                  padding: const EdgeInsets.all(16),
                  itemCount: avatars.length,
                  itemBuilder: (context, index) {
                    return _buildFavoriteCard(
                      avatars[index],
                      balance: balances[avatars[index].id] ?? 0,
                    );
                  },
                );
              },
            );
          }

          return _FavoriteCreditBalances(
            key: ValueKey(_owner),
            uid: userId,
            ids: favoriteIds,
            builder: (balances) => IndexedStack(
              index: _credits ? 1 : 0,
              children: [
                favorites(balances),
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

  Widget _buildFavoriteCard(
    AvatarData avatar, {
    required int balance,
    bool overview = false,
  }) {
    final photo = avatar.avatarImageUrl;
    final removing = _removing.contains(avatar.id);
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Material(
        color: const Color(0xFF1A1A1A),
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
                    child: photo == null || photo.isEmpty
                        ? const Icon(Icons.person_outline)
                        : Image.network(
                            photo,
                            fit: BoxFit.cover,
                            errorBuilder: (_, _, _) =>
                                const Icon(Icons.person_outline),
                          ),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Text(
                    avatar.displayName,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontWeight: FontWeight.w600),
                  ),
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
                      onPressed: removing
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

  Future<void> _startConversation(AvatarData avatar) async {
    await Navigator.of(context).pushNamed(publicFeedPath(avatar.id));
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
    this.lookup = PublicAvatarService.favorites,
  });
  final List<String> ids;
  final PublicAvatarPages? directory;
  final FavoriteAvatarReturn? returningAvatar;
  final OwnerLogin? owner;
  final PublicAvatarPages Function(Iterable<String>) lookup;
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
          if (ids.contains(row.id)) row.id: row,
      };
      final missing = ids
          .where((id) => id != detailId && !byId.containsKey(id))
          .toList();
      if (!listEquals(missing, _missing)) {
        _missing = missing;
        _lookup = missing.isEmpty ? null : widget.lookup(missing);
      }
      Widget resolved(List<AvatarData> extra) {
        final all = {...byId, for (final row in extra) row.id: row};
        if (all.isEmpty && awaitingDetail) {
          return widget.builder(context, const AsyncSnapshot.waiting(), null);
        }
        return widget.builder(
          context,
          AsyncSnapshot.withData(ConnectionState.active, [
            for (final id in ids) ?all[id],
          ]),
          null,
        );
      }

      final lookup = _lookup;
      if (lookup == null) return resolved(const []);
      return StreamBuilder<List<AvatarData>?>(
        key: ObjectKey(lookup),
        stream: lookup.results,
        initialData: lookup.initialData,
        builder: (_, snapshot) {
          if (snapshot.hasData) return resolved(snapshot.data!);
          if (!snapshot.hasError && byId.isNotEmpty) return resolved(const []);
          return widget.builder(context, snapshot, lookup.retry);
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
                if (row.id != detail.id) row,
              ...?snapshot.data,
            ],
            detailId: detail.id,
            awaitingDetail: !snapshot.hasData,
          );
        },
      );
    }

    final directory = widget.directory;
    if (directory == null) return includeDetail(null);
    return StreamBuilder<List<AvatarData>?>(
      key: ObjectKey(directory),
      stream: directory.results,
      initialData: directory.initialData,
      builder: (_, snapshot) => includeDetail(snapshot.data),
    );
  }
}
