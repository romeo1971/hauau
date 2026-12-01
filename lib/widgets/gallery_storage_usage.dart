import 'dart:async';

import 'package:firebase_storage/firebase_storage.dart';
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';

import '../models/media_models.dart';
import '../services/avatar_section_session.dart';
import '../services/firebase_storage_service.dart';
import '../services/localization_service.dart';
import '../services/media_service.dart';

/// Sizes of the original files represented by the four gallery tabs.
class GalleryStorageUsage extends StatefulWidget {
  const GalleryStorageUsage({
    super.key,
    required this.visit,
    required this.refresh,
  });

  final AvatarSectionSession visit;
  final int refresh;

  @override
  State<GalleryStorageUsage> createState() => _GalleryStorageUsageState();
}

class _GalleryStorageUsageState extends State<GalleryStorageUsage> {
  static const types = [
    AvatarMediaType.image,
    AvatarMediaType.video,
    AvatarMediaType.document,
    AvatarMediaType.audio,
  ];
  final _media = MediaService();
  final _totals = <AvatarMediaType, int?>{};
  final _versions = <AvatarMediaType, int>{};
  late final StreamSubscription<AvatarMediaType> _changes;

  @override
  void initState() {
    super.initState();
    _changes = widget.visit.galleryChanges.listen(_read);
    for (final type in types) {
      final cached =
          _media.loadedByType(widget.visit, type) ??
          widget.visit.galleryCache.media(type);
      if (cached != null) {
        final known = widget.visit.galleryCache.fileSizes(type);
        final keys = _files(cached).values;
        if (keys.every(known.containsKey)) {
          _totals[type] = keys.fold<int>(0, (sum, key) => sum + known[key]!);
        }
      }
      _read(type);
    }
  }

  @override
  void didUpdateWidget(GalleryStorageUsage oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.refresh != oldWidget.refresh) {
      for (final type in types) {
        _read(type);
      }
    }
  }

  bool get _authorized =>
      mounted &&
      widget.visit.hasLiveOwner &&
      identical(
        AvatarSectionSession.lookup(widget.visit.avatarId),
        widget.visit,
      );

  Map<String, String> _files(List<AvatarMedia> rows) {
    final versions = <String, String>{};
    for (final row in rows) {
      if (row.voiceClone == true || row.url.isEmpty) continue;
      final path =
          row.url.startsWith('avatars/') || row.url.startsWith('users/')
          ? row.url
          : FirebaseStorageService.pathFromUrl(row.url);
      // An external link consumes no space in this bucket.
      if (path.isEmpty) continue;
      versions[path] =
          '${row.mediaCreatedAt?.microsecondsSinceEpoch ?? row.createdAt}|${row.url}';
    }
    return versions;
  }

  Future<void> _read(AvatarMediaType type) async {
    if (!_authorized) return;
    final visit = widget.visit;
    final version = (_versions[type] ?? 0) + 1;
    _versions[type] = version;
    bool current() => _authorized && _versions[type] == version;
    try {
      final live = _media.hasLiveType(visit, type);
      final rows =
          (live ? _media.loadedByType(visit, type) : null) ??
          await _media.listByType(
            visit.avatarId,
            type,
            visit: visit,
            fresh: !live,
          );
      if (!current()) return;
      final versions = _files(rows);
      final known = visit.galleryCache.fileSizes(type);
      final sizes = <String, int>{
        for (final key in versions.values) key: ?known[key],
      };
      final missing = versions.entries
          .where((e) => !sizes.containsKey(e.value))
          .toList();
      if (missing.isNotEmpty && _totals[type] != null) {
        setState(() => _totals[type] = null);
      }
      for (var start = 0; start < missing.length; start += 4) {
        if (!current()) return;
        await Future.wait(
          missing.skip(start).take(4).map((file) async {
            try {
              final size = await visit.value(
                ('gallery-file-size', file.value),
                () async =>
                    (await FirebaseStorage.instance.ref(file.key).getMetadata())
                        .size,
              );
              if (size != null) sizes[file.value] = size;
            } on FirebaseException catch (error) {
              if (error.code == 'object-not-found') sizes[file.value] = 0;
              // An unreadable object leaves this total unknown until refresh.
            }
          }),
        );
      }
      if (!current()) return;
      if (missing.isNotEmpty || known.length != sizes.length) {
        visit.galleryCache.saveFileSizes(type, sizes);
      }
      final sum = sizes.length == versions.length
          ? sizes.values.fold(0, (a, b) => a + b)
          : null;
      if (sum != _totals[type]) setState(() => _totals[type] = sum);
    } catch (_) {
      if (current() && _totals[type] != null) {
        setState(() => _totals[type] = null);
      }
    }
  }

  @override
  void dispose() {
    _changes.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final locale = Localizations.localeOf(context).toString();
    final mb = NumberFormat.decimalPatternDigits(
      locale: locale,
      decimalDigits: 1,
    );
    final gb = NumberFormat.decimalPatternDigits(
      locale: locale,
      decimalDigits: 4,
    );
    final amounts = [for (final type in types) _totals[type]];
    final values = [
      for (final bytes in amounts) bytes == null ? '—' : mb.format(bytes / 1e6),
    ];
    final sum = amounts.every((v) => v != null)
        ? gb.format(amounts.whereType<int>().fold(0, (a, b) => a + b) / 1e9)
        : '—';
    final totalView = widget.visit.galleryCache.showTotalSize;
    final text = totalView ? '$sum GB' : values.join(' | ');
    final loc = context.watch<LocalizationService>();
    final details = [
      for (var i = 0; i < types.length; i++)
        '${loc.t('campaignShop.${types[i].name}')}  ${values[i]} MB',
    ].join('\n');
    return Tooltip(
      message: details,
      excludeFromSemantics: true,
      child: Semantics(
        button: true,
        label: totalView ? text : details,
        excludeSemantics: true,
        onTap: _toggle,
        child: InkWell(
          onTap: _toggle,
          child: SizedBox.expand(
            child: Padding(
              padding: const EdgeInsets.only(left: 15, right: 4),
              child: Align(
                alignment: Alignment.centerLeft,
                child: Text(
                  text,
                  style: const TextStyle(fontSize: 9, color: Colors.white),
                  maxLines: 2,
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  void _toggle() => setState(() {
    final cache = widget.visit.galleryCache;
    cache.showTotalSize = !cache.showTotalSize;
  });
}
