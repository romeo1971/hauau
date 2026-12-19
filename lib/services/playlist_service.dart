import 'owner_storage.dart';
import 'package:flutter/foundation.dart' show mapEquals;
import 'package:cloud_firestore/cloud_firestore.dart';
import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';
import 'package:firebase_storage/firebase_storage.dart';
import 'package:image/image.dart' as img;
import '../models/playlist_models.dart';
import 'avatar_section_session.dart';

class PlaylistCoverFiles {
  const PlaylistCoverFiles();

  Future<String> upload(
    String path,
    Uint8List bytes,
    String contentType,
  ) async {
    final ref = FirebaseStorage.instance.ref(path);
    await ref.putOwnerData(bytes, SettableMetadata(contentType: contentType));
    return ref.getDownloadURL();
  }

  Future<void> discard(String path) =>
      FirebaseStorage.instance.ref(path).delete();
}

class PlaylistService {
  PlaylistService([
    FirebaseFirestore? firestore,
    this._coverFiles = const PlaylistCoverFiles(),
  ]) : _fs = firestore ?? FirebaseFirestore.instance;
  final FirebaseFirestore _fs;
  final PlaylistCoverFiles _coverFiles;

  CollectionReference<Map<String, dynamic>> _col(String avatarId) =>
      _fs.collection('avatars').doc(avatarId).collection('playlists');

  Future<Map<String, dynamic>?> playlistFields(
    String avatarId,
    String playlistId, {
    AvatarSectionSession? visit,
  }) async {
    if (visit != null && visit.hasLiveOwner) {
      for (final key in ['playlists/ordered', 'playlists/unordered']) {
        if (!visit.hasLiveRows(key)) continue;
        final docs = visit.loadedRows(key)?.docs;
        final found = docs?.where((doc) => doc.id == playlistId).firstOrNull;
        if (found != null) return found.data();
      }
      final col = _col(avatarId);
      final query = col.where(FieldPath.documentId, isEqualTo: playlistId);
      final rows = await visit.rows('${col.path}/id/$playlistId', query);
      return rows.docs.firstOrNull?.data();
    }
    return (await _col(avatarId).doc(playlistId).get()).data();
  }

  Future<Playlist?> getOne(
    String avatarId,
    String playlistId, {
    AvatarSectionSession? visit,
  }) async {
    final data = await playlistFields(avatarId, playlistId, visit: visit);
    if (data == null) return null;
    try {
      return _readPlaylist(data, avatarId, playlistId);
    } catch (_) {
      return null;
    }
  }

  Future<List<Playlist>> list(
    String avatarId, {
    AvatarSectionSession? visit,
    bool fresh = false,
    bool refresh = false,
  }) async {
    Future<QuerySnapshot<Map<String, dynamic>>> read(
      String key,
      Query<Map<String, dynamic>> query,
    ) => visit == null
        ? query.get()
        : visit.rows(
            key,
            query,
            fresh: fresh || (refresh && !visit.hasLiveRows(key)),
            onConfirmed: (snapshot) => visit.galleryCache.savePlaylists(
              _decodeList(snapshot, avatarId),
            ),
          );
    QuerySnapshot<Map<String, dynamic>> qs;
    try {
      final query = _col(
        avatarId,
      ).orderBy('createdAt', descending: true).limit(200);
      qs = await read(
        'playlists/ordered',
        query,
      ).timeout(const Duration(seconds: 8));
    } catch (_) {
      // Fallback: ohne Sortierung laden (z. B. wenn Feldtypen inkonsistent sind)
      final query = _col(avatarId).limit(200);
      qs = await read(
        'playlists/unordered',
        query,
      ).timeout(const Duration(seconds: 8));
    }

    return _decodeList(qs, avatarId);
  }

  List<Playlist>? cachedList(AvatarSectionSession visit) {
    if (!visit.hasLiveOwner) return null;
    final rows =
        visit.loadedRows('playlists/ordered') ??
        visit.loadedRows('playlists/unordered');
    return rows == null
        ? visit.galleryCache.playlists
        : _decodeList(rows, visit.avatarId);
  }

  List<Playlist> _decodeList(
    QuerySnapshot<Map<String, dynamic>> qs,
    String avatarId,
  ) {
    final List<Playlist> out = [];
    for (final d in qs.docs) {
      try {
        out.add(_readPlaylist(d.data(), avatarId, d.id));
      } catch (_) {
        // Ungültiges Dokument überspringen
        continue;
      }
    }
    return out;
  }

  // Diagnose: Playlists validieren (liefert Liste von {id, problems})
  Future<List<Map<String, dynamic>>> validate(String avatarId) async {
    final qs = await _col(
      avatarId,
    ).limit(500).get().timeout(const Duration(seconds: 8));
    final List<Map<String, dynamic>> issues = [];
    for (final d in qs.docs) {
      try {
        final data = d.data();
        final problems = _validatePlaylistMap(
          data,
          expectedAvatarId: avatarId,
          docId: d.id,
        );
        if (problems.isNotEmpty) {
          issues.add({
            'id': data['id'] ?? d.id,
            'docId': d.id,
            'problems': problems,
          });
        }
      } catch (e) {
        issues.add({
          'id': d.id,
          'docId': d.id,
          'problems': ['Exception: $e'],
        });
      }
    }
    return issues;
  }

  List<String> _validatePlaylistMap(
    Map<String, dynamic> m, {
    required String expectedAvatarId,
    required String docId,
  }) {
    final List<String> problems = [];
    String? asString(dynamic v) => v is String ? v : null;
    int? asInt(dynamic v) {
      if (v is num) return v.toInt();
      if (v is String) return int.tryParse(v);
      return null;
    }

    final id = asString(m['id']);
    final avatarId = asString(m['avatarId']);
    final name = asString(m['name']);
    if (id == null || id.isEmpty) problems.add('id fehlt/leer');
    if (id != null && id.isNotEmpty && id != docId) {
      problems.add('id ungleich Dokument-ID');
    }
    if (avatarId == null || avatarId.isEmpty) {
      problems.add('avatarId fehlt/leer');
    } else if (expectedAvatarId.isNotEmpty && avatarId != expectedAvatarId) {
      problems.add('avatarId ungleich erwartetem Avatar');
    }
    if (name == null || name.trim().isEmpty) problems.add('name fehlt/leer');

    final ws = m['weeklySchedules'];
    if (ws != null && ws is List) {
      for (int i = 0; i < ws.length; i++) {
        final e = ws[i];
        if (e is! Map) {
          problems.add('weekly[$i] kein Objekt');
          continue;
        }
        final weekday = asInt(e['weekday']);
        if (weekday == null || weekday < 1 || weekday > 7) {
          problems.add('weekly[$i].weekday ungültig: $weekday');
        }
        final ts = e['timeSlots'];
        if (ts is List) {
          for (int j = 0; j < ts.length; j++) {
            final idx = asInt(ts[j]);
            if (idx == null || idx < 0 || idx >= TimeSlot.values.length) {
              problems.add('weekly[$i].timeSlots[$j] ungültig: $idx');
            }
          }
        } else if (ts != null) {
          problems.add('weekly[$i].timeSlots kein Array');
        }
      }
    } else if (ws != null) {
      problems.add('weeklySchedules kein Array');
    }

    final ss = m['specialSchedules'];
    if (ss != null && ss is List) {
      for (int i = 0; i < ss.length; i++) {
        final e = ss[i];
        if (e is! Map) {
          problems.add('special[$i] kein Objekt');
          continue;
        }
        final start = asInt(e['startDate']);
        final end = asInt(e['endDate']);
        if (start == null || start <= 0) {
          problems.add('special[$i].startDate ungültig: $start');
        }
        if (end == null || end <= 0) {
          problems.add('special[$i].endDate ungültig: $end');
        }
        if (start != null && end != null && end < start) {
          problems.add('special[$i].endDate < startDate');
        }
        final ts = e['timeSlots'];
        if (ts is List) {
          for (int j = 0; j < ts.length; j++) {
            final idx = asInt(ts[j]);
            if (idx == null || idx < 0 || idx >= TimeSlot.values.length) {
              problems.add('special[$i].timeSlots[$j] ungültig: $idx');
            }
          }
        } else if (ts != null) {
          problems.add('special[$i].timeSlots kein Array');
        }
      }
    } else if (ss != null) {
      problems.add('specialSchedules kein Array');
    }

    final sm = m['scheduleMode'];
    if (sm != null && sm != 'weekly' && sm != 'special') {
      problems.add('scheduleMode ungültig: $sm');
    }

    final tg = m['targeting'];
    if (tg != null && tg is! Map) {
      problems.add('targeting kein Objekt');
    }

    return problems;
  }

  Future<Map<String, dynamic>> repair(String avatarId, String docId) async {
    final ref = _col(avatarId).doc(docId);
    return _fs.runTransaction((tx) async {
      final data = (await tx.get(ref)).data();
      if (data == null) return {'status': 'missing', 'docId': docId};
      final patch = <String, dynamic>{
        if (data['id'] != docId) 'id': docId,
        if (data['avatarId'] != avatarId) 'avatarId': avatarId,
        if (data['name'] is! String || (data['name'] as String).trim().isEmpty)
          'name': _fallbackName(docId),
      };
      // Swapped, valid boundaries can be corrected without dropping a row or its metadata.
      final specials = data['specialSchedules'];
      if (specials is List) {
        final rows = List<dynamic>.of(specials);
        for (var i = 0; i < rows.length; i++) {
          final row = rows[i];
          if (row is! Map) continue;
          final start = int.tryParse('${row['startDate']}');
          final end = int.tryParse('${row['endDate']}');
          if (start != null && end != null && end > 0 && start > end) {
            rows[i] = {...row, 'startDate': end, 'endDate': start};
            patch['specialSchedules'] = rows;
          }
        }
      }
      final unresolved = _validatePlaylistMap(
        {...data, ...patch},
        expectedAvatarId: avatarId,
        docId: docId,
      );
      if (patch.isNotEmpty) {
        tx.update(ref, {
          ...patch,
          'updatedAt': DateTime.now().millisecondsSinceEpoch,
        });
      }
      return {
        'status': unresolved.isEmpty ? 'fixed' : 'unresolved',
        'docId': docId,
        'fixes': patch.keys.toList(),
        'problems': unresolved,
      };
    });
  }

  String _fallbackName(String id) =>
      'Untitled ${id.length <= 6 ? id : id.substring(0, 6)}';

  Playlist _readPlaylist(
    Map<String, dynamic> data,
    String avatarId,
    String docId,
  ) {
    final name = data['name'];
    final specials = <Map<String, dynamic>>[];
    final stored = data['specialSchedules'];
    if (stored is List) {
      for (final row in stored.whereType<Map>()) {
        final parsed = SpecialSchedule.fromMap(Map<String, dynamic>.from(row));
        if (parsed.startDate > 0 && parsed.endDate > 0) {
          specials.add(parsed.toMap());
        }
      }
    }
    int timestamp(dynamic value) {
      if (value is Timestamp) return value.millisecondsSinceEpoch;
      if (value is num) return value.toInt();
      return int.tryParse('$value') ?? DateTime.now().millisecondsSinceEpoch;
    }

    return Playlist.fromMap({
      ...data,
      'id': docId,
      'avatarId': avatarId,
      'name': name is String && name.trim().isNotEmpty
          ? name
          : _fallbackName(docId),
      'createdAt': timestamp(data['createdAt']),
      'updatedAt': timestamp(data['updatedAt']),
      'weeklySchedules': [
        if (data['weeklySchedules'] is List)
          for (final row in (data['weeklySchedules'] as List).whereType<Map>())
            Map<String, dynamic>.from(row),
      ],
      'specialSchedules': specials,
    });
  }

  String newPlaylistId(String avatarId) => _col(avatarId).doc().id;

  Future<Playlist> create(
    String avatarId, {
    required String name,
    int showAfterSec = 0,
    String? playlistId,
    bool retry = false,
  }) async {
    final ref = _col(avatarId).doc(playlistId);
    final now = DateTime.now().millisecondsSinceEpoch;
    final p = Playlist(
      id: ref.id,
      avatarId: avatarId,
      name: name,
      showAfterSec: showAfterSec,
      createdAt: now,
      updatedAt: now,
    );
    if (retry) {
      // Eine verlorene Bestätigung darf spätere Änderungen nicht überschreiben.
      return _fs.runTransaction((tx) async {
        final saved = (await tx.get(ref)).data();
        if (saved != null) return _readPlaylist(saved, avatarId, ref.id);
        tx.set(ref, p.toMap());
        return p;
      });
    }
    await ref.set(p.toMap());
    return p;
  }

  Future<Playlist> replaceCover(
    Playlist playlist,
    Uint8List cropped,
    String fileName,
  ) async {
    final decoded = img.decodeImage(cropped);
    if (decoded == null) throw const FormatException('Ungültiges Cover-Bild.');
    final jpg = img.JpegDecoder().isValidFile(cropped);
    final cover = jpg || img.PngDecoder().isValidFile(cropped)
        ? cropped
        : img.encodePng(decoded);
    final thumbnail = img.encodeJpg(
      img.copyResize(decoded, width: 360),
      quality: 70,
    );
    final revision = _col(playlist.avatarId).doc().id;
    final directory =
        'avatars/${playlist.avatarId}/playlists/${playlist.id}/covers/$revision';
    final staged = <String>[];
    var unpublished = true;
    try {
      final path = '$directory/cover.${jpg ? 'jpg' : 'png'}';
      staged.add(path);
      final url = await _coverFiles.upload(
        path,
        cover,
        jpg ? 'image/jpeg' : 'image/png',
      );
      final thumbPath = '$directory/thumb.jpg';
      staged.add(thumbPath);
      final thumb = await _coverFiles.upload(
        thumbPath,
        thumbnail,
        'image/jpeg',
      );
      // A lost commit acknowledgement may mean both files are already live.
      unpublished = false;
      final published = await _publishCover(
        playlist,
        revision,
        url: url,
        thumbnail: thumb,
        fileName: fileName,
      );
      if (published == null) {
        unpublished = true;
        throw StateError('Playlist-Cover wurde inzwischen geändert.');
      }
      return published;
    } finally {
      if (unpublished) {
        for (final path in staged) {
          try {
            await _coverFiles.discard(path);
          } catch (_) {
            // A failed cleanup leaves only this attempt's private staging path.
          }
        }
      }
    }
  }

  Future<Playlist> removeCover(Playlist playlist) async {
    final revision = _col(playlist.avatarId).doc().id;
    final published = await _publishCover(playlist, revision);
    if (published == null) {
      throw StateError('Playlist-Cover wurde inzwischen geändert.');
    }
    return published;
  }

  Future<Playlist?> _publishCover(
    Playlist playlist,
    String revision, {
    String? url,
    String? thumbnail,
    String? fileName,
  }) async {
    final ref = _col(playlist.avatarId).doc(playlist.id);
    bool matchesAttempt(Map<String, dynamic> data) =>
        data['coverRevision'] == revision &&
        data['coverImageUrl'] == url &&
        data['coverThumbUrl'] == thumbnail &&
        data['coverOriginalFileName'] == fileName;
    Map<String, dynamic>? committed;
    try {
      await _fs.runTransaction<void>((tx) async {
        committed = null;
        final data = (await tx.get(ref)).data();
        if (data == null) return;
        if (matchesAttempt(data)) {
          committed = data;
          return;
        }
        if (data['coverRevision'] != playlist.coverRevision ||
            data['coverImageUrl'] != playlist.coverImageUrl ||
            data['coverThumbUrl'] != playlist.coverThumbUrl ||
            data['coverOriginalFileName'] != playlist.coverOriginalFileName) {
          return;
        }
        final updatedAt = DateTime.now().millisecondsSinceEpoch;
        tx.update(ref, {
          'coverRevision': revision,
          'coverImageUrl': url ?? FieldValue.delete(),
          'coverThumbUrl': thumbnail ?? FieldValue.delete(),
          'coverOriginalFileName': fileName ?? FieldValue.delete(),
          'updatedAt': updatedAt,
        });
        committed = {
          ...data,
          'coverRevision': revision,
          'coverImageUrl': url,
          'coverThumbUrl': thumbnail,
          'coverOriginalFileName': fileName,
          'updatedAt': updatedAt,
        };
      });
    } catch (error, stack) {
      if (committed == null) rethrow;
      // The transaction may have reached the server before its reply was lost.
      final latest = (await ref.get(
        const GetOptions(source: Source.server),
      )).data();
      if (latest == null || !matchesAttempt(latest)) {
        Error.throwWithStackTrace(error, stack);
      }
      committed = latest;
    }
    final data = committed;
    return data == null
        ? null
        : _readPlaylist(data, playlist.avatarId, playlist.id);
  }

  Future<void> updateScheduler(
    Playlist playlist,
    Map<String, dynamic> previous,
    Map<String, dynamic> draft, {
    Map<String, dynamic>? storedFields,
  }) async {
    final patch = <String, dynamic>{};
    for (final entry in draft.entries) {
      final key = entry.key;
      final value = entry.value;
      if (jsonEncode(previous[key]) == jsonEncode(value)) continue;
      if (key == 'targeting' && value is Map && previous[key] is Map) {
        final old = previous[key] as Map;
        for (final field in {...old.keys, ...value.keys}) {
          if (old[field] != value[field]) {
            patch['targeting.$field'] = value[field] ?? FieldValue.delete();
          }
        }
      } else {
        patch[key] = value ?? FieldValue.delete();
      }
    }
    if (patch.isEmpty) return;
    patch['updatedAt'] = DateTime.now().millisecondsSinceEpoch;
    final ref = _col(playlist.avatarId).doc(playlist.id);
    final arrays = [
      'weeklySchedules',
      'specialSchedules',
    ].where(patch.containsKey).toList();
    await _fs.runTransaction((tx) async {
      final data = (await tx.get(ref)).data();
      if (data == null) throw StateError('Playlist fehlt.');
      final fields = {...patch};
      dynamic baseline(String key) => storedFields?.containsKey(key) == true
          ? storedFields![key]
          : previous[key];
      void guard(dynamic current, dynamic before, dynamic next) {
        if (current != before && current != next) {
          throw StateError('Playlist wurde inzwischen geändert.');
        }
      }

      for (final key in ['name', 'priority', 'scheduleMode', 'highlightTag']) {
        if (!patch.containsKey(key)) continue;
        final stored = data[key];
        final current = key == 'priority' && stored is String
            ? int.tryParse(stored)
            : stored;
        guard(current, baseline(key), draft[key]);
      }
      if (patch.containsKey('targeting') ||
          patch.keys.any((key) => key.startsWith('targeting.'))) {
        final current = data['targeting'];
        final old = baseline('targeting');
        final next = draft['targeting'];
        if (current != null && current is! Map) {
          throw StateError('Ungültige Zielgruppe.');
        }
        if (patch.containsKey('targeting')) {
          // Enabling or disabling touches the whole group. Never erase fields
          // from a concurrently created or edited group.
          if (!mapEquals(current as Map?, old as Map?) &&
              !mapEquals(current, next as Map?)) {
            throw StateError('Zielgruppe wurde inzwischen geändert.');
          }
        } else {
          if (current is! Map || old is! Map || next is! Map) {
            throw StateError('Zielgruppe wurde inzwischen entfernt.');
          }
          for (final key in patch.keys.where(
            (k) => k.startsWith('targeting.'),
          )) {
            final field = key.substring('targeting.'.length);
            guard(current[field], old[field], next[field]);
          }
        }
      }
      for (final key in arrays) {
        final stored = data[key];
        if (stored != null && stored is! List) {
          throw StateError('Ungültige Playlist-Termine.');
        }
        String rowKey(Map row) => key == 'weeklySchedules'
            ? '${row['weekday']}'
            : '${row['startDate']}:${row['endDate']}';
        Map<String, Map> byKey(List rows) => {
          for (final row in rows.whereType<Map>()) rowKey(row): row,
        };
        final before = byKey(previous[key] as List);
        final after = byKey(draft[key] as List);
        final changed = {
          ...before.keys,
          ...after.keys,
        }.where((k) => jsonEncode(before[k]) != jsonEncode(after[k])).toSet();
        final rows = <dynamic>[];
        final applied = <String>{};
        for (final row in (stored as List? ?? [])) {
          if (row is! Map) {
            rows.add(row);
            continue;
          }
          final entries = key == 'specialSchedules'
              ? _splitChangedSpecial(row, changed, before, after)
              : [row];
          for (final entry in entries) {
            final k = rowKey(entry);
            if (!changed.contains(k)) {
              rows.add(entry);
              continue;
            }
            if (!applied.add(k)) {
              throw StateError('Mehrdeutiger Playlist-Termin.');
            }
            final replacement = after[k];
            final storedSlots = entry['timeSlots'];
            final current = storedSlots is List
                ? (storedSlots.map((v) => int.tryParse('$v') ?? -1).toList()
                    ..sort())
                : storedSlots;
            final oldSlots = before[k]?['timeSlots'] ?? const [];
            // A historical weekly entry with no slots runs all day.
            final legacyDay =
                key == 'weeklySchedules' &&
                (current == null || current is List && current.isEmpty) &&
                jsonEncode(oldSlots) ==
                    jsonEncode(
                      TimeSlot.values.map((slot) => slot.index).toList(),
                    );
            if (!legacyDay &&
                jsonEncode(current ?? const []) != jsonEncode(oldSlots) &&
                jsonEncode(current) != jsonEncode(replacement?['timeSlots'])) {
              throw StateError('Playlist-Termin wurde inzwischen geändert.');
            }
            if (replacement != null) rows.add({...entry, ...replacement});
          }
        }
        for (final k in changed.difference(applied).where(after.containsKey)) {
          if (before.containsKey(k)) {
            throw StateError('Playlist-Termin fehlt inzwischen.');
          }
          rows.add(after[k]);
        }
        fields[key] = rows;
      }
      tx.update(ref, fields);
    });
  }

  // Legacy special dates can span several days. Split only the days actually
  // edited in the scheduler and retain the original boundaries on both sides.
  List<Map> _splitChangedSpecial(
    Map row,
    Set<String> changed,
    Map<String, Map> before,
    Map<String, Map> after,
  ) {
    final start = int.tryParse('${row['startDate']}');
    final end = int.tryParse('${row['endDate']}');
    if (start == null ||
        end == null ||
        start > end ||
        changed.contains('$start:$end')) {
      return [row];
    }
    final days =
        changed
            .map((k) => (before[k] ?? after[k])!)
            .where(
              (day) =>
                  (day['startDate'] as int) <= end &&
                  (day['endDate'] as int) >= start,
            )
            .toList()
          ..sort(
            (a, b) => (a['startDate'] as int).compareTo(b['startDate'] as int),
          );
    if (days.isEmpty) return [row];
    final segments = <Map>[];
    var cursor = start;
    for (final day in days) {
      final dayStart = day['startDate'] as int, dayEnd = day['endDate'] as int;
      if (cursor < dayStart) {
        segments.add({...row, 'startDate': cursor, 'endDate': dayStart - 1});
      }
      segments.add({...row, 'startDate': dayStart, 'endDate': dayEnd});
      cursor = dayEnd + 1;
    }
    if (cursor <= end) {
      segments.add({...row, 'startDate': cursor, 'endDate': end});
    }
    return segments;
  }

  Future<void> setTimelineSplitRatio(
    String avatarId,
    String playlistId,
    double ratio,
  ) async {
    final r = ratio.clamp(0.1, 0.9);
    await _col(avatarId).doc(playlistId).set({
      'timelineSplitRatio': (r as num).toDouble(),
      'updatedAt': DateTime.now().millisecondsSinceEpoch,
    }, SetOptions(merge: true));
  }

  // Hilfsfunktion: Prüfen, ob Playlist jetzt aktiv ist
  bool isActiveNow(Playlist p, DateTime now) {
    final weekday = now.weekday; // 1=Mo .. 7=So
    final hour = now.hour;

    // Bestimme aktuelles Zeitfenster
    TimeSlot? currentSlot;
    if (hour >= 3 && hour < 6) {
      currentSlot = TimeSlot.earlyMorning;
    } else if (hour >= 6 && hour < 11) {
      currentSlot = TimeSlot.morning;
    } else if (hour >= 11 && hour < 14) {
      currentSlot = TimeSlot.noon;
    } else if (hour >= 14 && hour < 18) {
      currentSlot = TimeSlot.afternoon;
    } else if (hour >= 18 && hour < 23) {
      currentSlot = TimeSlot.evening;
    } else {
      currentSlot = TimeSlot.night; // 23-3
    }

    // 1. Prüfe Sondertermine (überschreiben weekly)
    final nowMs = now.millisecondsSinceEpoch;
    for (final special in p.specialSchedules) {
      if (nowMs >= special.startDate && nowMs <= special.endDate) {
        return special.timeSlots.contains(currentSlot);
      }
    }

    // 2. Prüfe wöchentlichen Scheduler
    for (final weekly in p.weeklySchedules) {
      if (weekly.weekday == weekday && weekly.timeSlots.contains(currentSlot)) {
        return true;
      }
    }

    return false;
  }

  Future<void> delete(String avatarId, String id) => deleteDeep(avatarId, id);

  // Löscht Playlist inklusive zugehöriger Subcollections (nur Verlinkungen):
  // - timelineAssets
  // - timelineItems
  // - items (älterer Typ)
  // Medien selbst werden NICHT gelöscht.
  Future<void> deleteDeep(String avatarId, String id) async {
    // Published URLs may also be used by the gallery, another playlist or a
    // historical document. Only private, unpublished upload attempts own files.
    // Block new links before enumerating. A second confirmed delete may
    // take over a crashed attempt, but cannot remove a recreated playlist.
    final parent = _col(avatarId).doc(id);
    final token = _col(avatarId).doc().id;
    final found = await _fs.runTransaction((tx) async {
      if (!(await tx.get(parent)).exists) return false;
      tx.update(parent, {'deletingLinks': token});
      return true;
    });
    if (!found) return;
    try {
      final children = await Future.wait([
        _assetsCol(avatarId, id).get(const GetOptions(source: Source.server)),
        _tItemsCol(avatarId, id).get(const GetOptions(source: Source.server)),
        _itemsCol(avatarId, id).get(const GetOptions(source: Source.server)),
      ]);
      await _fs.runTransaction((tx) async {
        final current = await tx.get(parent);
        if (!current.exists) return;
        if (current.data()?['deletingLinks'] != token) {
          throw StateError('Playlist wurde inzwischen geändert.');
        }
        for (final snapshot in children) {
          for (final doc in snapshot.docs) {
            tx.delete(doc.reference);
          }
        }
        tx.delete(parent);
      });
    } catch (_) {
      await _fs.runTransaction((tx) async {
        if ((await tx.get(parent)).data()?['deletingLinks'] == token) {
          tx.update(parent, {'deletingLinks': FieldValue.delete()});
        }
      });
      rethrow;
    }
  }

  // --- Timeline Assets / Items ---
  CollectionReference<Map<String, dynamic>> _assetsCol(
    String avatarId,
    String playlistId,
  ) => _fs
      .collection('avatars')
      .doc(avatarId)
      .collection('playlists')
      .doc(playlistId)
      .collection('timelineAssets');

  CollectionReference<Map<String, dynamic>> _tItemsCol(
    String avatarId,
    String playlistId,
  ) => _fs
      .collection('avatars')
      .doc(avatarId)
      .collection('playlists')
      .doc(playlistId)
      .collection('timelineItems');

  Future<List<Map<String, dynamic>>> listAssets(
    String avatarId,
    String playlistId, {
    AvatarSectionSession? visit,
    bool fresh = false,
  }) => listMediaLinks(avatarId, playlistId, visit: visit, fresh: fresh);

  Future<List<Map<String, dynamic>>> listMediaLinks(
    String avatarId,
    String playlistId, {
    bool legacy = false,
    AvatarSectionSession? visit,
    bool fresh = false,
  }) async {
    final col = legacy
        ? _itemsCol(avatarId, playlistId)
        : _assetsCol(avatarId, playlistId);
    final qs = await (visit?.rows(col.path, col, fresh: fresh) ?? col.get());
    return qs.docs.map((d) => {...d.data(), 'id': d.id}).toList();
  }

  Future<void> changeAsset(
    String avatarId,
    String playlistId,
    Map<String, dynamic> asset, {
    required bool remove,
    bool legacy = false,
  }) async {
    final col = legacy
        ? _itemsCol(avatarId, playlistId)
        : _assetsCol(avatarId, playlistId);
    final ref = col.doc(asset['id'] as String);
    await _fs.runTransaction((tx) async {
      final current = (await tx.get(ref)).data();
      if (current == null) {
        if (!remove) tx.set(ref, asset);
        return;
      }
      // A concurrent edit can reuse the same historical key for a different file.
      for (final field in ['mediaId', 'type', 'mediaType', 'mediaDocumentId']) {
        if (current[field] != asset[field]) {
          throw StateError('Playlist-Asset wurde inzwischen geändert.');
        }
      }
      if (remove) tx.delete(ref);
    });
  }

  Future<List<Map<String, dynamic>>> listTimelineItems(
    String avatarId,
    String playlistId, {
    AvatarSectionSession? visit,
  }) async {
    final col = _tItemsCol(avatarId, playlistId);
    final query = col.orderBy('order');
    final qs = await (visit?.rows('${col.path}/ordered', query) ?? query.get());
    return qs.docs.map((d) => {...d.data(), 'id': d.id}).toList();
  }

  Future<void> updateTimelineEntry(
    String avatarId,
    String playlistId,
    String entryId,
    Map<String, dynamic> fields,
  ) => _tItemsCol(avatarId, playlistId).doc(entryId).update(fields);

  Future<void> writeTimelineItems(
    String avatarId,
    String playlistId,
    List<Map<String, dynamic>> items, {
    required Set<String> previousIds,
  }) async {
    final collection = _tItemsCol(avatarId, playlistId);
    final batch = _fs.batch();
    final remaining = Set.of(previousIds);
    for (var i = 0; i < items.length; i++) {
      final item = items[i];
      final id = item['id'] as String;
      final values = {...item, 'order': i};
      if (remaining.remove(id)) {
        // A reorder must preserve concurrent activity, timing and asset changes.
        batch.update(collection.doc(id), {
          'order': i,
          if (item['startSec'] != null) ...{
            'startSec': item['startSec'],
            'timeStartzeit': item['startSec'],
          },
        });
      } else {
        batch.set(collection.doc(id), values, SetOptions(merge: true));
      }
    }
    for (final id in remaining) {
      batch.delete(collection.doc(id));
    }
    await batch.commit();
  }

  // Items
  CollectionReference<Map<String, dynamic>> _itemsCol(
    String avatarId,
    String playlistId,
  ) => _fs
      .collection('avatars')
      .doc(avatarId)
      .collection('playlists')
      .doc(playlistId)
      .collection('items');

  Future<List<PlaylistItem>> listItems(
    String avatarId,
    String playlistId, {
    AvatarSectionSession? visit,
    bool fresh = false,
  }) async {
    QuerySnapshot<Map<String, dynamic>> qs;
    final collection = _itemsCol(avatarId, playlistId);
    try {
      final query = collection.orderBy('order');
      qs =
          await (visit?.rows(
                '${collection.path}/ordered',
                query,
                fresh: fresh,
              ) ??
              query.get());
    } catch (_) {
      // Fallback: unsortiert laden, falls Feldtypen inkonsistent sind
      qs =
          await (visit?.rows(collection.path, collection, fresh: fresh) ??
              collection.get());
    }
    final List<PlaylistItem> out = [];
    for (final d in qs.docs) {
      try {
        final m = d.data();
        // Sanitize minimale Felder
        final orderVal = (m['order'] is num)
            ? (m['order'] as num).toInt()
            : (m['order'] is String
                  ? int.tryParse(m['order'] as String) ?? 0
                  : 0);
        out.add(
          PlaylistItem(
            id: (m['id'] as String?) ?? d.id,
            playlistId: (m['playlistId'] as String?) ?? playlistId,
            avatarId: (m['avatarId'] as String?) ?? avatarId,
            mediaId: (m['mediaId'] as String?) ?? '',
            order: orderVal,
          ),
        );
      } catch (_) {
        continue;
      }
    }
    // Stabil sortieren, falls Fallback ohne orderBy war
    out.sort((a, b) => a.order.compareTo(b.order));
    return out;
  }

  Future<void> addItem(
    String avatarId,
    String playlistId,
    String mediaId, {
    required int order,
  }) async {
    final id = _itemsCol(avatarId, playlistId).doc().id;
    final item = PlaylistItem(
      id: id,
      playlistId: playlistId,
      avatarId: avatarId,
      mediaId: mediaId,
      order: order,
    );
    await _itemsCol(avatarId, playlistId).doc(id).set(item.toMap());
  }

  Future<void> setOrder(
    String avatarId,
    String playlistId,
    List<PlaylistItem> items,
  ) async {
    final batch = _fs.batch();
    for (int i = 0; i < items.length; i++) {
      final ref = _itemsCol(avatarId, playlistId).doc(items[i].id);
      batch.set(ref, {
        ...items[i].toMap(),
        'order': i,
      }, SetOptions(merge: true));
    }
    await batch.commit();
  }

  Future<void> deleteItem(
    String avatarId,
    String playlistId,
    String itemId,
  ) async {
    await _itemsCol(avatarId, playlistId).doc(itemId).delete();
  }
}
