import 'package:flutter/material.dart';
import 'package:flutter/foundation.dart';
import '../services/playlist_service.dart';
import '../services/owner_start_session.dart';
import '../services/avatar_section_session.dart';
import '../services/playlist_cover_draft.dart';
import '../widgets/playlist_cover_image.dart';
import '../models/playlist_models.dart';
import '../services/localization_service.dart';
import 'package:provider/provider.dart';
// import 'package:intl/intl.dart'; // ungenutzt
// import '../utils/playlist_time_utils.dart'; // ungenutzt, durch Widget ausgelagert
import '../widgets/playlist_schedule_summary.dart';
import '../widgets/playlist_route.dart';
import 'home_navigation_screen.dart';
import '../widgets/avatar_bottom_nav_bar.dart';
import '../widgets/custom_text_field.dart';
import '../theme/app_theme.dart';
import '../web/web_helpers.dart' as web;
import 'package:image_picker/image_picker.dart';
import 'package:file_picker/file_picker.dart';
import 'package:crop_your_image/crop_your_image.dart' as cyi;
import 'dart:io';
import 'package:image/image.dart' as img;
import 'dart:async';

class PlaylistListScreen extends StatefulWidget {
  final String avatarId;
  final String? fromScreen; // 'avatar-list' oder null
  const PlaylistListScreen({
    super.key,
    required this.avatarId,
    this.fromScreen,
  });

  @override
  State<PlaylistListScreen> createState() => _PlaylistListScreenState();
}

enum _CreationState { editing, saving, failed, confirmed }

class _PlaylistListScreenState extends State<PlaylistListScreen> {
  final _svc = PlaylistService();
  List<Playlist> _items = [];
  bool _loading = true;
  bool _creating = false;
  final _name = TextEditingController();
  final _creation = ValueNotifier(_CreationState.editing);
  (String, OwnerLogin)? _draftOwner;
  String? _draftId;
  int _loadVersion = 0;
  final _busyCovers = <(String, String)>{};

  @override
  void dispose() {
    _creation.dispose();
    _name.dispose();
    super.dispose();
  }

  /// Gibt die effektive avatarId zurück (Route-Argument oder SessionStorage-Fallback)
  String _getEffectiveAvatarId() {
    String effectiveAvatarId = widget.avatarId;
    if (effectiveAvatarId.isEmpty && kIsWeb) {
      try {
        final raw = web.getSessionStorage('last_playlist_avatar');
        if (raw != null && raw.isNotEmpty) {
          effectiveAvatarId = raw;
        }
      } catch (_) {}
    }
    return effectiveAvatarId;
  }

  @override
  void initState() {
    super.initState();
    // Web: aktuelle avatarId für Refresh merken
    if (kIsWeb && widget.avatarId.isNotEmpty) {
      try {
        web.setSessionStorage('last_playlist_avatar', widget.avatarId);
      } catch (_) {}
    }
    final visit = AvatarSectionSession.lookup(_getEffectiveAvatarId());
    final cached = visit == null ? null : _svc.cachedList(visit);
    if (cached != null) {
      _items = cached;
      _loading = false;
    }
    _load();
  }

  bool _originRecorded = false;
  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_originRecorded) return;
    _originRecorded = true;
    if (ModalRoute.of(context)?.settings.arguments is Map) {
      AvatarSectionSession.lookup(
        _getEffectiveAvatarId(),
      )?.galleryCache.savePlaylistOrigin(widget.fromScreen ?? 'avatar-details');
    }
  }

  Future<void> _confirmDeletePlaylist(Playlist p) async {
    final first = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Playlist löschen?'),
        content: const Text(
          'Dieser Vorgang löscht die Playlist, alle zugehörigen Timeline-Einträge, Timeline-Assets und Scheduler-Einträge. Medien selbst werden nicht gelöscht. Fortfahren?',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            style: TextButton.styleFrom(foregroundColor: Colors.white70),
            child: const Text('Abbrechen'),
          ),
          TextButton(
            onPressed: () => Navigator.pop(ctx, true),
            style: TextButton.styleFrom(foregroundColor: Colors.redAccent),
            child: const Text('Ja, löschen'),
          ),
        ],
      ),
    );
    if (first != true || !mounted) return;

    final second = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Wirklich endgültig löschen?'),
        content: const Text(
          'Letzte Bestätigung: Die Playlist und alle zugehörigen Verlinkungen werden entfernt. Dieser Schritt kann nicht rückgängig gemacht werden.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            style: TextButton.styleFrom(foregroundColor: Colors.white70),
            child: const Text('Abbrechen'),
          ),
          ElevatedButton(
            onPressed: () => Navigator.pop(ctx, true),
            style: ElevatedButton.styleFrom(
              backgroundColor: Colors.white,
              foregroundColor: Colors.white,
              shadowColor: Colors.transparent,
              padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 12),
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(8),
              ),
            ),
            child: ShaderMask(
              shaderCallback: (bounds) => Theme.of(
                context,
              ).extension<AppGradients>()!.magentaBlue.createShader(bounds),
              child: const Text(
                'Endgültig löschen',
                style: TextStyle(
                  color: Colors.white,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
          ),
        ],
      ),
    );
    if (second != true || !mounted) return;

    final messenger = ScaffoldMessenger.of(context);
    try {
      await _svc.deleteDeep(p.avatarId, p.id);
      if (!mounted) return;
      messenger.showSnackBar(
        const SnackBar(content: Text('Playlist gelöscht.')),
      );
      await _load(force: true);
    } catch (e) {
      if (!mounted) return;
      messenger.showSnackBar(SnackBar(content: Text('Lösch-Fehler: $e')));
    }
  }

  Future<void> _load({bool force = false, bool refresh = false}) async {
    final version = ++_loadVersion;
    final effectiveAvatarId = _getEffectiveAvatarId();
    if (effectiveAvatarId.isEmpty) {
      if (mounted) {
        setState(() {
          _items = [];
          _loading = false;
        });
      }
      return;
    }

    if (!mounted) return;
    try {
      final items = await _svc.list(
        effectiveAvatarId,
        visit: AvatarSectionSession.lookup(effectiveAvatarId),
        fresh: force,
        refresh: refresh,
      );
      if (!mounted || version != _loadVersion) return;
      setState(() {
        _items = items;
      });
    } catch (e) {
      if (mounted && version == _loadVersion) {
        final loc = context.read<LocalizationService>();
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              loc.t('avatars.details.error', params: {'msg': e.toString()}),
            ),
          ),
        );
      }
    } finally {
      if (mounted && version == _loadVersion) setState(() => _loading = false);
    }
  }

  Future<void> _create() async {
    if (_creating) return;
    final avatarId = _getEffectiveAvatarId();
    final login = currentOwnerLogin();
    if (avatarId.isEmpty || login == null) return;
    if (_draftOwner != (avatarId, login) ||
        _creation.value == _CreationState.confirmed) {
      _draftOwner = (avatarId, login);
      _draftId = null;
      _name.clear();
      _creation.value = _CreationState.editing;
    }
    setState(() => _creating = true);
    try {
      final discard = await _promptName(avatarId, login);
      if (discard == true) _draftOwner = null;
    } finally {
      if (mounted) setState(() => _creating = false);
    }
  }

  Future<bool?> _promptName(String avatarId, OwnerLogin login) {
    final changes = Listenable.merge([_name, _creation]);
    bool currentDraft() =>
        mounted &&
        _draftOwner == (avatarId, login) &&
        currentOwnerLogin() == login &&
        _getEffectiveAvatarId() == avatarId;
    return showDialog<bool>(
      context: context,
      builder: (ctx) => ListenableBuilder(
        listenable: changes,
        builder: (ctx, _) {
          final loc = ctx.watch<LocalizationService>();
          final saving = _creation.value == _CreationState.saving;
          final failed = _creation.value == _CreationState.failed;
          final hasText = _name.text.trim().isNotEmpty;
          if (_creation.value == _CreationState.confirmed &&
              ModalRoute.isCurrentOf(ctx) == true) {
            WidgetsBinding.instance.addPostFrameCallback((_) {
              if (ctx.mounted && ModalRoute.of(ctx)?.isCurrent == true) {
                Navigator.pop(ctx);
              }
            });
          }
          Future<void> save() async {
            if (!currentDraft() ||
                _creation.value == _CreationState.saving ||
                _creation.value == _CreationState.confirmed ||
                ModalRoute.of(ctx)?.isCurrent != true) {
              return;
            }
            final retry = _draftId != null;
            _creation.value = _CreationState.saving;
            try {
              _draftId ??= _svc.newPlaylistId(avatarId);
              await _svc.create(
                avatarId,
                name: _name.text.trim(),
                playlistId: _draftId,
                retry: retry,
              );
            } catch (_) {
              if (currentDraft()) {
                setState(() => _creation.value = _CreationState.failed);
              }
              return;
            }
            if (!currentDraft()) return;
            setState(() => _creation.value = _CreationState.confirmed);
            await _load(force: true);
          }

          return AlertDialog(
            title: Text(loc.t('playlists.new')),
            content: SizedBox(
              width: double.maxFinite,
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  CustomTextField(
                    label: loc.t('common.name'),
                    enabled: !saving,
                    controller: _name,
                  ),
                  if (failed) Text(loc.t('avatars.details.saveFailed')),
                ],
              ),
            ),
            actions: [
              TextButton(
                onPressed: () {
                  if (ModalRoute.of(ctx)?.isCurrent == true) {
                    Navigator.pop(
                      ctx,
                      _creation.value != _CreationState.saving,
                    );
                  }
                },
                style: TextButton.styleFrom(foregroundColor: Colors.white70),
                child: Text(
                  loc.t(saving ? 'avatars.setup.back' : 'buttons.cancel'),
                ),
              ),
              ElevatedButton(
                onPressed: hasText && !saving ? save : null,
                style: ElevatedButton.styleFrom(
                  backgroundColor: Colors.white,
                  foregroundColor: Colors.white,
                  shadowColor: Colors.transparent,
                  disabledBackgroundColor: Colors.white24,
                  disabledForegroundColor: Colors.white24,
                  padding: const EdgeInsets.symmetric(
                    horizontal: 24,
                    vertical: 12,
                  ),
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(8),
                  ),
                ),
                child: ShaderMask(
                  blendMode: BlendMode.srcIn,
                  shaderCallback: (bounds) => LinearGradient(
                    colors: hasText
                        ? [AppColors.magenta, AppColors.lightBlue]
                        : [Colors.white24, Colors.white24],
                  ).createShader(bounds),
                  child: Text(
                    loc.t(
                      saving
                          ? 'avatars.details.savingTitle'
                          : 'playlists.create',
                    ),
                    style: const TextStyle(
                      color: Colors.white,
                      fontWeight: FontWeight.w600,
                      height: 1.0,
                    ),
                  ),
                ),
              ),
            ],
          );
        },
      ),
    );
  }

  void _openEdit(Playlist p) async {
    final result = await PlaylistPage.scheduler.open(context, p);
    if (result == true) {
      _load(force: true); // Reload list after edit
    }
  }

  void _openTimeline(Playlist p) async {
    await PlaylistPage.timeline.open(context, p);
    _load(); // Reload list after timeline
  }

  Future<Uint8List?> _cropToPortrait916(File input) async {
    try {
      final bytes = await input.readAsBytes();
      if (!mounted) return null;
      final cropController = cyi.CropController();
      Uint8List? result;

      await showDialog(
        context: context,
        barrierDismissible: false,
        builder: (ctx) => Dialog(
          insetPadding: const EdgeInsets.symmetric(
            horizontal: 16,
            vertical: 16,
          ),
          backgroundColor: Colors.black,
          clipBehavior: Clip.hardEdge,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(12),
          ),
          child: LayoutBuilder(
            builder: (dCtx, _) {
              final sz = MediaQuery.of(dCtx).size;
              final double dlgW = (sz.width * 0.9).clamp(320.0, 900.0);
              final double dlgH = (sz.height * 0.9).clamp(480.0, 1200.0);
              return SizedBox(
                width: dlgW,
                height: dlgH,
                child: Column(
                  children: [
                    Expanded(
                      child: cyi.Crop(
                        controller: cropController,
                        image: bytes,
                        aspectRatio: 9 / 16,
                        withCircleUi: false,
                        baseColor: Colors.black,
                        maskColor: Colors.black38,
                        onCropped: (cropResult) {
                          if (!ctx.mounted ||
                              ModalRoute.isCurrentOf(ctx) != true) {
                            return;
                          }
                          if (cropResult is cyi.CropSuccess) {
                            result = cropResult.croppedImage;
                          }
                          Navigator.pop(ctx);
                        },
                      ),
                    ),
                    const SizedBox(height: 12),
                    SizedBox(
                      width: double.infinity,
                      child: Row(
                        children: [
                          Expanded(
                            child: ElevatedButton(
                              onPressed: () {
                                result = null;
                                Navigator.pop(ctx);
                              },
                              style: ElevatedButton.styleFrom(
                                backgroundColor: Colors.transparent,
                                shadowColor: Colors.transparent,
                                padding: EdgeInsets.zero,
                                shape: RoundedRectangleBorder(
                                  borderRadius: BorderRadius.circular(12),
                                ),
                              ),
                              child: Ink(
                                decoration: BoxDecoration(
                                  color: Colors.grey.shade800,
                                  borderRadius: BorderRadius.circular(12),
                                ),
                                child: const Padding(
                                  padding: EdgeInsets.symmetric(vertical: 14),
                                  child: Center(
                                    child: Text(
                                      'Abbrechen',
                                      style: TextStyle(
                                        color: Colors.white,
                                        fontWeight: FontWeight.w600,
                                      ),
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          ),
                          const SizedBox(width: 12),
                          Expanded(
                            child: ElevatedButton(
                              onPressed: () {
                                cropController.crop();
                              },
                              style: ElevatedButton.styleFrom(
                                backgroundColor: Colors.transparent,
                                shadowColor: Colors.transparent,
                                padding: EdgeInsets.zero,
                                shape: RoundedRectangleBorder(
                                  borderRadius: BorderRadius.circular(12),
                                ),
                              ),
                              child: Ink(
                                decoration: BoxDecoration(
                                  gradient: const LinearGradient(
                                    colors: [
                                      Color(0xFFE91E63),
                                      AppColors.lightBlue,
                                    ],
                                  ),
                                  borderRadius: BorderRadius.circular(12),
                                ),
                                child: const Padding(
                                  padding: EdgeInsets.symmetric(vertical: 14),
                                  child: Center(
                                    child: Text(
                                      'Zuschneiden',
                                      style: TextStyle(
                                        color: Colors.white,
                                        fontWeight: FontWeight.w700,
                                      ),
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              );
            },
          ),
        ),
      );

      return result;
    } catch (_) {
      return null;
    }
  }

  /// Web‑Variante: interaktives 9:16‑Cropping für Playlist‑Cover auf Basis von Bytes
  Future<Uint8List?> _cropCoverBytesToPortraitWeb(Uint8List input) async {
    try {
      Uint8List effectiveBytes;
      img.Image? decoded;
      try {
        decoded = img.decodeImage(input);
      } catch (_) {
        decoded = null;
      }
      if (decoded == null) {
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(
              content: Text(
                'Dieses Bildformat wird im Web-Cropping nicht unterstützt. '
                'Bitte JPEG/PNG verwenden oder mobil zuschneiden.',
              ),
            ),
          );
        }
        return null;
      }

      // Leicht verkleinern, damit der Crop-Dialog schneller reagiert
      const int maxSize = 2048;
      img.Image resized = decoded;
      if (decoded.width > maxSize || decoded.height > maxSize) {
        resized = img.copyResize(
          decoded,
          width: decoded.width > decoded.height ? maxSize : null,
          height: decoded.height >= decoded.width ? maxSize : null,
        );
      }
      effectiveBytes = Uint8List.fromList(img.encodeJpg(resized, quality: 95));

      final cropController = cyi.CropController();
      Uint8List? result;

      if (!mounted) return null;
      await showDialog(
        context: context,
        barrierDismissible: false,
        builder: (ctx) => Dialog(
          insetPadding: const EdgeInsets.symmetric(
            horizontal: 16,
            vertical: 16,
          ),
          backgroundColor: Colors.black,
          clipBehavior: Clip.hardEdge,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(12),
          ),
          child: LayoutBuilder(
            builder: (dCtx, _) {
              final sz = MediaQuery.of(dCtx).size;
              final double dlgW = (sz.width * 0.9).clamp(320.0, 900.0);
              final double dlgH = (sz.height * 0.9).clamp(480.0, 1200.0);
              return SizedBox(
                width: dlgW,
                height: dlgH,
                child: Column(
                  children: [
                    Expanded(
                      child: cyi.Crop(
                        controller: cropController,
                        image: effectiveBytes,
                        aspectRatio: 9 / 16,
                        withCircleUi: false,
                        baseColor: Colors.black,
                        maskColor: Colors.black38,
                        onCropped: (cropped) {
                          if (!ctx.mounted ||
                              ModalRoute.isCurrentOf(ctx) != true) {
                            return;
                          }
                          if (cropped is cyi.CropSuccess) {
                            result = cropped.croppedImage;
                          }
                          Navigator.pop(ctx);
                        },
                      ),
                    ),
                    const SizedBox(height: 12),
                    SizedBox(
                      width: double.infinity,
                      child: Row(
                        children: [
                          Expanded(
                            child: ElevatedButton(
                              onPressed: () {
                                result = null;
                                Navigator.pop(ctx);
                              },
                              style: ElevatedButton.styleFrom(
                                backgroundColor: Colors.transparent,
                                shadowColor: Colors.transparent,
                                padding: EdgeInsets.zero,
                                shape: RoundedRectangleBorder(
                                  borderRadius: BorderRadius.circular(12),
                                ),
                              ),
                              child: Ink(
                                decoration: BoxDecoration(
                                  color: Colors.grey.shade800,
                                  borderRadius: BorderRadius.circular(12),
                                ),
                                child: const Padding(
                                  padding: EdgeInsets.symmetric(vertical: 14),
                                  child: Center(
                                    child: Text(
                                      'Abbrechen',
                                      style: TextStyle(
                                        color: Colors.white,
                                        fontWeight: FontWeight.w600,
                                      ),
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          ),
                          const SizedBox(width: 12),
                          Expanded(
                            child: ElevatedButton(
                              onPressed: () {
                                cropController.crop();
                              },
                              style: ElevatedButton.styleFrom(
                                backgroundColor: Colors.transparent,
                                shadowColor: Colors.transparent,
                                padding: EdgeInsets.zero,
                                shape: RoundedRectangleBorder(
                                  borderRadius: BorderRadius.circular(12),
                                ),
                              ),
                              child: Ink(
                                decoration: BoxDecoration(
                                  gradient: const LinearGradient(
                                    colors: [
                                      Color(0xFFE91E63),
                                      AppColors.lightBlue,
                                    ],
                                  ),
                                  borderRadius: BorderRadius.circular(12),
                                ),
                                child: const Padding(
                                  padding: EdgeInsets.symmetric(vertical: 14),
                                  child: Center(
                                    child: Text(
                                      'Zuschneiden',
                                      style: TextStyle(
                                        color: Colors.white,
                                        fontWeight: FontWeight.w700,
                                      ),
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              );
            },
          ),
        ),
      );

      if (result == null) return null;
      return result!;
    } catch (_) {
      return null;
    }
  }

  Future<CoverCrop?> _pickCover() async {
    if (kIsWeb) {
      final result = await FilePicker.platform.pickFiles(
        type: FileType.image,
        allowMultiple: false,
      );
      if (result == null || result.files.isEmpty || !mounted) return null;
      final file = result.files.first;
      final source = file.bytes;
      if (source == null) return null;
      final bytes = await _cropCoverBytesToPortraitWeb(source);
      return bytes == null ? null : (bytes: bytes, name: file.name);
    }
    final file = await ImagePicker().pickImage(source: ImageSource.gallery);
    if (file == null || !mounted) return null;
    final bytes = await _cropToPortrait916(File(file.path));
    return bytes == null ? null : (bytes: bytes, name: file.name);
  }

  Future<bool?> _confirmCoverRemoval() {
    return showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Cover löschen?'),
        content: const Text('Soll das Cover-Bild gelöscht werden?'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Abbrechen'),
          ),
          TextButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Löschen', style: TextStyle(color: Colors.red)),
          ),
        ],
      ),
    );
  }

  Future<void> _editCover(
    Playlist playlist, {
    bool remove = false,
    bool retry = false,
  }) async {
    final key = (playlist.avatarId, playlist.id);
    final visit = AvatarSectionSession.lookup(playlist.avatarId);
    if (visit == null || !visit.hasLiveOwner) return;
    final draft = visit.playlistCover(playlist.id);
    if (draft.saving || !_busyCovers.add(key)) return;
    setState(() {});
    try {
      final Playlist? confirmed;
      if (remove) {
        if (await _confirmCoverRemoval() != true || !mounted) return;
        confirmed = await draft.save(playlist, null, _svc.removeCover);
      } else {
        final picked = retry ? draft.crop : await _pickCover();
        if (picked == null || !mounted) return;
        confirmed = await draft.save(playlist, picked, (base) async {
          await WidgetsBinding.instance.endOfFrame;
          if (!identical(visit, AvatarSectionSession.lookup(base.avatarId))) {
            throw StateError('Account changed.');
          }
          return _svc.replaceCover(base, picked.bytes, picked.name);
        });
      }
      if (confirmed == null || !mounted) return;
      final index = _items.indexWhere(
        (p) => p.id == playlist.id && p.avatarId == playlist.avatarId,
      );
      if (index >= 0) {
        _loadVersion++;
        setState(() => _items[index] = confirmed!);
      }
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            remove
                ? 'Cover-Bild gelöscht'
                : context.read<LocalizationService>().t(
                    'avatars.details.savedTitle',
                  ),
          ),
        ),
      );
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            remove ? 'Fehler beim Löschen: $e' : 'Fehler beim Upload: $e',
          ),
        ),
      );
      if (e is StateError && mounted) await _load(force: true);
    } finally {
      _busyCovers.remove(key);
      if (mounted) setState(() {});
    }
  }

  Widget _buildScheduleSummary(Playlist p) {
    return PlaylistScheduleSummary(playlist: p);
  }

  // Failsafe: Verhindert, dass UI crasht, falls die Zusammenfassung
  // in Edgecases (z. B. ungewöhnliche Slot-Kombinationen) wirft
  Widget _buildSafeSummary(Playlist p) {
    try {
      return _buildScheduleSummary(p);
    } catch (_) {
      return const Text(
        'Scheduler kann nicht angezeigt werden',
        style: TextStyle(fontSize: 11, color: Colors.amber),
      );
    }
  }

  void _handleBackNavigation(BuildContext context) {
    final id = _getEffectiveAvatarId();
    final origin =
        widget.fromScreen ??
        AvatarSectionSession.lookup(id)?.galleryCache.playlistOrigin;
    final target = switch (origin) {
      'avatar-list' => '/avatar-list',
      'media' => '/media-gallery',
      'facts' => '/avatar-review-facts',
      'bol' => '/bol',
      _ => '/avatar-details',
    };
    if (target == '/avatar-list') {
      HomeNavigationScreenState.returnToAvatars(context);
      return;
    }
    if (ModalRoute.of(context)?.settings.arguments != null &&
        Navigator.canPop(context)) {
      Navigator.pop(context);
      return;
    }
    Navigator.pushReplacementNamed(
      context,
      target,
      arguments: {'avatarId': id},
    );
  }

  @override
  Widget build(BuildContext context) {
    final loc = context.read<LocalizationService>();
    final showDraft =
        !_creating &&
        (_creation.value == _CreationState.saving ||
            _creation.value == _CreationState.failed) &&
        _draftOwner == (_getEffectiveAvatarId(), currentOwnerLogin());
    final rows = showDraft
        ? _items.where((p) => p.id != _draftId).toList()
        : _items;
    return Scaffold(
      appBar: AppBar(
        title: Text(loc.t('playlists.title')),
        leading: IconButton(
          icon: const Icon(Icons.arrow_back, color: Colors.white),
          onPressed: () => _handleBackNavigation(context),
        ),
        actions: [
          IconButton(
            tooltip: 'Diagnose',
            onPressed: () async {
              final messenger = ScaffoldMessenger.of(context);
              try {
                final avatarId = _getEffectiveAvatarId();
                if (avatarId.isEmpty) return;
                final issues = await _svc.validate(avatarId);
                if (!mounted) return;
                if (issues.isEmpty) {
                  messenger.showSnackBar(
                    const SnackBar(content: Text('Keine Probleme gefunden')),
                  );
                  return;
                }
                if (!context.mounted) return;
                showDialog(
                  context: context,
                  builder: (ctx) => AlertDialog(
                    title: const Text('Playlist-Diagnose'),
                    content: SizedBox(
                      width: 480,
                      child: SingleChildScrollView(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: issues.map((e) {
                            final id = e['id'];
                            final docId = e['docId'] as String;
                            final List problems =
                                (e['problems'] as List?) ?? [];
                            return Padding(
                              padding: const EdgeInsets.only(bottom: 12),
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    'ID: $id',
                                    style: const TextStyle(
                                      fontWeight: FontWeight.w600,
                                    ),
                                  ),
                                  Text(
                                    'Doc: $docId',
                                    style: const TextStyle(
                                      fontSize: 12,
                                      color: Colors.white70,
                                    ),
                                  ),
                                  const SizedBox(height: 4),
                                  ...problems
                                      .map((p) => Text('• $p'))
                                      .cast<Widget>(),
                                  const SizedBox(height: 8),
                                  Row(
                                    children: [
                                      ElevatedButton.icon(
                                        onPressed: () async {
                                          final messenger =
                                              ScaffoldMessenger.of(context);
                                          final nav = Navigator.of(ctx);
                                          try {
                                            final res = await _svc.repair(
                                              avatarId,
                                              docId,
                                            );
                                            if (!mounted) return;
                                            final remaining =
                                                res['problems'] as List?;
                                            messenger.showSnackBar(
                                              SnackBar(
                                                content: Text(
                                                  remaining != null &&
                                                          remaining.isNotEmpty
                                                      ? remaining.join('\n')
                                                      : 'Repariert: ${res['status']}',
                                                ),
                                              ),
                                            );
                                            nav.pop();
                                            await _load(force: true);
                                          } catch (e) {
                                            if (!mounted) return;
                                            messenger.showSnackBar(
                                              SnackBar(
                                                content: Text(
                                                  'Repair-Fehler: $e',
                                                ),
                                              ),
                                            );
                                          }
                                        },
                                        icon: const Icon(Icons.build),
                                        label: const Text('Fixen'),
                                      ),
                                      const SizedBox(width: 8),
                                      OutlinedButton.icon(
                                        onPressed: () async {
                                          final messenger =
                                              ScaffoldMessenger.of(context);
                                          final nav = Navigator.of(ctx);
                                          final confirm = await showDialog<bool>(
                                            context: context,
                                            builder: (c2) => AlertDialog(
                                              title: const Text(
                                                'Löschen bestätigen',
                                              ),
                                              content: Text(
                                                'Playlist "$id" wirklich löschen?',
                                              ),
                                              actions: [
                                                TextButton(
                                                  onPressed: () =>
                                                      Navigator.pop(c2, false),
                                                  style: TextButton.styleFrom(
                                                    foregroundColor:
                                                        Colors.white70,
                                                  ),
                                                  child: const Text(
                                                    'Abbrechen',
                                                  ),
                                                ),
                                                ElevatedButton(
                                                  onPressed: () =>
                                                      Navigator.pop(c2, true),
                                                  style: ElevatedButton.styleFrom(
                                                    backgroundColor:
                                                        Colors.white,
                                                    foregroundColor:
                                                        Colors.white,
                                                    shadowColor:
                                                        Colors.transparent,
                                                    padding:
                                                        const EdgeInsets.symmetric(
                                                          horizontal: 24,
                                                          vertical: 12,
                                                        ),
                                                    shape: RoundedRectangleBorder(
                                                      borderRadius:
                                                          BorderRadius.circular(
                                                            8,
                                                          ),
                                                    ),
                                                  ),
                                                  child: ShaderMask(
                                                    shaderCallback: (bounds) =>
                                                        const LinearGradient(
                                                          colors: [
                                                            AppColors.magenta,
                                                            AppColors.lightBlue,
                                                          ],
                                                        ).createShader(bounds),
                                                    child: const Text(
                                                      'Löschen',
                                                      style: TextStyle(
                                                        color: Colors.white,
                                                        fontWeight:
                                                            FontWeight.w600,
                                                      ),
                                                    ),
                                                  ),
                                                ),
                                              ],
                                            ),
                                          );
                                          if (confirm == true) {
                                            try {
                                              await _svc.delete(
                                                avatarId,
                                                docId,
                                              );
                                              if (!mounted) return;
                                              messenger.showSnackBar(
                                                const SnackBar(
                                                  content: Text('Gelöscht.'),
                                                ),
                                              );
                                              nav.pop();
                                              await _load(force: true);
                                            } catch (e) {
                                              if (!mounted) return;
                                              messenger.showSnackBar(
                                                SnackBar(
                                                  content: Text(
                                                    'Lösch-Fehler: $e',
                                                  ),
                                                ),
                                              );
                                            }
                                          }
                                        },
                                        icon: const Icon(Icons.delete_outline),
                                        label: const Text('Löschen'),
                                      ),
                                    ],
                                  ),
                                ],
                              ),
                            );
                          }).toList(),
                        ),
                      ),
                    ),
                    actions: [
                      TextButton(
                        onPressed: () => Navigator.pop(ctx),
                        style: TextButton.styleFrom(
                          foregroundColor: Colors.white70,
                        ),
                        child: const Text('Schließen'),
                      ),
                    ],
                  ),
                );
              } catch (e) {
                if (!mounted) return;
                messenger.showSnackBar(
                  SnackBar(content: Text('Diagnosefehler: $e')),
                );
              }
            },
            icon: Builder(
              builder: (context) {
                final grad = Theme.of(
                  context,
                ).extension<AppGradients>()?.magentaBlue;
                if (grad == null) {
                  return const Icon(
                    Icons.rule_folder_outlined,
                    color: Colors.white,
                    size: 21.4,
                  );
                }
                return ShaderMask(
                  shaderCallback: (bounds) => grad.createShader(bounds),
                  child: const Icon(
                    Icons.rule_folder_outlined,
                    color: Colors.white,
                    size: 21.4,
                  ),
                );
              },
            ),
          ),
          IconButton(
            tooltip: loc.t('avatars.refreshTooltip'),
            onPressed: () => _load(refresh: true),
            icon: Builder(
              builder: (context) {
                final grad = Theme.of(
                  context,
                ).extension<AppGradients>()?.magentaBlue;
                if (grad == null) {
                  return const Icon(
                    Icons.refresh_outlined,
                    color: Colors.white,
                    size: 21.4,
                  );
                }
                return ShaderMask(
                  shaderCallback: (bounds) => grad.createShader(bounds),
                  child: const Icon(
                    Icons.refresh_outlined,
                    color: Colors.white,
                    size: 21.4,
                  ),
                );
              },
            ),
          ),
          IconButton(
            tooltip: loc.t('playlists.new'),
            onPressed: _creating ? null : _create,
            icon: Builder(
              builder: (context) {
                final grad = Theme.of(
                  context,
                ).extension<AppGradients>()?.magentaBlue;
                if (grad == null) {
                  return const Icon(
                    Icons.add_outlined,
                    color: Colors.white,
                    size: 21.4,
                  );
                }
                return ShaderMask(
                  shaderCallback: (bounds) => grad.createShader(bounds),
                  child: const Icon(
                    Icons.add_outlined,
                    color: Colors.white,
                    size: 21.4,
                  ),
                );
              },
            ),
          ),
        ],
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : Column(
              children: [
                if (showDraft)
                  ListTile(
                    title: Text(
                      _name.text,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                    subtitle: Text(
                      loc.t(
                        _creation.value == _CreationState.saving
                            ? 'avatars.details.savingTitle'
                            : 'avatars.details.saveFailed',
                      ),
                    ),
                    onTap: _create,
                  ),
                Expanded(
                  child: RefreshIndicator(
                    onRefresh: () => _load(refresh: true),
                    child: rows.isEmpty && !showDraft
                        ? ListView(
                            physics: const AlwaysScrollableScrollPhysics(),
                            children: const [
                              SizedBox(height: 120),
                              Center(
                                child: Text(
                                  'Keine Playlists vorhanden',
                                  style: TextStyle(color: Colors.white70),
                                ),
                              ),
                            ],
                          )
                        : ListView.separated(
                            itemCount: rows.length,
                            separatorBuilder: (context, index) =>
                                const Divider(height: 1),
                            itemBuilder: (context, i) {
                              final p = rows[i];
                              return Padding(
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 16,
                                  vertical: 12,
                                ),
                                child: Container(
                                  constraints: const BoxConstraints(
                                    minHeight: 178,
                                  ),
                                  child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      // Titel + Anzeigezeit (volle Breite)
                                      SizedBox(
                                        width: double.infinity,
                                        child: Column(
                                          crossAxisAlignment:
                                              CrossAxisAlignment.start,
                                          children: [
                                            Text(
                                              p.name,
                                              style: const TextStyle(
                                                fontSize: 16,
                                                fontWeight: FontWeight.w500,
                                              ),
                                              maxLines: 2,
                                              overflow: TextOverflow.ellipsis,
                                            ),
                                            const SizedBox(height: 4),
                                            Text(
                                              'Anzeigezeit: ${p.showAfterSec}s nach Chat-Start',
                                              style: const TextStyle(
                                                fontSize: 12,
                                                color: Colors.white70,
                                              ),
                                            ),
                                          ],
                                        ),
                                      ),
                                      const SizedBox(height: 8),
                                      Row(
                                        crossAxisAlignment:
                                            CrossAxisAlignment.start,
                                        children: [
                                          // Linke Spalte: Bild
                                          Column(
                                            crossAxisAlignment:
                                                CrossAxisAlignment.start,
                                            children: [
                                              SizedBox(
                                                width: 100,
                                                height: 178,
                                                child: Stack(
                                                  children: [
                                                    // Cover Image
                                                    Container(
                                                      width: 100,
                                                      height: 178,
                                                      decoration: BoxDecoration(
                                                        color: Colors
                                                            .grey
                                                            .shade800,
                                                        borderRadius:
                                                            BorderRadius.circular(
                                                              8,
                                                            ),
                                                      ),
                                                      clipBehavior:
                                                          Clip.hardEdge,
                                                      child: PlaylistCoverImage(
                                                        playlist: p,
                                                        onRetry: () =>
                                                            _editCover(
                                                              p,
                                                              retry: true,
                                                            ),
                                                      ),
                                                    ),
                                                    // Upload-Icon (unten rechts)
                                                    Positioned(
                                                      bottom: 4,
                                                      right: 4,
                                                      child: MouseRegion(
                                                        cursor:
                                                            SystemMouseCursors
                                                                .click,
                                                        child: GestureDetector(
                                                          onTap:
                                                              _busyCovers
                                                                  .contains((
                                                                    p.avatarId,
                                                                    p.id,
                                                                  ))
                                                              ? null
                                                              : () =>
                                                                    _editCover(
                                                                      p,
                                                                    ),
                                                          child: Container(
                                                            width: 28,
                                                            height: 28,
                                                            decoration: BoxDecoration(
                                                              gradient: const LinearGradient(
                                                                colors: [
                                                                  AppColors
                                                                      .magenta,
                                                                  AppColors
                                                                      .lightBlue,
                                                                ],
                                                              ),
                                                              borderRadius:
                                                                  BorderRadius.circular(
                                                                    14,
                                                                  ),
                                                            ),
                                                            child: const Icon(
                                                              Icons.file_upload,
                                                              color:
                                                                  Colors.white,
                                                              size: 16,
                                                            ),
                                                          ),
                                                        ),
                                                      ),
                                                    ),
                                                    // Kleines Trash-Icon nur anzeigen, wenn ein Cover existiert
                                                    if (p.coverImageUrl !=
                                                            null &&
                                                        p
                                                            .coverImageUrl!
                                                            .isNotEmpty)
                                                      Positioned(
                                                        left: 4,
                                                        bottom: 4,
                                                        child: Container(
                                                          width: 28,
                                                          height: 28,
                                                          decoration:
                                                              const BoxDecoration(
                                                                color: Color(
                                                                  0x40000000,
                                                                ), // #00000040
                                                                shape: BoxShape
                                                                    .circle,
                                                              ),
                                                          child: IconButton(
                                                            tooltip:
                                                                'Cover löschen',
                                                            padding:
                                                                EdgeInsets.zero,
                                                            constraints:
                                                                const BoxConstraints(),
                                                            icon: const Icon(
                                                              Icons
                                                                  .delete_outline,
                                                              size: 16,
                                                              color:
                                                                  Colors.white,
                                                            ),
                                                            onPressed:
                                                                _busyCovers
                                                                    .contains((
                                                                      p.avatarId,
                                                                      p.id,
                                                                    ))
                                                                ? null
                                                                : () =>
                                                                      _editCover(
                                                                        p,
                                                                        remove:
                                                                            true,
                                                                      ),
                                                          ),
                                                        ),
                                                      ),
                                                    // Großer "Playlist löschen"-Chip oben links im Bild
                                                    Positioned(
                                                      left: 6,
                                                      top: 6,
                                                      child: OutlinedButton(
                                                        onPressed: () =>
                                                            _confirmDeletePlaylist(
                                                              p,
                                                            ),
                                                        style: OutlinedButton.styleFrom(
                                                          padding:
                                                              const EdgeInsets.symmetric(
                                                                horizontal: 6,
                                                                vertical: 2,
                                                              ),
                                                          side:
                                                              const BorderSide(
                                                                color: Colors
                                                                    .white70,
                                                                width: 1,
                                                              ),
                                                          foregroundColor:
                                                              Colors.white,
                                                          backgroundColor:
                                                              const Color(
                                                                0x55000000,
                                                              ),
                                                          textStyle:
                                                              const TextStyle(
                                                                fontSize: 10,
                                                              ),
                                                          minimumSize:
                                                              const Size(0, 0),
                                                          tapTargetSize:
                                                              MaterialTapTargetSize
                                                                  .shrinkWrap,
                                                        ),
                                                        child: const Text(
                                                          'Playlist löschen',
                                                        ),
                                                      ),
                                                    ),
                                                  ],
                                                ),
                                              ),
                                              const SizedBox(height: 8),
                                            ],
                                          ),
                                          const SizedBox(width: 16),
                                          // Rechte Spalte: Wochentage + kleine Buttons
                                          Expanded(
                                            child: Column(
                                              crossAxisAlignment:
                                                  CrossAxisAlignment.start,
                                              children: [
                                                if (p.highlightTag != null) ...[
                                                  const SizedBox(height: 6),
                                                  Container(
                                                    padding:
                                                        const EdgeInsets.symmetric(
                                                          horizontal: 8,
                                                          vertical: 2,
                                                        ),
                                                    decoration: BoxDecoration(
                                                      color: Colors.amber
                                                          .withValues(
                                                            alpha: 0.3,
                                                          ),
                                                      borderRadius:
                                                          BorderRadius.circular(
                                                            12,
                                                          ),
                                                      border: Border.all(
                                                        color: Colors.amber,
                                                      ),
                                                    ),
                                                    child: Text(
                                                      p.highlightTag!,
                                                      style: const TextStyle(
                                                        fontSize: 11,
                                                        color: Colors.amber,
                                                      ),
                                                    ),
                                                  ),
                                                ],
                                                const SizedBox(height: 4),
                                                _buildSafeSummary(p),
                                                const SizedBox(height: 8),
                                                LayoutBuilder(
                                                  builder: (context, constraints) {
                                                    final isNarrow =
                                                        constraints.maxWidth <
                                                        240;
                                                    final buttons = [
                                                      SizedBox(
                                                        height: 24,
                                                        child: ElevatedButton(
                                                          onPressed: () =>
                                                              _openEdit(p),
                                                          style: ElevatedButton.styleFrom(
                                                            backgroundColor:
                                                                Colors.white,
                                                            foregroundColor:
                                                                AppColors
                                                                    .magenta,
                                                            padding:
                                                                const EdgeInsets.symmetric(
                                                                  horizontal:
                                                                      12,
                                                                  vertical: 10,
                                                                ),
                                                            shape: RoundedRectangleBorder(
                                                              borderRadius:
                                                                  BorderRadius.circular(
                                                                    12,
                                                                  ),
                                                            ),
                                                            minimumSize:
                                                                const Size(
                                                                  0,
                                                                  24,
                                                                ),
                                                          ),
                                                          child: ShaderMask(
                                                            blendMode:
                                                                BlendMode.srcIn,
                                                            shaderCallback: (b) =>
                                                                const LinearGradient(
                                                                  colors: [
                                                                    AppColors
                                                                        .magenta,
                                                                    AppColors
                                                                        .lightBlue,
                                                                  ],
                                                                  begin: Alignment
                                                                      .topLeft,
                                                                  end: Alignment
                                                                      .bottomRight,
                                                                ).createShader(
                                                                  b,
                                                                ),
                                                            child: const Text(
                                                              'Scheduler',
                                                              style: TextStyle(
                                                                fontWeight:
                                                                    FontWeight
                                                                        .w600,
                                                                fontSize: 14,
                                                              ),
                                                            ),
                                                          ),
                                                        ),
                                                      ),
                                                      SizedBox(
                                                        height: 24,
                                                        child: ElevatedButton(
                                                          onPressed: () =>
                                                              _openTimeline(p),
                                                          style: ElevatedButton.styleFrom(
                                                            backgroundColor:
                                                                Colors.white,
                                                            foregroundColor:
                                                                AppColors
                                                                    .magenta,
                                                            padding:
                                                                const EdgeInsets.symmetric(
                                                                  horizontal:
                                                                      12,
                                                                  vertical: 10,
                                                                ),
                                                            shape: RoundedRectangleBorder(
                                                              borderRadius:
                                                                  BorderRadius.circular(
                                                                    12,
                                                                  ),
                                                            ),
                                                            minimumSize:
                                                                const Size(
                                                                  0,
                                                                  24,
                                                                ),
                                                          ),
                                                          child: ShaderMask(
                                                            blendMode:
                                                                BlendMode.srcIn,
                                                            shaderCallback: (b) =>
                                                                const LinearGradient(
                                                                  colors: [
                                                                    AppColors
                                                                        .magenta,
                                                                    AppColors
                                                                        .lightBlue,
                                                                  ],
                                                                  begin: Alignment
                                                                      .topLeft,
                                                                  end: Alignment
                                                                      .bottomRight,
                                                                ).createShader(
                                                                  b,
                                                                ),
                                                            child: const Text(
                                                              'Timeline',
                                                              style: TextStyle(
                                                                fontWeight:
                                                                    FontWeight
                                                                        .w600,
                                                                fontSize: 14,
                                                              ),
                                                            ),
                                                          ),
                                                        ),
                                                      ),
                                                    ];
                                                    return isNarrow
                                                        ? Column(
                                                            crossAxisAlignment:
                                                                CrossAxisAlignment
                                                                    .start,
                                                            children: [
                                                              buttons[0],
                                                              const SizedBox(
                                                                height: 6,
                                                              ),
                                                              buttons[1],
                                                            ],
                                                          )
                                                        : Row(
                                                            children: [
                                                              buttons[0],
                                                              const SizedBox(
                                                                width: 8,
                                                              ),
                                                              buttons[1],
                                                            ],
                                                          );
                                                  },
                                                ),
                                              ],
                                            ),
                                          ),
                                        ],
                                      ),
                                    ],
                                  ),
                                ),
                              );
                            },
                          ),
                  ),
                ),
              ],
            ),
      bottomNavigationBar: AvatarBottomNavBar(
        avatarId: _getEffectiveAvatarId(),
        currentScreen: 'playlists',
      ),
    );
  }
}
