import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../services/localization_service.dart';

import '../screens/explore_screen.dart';
import '../services/public_avatar_service.dart';

/// Öffnet den öffentlichen Feed eines Avatars über seinen Hauau-Slug.
class PublicAvatarEntryScreen extends StatefulWidget {
  final String slug;
  const PublicAvatarEntryScreen({super.key, required this.slug});

  @override
  State<PublicAvatarEntryScreen> createState() => _PublicAvatarEntryState();
}

class _PublicAvatarEntryState extends State<PublicAvatarEntryScreen> {
  late Future<String?> _resolved = _resolveAvatarId(widget.slug);
  @override
  void didUpdateWidget(PublicAvatarEntryScreen old) {
    super.didUpdateWidget(old);
    if (widget.slug != old.slug) _resolved = _resolveAvatarId(widget.slug);
  }

  Future<String?> _resolveAvatarId(String slug) async {
    // 1) Primär: slugs-Collection (slug -> avatarId), wie in deiner DB-Struktur
    final slugDoc = await FirebaseFirestore.instance
        .collection('slugs')
        .doc(slug)
        .get();
    if (slugDoc.exists) {
      final data = slugDoc.data();
      final avatarId = data?['avatarId'] as String?;
      if (avatarId != null && avatarId.isNotEmpty) {
        return avatarId;
      }
    }

    // 2) Fallback: direkt im Avatar-Dokument (falls slug dort gespeichert ist)
    return PublicAvatarService.resolveSlug(slug);
  }

  @override
  Widget build(BuildContext context) {
    final future = _resolved;
    return Scaffold(
      backgroundColor: Colors.black,
      body: FutureBuilder<String?>(
        future: future,
        builder: (context, snapshot) {
          if (snapshot.connectionState == ConnectionState.waiting) {
            return const Center(
              child: CircularProgressIndicator(
                valueColor: AlwaysStoppedAnimation<Color>(Color(0xFF00FF94)),
              ),
            );
          }

          if (snapshot.hasError || !snapshot.hasData) {
            final loc = context.watch<LocalizationService>();
            return Center(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    loc.t(
                      snapshot.hasError
                          ? 'auth.errorNetworkFailed'
                          : 'access.missing',
                    ),
                    textAlign: TextAlign.center,
                    style: const TextStyle(color: Colors.white),
                  ),
                  if (snapshot.hasError)
                    TextButton(
                      onPressed: () {
                        if (identical(_resolved, future)) {
                          setState(
                            () => _resolved = _resolveAvatarId(widget.slug),
                          );
                        }
                      },
                      child: Text(loc.t('creatorLanding.retry')),
                    ),
                ],
              ),
            );
          }

          final avatarId = snapshot.data!;
          // Explore-View für GENAU diesen Avatar, ohne Scrollen
          return ExploreScreen(initialAvatarId: avatarId, publicEntry: true);
        },
      ),
    );
  }
}
