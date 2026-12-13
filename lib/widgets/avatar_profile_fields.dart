import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';

import '../models/avatar_data.dart';
import '../services/avatar_info_draft.dart';
import '../services/avatar_section_session.dart';
import '../services/localization_service.dart';
import '../theme/app_theme.dart';

const _favorites = {
  'Fashion': 'fashion',
  'Healthy Food': 'food',
  'Technology': 'technology',
  'DIY': 'diy',
  'Relationships': 'relationships',
  'Family': 'family',
  'Career': 'career',
};

class AvatarProfileFields extends StatelessWidget {
  const AvatarProfileFields({
    super.key,
    required this.avatarId,
    this.compact = false,
  });
  final String avatarId;
  final bool compact;

  @override
  Widget build(BuildContext context) => ExpansionTile(
    key: ValueKey(avatarId),
    collapsedBackgroundColor: Colors.white.withValues(alpha: .04),
    backgroundColor: Colors.black.withValues(alpha: .95),
    collapsedIconColor: AppColors.magenta,
    iconColor: AppColors.lightBlue,
    title: Text(
      context.watch<LocalizationService>().t('avatar.infoSection'),
      style: const TextStyle(color: Colors.white),
    ),
    children: [_AvatarInfoForm(avatarId: avatarId, compact: compact)],
  );
}

class _AvatarInfoForm extends StatefulWidget {
  const _AvatarInfoForm({required this.avatarId, required this.compact});
  final String avatarId;
  final bool compact;
  @override
  State<_AvatarInfoForm> createState() => _AvatarInfoFormState();
}

class _AvatarInfoFormState extends State<_AvatarInfoForm> {
  final _controllers = {
    for (final key in AvatarInfoDraft.textFields) key: TextEditingController(),
  };
  AvatarInfoDraft? _draft;
  StreamSubscription<void>? _closed;
  @override
  void initState() {
    super.initState();
    _open();
  }

  void _open() {
    _detach();
    final visit = AvatarSectionSession.forCurrentOwner(widget.avatarId);
    _draft = visit?.avatarInfo;
    _draft?.addListener(_sync);
    _closed = visit?.closed.listen((_) {
      _detach();
      _sync();
    });
    _sync();
  }

  void _sync() {
    if (!mounted) return;
    for (final entry in _controllers.entries) {
      final value = _draft?.text(entry.key) ?? '';
      if (entry.value.text != value) entry.value.text = value;
    }
    setState(() {});
  }

  void _detach() {
    _closed?.cancel();
    _closed = null;
    _draft?.removeListener(_sync);
    _draft = null;
  }

  @override
  void dispose() {
    _detach();
    for (final field in _controllers.values) {
      field.dispose();
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();
    final draft = _draft;
    Widget body = const SizedBox.shrink();
    if (draft == null || (!draft.ready && draft.failed)) {
      body = TextButton.icon(
        onPressed: _open,
        icon: const Icon(Icons.refresh),
        label: Text(loc.t('creatorLanding.retry')),
      );
    } else {
      body = draft.ready ? _form(draft, loc) : const LinearProgressIndicator();
    }
    if (widget.compact) {
      final media = MediaQuery.of(context);
      body = ConstrainedBox(
        constraints: BoxConstraints(
          maxHeight: (media.size.height - media.viewInsets.bottom) * .43,
        ),
        child: SingleChildScrollView(child: body),
      );
    }
    return body;
  }

  Widget _form(AvatarInfoDraft draft, LocalizationService loc) => Padding(
    padding: const EdgeInsets.fromLTRB(12, 8, 12, 16),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        TextField(
          controller: _controllers['shortBio'],
          enabled: !draft.saving,
          minLines: 6,
          maxLines: 12,
          maxLength: AvatarData.maxBioLength,
          textCapitalization: TextCapitalization.sentences,
          inputFormatters: [TextInputFormatter.withFunction(_limitBio)],
          decoration: InputDecoration(
            labelText: loc.t('avatar.shortBio'),
            floatingLabelBehavior: FloatingLabelBehavior.always,
            alignLabelWithHint: true,
            helperText: loc.t('avatar.shortBioHint'),
            helperMaxLines: 3,
            counterText:
                '${_controllers['shortBio']!.text.runes.length} / ${AvatarData.maxBioLength}',
          ),
          onChanged: (value) => draft.edit('shortBio', value),
        ),
        const SizedBox(height: 24),
        Text(
          loc.t('avatar.topics'),
          style: Theme.of(context).textTheme.titleMedium,
        ),
        const SizedBox(height: 6),
        Text(
          loc.t('chatTopics.hint'),
          style: Theme.of(context).textTheme.bodySmall,
        ),
        for (final key in AvatarInfoDraft.textFields.skip(1))
          Padding(
            padding: const EdgeInsets.only(top: 14),
            child: TextField(
              controller: _controllers[key],
              enabled: !draft.saving,
              maxLength: 48,
              decoration: InputDecoration(
                label: Text(loc.t('chatTopics.$key'), maxLines: 2),
                counterText: '',
              ),
              onChanged: (value) => draft.edit(key, value),
            ),
          ),
        const SizedBox(height: 16),
        Text(loc.t('chatTopics.favorites')),
        Wrap(
          spacing: 6,
          runSpacing: 4,
          children: [
            for (final entry in _favorites.entries)
              FilterChip(
                label: Text(loc.t('chatTopics.${entry.value}')),
                selected: draft.favorites.contains(entry.key),
                onSelected: draft.saving
                    ? null
                    : (selected) {
                        final values = draft.favorites.toSet();
                        if (selected) {
                          values.add(entry.key);
                        } else {
                          values.remove(entry.key);
                        }
                        draft.edit(
                          'favorites',
                          _favorites.keys.where(values.contains).toList(),
                        );
                      },
              ),
          ],
        ),
        if (draft.failed) Text(loc.t('avatars.details.saveFailed')),
        // The setup guide and crop dialog have no Datenwelt app bar.
        if (widget.compact) ...[
          const SizedBox(height: 14),
          if (draft.saving) const LinearProgressIndicator(),
          Align(
            alignment: Alignment.centerRight,
            child: FilledButton.icon(
              onPressed: draft.dirty && !draft.saving ? draft.save : null,
              icon: const Icon(Icons.save_outlined),
              label: Text(loc.t('avatars.details.saveTooltip')),
            ),
          ),
        ],
      ],
    ),
  );

  static TextEditingValue _limitBio(
    TextEditingValue old,
    TextEditingValue next,
  ) {
    if (next.text.runes.length <= AvatarData.maxBioLength) return next;
    var length = 0;
    final text = next.text.characters.takeWhile((cluster) {
      length += cluster.runes.length;
      return length <= AvatarData.maxBioLength;
    }).join();
    return TextEditingValue(
      text: text,
      selection: TextSelection.collapsed(offset: text.length),
    );
  }
}
