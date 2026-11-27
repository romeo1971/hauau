import 'dart:typed_data';

import '../models/media_models.dart';

class AudioCoverConflict implements Exception {
  final int? slot;
  const AudioCoverConflict([this.slot]);

  @override
  String toString() => slot == null
      ? 'Die Audiodatei wurde zwischenzeitlich geändert oder entfernt.'
      : 'Cover ${slot! + 1} wurde zwischenzeitlich geändert.';
}

/// Each edit retains its private object names and acknowledged transfers on retry.
class AudioCoverReplacement {
  final Uint8List bytes;
  final double aspectRatio;
  String? revision;
  bool imageTransferred = false;
  bool thumbTransferred = false;
  AudioCoverImage? uploaded;

  AudioCoverReplacement(this.bytes, this.aspectRatio);
}

class AudioCoverDraft {
  final List<AudioCoverImage> baseline;
  final _changes = <int, AudioCoverReplacement?>{};

  AudioCoverDraft(List<AudioCoverImage> covers)
    : baseline = List.unmodifiable(covers);

  bool get isChanged => _changes.isNotEmpty;
  Uint8List? bytesAt(int index) => _changes[index]?.bytes;

  AudioCoverImage? at(int index) {
    if (!_changes.containsKey(index)) {
      return baseline.where((c) => c.index == index).firstOrNull;
    }
    final change = _changes[index];
    return change == null
        ? null
        : AudioCoverImage(
            index: index,
            aspectRatio: change.aspectRatio,
            url: '',
            thumbUrl: '',
          );
  }

  void replace(int index, Uint8List bytes, double aspectRatio) {
    _changes[index] = AudioCoverReplacement(bytes, aspectRatio);
  }

  void remove(int index) {
    if (baseline.any((c) => c.index == index)) {
      _changes[index] = null;
    } else {
      _changes.remove(index);
    }
  }

  Future<List<AudioCoverImage>> save({
    required Future<AudioCoverImage> Function(
      int index,
      AudioCoverReplacement change,
    )
    upload,
    required Future<List<AudioCoverImage>> Function(
      Map<int, AudioCoverImage?> edits,
    )
    commit,
  }) async {
    if (!isChanged) return baseline;
    final edits = <int, AudioCoverImage?>{};
    for (final entry in _changes.entries) {
      final change = entry.value;
      edits[entry.key] = change == null
          ? null
          : change.uploaded ??= await upload(entry.key, change);
    }
    return commit(edits);
  }

  /// Called inside the Firestore transaction. Preserve the raw representation of
  /// untouched slots, including fields introduced by other client versions.
  List<dynamic> merge(Object? field, Map<int, AudioCoverImage?> edits) {
    if (field != null && field is! List) throw const AudioCoverConflict();
    final rows = List<dynamic>.of(
      (field as List?) ?? baseline.map((c) => c.toMap()),
    );
    var changed = false;
    for (final entry in edits.entries) {
      final index = entry.key;
      final target = entry.value;
      final positions = [
        for (var i = 0; i < rows.length; i++)
          if (rows[i] is Map && ((rows[i] as Map)['index'] ?? 0) == index) i,
      ];
      if (positions.length > 1) throw AudioCoverConflict(index);
      final position = positions.firstOrNull;
      final current = position == null
          ? null
          : AudioCoverImage.fromMap(
              Map<String, dynamic>.from(rows[position] as Map),
            );
      final original = baseline.where((c) => c.index == index).firstOrNull;
      if (_same(current, target)) continue; // Lost acknowledgement.
      if (!_same(current, original)) throw AudioCoverConflict(index);
      changed = true;
      if (target == null) {
        if (position != null) rows.removeAt(position);
      } else if (position == null) {
        rows.add(target.toMap());
      } else {
        rows[position] = {...rows[position] as Map, ...target.toMap()};
      }
    }
    return !changed && field is List ? field : rows;
  }

  static bool _same(AudioCoverImage? a, AudioCoverImage? b) =>
      a?.url == b?.url &&
      a?.thumbUrl == b?.thumbUrl &&
      a?.aspectRatio == b?.aspectRatio &&
      a?.index == b?.index;
}
