import 'dart:async';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:flutter/foundation.dart';

import '../models/media_models.dart';
import 'firebase_storage_service.dart';
import 'media_service.dart';
import 'owner_start_session.dart';

typedef GalleryFileSpace = ({String tier, int bytes, String path, bool locked});

final _paths = Expando<String>();
String galleryStoragePath(AvatarMedia media) =>
    _paths[media] ??= _storagePath(media.url);

String _storagePath(String url) {
  if (url.startsWith('avatars/') || url.startsWith('users/')) return url;
  return FirebaseStorageService.pathFromUrl(url);
}

class GalleryStorageStatus {
  GalleryStorageStatus(Map data)
    : revision = data['storageTierRevision'] as int? ?? 0,
      paidUntil = data['paidUntil'] as int? ?? 0,
      used = {for (final tier in tiers) tier: data['${tier}Bytes'] as int},
      limits = {
        for (final tier in tiers) tier: data['${tier}LimitBytes'] as int,
      },
      files = {
        for (final entry in (data['items'] as Map).entries)
          entry.key as String: (
            tier: entry.value['tier'] as String,
            bytes: entry.value['bytes'] as int,
            path: entry.value['storagePath'] as String,
            locked: entry.value['locked'] == true,
          ),
      } {
    final seen = <String>{};
    for (final entry in files.entries) {
      final item = entry.value;
      if (!tiers.contains(item.tier) || item.path.isEmpty || item.bytes < 0) {
        throw const FormatException('Invalid gallery storage entry');
      }
      if (seen.add(item.path)) {
        final collection = entry.key.split('/').first;
        bytesByCollection[collection] =
            (bytesByCollection[collection] ?? 0) + item.bytes;
      }
    }
  }

  static const tiers = ['basic', 'premium'];
  final int revision, paidUntil;
  final Map<String, int> used, limits;
  final Map<String, GalleryFileSpace> files;
  final bytesByCollection = <String, int>{};

  bool get premium => paidUntil > DateTime.now().millisecondsSinceEpoch;
  bool locked(GalleryFileSpace file) =>
      file.locked || file.tier == 'premium' && !premium;
  GalleryFileSpace? file(AvatarMedia media) =>
      files['${MediaService.collectionName(media.type)}/${media.documentId}'];
}

/// One confirmed snapshot per owner session and avatar. No file URLs or
/// entitlements are stored in the browser's persistent preview cache.
class GalleryStorage extends ChangeNotifier {
  GalleryStorage(this.uid, this.avatarId);
  final String uid, avatarId;
  final _login = currentOwnerLogin();
  GalleryStorageStatus? status;
  bool failed = false;
  String? moving;
  bool _closed = false;
  bool _reading = false;
  bool get busy => _reading || moving != null;
  bool _again = false;
  Completer<void>? _pendingRead;
  int _watchers = 0;
  int? _revision, _paidUntil;
  Timer? _filesChanged;
  final _pending = <String, String>{};
  StreamSubscription<DocumentSnapshot<Map<String, dynamic>>>? _changes;
  Timer? _expiry;

  bool get _current =>
      !_closed && _login?.uid == uid && currentOwnerLogin() == _login;

  Future<void> watch(VoidCallback listener) async {
    addListener(listener);
    _watchers++;
    if (_changes != null) return;
    _changes = FirebaseFirestore.instance
        .collection('ownerStorage')
        .doc(uid)
        .snapshots(includeMetadataChanges: true)
        .listen(
          (doc) {
            if (!_current ||
                doc.metadata.isFromCache ||
                doc.metadata.hasPendingWrites) {
              return;
            }
            final fields = doc.data();
            final previousEnd = _paidUntil;
            _revision = fields?['storageTierRevision'] as int? ?? 0;
            final end = fields?['paidUntil'] as int? ?? 0;
            _paidUntil = end > DateTime.now().millisecondsSinceEpoch ? end : 0;
            final view = status;
            if (previousEnd != null && previousEnd != _paidUntil && busy) {
              _again = true;
            }
            if (view == null || busy) return;
            if (_revision! > view.revision || _paidUntil != view.paidUntil) {
              refresh();
            }
          },
          onError: (Object _) {
            if (_current) refresh();
          },
        );
    if (status == null || failed) return refresh();
    _scheduleExpiry();
  }

  void unwatch(VoidCallback listener) {
    removeListener(listener);
    if (--_watchers == 0) _stop();
  }

  void _stop() {
    _filesChanged?.cancel();
    _pending.clear();
    _expiry?.cancel();
    _changes?.cancel();
    _changes = null;
  }

  @override
  void dispose() {
    _closed = true;
    _stop();
    _pendingRead?.complete();
    _pendingRead = null;
    super.dispose();
  }

  void _scheduleExpiry() {
    _expiry?.cancel();
    if (_watchers == 0) return;
    final end = status?.paidUntil ?? 0;
    final remaining = end - DateTime.now().millisecondsSinceEpoch;
    if (remaining <= 0) return;
    // Browsers store timeout delays in signed 32-bit milliseconds.
    _expiry = Timer(Duration(milliseconds: remaining.clamp(1, 0x7fffffff)), () {
      if (!_current) return;
      if (status?.premium == true) {
        _scheduleExpiry();
      } else {
        notifyListeners();
        refresh();
      }
    });
  }

  Future<GalleryStorageStatus> _request(Map<String, Object> input) async {
    final result = await FirebaseFunctions.instance
        .httpsCallable(
          'manageGalleryStorage',
          options: HttpsCallableOptions(timeout: const Duration(minutes: 5)),
        )
        .call({'avatarId': avatarId, 'expectedUserId': uid, ...input});
    return GalleryStorageStatus(result.data as Map);
  }

  void _accept(GalleryStorageStatus next) {
    if (!_current) return;
    status = next;
    _pending.removeWhere((key, path) => next.files[key]?.path == path);
    failed = false;
    _scheduleExpiry();
  }

  // The account stream usually delivers the revision first. Coalesce
  // recovered uploads and replacements that arrive before its snapshot.
  void fileChanged(AvatarMedia media, String url) {
    if (!_current || media.avatarId != avatarId) return;
    final path = _storagePath(url);
    if (path.isEmpty || status?.file(media)?.path == path) return;
    _pending['${MediaService.collectionName(media.type)}/${media.documentId}'] =
        path;
    _filesChanged?.cancel();
    _filesChanged = Timer(const Duration(milliseconds: 350), () {
      if (_pending.isNotEmpty) refresh();
    });
  }

  Future<void> refresh() async {
    if (!_current) return;
    if (_reading || moving != null) {
      _again = true;
      return (_pendingRead ??= Completer<void>()).future;
    }
    _reading = true;
    _pending.clear();
    final revisionBeforeRead = _revision;
    try {
      final next = await _request({'action': 'status'});
      if (next.revision < (_revision ?? 0)) {
        _again = _again || revisionBeforeRead != _revision;
        failed = true;
      } else {
        _accept(next);
      }
    } catch (_) {
      failed = true;
    } finally {
      _reading = false;
      _finish();
    }
  }

  void _finish() {
    final deferred = _pendingRead;
    _pendingRead = null;
    if (_current && _again) {
      _again = false;
      final next = refresh();
      deferred?.complete(next);
    } else {
      deferred?.complete();
    }
    if (_current) notifyListeners();
  }

  Future<void> assign(
    AvatarMedia media,
    GalleryFileSpace file,
    String tier,
  ) async {
    if (!_current ||
        _reading ||
        moving != null ||
        media.avatarId != avatarId ||
        status?.file(media) != file ||
        galleryStoragePath(media) != file.path) {
      throw StateError('Gallery changed');
    }
    moving = file.path;
    notifyListeners();
    try {
      final next = await _request({
        'action': 'assign',
        'collection': MediaService.collectionName(media.type),
        'mediaId': media.documentId,
        'storagePath': file.path,
        'currentTier': file.tier,
        'tier': tier,
      });
      if (next.revision < (_revision ?? 0)) {
        _again = true;
      } else {
        _accept(next);
      }
    } catch (_) {
      _again = true;
      rethrow;
    } finally {
      moving = null;
      _finish();
    }
  }
}
