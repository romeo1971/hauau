import 'package:cloud_functions/cloud_functions.dart';
import 'package:country_picker/country_picker.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../models/media_models.dart';
import '../services/gallery_media_upload.dart';
import '../services/localization_service.dart';
import 'profile_contact_fields.dart' show sellerContactDecoration;

typedef MusicRightsRequest = Future<Map> Function(Map<String, dynamic> data);

Future<void> showMediaMusicRights(
  BuildContext context,
  AvatarMedia media,
  String? sellerUid, {
  MusicRightsRequest? request,
}) {
  Future<Map> call(Map<String, dynamic> data) async {
    if (sellerUid == null ||
        FirebaseAuth.instance.currentUser?.uid != sellerUid) {
      throw StateError('Seller changed');
    }
    final response = await FirebaseFunctions.instanceFor(
      region: 'us-central1',
    ).httpsCallable('manageMediaMusicRights').call(data);
    return response.data as Map;
  }

  return showDialog<void>(
    context: context,
    barrierDismissible: false,
    builder: (_) => _MusicRightsDialog(media, request ?? call),
  );
}

class _MusicRightsDialog extends StatefulWidget {
  const _MusicRightsDialog(this.media, this.request);
  final AvatarMedia media;
  final MusicRightsRequest request;
  @override
  State<_MusicRightsDialog> createState() => _MusicRightsDialogState();
}

class _MusicRightsDialogState extends State<_MusicRightsDialog> {
  final form = GlobalKey<FormState>();
  final countries = <String>{};
  final evidence = TextEditingController();
  final count = TextEditingController(),
      reference = TextEditingController(),
      seconds = TextEditingController();
  bool loading = true, saving = false, conflict = false;
  String? errorKey, version, path, generation, previous, kind, usage;

  Map<String, dynamic> get target => {
    'avatarId': widget.media.avatarId,
    'mediaType': widget.media.type.name,
    'documentId': widget.media.documentId,
    'expectedUrl': widget.media.url,
  };
  bool get gema => kind == 'gemaFull' || kind == 'gemaPartial';
  bool get single => int.tryParse(count.text.trim()) == 1;

  @override
  void initState() {
    super.initState();
    load();
  }

  @override
  void dispose() {
    for (final field in [evidence, count, reference, seconds]) {
      field.dispose();
    }
    super.dispose();
  }

  Future<void> load() async {
    setState(() {
      loading = true;
      errorKey = null;
    });
    try {
      final response = await widget.request({...target, 'action': 'get'});
      if (!mounted) return;
      final claim = response['declaration'] as Map?;
      setState(() {
        version = response['sourceVersion'] as String;
        path = response['sourcePath'] as String;
        generation = response['sourceGeneration'] as String?;
        previous = claim?['receiptId'] as String?;
        kind = claim?['kind'] as String?;
        usage = claim?['usage'] as String?;
        countries
          ..clear()
          ..addAll((claim?['territories'] as List? ?? []).cast<String>());
        evidence.text = claim?['evidenceReference'] as String? ?? '';
        count.text = claim?['workCount']?.toString() ?? '';
        reference.text = claim?['workReference'] as String? ?? '';
        final ms = claim?['durationMs'] as int? ?? widget.media.durationMs;
        seconds.text = ms == null ? '' : (ms / 1000).toString();
        conflict = false;
      });
    } catch (_) {
      if (mounted) setState(() => errorKey = 'music.loadError');
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  Future<void> save() async {
    if (saving || kind == null || form.currentState?.validate() != true) return;
    setState(() {
      saving = true;
      errorKey = null;
    });
    final ms = double.tryParse(seconds.text.trim().replaceAll(',', '.'));
    try {
      await widget.request({
        ...target,
        'action': 'set',
        'sourceVersion': version,
        'sourcePath': path,
        'sourceGeneration': generation,
        'previousReceiptId': previous,
        'declaration': {
          'kind': kind,
          if (gema || kind == 'direct')
            'territories': countries.toList()..sort(),
          if (kind == 'direct' && evidence.text.trim().isNotEmpty)
            'evidenceReference': evidence.text.trim(),
          if (gema) ...{
            'usage': usage,
            'workCount': int.parse(count.text.trim()),
            if (single && reference.text.trim().isNotEmpty)
              'workReference': reference.text.trim(),
            if (single && ms != null) 'durationMs': (ms * 1000).round(),
          },
        },
      });
      if (mounted) Navigator.pop(context);
    } catch (e) {
      if (mounted) {
        setState(() {
          conflict = e is FirebaseFunctionsException && e.code == 'aborted';
          errorKey = conflict
              ? 'music.changed'
              : e is FirebaseFunctionsException &&
                    e.details is Map &&
                    (e.details as Map)['reason'] == 'track-duration'
              ? 'music.trackLimit'
              : 'avatars.details.saveFailed';
        });
      }
    } finally {
      if (mounted) setState(() => saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();
    String label(String key) => loc.t('music.$key');
    String? invalid(bool issue) => issue ? label('check') : null;
    Widget select(
      String? value,
      String title,
      Map<String, String> labels,
      ValueChanged<String?> changed,
    ) => DropdownButtonFormField<String>(
      initialValue: value,
      isExpanded: true,
      itemHeight: null,
      isDense: false,
      decoration: sellerContactDecoration(context, title),
      items: [
        for (final e in labels.entries)
          DropdownMenuItem(value: e.key, child: Text(e.value)),
      ],
      onChanged: saving ? null : changed,
      validator: (v) => invalid(v == null),
    );
    Widget field(
      TextEditingController controller,
      String key, {
      TextInputType? keyboard,
      FormFieldValidator<String>? validate,
      ValueChanged<String>? changed,
    }) => TextFormField(
      controller: controller,
      enabled: !saving,
      keyboardType: keyboard,
      decoration: sellerContactDecoration(context, label(key)),
      validator: validate,
      onChanged: changed,
    );
    final waiting = loading || version == null;
    return PopScope(
      canPop: !saving,
      child: AlertDialog(
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
        title: Text(label('title')),
        content: SizedBox(
          width: 440,
          child: SingleChildScrollView(
            child: Form(
              key: form,
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                spacing: 12,
                children: [
                  if (loading) const LinearProgressIndicator(),
                  if (!waiting) ...[
                    select(kind, label('declaration'), {
                      'unknown': loc.t('campaignAdmin.artist.unknown'),
                      'noMusic': label('none'),
                      'direct': label('direct'),
                      'gemaFull': label('full'),
                      'gemaPartial': label('partial'),
                    }, (v) => setState(() => kind = v)),
                    if (gema || kind == 'direct')
                      FormField<void>(
                        validator: (_) => invalid(countries.isEmpty),
                        builder: (state) => Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              label('territories'),
                              style: Theme.of(context).textTheme.labelMedium,
                            ),
                            Wrap(
                              spacing: 6,
                              children: [
                                FilterChip(
                                  label: Text(label('world')),
                                  selected: countries.contains('WORLD'),
                                  onSelected: saving
                                      ? null
                                      : (selected) => setState(() {
                                          if (selected) {
                                            countries
                                              ..clear()
                                              ..add('WORLD');
                                          } else {
                                            countries.remove('WORLD');
                                          }
                                        }),
                                ),
                                for (final code in countries.where(
                                  (c) => c != 'WORLD',
                                ))
                                  InputChip(
                                    label: Text(code),
                                    onDeleted: saving
                                        ? null
                                        : () => setState(
                                            () => countries.remove(code),
                                          ),
                                  ),
                                ActionChip(
                                  avatar: const Icon(Icons.add, size: 16),
                                  label: Text(loc.t('profile.country')),
                                  onPressed: saving
                                      ? null
                                      : () => showCountryPicker(
                                          context: context,
                                          useSafeArea: true,
                                          onSelect: (country) {
                                            if (mounted) {
                                              setState(() {
                                                countries
                                                  ..remove('WORLD')
                                                  ..add(country.countryCode);
                                              });
                                            }
                                          },
                                        ),
                                ),
                              ],
                            ),
                            if (state.hasError)
                              Text(
                                state.errorText!,
                                style: TextStyle(
                                  color: Theme.of(context).colorScheme.error,
                                ),
                              ),
                          ],
                        ),
                      ),
                    if (kind == 'direct') field(evidence, 'evidence'),
                    if (gema) ...[
                      select(usage, label('use'), {
                        if (widget.media.type == AvatarMediaType.audio)
                          'musicTrack': label('track'),
                        if (widget.media.type == AvatarMediaType.video)
                          'musicVideo': label('video'),
                        'other': label('other'),
                      }, (v) => setState(() => usage = v)),
                      field(
                        count,
                        'works',
                        keyboard: TextInputType.number,
                        validate: (v) =>
                            invalid((int.tryParse(v?.trim() ?? '') ?? 0) < 1),
                        changed: (_) => setState(() {}),
                      ),
                      if (single) ...[
                        field(reference, 'reference'),
                        field(
                          seconds,
                          'duration',
                          keyboard: const TextInputType.numberWithOptions(
                            decimal: true,
                          ),
                          validate: (v) {
                            if (v == null || v.trim().isEmpty) return null;
                            final s = double.tryParse(
                              v.trim().replaceAll(',', '.'),
                            );
                            if (s != null &&
                                (usage == 'musicTrack' ||
                                    usage == 'musicVideo') &&
                                s >
                                    GalleryMediaUpload
                                        .maxTrackDuration
                                        .inSeconds) {
                              return label('trackLimit');
                            }
                            return invalid(
                              s == null ||
                                  !s.isFinite ||
                                  s < 0.001 ||
                                  s > 9007199254740,
                            );
                          },
                        ),
                      ],
                    ],
                  ],
                  if (errorKey != null)
                    Text(
                      loc.t(errorKey!),
                      style: TextStyle(
                        color: Theme.of(context).colorScheme.error,
                      ),
                    ),
                ],
              ),
            ),
          ),
        ),
        actions: [
          TextButton(
            onPressed: saving ? null : () => Navigator.pop(context),
            child: Text(MaterialLocalizations.of(context).cancelButtonLabel),
          ),
          if (!loading && (conflict || version == null))
            TextButton(
              onPressed: load,
              child: Text(loc.t('campaignAdmin.files.retry')),
            )
          else
            FilledButton(
              onPressed: waiting || saving || kind == null ? null : save,
              child: Text(loc.t('avatars.details.saveTooltip')),
            ),
        ],
      ),
    );
  }
}
