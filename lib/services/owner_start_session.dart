import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart'
    show kIsWeb, listEquals, visibleForTesting;

import '../models/avatar_data.dart';
import '../web/web_helpers.dart' as web;

/// A card projected from an authorized avatar snapshot.
class OwnerAvatarRow {
  const OwnerAvatarRow({
    required this.id,
    required this.fullName,
    required this.nickname,
    required this.isPublic,
    required this.needsMediaSetup,
    this.photoUrl,
    this.source,
  });

  factory OwnerAvatarRow.live(AvatarData avatar) => OwnerAvatarRow(
    id: avatar.id,
    fullName: avatar.fullName,
    nickname: avatar.nickname,
    isPublic: avatar.isPublic == true,
    needsMediaSetup: avatar.needsMediaSetup,
    photoUrl: avatar.setupPhotoUrl,
    source: avatar,
  );

  final String id;
  final String fullName;
  final String? nickname;
  final bool isPublic;
  final bool needsMediaSetup;
  final String? photoUrl;
  final AvatarData? source;

  String get displayName => nickname?.isNotEmpty == true ? nickname! : fullName;
  String get visibilityActionKey =>
      isPublic ? 'avatars.makePrivate' : 'avatars.makePublic';

  String? photoKey(OwnerLogin? owner) {
    if (owner == null || owner.login == null || needsMediaSetup) return null;
    final url = photoUrl;
    if (url == null || url.isEmpty) return null;
    final revision = sha256.convert(utf8.encode(jsonEncode([id, url])));
    return '${_portraitPrefix(owner)}$revision';
  }

  Map<String, dynamic> _previewEntry(OwnerLogin owner) => {
    'id': id,
    'photoKey': ?photoKey(owner),
    if (!needsMediaSetup)
      'preview': {'name': fullName, 'nickname': ?nickname, 'public': isPublic},
  };
}

typedef OwnerProfileStart = ({bool onboarded, String? activeGuideId});
typedef OwnerLogin = ({String project, String uid, int? login});

/// Drop the authorized view on disconnect. Reconnect only through a fresh
/// server snapshot; late callbacks from the old listener cannot restore cards.
Stream<List<AvatarData>?> watchOnlineOwnerList(
  Stream<bool> connectivity,
  Stream<List<AvatarData>?> Function() listen,
) => Stream.multi((sink) {
  StreamSubscription<List<AvatarData>?>? rows;
  var generation = 0;
  final network = connectivity.distinct().listen((online) {
    final current = ++generation;
    rows?.cancel();
    rows = null;
    if (!online) {
      sink.addSync(null);
      return;
    }
    rows = listen().listen(
      (data) {
        if (current == generation) sink.addSync(data);
      },
      onError: (Object e, StackTrace stack) {
        if (current == generation) sink.addErrorSync(e, stack);
      },
    );
  }, onError: sink.addErrorSync);
  sink.onCancel = () async {
    generation++;
    await network.cancel();
    await rows?.cancel();
  };
});

String _portraitPrefix(OwnerLogin owner) =>
    'owner.portrait.v1.${jsonEncode([owner.project, owner.uid, owner.login])}.';

OwnerLogin? ownerLoginFor(User? user, [FirebaseAuth? auth]) => user == null
    ? null
    : (
        project: (auth ?? FirebaseAuth.instance).app.options.projectId,
        uid: user.uid,
        login: user.metadata.lastSignInTime?.millisecondsSinceEpoch,
      );

OwnerLogin? currentOwnerLogin() =>
    ownerLoginFor(FirebaseAuth.instance.currentUser);

class OwnerStartSession {
  @visibleForTesting
  OwnerStartSession.bound(
    this.owner, {
    OwnerLogin? Function() current = currentOwnerLogin,
    String? Function(String) read = web.getSessionStorage,
    void Function(String, String) write = web.setSessionStorage,
    void Function(String) remove = web.removeSessionStorage,
    DateTime Function() now = DateTime.now,
  }) : _current = current,
       _readStorage = read,
       _writeStorage = write,
       _removeStorage = remove,
       _now = now;

  final OwnerLogin owner;
  final OwnerLogin? Function() _current;
  final String? Function(String) _readStorage;
  final void Function(String, String) _writeStorage;
  final void Function(String) _removeStorage;
  final DateTime Function() _now;
  static OwnerStartSession? _active;
  static StreamSubscription<User?>? _accounts;

  String get _prefix => 'owner.start.v1.${owner.project}.';
  bool get isCurrent => owner.login != null && _current() == owner;

  static OwnerStartSession? forOwner(String uid) {
    if (!kIsWeb) return null;
    final auth = FirebaseAuth.instance;
    final owner = ownerLoginFor(auth.currentUser);
    if (owner == null || owner.uid != uid || owner.login == null) return null;
    _accounts ??= auth.authStateChanges().listen((_) {
      final previous = _active;
      if (previous != null && !previous.isCurrent) {
        previous._purge();
        _active = null;
      }
    });
    if (_active?.isCurrent == true) return _active;
    _active?._purge();
    return _active = OwnerStartSession.bound(owner);
  }

  // Onboarding state and portrait revisions belong to this exact sign-in.
  Object? _read(String part) {
    if (!isCurrent) return null;
    final key = '$_prefix$part';
    final raw = _readStorage(key);
    if (raw == null) return null;
    if (raw.length > 96 * 1024) {
      _removeStorage(key);
      return null;
    }
    try {
      final entry = jsonDecode(raw) as Map<String, dynamic>;
      final saved = DateTime.fromMillisecondsSinceEpoch(entry['at'] as int);
      if (entry['uid'] == owner.uid &&
          entry['login'] == owner.login &&
          !saved.isAfter(_now()) &&
          (part != 'personal' ||
              _now().difference(saved) < const Duration(hours: 1))) {
        return entry['data'];
      }
    } catch (_) {
      // Malformed tab data is a cache miss.
    }
    _removeStorage(key);
    return null;
  }

  void _write(String part, Object data) {
    if (!isCurrent) return;
    final key = '$_prefix$part';
    final entry = jsonEncode({
      'uid': owner.uid,
      'login': owner.login,
      'at': _now().millisecondsSinceEpoch,
      'data': data,
    });
    _removeStorage(key);
    if (entry.length <= 96 * 1024) _writeStorage(key, entry);
  }

  OwnerProfileStart? get profile {
    final data = _read('profile');
    if (data case {'onboarded': bool onboarded, 'guide': String? guide}) {
      return (onboarded: onboarded, activeGuideId: guide);
    }
    return null;
  }

  ({String search, int page})? get listPosition {
    if (_read('position') case {
      'search': String search,
      'page': int page,
    } when page >= 0) {
      return (search: search, page: page);
    }
    return null;
  }

  void rememberListPosition(String search, int page) =>
      _write('position', {'search': search, 'page': page});

  Map<String, dynamic> favoriteProfiles(String revision) {
    final saved = _read('favoriteProfiles');
    return saved is Map && saved['revision'] == revision && saved['rows'] is Map
        ? Map<String, dynamic>.from(saved['rows'] as Map)
        : {};
  }

  void rememberFavoriteProfiles(String revision, Map<String, dynamic> rows) {
    // Keep earlier pages when a later page resolves, including concurrent reads.
    final previous = favoriteProfiles(revision)
      ..removeWhere((id, _) => rows.containsKey(id));
    final merged = {...previous, ...rows};
    final retained = <String, dynamic>{};
    var room =
        96 * 1024 -
        jsonEncode({
          'uid': owner.uid,
          'login': owner.login,
          'at': _now().millisecondsSinceEpoch,
          'data': {'revision': revision, 'rows': {}},
        }).length;
    for (final id in merged.keys.toList().reversed) {
      final size = jsonEncode({id: merged[id]}).length;
      if (size > room) continue;
      retained[id] = merged[id];
      room -= size;
    }
    _write('favoriteProfiles', {
      'revision': revision,
      'rows': {
        for (final id in retained.keys.toList().reversed) id: retained[id],
      },
    });
  }

  List<String>? get favoriteIds => switch (_read('favoriteIds')) {
    final List ids => ids.whereType<String>().toList(),
    _ => null,
  };

  List<String>? get heroPhotoIds => switch (_read('heroPhotoIds')) {
    final List ids => ids.whereType<String>().toList(),
    _ => null,
  };

  void rememberHeroPhotoIds(List<String>? ids) {
    if (!isCurrent) return;
    if (ids == null) {
      _removeStorage('${_prefix}heroPhotoIds');
    } else if (!listEquals(ids, heroPhotoIds)) {
      _write('heroPhotoIds', ids);
    }
  }

  void rememberFavoriteIds(List<String>? ids) {
    if (!isCurrent) return;
    if (ids == null) {
      _removeStorage('${_prefix}favoriteIds');
    } else if (!listEquals(ids, favoriteIds)) {
      _write('favoriteIds', ids);
    }
  }

  int get favoritePage => switch (_read('favoritePage')) {
    final int page when page >= 0 => page,
    _ => 0,
  };

  void rememberFavoritePage(int page) => _write('favoritePage', page);

  void retainFavoritePortraits(Set<String> ids) {
    if (isCurrent) _dropFavoritePortraits(ids);
  }

  void _dropFavoritePortraits(Set<String> keep) {
    final prefix = '${_prefix}favoritePortrait.';
    for (final key in web.sessionKeys(prefix)) {
      if (!keep.contains(key.substring(prefix.length))) _removeStorage(key);
    }
  }

  void saveProfile(bool onboarded, String? guide) =>
      _write('profile', {'onboarded': onboarded, 'guide': guide});

  void invalidateProfile() {
    if (isCurrent) _removeStorage('${_prefix}profile');
  }

  Map<String, dynamic>? get personal {
    final value = _read('personal');
    return value is Map<String, dynamic> ? value : null;
  }

  void rememberPersonal(Map<String, dynamic>? value) {
    if (!isCurrent) return;
    if (value == null ||
        value['profileImageUrl'] != personal?['profileImageUrl']) {
      _removeStorage('${_prefix}personalPhoto');
    }
    if (value == null) {
      _removeStorage('${_prefix}personal');
    } else {
      _write('personal', value);
    }
    web.bindProfileReload(
      owner.project,
      owner.uid,
      owner.login!,
      value == null ? null : () => isCurrent,
    );
  }

  Uint8List? personalPhoto(String url) {
    final photo = _read('personalPhoto');
    if (personal?['profileImageUrl'] != url ||
        photo is! Map ||
        photo['url'] != url ||
        photo['jpeg'] is! String) {
      return null;
    }
    try {
      return base64Decode(photo['jpeg'] as String);
    } on FormatException {
      return null;
    }
  }

  void rememberPersonalPhoto(String url, Uint8List bytes) {
    if (personal?['profileImageUrl'] == url && bytes.length < 64000) {
      _write('personalPhoto', {'url': url, 'jpeg': base64Encode(bytes)});
    }
  }

  bool? listPublication(String avatarId) {
    final rows = _read('list');
    if (rows is List) {
      for (final row in rows) {
        if (row case {
          'id': final id,
          'preview': {'public': final bool published},
        } when id == avatarId) {
          return published;
        }
      }
    }
    return null;
  }

  ({String key, Uint8List bytes})? listPortrait(String avatarId) {
    final rows = _read('list');
    if (rows is! List) return null;
    final row = rows
        .whereType<Map>()
        .where((row) => row['id'] == avatarId)
        .firstOrNull;
    final key = row?['photoKey'];
    if (key is! String || !key.startsWith(_portraitPrefix(owner))) return null;
    final raw = _readStorage(key);
    if (raw == null ||
        !(raw.startsWith('data:image/webp;base64,') ||
            raw.startsWith('data:image/png;base64,') ||
            raw.startsWith('data:image/jpeg;base64,'))) {
      return null;
    }
    try {
      return (
        key: key,
        bytes: base64Decode(raw.substring(raw.indexOf(',') + 1)),
      );
    } on FormatException {
      return null;
    }
  }

  void invalidateList({bool keepPortraits = false}) {
    if (isCurrent) {
      if (!keepPortraits) _dropOldPortraits(const {});
      _removeStorage('${_prefix}list');
    }
  }

  void saveList(List<AvatarData> avatars) {
    if (!isCurrent) return;
    if (avatars.any((a) => a.userId != owner.uid || a.id.isEmpty)) {
      invalidateList();
      return;
    }
    final rows = avatars.map(OwnerAvatarRow.live).toList();
    final projection = [for (final row in rows) row._previewEntry(owner)];
    _dropOldPortraits(
      projection.map((row) => row['photoKey']).whereType<String>().toSet(),
    );
    final saved = _read('list');
    if (saved is List && jsonEncode(saved) == jsonEncode(projection)) return;
    _write('list', projection);
  }

  void _dropOldPortraits(Set<String> currentKeys) {
    for (final key in web.sessionKeys(_portraitPrefix(owner))) {
      if (!currentKeys.contains(key)) _removeStorage(key);
    }
  }

  void invalidateAvatar(String id) {
    final rows = _read('list');
    if (isCurrent &&
        (profile?.activeGuideId == id ||
            (rows is List &&
                rows.any((row) => row is Map && row['id'] == id)))) {
      clear();
    }
  }

  void clear({bool keepListPortraits = false}) {
    if (isCurrent) _purge(keepListPortraits: keepListPortraits);
  }

  void _purge({bool keepListPortraits = false}) {
    // listPortrait requires a current list entry with the matching revision.
    // A reconnect can confirm those pixels again without fetching the image.
    if (!keepListPortraits) _dropOldPortraits(const {});
    _dropFavoritePortraits(const {});
    if (owner.login case final login?) {
      web.bindProfileReload(owner.project, owner.uid, login, null);
    }
    _removeStorage('${_prefix}personal');
    _removeStorage('${_prefix}personalPhoto');
    _removeStorage('${_prefix}profile');
    _removeStorage('${_prefix}list');
    _removeStorage('${_prefix}position');
    _removeStorage('${_prefix}favoriteProfiles');
    _removeStorage('${_prefix}favoritePage');
    _removeStorage('${_prefix}favoriteIds');
    _removeStorage('${_prefix}heroPhotoIds');
  }
}
