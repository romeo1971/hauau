import 'dart:async';
import 'package:flutter/foundation.dart';

import '../models/media_models.dart';
import 'avatar_section_session.dart';
import 'avatar_service.dart';
import 'media_service.dart';
import 'owner_start_session.dart';

/// One view of the existing gallery subscriptions, shared by the timeline and
/// its picker. Only an actual Premium file needs the owner's paid-until stream.
class PlaylistGalleryAccess extends ChangeNotifier {
  PlaylistGalleryAccess(this.visit) {
    _changes = visit.galleryChanges.listen((type) {
      _read(type);
      _watchTerm();
      notifyListeners();
    });
    _closed = visit.closed.listen((_) {
      _active = false;
      _sources.clear();
      _snapshots.clear();
      _stopTerm();
      notifyListeners();
    });
  }

  final AvatarSectionSession visit;
  final _login = currentOwnerLogin();
  final _sources = <AvatarMediaType, Map<String, Map<String, dynamic>>>{};
  final _snapshots = <AvatarMediaType, Object>{};
  late final StreamSubscription<AvatarMediaType> _changes;
  late final StreamSubscription<void> _closed;
  StreamSubscription<int>? _term;
  Timer? _expiry;
  int _paidUntil = 0;
  bool _active = true;

  bool get current =>
      _active && _login?.uid == visit.uid && currentOwnerLogin() == _login;

  static bool canSelect({
    required AvatarMedia media,
    required String avatarId,
    required String uid,
    required Map<String, dynamic>? row,
    required int paidUntil,
    required int now,
  }) {
    if (row == null ||
        media.avatarId != avatarId ||
        row['url'] != media.url ||
        (row['id'] ?? media.documentId) != media.id) {
      return false;
    }
    if (media.mediaCreatedAt != null &&
        media.mediaCreatedAt != row['mediaCreatedAt']) {
      return false;
    }
    if (row['storageTier'] == 'premium') {
      return row['storageTierOwner'] == uid && paidUntil > now;
    }
    return row['storageTier'] == null || row['storageTier'] == 'basic';
  }

  bool allows(AvatarMedia media) =>
      current &&
      canSelect(
        media: media,
        avatarId: visit.avatarId,
        uid: visit.uid,
        row: _sources[media.type]?[media.documentId],
        paidUntil: _paidUntil,
        now: DateTime.now().millisecondsSinceEpoch,
      );

  void useLoadedRows() {
    if (!current) return;
    for (final type in AvatarMediaType.values) {
      _read(type);
    }
    _watchTerm();
  }

  void _read(AvatarMediaType type) {
    final path =
        'avatars/${visit.avatarId}/${MediaService.collectionName(type)}';
    final rows = visit.loadedRows(path);
    if (rows == null || rows.metadata.isFromCache) {
      _sources.remove(type);
      _snapshots.remove(type);
      return;
    }
    if (identical(_snapshots[type], rows)) return;
    _snapshots[type] = rows;
    final files = <String, Map<String, dynamic>>{};
    for (final doc in rows.docs) {
      final data = doc.data();
      files[doc.id] = {
        'url': data['url'],
        'id': data['id'],
        'mediaCreatedAt': data['mediaCreatedAt'],
        'storageTier': data['storageTier'],
        'storageTierOwner': data['storageTierOwner'],
      };
    }
    _sources[type] = files;
  }

  void _watchTerm() {
    final needsTerm = _sources.values.any(
      (rows) => rows.values.any((row) => row['storageTier'] == 'premium'),
    );
    if (!needsTerm) {
      _stopTerm();
    } else {
      _term ??= AvatarService()
          .watchOwnerPaidUntil(visit.uid)
          .listen(_applyTerm, onError: (Object _) => _applyTerm(0));
    }
  }

  void _applyTerm(int paidUntil) {
    if (!current) return;
    _expiry?.cancel();
    _paidUntil = paidUntil;
    final remaining = paidUntil - DateTime.now().millisecondsSinceEpoch;
    if (remaining > 0) {
      _expiry = Timer(
        Duration(milliseconds: remaining.clamp(1, 0x7fffffff)),
        () => _applyTerm(paidUntil),
      );
    }
    notifyListeners();
  }

  void _stopTerm() {
    _term?.cancel();
    _term = null;
    _paidUntil = 0;
    _expiry?.cancel();
  }

  @override
  void dispose() {
    _active = false;
    _sources.clear();
    _snapshots.clear();
    _changes.cancel();
    _closed.cancel();
    _stopTerm();
    super.dispose();
  }
}
