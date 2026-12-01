import 'dart:async';

import 'package:flutter/foundation.dart' show listEquals;
import 'package:flutter/material.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import '../models/avatar_data.dart';
import '../services/account_profile_documents.dart';
import '../services/public_avatar_service.dart';
import 'package:provider/provider.dart';
import '../services/localization_service.dart';
import '../widgets/avatar_bookmark.dart';
import '../widgets/app_drawer.dart';
import 'deferred_avatar_chat.dart';

/// Favoriten Screen - Gespeicherte Lieblings-Avatare
class FavoritesScreen extends StatefulWidget {
  const FavoritesScreen({super.key, this.onHeaderReady});
  final ValueChanged<VoidCallback>? onHeaderReady;

  @override
  State<FavoritesScreen> createState() => _FavoritesScreenState();
}

class _FavoritesScreenState extends State<FavoritesScreen> {
  StreamSubscription<User?>? _accounts;
  String? _owner;
  bool _authReady = false;
  Stream<DocumentSnapshot<Map<String, dynamic>>>? _userChanges;
  List<String> _visibleIds = [];
  final _removing = <String>{};
  PublicAvatarPages? _profiles;

  @override
  void initState() {
    super.initState();
    _accounts = FirebaseAuth.instance.authStateChanges().listen(_watchOwner);
  }

  void _watchOwner(User? user) {
    if (!mounted) return;
    setState(() {
      _authReady = true;
      _owner = user?.uid;
      _userChanges = user == null
          ? null
          : AccountProfileDocuments.instance
                .watch(user.uid)
                .where(
                  (doc) =>
                      !doc.metadata.isFromCache &&
                      !doc.metadata.hasPendingWrites,
                );
      _visibleIds = [];
      _removing.clear();
      _profiles = null;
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
    final userId = _owner;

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
        title: const Text('Favoriten'),
      ),
      body: StreamBuilder<DocumentSnapshot<Map<String, dynamic>>>(
        key: ValueKey(userId),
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
                    onPressed: () =>
                        _watchOwner(FirebaseAuth.instance.currentUser),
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
          final favoriteIds =
              (data?['favoriteAvatarIds'] as List<dynamic>?)
                  ?.take(10)
                  .whereType<String>()
                  .toList() ??
              <String>[];

          if (!listEquals(favoriteIds, _visibleIds)) {
            _visibleIds = favoriteIds;
            _profiles = favoriteIds.isEmpty
                ? null
                : PublicAvatarService.favorites(favoriteIds);
          }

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

          final profiles = _profiles!;
          return StreamBuilder<List<AvatarData>?>(
            key: ObjectKey(profiles),
            stream: profiles.results,
            initialData: profiles.initialData,
            builder: (context, avatarSnapshot) {
              if (avatarSnapshot.hasError) {
                return Center(
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text('Fehler: ${avatarSnapshot.error}'),
                      IconButton(
                        onPressed: profiles.retry,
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
                  return _buildFavoriteCard(avatars[index]);
                },
              );
            },
          );
        },
      ),
    );
  }

  Widget _buildFavoriteCard(AvatarData avatar) {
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
    final userId = FirebaseAuth.instance.currentUser?.uid;
    if (userId == null || userId != _owner || !_removing.add(avatarId)) return;
    setState(() {});

    try {
      await FirebaseFirestore.instance.collection('users').doc(userId).update({
        'favoriteAvatarIds': FieldValue.arrayRemove([avatarId]),
      });

      if (mounted &&
          userId == _owner &&
          userId == FirebaseAuth.instance.currentUser?.uid) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(const SnackBar(content: Text('Aus Favoriten entfernt')));
      }
    } catch (e) {
      debugPrint('Fehler beim Entfernen: $e');
      if (mounted &&
          userId == _owner &&
          userId == FirebaseAuth.instance.currentUser?.uid) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Fehler: $e'), backgroundColor: Colors.red),
        );
      }
    } finally {
      if (mounted && userId == _owner) {
        setState(() => _removing.remove(avatarId));
      }
    }
  }
}
