import 'package:flutter/foundation.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../services/localization_service.dart';
import '../services/owner_start_session.dart';
import '../theme/app_theme.dart';

class AvatarFavorites extends ChangeNotifier {
  Set<String>? _confirmed;
  final _pending = <String, _BookmarkWrite>{};

  bool get ready => _confirmed != null;
  bool saving(String id) => _pending.containsKey(id);
  bool selected(String id) =>
      _pending[id]?.selected ?? (_confirmed?.contains(id) == true);

  void acceptProfile(DocumentSnapshot<Map<String, dynamic>> doc) {
    if (doc.metadata.isFromCache || doc.metadata.hasPendingWrites) return;
    final ids = doc.data()?['favoriteAvatarIds'] as List?;
    accept(ids?.whereType<String>().toSet() ?? {});
  }

  Future<void> toggleForViewer(BuildContext context, String id) async {
    final login = currentOwnerLogin();
    if (login == null ||
        FirebaseAuth.instance.currentUser?.isAnonymous != false) {
      await Navigator.of(context).pushNamed('/sign-in');
      return;
    }
    try {
      await toggle(
        id,
        (selected) => FirebaseFirestore.instance
            .collection('users')
            .doc(login.uid)
            .update({
              'favoriteAvatarIds': selected
                  ? FieldValue.arrayUnion([id])
                  : FieldValue.arrayRemove([id]),
            }),
      );
    } catch (_) {
      if (context.mounted && currentOwnerLogin() == login) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              context.read<LocalizationService>().t(
                'avatars.details.saveFailed',
              ),
            ),
          ),
        );
      }
    }
  }

  void accept(Set<String> ids) {
    for (final entry in _pending.entries) {
      if (ids.contains(entry.key) == entry.value.selected) {
        entry.value.observed = true;
      }
    }
    if (setEquals(ids, _confirmed)) return;
    _confirmed = ids.toSet();
    notifyListeners();
  }

  void reset() {
    _confirmed = null;
    _pending.clear();
    notifyListeners();
  }

  Future<void> toggle(String id, Future<void> Function(bool) save) async {
    if (!ready || saving(id)) return;
    final write = _BookmarkWrite(!selected(id));
    _pending[id] = write;
    notifyListeners();
    try {
      await save(write.selected);
      if (_pending[id] != write || write.observed) return;
      if (write.selected) {
        _confirmed?.add(id);
      } else {
        _confirmed?.remove(id);
      }
    } finally {
      if (_pending[id] == write) {
        _pending.remove(id);
        notifyListeners();
      }
    }
  }

  @override
  void dispose() {
    _pending.clear();
    super.dispose();
  }
}

class _BookmarkWrite {
  _BookmarkWrite(this.selected);
  final bool selected;
  bool observed = false;
}

class AvatarFavoriteStar extends StatelessWidget {
  const AvatarFavoriteStar({super.key, required this.selected});
  final bool selected;

  @override
  Widget build(BuildContext context) => selected
      ? ShaderMask(
          blendMode: BlendMode.srcIn,
          shaderCallback: AvatarFavoriteButton.gradientOf(context).createShader,
          child: const Icon(Icons.star, color: Colors.white),
        )
      : const Icon(Icons.star_border, color: Colors.white);
}

class AvatarFavoriteButton extends StatelessWidget {
  const AvatarFavoriteButton({
    super.key,
    required this.id,
    required this.favorites,
    required this.onPressed,
    required this.signedIn,
  });
  final String id;
  final AvatarFavorites favorites;
  final Future<void> Function() onPressed;
  final bool signedIn;

  bool get enabled => !signedIn || (favorites.ready && !favorites.saving(id));

  static Gradient gradientOf(BuildContext context) =>
      (Theme.of(context).extension<AppGradients>() ??
              AppGradients.defaultDark())
          .magentaBlue;

  @override
  Widget build(BuildContext context) {
    final label = context.watch<LocalizationService>().t(
      'navigation.favorites',
    );
    return ListenableBuilder(
      listenable: favorites,
      builder: (_, _) => Semantics(
        toggled: favorites.selected(id),
        child: IconButton(
          tooltip: label,
          onPressed: enabled ? onPressed : null,
          icon: Stack(
            alignment: Alignment.bottomCenter,
            children: [
              AvatarFavoriteStar(selected: favorites.selected(id)),
              if (favorites.saving(id))
                const SizedBox(
                  width: 14,
                  child: LinearProgressIndicator(
                    minHeight: 1,
                    color: Colors.white,
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}
