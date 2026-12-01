import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter/material.dart';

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
    try {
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
      return await PublicAvatarService.resolveSlug(slug);
    } catch (_) {
      return null;
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Colors.black,
      body: FutureBuilder<String?>(
        future: _resolved,
        builder: (context, snapshot) {
          if (snapshot.connectionState == ConnectionState.waiting) {
            return const Center(
              child: CircularProgressIndicator(
                valueColor: AlwaysStoppedAnimation<Color>(Color(0xFF00FF94)),
              ),
            );
          }

          if (!snapshot.hasData || snapshot.data == null) {
            return const Center(
              child: Text(
                'Avatar nicht gefunden',
                style: TextStyle(color: Colors.white),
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
