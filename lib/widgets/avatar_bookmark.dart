import 'package:flutter/foundation.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../screens/auth_screen.dart' show AuthScreen;
import '../services/account_profile_documents.dart';
import '../services/localization_service.dart';
import '../services/owner_start_session.dart';
import '../theme/app_theme.dart';

typedef AvatarFavoriteSelection = ({
  bool? selected,
  bool confirmed,
  bool saving,
});

class AvatarFavorites extends ChangeNotifier {
  Set<String>? _confirmed, _previous;
  final _pending = <String, _BookmarkWrite>{};
  OwnerLogin? _viewer;

  bool get _current => _viewer == null || _viewer == currentOwnerLogin();
  bool get ready => _current && _confirmed != null;

  AvatarFavoriteSelection selection(String id, {bool? previousCard}) {
    if (!_current) return (selected: null, confirmed: false, saving: false);
    final write = _pending[id];
    return (
      selected:
          write?.selected ??
          _confirmed?.contains(id) ??
          _previous?.contains(id) ??
          previousCard,
      confirmed: write == null && _confirmed != null,
      saving: write != null,
    );
  }

  bool saving(String id) => selection(id).saving;
  bool selected(String id) => selection(id).selected == true;

  /// Use the shared profile immediately when another view has already read it.
  /// A restored sign-in can paint its previous selection while the profile loads.
  void bind(User? user) {
    final login = ownerLoginFor(user);
    if (user == null || user.isAnonymous || login != currentOwnerLogin()) {
      reset();
      return;
    }
    final doc = AccountProfileDocuments.instance.confirmed(user.uid);
    _viewer = login;
    _pending.clear();
    _confirmed = doc == null
        ? null
        : AccountProfileDocuments.favoriteIds(doc).toSet();
    _previous = doc == null
        ? OwnerStartSession.forOwner(user.uid)?.favoriteIds?.toSet()
        : null;
    notifyListeners();
  }

  void acceptProfile(AccountProfileDocument doc) {
    if (_viewer == null ||
        !_current ||
        doc.id != _viewer!.uid ||
        doc.metadata.isFromCache ||
        doc.metadata.hasPendingWrites) {
      return;
    }
    accept(AccountProfileDocuments.favoriteIds(doc).toSet());
  }

  Future<void> toggleForViewer(BuildContext context, String id) async {
    final login = currentOwnerLogin();
    if (login == null ||
        FirebaseAuth.instance.currentUser?.isAnonymous != false) {
      await AuthScreen.showAvatarSignIn(context);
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
    _previous = null;
    for (final entry in _pending.entries) {
      if (ids.contains(entry.key) == entry.value.selected) {
        entry.value.observed = true;
      }
    }
    if (setEquals(ids, _confirmed)) return;
    _confirmed = ids.toSet();
    notifyListeners();
  }

  /// A confirmed snapshot from this sign-in can paint the star while the
  /// fresh profile loads. Only accept() enables changes.
  void reset({Iterable<String>? previous}) {
    _viewer = null;
    _confirmed = null;
    _previous = previous?.toSet();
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

  bool get enabled => !signedIn || favorites.selection(id).confirmed;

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
      builder: (_, _) {
        final star = favorites.selection(id);
        return Semantics(
          toggled: star.selected,
          child: IconButton(
            tooltip: label,
            onPressed: !signedIn || star.confirmed ? onPressed : null,
            icon: Stack(
              alignment: Alignment.bottomCenter,
              children: [
                AvatarFavoriteStar(selected: star.selected == true),
                if (star.saving)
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
        );
      },
    );
  }
}
