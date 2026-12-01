import 'package:flutter/foundation.dart';

import '../models/playlist_models.dart';

typedef CoverCrop = ({Uint8List bytes, String name});

/// Shared by the list, scheduler and timeline during the owner's avatar visit.
class PlaylistCoverDraft extends ChangeNotifier {
  Playlist? _base;
  Playlist? _confirmed;
  CoverCrop? crop;
  bool saving = false;
  bool _disposed = false;

  bool appliesTo(Playlist p) {
    final base = _base;
    return base != null &&
        base.avatarId == p.avatarId &&
        base.id == p.id &&
        base.coverRevision == p.coverRevision &&
        base.coverImageUrl == p.coverImageUrl &&
        base.coverThumbUrl == p.coverThumbUrl &&
        base.coverOriginalFileName == p.coverOriginalFileName;
  }

  Playlist current(Playlist p) => appliesTo(p) ? _confirmed ?? p : p;

  Future<Playlist?> save(
    Playlist playlist,
    CoverCrop? selection,
    Future<Playlist> Function(Playlist base) write,
  ) async {
    if (saving || _disposed) return null;
    final base = current(playlist);
    _confirmed = base;
    _base = playlist;
    crop = selection;
    saving = true;
    notifyListeners();
    try {
      final result = await write(base);
      if (_disposed) return null;
      _confirmed = result;
      crop = null;
      return result;
    } finally {
      saving = false;
      if (!_disposed) notifyListeners();
    }
  }

  @override
  void dispose() {
    _disposed = true;
    crop = null;
    super.dispose();
  }
}
