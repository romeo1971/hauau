import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter/foundation.dart';

/// Shared by the profile, photo guide and crop editor for one owner session.
class AvatarInfoDraft extends ChangeNotifier {
  AvatarInfoDraft(this._ref, this._isCurrent);
  final DocumentReference<Map<String, dynamic>> _ref;
  final bool Function() _isCurrent;
  static const textFields = [
    'shortBio',
    'sport',
    'animal',
    'future',
    'charity',
  ];
  final _edits = <String, Object>{};
  Map<String, Object> _saved = {};
  bool ready = false;
  bool saving = false;
  bool failed = false;
  bool _closed = false;

  String text(String key) => (_edits[key] ?? _saved[key] ?? '') as String;
  List<String> get favorites =>
      (_edits['favorites'] ?? _saved['favorites'] ?? const <String>[])
          as List<String>;
  bool get dirty => _edits.isNotEmpty;

  void accept(Map<String, dynamic> avatar) {
    if (avatar['deleting'] == true) {
      ready = false;
      failed = true;
      notifyListeners();
      return;
    }
    final topics = avatar['chatAdTopics'];
    final data = topics is Map ? topics : const {};
    final selected = data['favorites'];
    final next = <String, Object>{
      for (final key in textFields)
        key: switch (key == 'shortBio' ? avatar[key] : data[key]) {
          String value => value,
          _ => '',
        },
      'favorites': selected is List
          ? selected.whereType<String>().toList()
          : <String>[],
    };
    final changed =
        !ready || next.keys.any((key) => !_same(next[key], _saved[key]));
    if (!changed) return;
    _saved = next;
    ready = true;
    _edits.removeWhere((key, value) => _same(value, next[key]));
    notifyListeners();
  }

  bool _same(Object? a, Object? b) =>
      a is List<String> && b is List<String> ? listEquals(a, b) : a == b;

  void edit(String key, Object value) {
    if (!ready || saving || !_isCurrent()) return;
    if (_same(value, _saved[key])) {
      _edits.remove(key);
    } else {
      _edits[key] = value;
    }
    failed = false;
    notifyListeners();
  }

  Future<void> save() async {
    if (!ready || saving || !dirty || !_isCurrent()) return;
    final before = _saved;
    final changes = _edits.map(
      (key, value) => MapEntry(key, value is String ? value.trim() : value),
    );
    saving = true;
    failed = false;
    notifyListeners();
    try {
      await _ref.update({
        for (final entry in changes.entries)
          (entry.key == 'shortBio' ? entry.key : 'chatAdTopics.${entry.key}'):
              entry.value,
        'updatedAt': DateTime.now().millisecondsSinceEpoch,
      });
      if (_closed || !_isCurrent()) return;
      // A newer confirmed snapshot can arrive while the write is completing.
      _saved = {
        ..._saved,
        for (final key in changes.keys)
          if (_same(before[key], _saved[key])) key: changes[key]!,
      };
      _edits.clear();
    } catch (_) {
      if (!_closed && _isCurrent()) failed = true;
    } finally {
      if (!_closed) {
        saving = false;
        notifyListeners();
      }
    }
  }

  @override
  void dispose() {
    _closed = true;
    super.dispose();
  }
}
