import 'dart:convert';
import 'package:cloud_firestore/cloud_firestore.dart' show Timestamp;

import 'package:flutter/foundation.dart' show kIsWeb;
import '../models/media_models.dart';
import '../web/web_helpers.dart' as web;

/// Last confirmed gallery data for this signed-in owner in this browser tab.
class GallerySessionCache {
  GallerySessionCache(String project, String uid, this.avatarId, this.login)
    : _prefix = 'gallery.rows.v3.${jsonEncode([project, uid, avatarId])}';

  final String _prefix;
  final String avatarId;
  final int? login;
  static const _maxAge = Duration(minutes: 30);

  Object? _read(String part) {
    if (!kIsWeb || login == null) return null;
    final key = '$_prefix.$part';
    final raw = web.getSessionStorage(key);
    if (raw == null) return null;
    try {
      final saved = jsonDecode(raw) as Map;
      final age =
          DateTime.now().millisecondsSinceEpoch - (saved['saved'] as int);
      if (saved['login'] == login && age >= 0 && age < _maxAge.inMilliseconds) {
        return saved['data'];
      }
    } catch (_) {
      // An incomplete browser entry is a cache miss.
    }
    web.removeSessionStorage(key);
    return null;
  }

  void _write(String part, Object data) {
    if (!kIsWeb || login == null) return;
    final key = '$_prefix.$part';
    web.removeSessionStorage(key);
    try {
      final json = jsonEncode({
        'login': login,
        'saved': DateTime.now().millisecondsSinceEpoch,
        'data': data,
      });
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
        final stamp = data['mediaCreatedAt'] as List?;
        if (stamp != null) {
          data['mediaCreatedAt'] = Timestamp(stamp[0] as int, stamp[1] as int);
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
          },
        )
        .toList(),
  );

  void forget(AvatarMediaType type) =>
      web.removeSessionStorage('$_prefix.${type.name}');

  void clear() {
    web.removeSessionStorage('$_prefix.settings');
    for (final type in AvatarMediaType.values) {
      forget(type);
    }
  }
}
