import 'dart:convert';
import 'dart:async';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'owner_start_session.dart';

/// The open tab is device-local. The editing position belongs to the owner.
class AvatarGuideDraft {
  AvatarGuideDraft._(
    this._prefs,
    this._key,
    this.avatarId,
    this._owner,
    this._optional,
  );

  final SharedPreferences _prefs;
  final String _key;
  final String avatarId;
  final OwnerLogin _owner;
  final bool _optional;
  static const checkpointField = 'avatarMediaSetupPosition';
  int _modified = 0;
  String? _lastShared;
  Future<void> _writes = Future.value();
  int? step;
  bool open = false;
  String? editor;
  String? video;
  int? startMs;
  int? endMs;
  int? posterMs;

  static String _ownerKey(OwnerLogin owner) =>
      'avatarGuide.v1.${owner.project}.${owner.uid}';

  static Future<AvatarGuideDraft?> read(
    OwnerLogin owner, {
    String? avatarId,
    Object? checkpoint,
    bool optional = false,
  }) async {
    final prefs = await SharedPreferences.getInstance();
    final key = optional
        ? '${_ownerKey(owner)}.optional.$avatarId'
        : _ownerKey(owner);
    final raw = prefs.getString(key);
    if (raw != null) {
      try {
        final data = jsonDecode(raw) as Map<String, dynamic>;
        final id = data['id'] as String;
        if (id.isNotEmpty && (avatarId == null || avatarId == id)) {
          final draft = AvatarGuideDraft._(prefs, key, id, owner, optional);
          draft._restore(data);
          draft.open = data['open'] == true;
          draft._restoreShared(checkpoint);
          return draft;
        }
      } on Object {
        // Old or incomplete local data falls back to the saved avatar.
      }
    }
    if (avatarId == null) return null;
    return AvatarGuideDraft._(prefs, key, avatarId, owner, optional)
      .._restoreShared(checkpoint);
  }

  void _restore(Map data) {
    final s = data['step'];
    // Older guides ended with voice at index 2. Resume at the final media step.
    step = s is int && s >= 0 && s <= 2 ? s.clamp(0, 1) : null;
    editor = data['editor'] is String ? data['editor'] as String : null;
    video = data['video'] is String ? data['video'] as String : null;
    startMs = data['start'] is int ? data['start'] as int : null;
    endMs = data['end'] is int ? data['end'] as int : null;
    posterMs = data['poster'] is int ? data['poster'] as int : null;
    _modified = data['modified'] is int ? data['modified'] as int : 0;
  }

  void _restoreShared(Object? checkpoint) {
    if (checkpoint is! Map || checkpoint['id'] != avatarId) return;
    if (checkpoint['modified'] case final int time when time >= _modified) {
      _restore(checkpoint);
      _lastShared = jsonEncode(_position);
    }
  }

  void edit(String? name, String? mediaKey) {
    if (video != mediaKey) {
      startMs = endMs = posterMs = null;
    }
    editor = name;
    video = mediaKey;
    sharePosition();
  }

  Map<String, Object?> get _position => {
    'id': avatarId,
    'step': step,
    'editor': editor,
    'video': video,
    'start': startMs,
    'end': endMs,
    'poster': posterMs,
  };

  Future<bool> save() => _prefs.setString(
    _key,
    jsonEncode({..._position, 'open': open, 'modified': _modified}),
  );

  // Publish completed gestures and step changes. While dragging, save locally.
  void sharePosition() {
    final position = _position;
    final signature = jsonEncode(position);
    if (signature == _lastShared) {
      unawaited(save());
      return;
    }
    _lastShared = signature;
    _modified = DateTime.now().microsecondsSinceEpoch;
    final checkpoint = {...position, 'modified': _modified};
    unawaited(save());
    if (_optional) return;
    _writes = _writes
        .then((_) async {
          if (currentOwnerLogin() != _owner || _lastShared != signature) return;
          final db = FirebaseFirestore.instance;
          final profile = db.collection('users').doc(_owner.uid);
          await db.runTransaction((tx) async {
            final data = (await tx.get(profile)).data();
            if (data?['activeAvatarGuideId'] == avatarId &&
                _lastShared == signature) {
              tx.update(profile, {checkpointField: checkpoint});
            }
          });
        })
        .catchError((Object error) {
          if (_lastShared == signature) _lastShared = null;
        });
  }

  Future<bool> clear() => _prefs.remove(_key);
}
