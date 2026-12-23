import 'dart:convert';
import 'package:cloud_firestore/cloud_firestore.dart' show Timestamp;

import 'package:flutter/foundation.dart' show kIsWeb;
import '../models/media_models.dart';
import '../models/profile_media.dart';
import '../models/playlist_models.dart';
import '../web/web_helpers.dart' as web;

/// Last confirmed gallery data for this signed-in owner in this browser tab.
class GallerySessionCache {
  GallerySessionCache(String project, String uid, this.avatarId, this.login)
    : _prefix = 'gallery.rows.v3.${jsonEncode([project, uid, avatarId])}';

  final String _prefix;
  final String avatarId;
  final int? login;

  Object? _read(String part) {
    if (!kIsWeb || login == null) return null;
    final key = '$_prefix.$part';
    final raw = web.getSessionStorage(key);
    if (raw == null) return null;
    try {
      final saved = jsonDecode(raw) as Map;
      // A quiet tab does not invalidate this login's last confirmed view.
      if (saved['login'] == login &&
          saved['saved'] is int &&
          saved['saved'] <= DateTime.now().millisecondsSinceEpoch) {
        return saved['data'];
      }
    } catch (_) {
      // An incomplete browser entry is a cache miss.
    }
    web.removeSessionStorage(key);
    return null;
  }

  void _write(String part, Object data, {bool keepAge = false}) {
    if (!kIsWeb || login == null) return;
    final key = '$_prefix.$part';
    try {
      final saved = keepAge
          ? jsonDecode(web.getSessionStorage(key)!)['saved']
          : DateTime.now().millisecondsSinceEpoch;
      web.removeSessionStorage(key);
      final json = jsonEncode({'login': login, 'saved': saved, 'data': data});
      if (json.length <= 512 * 1024) web.setSessionStorage(key, json);
    } catch (_) {
      // Live Firestore reads also work when browser storage is unavailable.
    }
  }

  Map<String, dynamic>? get settings {
    final value = _read('settings');
    return value is Map<String, dynamic> ? value : null;
  }

  void saveSettings(Map<String, dynamic> fields) => _write('settings', {
    for (final key in [
      'globalPricing',
      'imageUrls',
      'videoUrls',
      'avatarImageUrl',
    ])
      if (fields.containsKey(key)) key: fields[key],
    if (fields['training'] is Map &&
        fields['training']['heroVideoUrl'] is String)
      'training': {'heroVideoUrl': fields['training']['heroVideoUrl']},
  });

  List<AvatarMedia>? media(AvatarMediaType type) {
    final rows = _read(type.name);
    if (rows is! List) return null;
    try {
      return rows.map((raw) {
        final data = raw as Map<String, dynamic>;
        for (final field in const ['mediaCreatedAt', 'rightsAt']) {
          final stamp = data[field] as List?;
          if (stamp != null) {
            data[field] = Timestamp(stamp[0] as int, stamp[1] as int);
          }
        }
        final row = AvatarMedia.fromMap(
          data,
          documentId: data['documentId'] as String?,
        );
        if (row.avatarId != avatarId || row.type != type) {
          throw const FormatException();
        }
        return row;
      }).toList();
    } catch (_) {
      forget(type);
      return null;
    }
  }

  void saveMedia(AvatarMediaType type, List<AvatarMedia> rows) => _write(
    type.name,
    rows
        .map(
          (media) => {
            ...media.toMap(),
            'documentId': media.documentId,
            if (media.mediaCreatedAt case final stamp?)
              'mediaCreatedAt': [stamp.seconds, stamp.nanoseconds],
            if (media.rightsAt case final stamp?)
              'rightsAt': [stamp.seconds, stamp.nanoseconds],
          },
        )
        .toList(),
  );

  // Bind the slider to the confirmed image revision. A new cut or poster
  // cannot reuse the previous position, even for the same document ID.
  int? posterPosition(String url, String? poster) {
    if (poster == null) return null;
    final positions = _read('posterPositions');
    final saved = positions is Map
        ? positions[ProfileMedia.galleryKey(url)]
        : null;
    return saved is List &&
            saved.length == 2 &&
            saved.first == ProfileMedia.galleryKey(poster) &&
            saved.last is int
        ? saved.last as int
        : null;
  }

  void confirmPoster(String url, String poster, int ms) {
    if (!kIsWeb || login == null) return;
    final source = ProfileMedia.galleryKey(url);
    final positions = _read('posterPositions');
    _write('posterPositions', {
      if (positions is Map) ...positions,
      source: [ProfileMedia.galleryKey(poster), ms],
    });
    // The HTTP acknowledgement can precede the Firestore listener. Bridge
    // that gap for this row only, without extending the age of other rows.
    final rows = _read('video');
    if (rows is! List) return;
    for (final row in rows) {
      if (row is! Map ||
          row['url'] is! String ||
          ProfileMedia.galleryKey(row['url'] as String) != source) {
        continue;
      }
      if (row['thumbUrl'] == poster) return;
      row['thumbUrl'] = poster;
      _write('video', rows, keepAge: true);
      return;
    }
  }

  void forget(AvatarMediaType type) =>
      web.removeSessionStorage('$_prefix.${type.name}');

  List<Playlist>? get playlists {
    final rows = _read('playlists');
    if (rows is! List) return null;
    try {
      final result = rows
          .cast<Map<String, dynamic>>()
          .map(Playlist.fromMap)
          .toList();
      return result.every((p) => p.avatarId == avatarId && p.id.isNotEmpty)
          ? result
          : null;
    } catch (_) {
      return null;
    }
  }

  void savePlaylists(List<Playlist> rows) =>
      _write('playlists', rows.map((p) => p.toMap()).toList());

  String? get playlistOrigin => switch (_read('playlistOrigin')) {
    String route => route,
    _ => null,
  };
  void savePlaylistOrigin(String route) => _write('playlistOrigin', route);

  late bool _showTotalSize = _read('totalSizeView') == true;
  bool get showTotalSize => _showTotalSize;
  set showTotalSize(bool value) {
    _showTotalSize = value;
    _write('totalSizeView', value);
  }

  final _fileSizes = <AvatarMediaType, Map<String, int>>{};
  Map<String, int> fileSizes(AvatarMediaType type) =>
      _fileSizes.putIfAbsent(type, () {
        final saved = _read('sizes.${type.name}');
        return {
          if (saved is Map)
            for (final e in saved.entries)
              if (e.key is String && e.value is int && e.value >= 0)
                e.key as String: e.value as int,
        };
      });

  void saveFileSizes(AvatarMediaType type, Map<String, int> sizes) {
    _fileSizes[type] = sizes;
    _write('sizes.${type.name}', sizes);
  }

  void clear() {
    _fileSizes.clear();
    web.removeSessionStorage('$_prefix.totalSizeView');
    web.removeSessionStorage('$_prefix.playlists');
    web.removeSessionStorage('$_prefix.playlistOrigin');
    web.removeSessionStorage('$_prefix.settings');
    web.removeSessionStorage('$_prefix.posterPositions');
    for (final type in AvatarMediaType.values) {
      web.removeSessionStorage('$_prefix.sizes.${type.name}');
      forget(type);
    }
  }
}
