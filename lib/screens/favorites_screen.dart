import 'dart:async';

import 'package:flutter/foundation.dart' show listEquals;
import 'package:flutter/material.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import '../models/avatar_data.dart';
import '../services/account_profile_documents.dart';
import '../services/public_avatar_service.dart';
import '../theme/app_theme.dart';
import '../widgets/app_drawer.dart';
import 'home_navigation_screen.dart';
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
                    Icons.favorite_border,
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
                  const SizedBox(height: 8),
                  Text(
                    'Markiere Avatare mit ❤️ beim Entdecken',
                    style: TextStyle(
                      color: Colors.white.withValues(alpha: 0.4),
                      fontSize: 13,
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
    return Container(
      margin: const EdgeInsets.only(bottom: 16),
      decoration: BoxDecoration(
        color: const Color(0xFF1A1A1A),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(
          color: Colors.white.withValues(alpha: 0.1),
          width: 1,
        ),
      ),
      child: Material(
        color: Colors.transparent,
        child: InkWell(
          borderRadius: BorderRadius.circular(16),
          onTap: () => _startConversation(avatar),
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Row(
              children: [
                // Avatar Bild 9:16
                ClipRRect(
                  borderRadius: BorderRadius.circular(8),
                  child: avatar.avatarImageUrl != null
                      ? Image.network(
                          avatar.avatarImageUrl!,
                          width: 54,
                          height: 96,
                          fit: BoxFit.cover,
                        )
                      : Container(
                          width: 54,
                          height: 96,
                          color: Colors.grey.shade800,
                          child: Center(
                            child: Text(
                              avatar.firstName[0].toUpperCase(),
                              style: const TextStyle(fontSize: 24),
                            ),
                          ),
                        ),
                ),
                const SizedBox(width: 16),
                // Info
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        '${avatar.firstName} ${avatar.nickname != null ? '"${avatar.nickname}"' : ''} ${avatar.lastName ?? ''}',
                        style: const TextStyle(
                          color: Colors.white,
                          fontSize: 16,
                          fontWeight: FontWeight.bold,
                        ),
                      ),
                      if (avatar.role != null)
                        Text(
                          avatar.role!,
                          style: TextStyle(
                            color: Colors.white.withValues(alpha: 0.6),
                            fontSize: 13,
                          ),
                        ),
                      const SizedBox(height: 8),
                      Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 12,
                          vertical: 6,
                        ),
                        decoration: BoxDecoration(
                          color: Colors.transparent,
                          border: Border.all(color: Colors.white, width: 1),
                          borderRadius: BorderRadius.circular(20),
                        ),
                        child: const Text(
                          'Conversation starten',
                          style: TextStyle(
                            color: Colors.white,
                            fontSize: 12,
                            fontWeight: FontWeight.bold,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
                // Entfernen Button - Herz mit GMBC Gradient
                GestureDetector(
                  onTap: () => _removeFavorite(avatar.id),
                  child: SizedBox(
                    width: 28,
                    height: 28,
                    child: Stack(
                      alignment: Alignment.center,
                      children: [
                        // Weißer 1px-Rand (Outline)
                        const Icon(
                          Icons.favorite_border,
                          color: Colors.white,
                          size: 26,
                        ),
                        // Herzfüllung mit GMBC-Gradient
                        ShaderMask(
                          shaderCallback: (bounds) => const LinearGradient(
                            colors: [
                              Color(0xFFE91E63), // Magenta
                              AppColors.lightBlue, // Blue
                              Color(0xFF00E5FF), // Cyan
                            ],
                          ).createShader(bounds),
                          child: const Icon(
                            Icons.favorite,
                            color: Colors.white,
                            size: 24,
                          ),
                        ),
                      ],
                    ),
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
    // Direkt zum Chat - KEINE Dialoge!
    final homeNav = context
        .findAncestorStateOfType<HomeNavigationScreenState>();

    if (homeNav != null) {
      homeNav.openChat(avatar.id);
    } else if (mounted) {
      pushAvatarChat(context, avatar.id);
    }
  }

  Future<void> _removeFavorite(String avatarId) async {
    final userId = FirebaseAuth.instance.currentUser?.uid;
    if (userId == null || userId != _owner) return;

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
    }
  }
}
