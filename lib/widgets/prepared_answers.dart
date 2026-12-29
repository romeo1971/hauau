import 'dart:async';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:url_launcher/url_launcher.dart';
import '../models/media_models.dart';
import '../web/web_helpers.dart' as web;
import 'media/avatar_setup_preview.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../services/localization_service.dart';
import '../services/prepared_content.dart';
import 'custom_text_field.dart';
import 'prepared_voice_button.dart';
import 'voice_offer_button.dart';

Future<void> showFileFaqEditor(
  BuildContext context, {
  required String avatarId,
  required Map<String, String> scope,
  required String fileName,
  String? fileVersion,
  ImageProvider? preview,
}) => showModalBottomSheet<void>(
  context: context,
  isScrollControlled: true,
  useSafeArea: true,
  builder: (_) => FractionallySizedBox(
    heightFactor: 0.85,
    child: _Editor(
      avatarId: avatarId,
      scope: scope,
      fileName: fileName,
      fileVersion: fileVersion,
      preview: preview,
    ),
  ),
);

class PreparedAnswersEditor extends StatelessWidget {
  final AvatarMedia media;
  final ImageProvider? Function()? previewImage;
  const PreparedAnswersEditor({
    super.key,
    required this.media,
    this.previewImage,
  });

  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();
    return Tooltip(
      message: loc.t('qa.editFile'),
      child: TextButton.icon(
        style: TextButton.styleFrom(
          foregroundColor: Colors.white,
          backgroundColor: Colors.black87,
          padding: const EdgeInsets.symmetric(horizontal: 8),
          minimumSize: const Size(48, 32),
          tapTargetSize: MaterialTapTargetSize.shrinkWrap,
        ),
        onPressed: () => showFileFaqEditor(
          context,
          avatarId: media.avatarId,
          scope: preparedMediaScope(media),
          fileName: media.fileName,
          preview: previewImage?.call(),
        ),
        icon: const Icon(Icons.edit_outlined, size: 14),
        label: Text(loc.t('qa.fileShort')),
      ),
    );
  }
}

class _AnswerAttachment extends StatefulWidget {
  final String avatarId, answerId, name;
  final Map<String, String>? scope;
  const _AnswerAttachment({
    required this.avatarId,
    required this.answerId,
    required this.scope,
    required this.name,
  });
  @override
  State<_AnswerAttachment> createState() => _AnswerAttachmentState();
}

class _AnswerAttachmentState extends State<_AnswerAttachment> {
  bool _loading = false;
  Map<String, dynamic>? _file;
  Future<void> _open() async {
    if (_loading) return;
    setState(() => _loading = true);
    final uid = FirebaseAuth.instance.currentUser?.uid;
    try {
      final file = await preparedContent(
        widget.avatarId,
        'attachment',
        scope: widget.scope,
        answerId: widget.answerId,
      );
      if (!mounted || uid != FirebaseAuth.instance.currentUser?.uid) return;
      if (file['type'] == 'document') {
        if (!await launchUrl(Uri.parse(file['url']))) {
          throw StateError('Cannot open document');
        }
      } else {
        setState(() => _file = file);
      }
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              context.read<LocalizationService>().t('training.failed'),
            ),
          ),
        );
      }
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final file = _file;
    if (file == null) {
      return TextButton.icon(
        onPressed: _loading ? null : _open,
        icon: const Icon(Icons.perm_media_outlined),
        label: Text(widget.name),
      );
    }
    return SizedBox(
      width: 250,
      child: AvatarSetupPreview(
        type: AvatarMediaType.values.byName(file['type']),
        url: file['url'],
      ),
    );
  }
}

class _Editor extends StatefulWidget {
  final String avatarId;
  final Map<String, String> scope;
  final String fileName;
  final String? fileVersion;
  final ImageProvider? preview;
  const _Editor({
    required this.avatarId,
    required this.scope,
    required this.fileName,
    this.fileVersion,
    this.preview,
  });
  @override
  State<_Editor> createState() => _EditorState();
}

class _EditorState extends State<_Editor> {
  final _question = TextEditingController(), _answer = TextEditingController();
  final _uid = FirebaseAuth.instance.currentUser?.uid;
  List<Map<String, dynamic>>? _items;
  late String _id;
  int _revision = 0;
  bool _saving = false, _failed = false;
  bool _hasOwnVoice = false;
  String? _sourceVersion;
  int _loadGeneration = 0;
  late final VoidCallback _notifyFileChanged;
  bool get current => mounted && _uid == FirebaseAuth.instance.currentUser?.uid;
  @override
  void initState() {
    super.initState();
    final avatarId = widget.avatarId, scope = widget.scope;
    _notifyFileChanged = () {
      if (_uid != null && FirebaseAuth.instance.currentUser?.uid == _uid) {
        web.notifyFileFaqChanged(_uid, avatarId, scope);
      }
    };
    _select(null);
    unawaited(_load());
  }

  void _select(Map<String, dynamic>? row) {
    _id =
        row?['id'] ?? FirebaseFirestore.instance.collection('avatars').doc().id;
    _revision = row?['revision'] ?? 0;
    _question.text = row?['question'] ?? '';
    _answer.text = row?['answer'] ?? '';
  }

  Future<void> _load() async {
    final request = ++_loadGeneration;
    try {
      final list = await preparedContent(
        widget.avatarId,
        'list',
        scope: widget.scope,
        fields: {'fileVersion': ?widget.fileVersion},
      );
      if (current && request == _loadGeneration) {
        if (_sourceVersion != null && list['sourceVersion'] != _sourceVersion) {
          setState(() => _failed = true);
          return;
        }
        setState(() {
          final firstLoad = _items == null;
          _items = _rows(list);
          _sourceVersion = list['sourceVersion'];
          if (firstLoad &&
              _items!.isNotEmpty &&
              _question.text.isEmpty &&
              _answer.text.isEmpty) {
            _select(_items!.first);
          }
          _hasOwnVoice = (list['hasOwnVoice'] ?? list['canRecord']) == true;
          _failed = false;
        });
      }
    } catch (_) {
      if (current && request == _loadGeneration) setState(() => _failed = true);
    }
  }

  Future<void> _delete() async {
    if (_saving || !current) return;
    setState(() => _saving = true);
    final loc = context.read<LocalizationService>();
    try {
      final confirmed = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: Text(loc.t('qa.remove')),
          content: Text(_question.text),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: Text(loc.t('buttons.cancel')),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: Text(loc.t('qa.remove')),
            ),
          ],
        ),
      );
      if (confirmed != true || !current) return;
      await preparedContent(
        widget.avatarId,
        'delete',
        scope: widget.scope,
        answerId: _id,
        fields: {
          'revision': _revision,
          'fileVersion': ?widget.fileVersion,
          'expectedSourceVersion': ?_sourceVersion,
        },
      );
      _notifyFileChanged();
      if (!current) return;
      _select(null);
      await _load();
      if (current && _items?.isNotEmpty == true) {
        setState(() => _select(_items!.first));
      }
    } catch (_) {
      if (mounted && current) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(loc.t('avatars.details.saveFailed'))),
        );
        await _load();
      }
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _save() async {
    if (_saving ||
        !current ||
        _question.text.trim().isEmpty ||
        _answer.text.trim().isEmpty) {
      return;
    }
    setState(() => _saving = true);
    try {
      final result = await preparedContent(
        widget.avatarId,
        'save',
        answerId: _id,
        scope: widget.scope,
        fields: {
          'question': _question.text.trim(),
          'answer': _answer.text.trim(),
          'revision': _revision,
          'fileVersion': ?widget.fileVersion,
          'expectedSourceVersion': ?_sourceVersion,
        },
      );
      _notifyFileChanged();
      if (!current) return;
      _revision = result['revision'];
      await _load();
    } catch (_) {
      if (mounted && current) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              context.read<LocalizationService>().t(
                'avatars.details.saveFailed',
              ),
            ),
          ),
        );
        await _load();
      }
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  void dispose() {
    _question.dispose();
    _answer.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();
    final selected = _items?.where((e) => e['id'] == _id).firstOrNull;
    final saved =
        selected != null &&
        selected['question'] == _question.text.trim() &&
        selected['answer'] == _answer.text.trim();
    final canAdd = _items != null && _items!.length < 5;
    final kind = AvatarMediaType.values.byName(widget.scope['mediaType']!);
    final typeLabel = loc.t('campaignShop.${kind.name}');
    final (icon, tint) = switch (kind) {
      AvatarMediaType.image => (Icons.image_outlined, const Color(0xff83c9e1)),
      AvatarMediaType.video => (
        Icons.play_circle_outline,
        const Color(0xff8fbaff),
      ),
      AvatarMediaType.audio => (Icons.graphic_eq, const Color(0xfff0a2df)),
      AvatarMediaType.document => (
        Icons.description_outlined,
        const Color(0xffe4c58c),
      ),
    };
    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 8, 12, 0),
          child: Row(
            children: [
              Expanded(
                child: Text(
                  loc.t('qa.editFile'),
                  style: Theme.of(context).textTheme.titleLarge,
                ),
              ),
              IconButton(
                tooltip: loc.t('playlists.create'),
                onPressed: _saving || !canAdd
                    ? null
                    : () => setState(() => _select(null)),
                icon: const Icon(Icons.add),
              ),
              const CloseButton(),
            ],
          ),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 4, 16, 12),
          child: Row(
            children: [
              Semantics(
                image: true,
                label: '$typeLabel · ${widget.fileName}',
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(8),
                  child: SizedBox(
                    width: 104,
                    height: 78,
                    child: Stack(
                      fit: StackFit.expand,
                      children: [
                        DecoratedBox(
                          decoration: BoxDecoration(
                            gradient: LinearGradient(
                              begin: Alignment.topLeft,
                              end: Alignment.bottomRight,
                              colors: [
                                Color.alphaBlend(
                                  tint.withValues(alpha: .28),
                                  const Color(0xff181820),
                                ),
                                const Color(0xff17171c),
                              ],
                            ),
                          ),
                          child: Icon(icon, size: 38, color: tint),
                        ),
                        if (widget.preview case final image?)
                          Image(
                            image: image,
                            fit: BoxFit.contain,
                            excludeFromSemantics: true,
                            frameBuilder: (_, child, frame, _) => frame == null
                                ? const SizedBox.shrink()
                                : ColoredBox(
                                    color: const Color(0xff17171c),
                                    child: child,
                                  ),
                            errorBuilder: (_, _, _) => const SizedBox.shrink(),
                          ),
                      ],
                    ),
                  ),
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      widget.fileName,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.titleMedium,
                    ),
                    const SizedBox(height: 3),
                    Text(
                      [
                        typeLabel,
                        if (_items != null) '${_items!.length} / 5',
                      ].join(' · '),
                      style: Theme.of(context).textTheme.bodySmall,
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
        Expanded(
          child: ListView(
            padding: EdgeInsets.fromLTRB(
              16,
              0,
              16,
              MediaQuery.viewInsetsOf(context).bottom + 16,
            ),
            children: [
              if (_failed)
                IconButton(onPressed: _load, icon: const Icon(Icons.refresh))
              else if (_items == null)
                const LinearProgressIndicator(),
              for (final row in _items ?? <Map<String, dynamic>>[])
                ListTile(
                  selected: row['id'] == _id,
                  selectedColor: Theme.of(context).colorScheme.onSurface,
                  title: Text(row['question']),
                  onTap: _saving ? null : () => setState(() => _select(row)),
                  trailing: const Icon(Icons.edit_outlined, size: 18),
                ),
              const SizedBox(height: 12),
              CustomTextArea(
                label: loc.t('qa.question'),
                controller: _question,
                enabled: !_saving,
                minLines: 1,
                maxLines: 3,
                onChanged: (_) => setState(() {}),
              ),
              const SizedBox(height: 12),
              CustomTextArea(
                label: loc.t('qa.answer'),
                controller: _answer,
                enabled: !_saving,
                onChanged: (_) => setState(() {}),
              ),
              if (_items != null && !_hasOwnVoice)
                Align(
                  alignment: Alignment.centerLeft,
                  child: VoiceOfferButton(
                    avatarId: widget.avatarId,
                    forAnswer: true,
                    onReturn: _load,
                  ),
                ),
              Row(
                children: [
                  TextButton.icon(
                    onPressed:
                        _saving ||
                            _failed ||
                            _items == null ||
                            (!canAdd && selected == null) ||
                            saved ||
                            _question.text.trim().isEmpty ||
                            _answer.text.trim().isEmpty
                        ? null
                        : _save,
                    icon: const Icon(Icons.save_outlined),
                    label: Text(loc.t('avatars.details.saveTooltip')),
                  ),
                  if (selected != null)
                    IconButton(
                      tooltip: loc.t('qa.remove'),
                      onPressed: _saving || _failed ? null : _delete,
                      icon: const Icon(Icons.delete_outline),
                    ),
                  if (saved && _answer.text.trim().isNotEmpty)
                    PreparedVoiceButton(
                      key: ValueKey((_id, _revision)),
                      avatarId: widget.avatarId,
                      answerId: _id,
                      text: _answer.text.trim(),
                      scope: widget.scope,
                      owner: true,
                      onRecorded: _notifyFileChanged,
                    ),
                ],
              ),
            ],
          ),
        ),
      ],
    );
  }
}

List<Map<String, dynamic>> _rows(Map<String, dynamic> result) =>
    (result['items'] as List)
        .map((v) => Map<String, dynamic>.from(v as Map))
        .toList();

/// The chat owns the scope key so switching avatars or timeline items discards old results.
class FanQuestions extends StatefulWidget {
  final String avatarId;
  final Map<String, String>? scope;
  const FanQuestions({super.key, required this.avatarId, this.scope});
  @override
  State<FanQuestions> createState() => _FanQuestionsState();
}

class _FanQuestionsState extends State<FanQuestions> {
  late final _uid = FirebaseAuth.instance.currentUser?.uid;
  List<Map<String, dynamic>> _items = [];
  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  Future<List<Map<String, dynamic>>> _fetch() async => _rows(
    await preparedContent(widget.avatarId, 'list', scope: widget.scope),
  );
  bool get current =>
      mounted && _uid != null && _uid == FirebaseAuth.instance.currentUser?.uid;
  Future<void> _load() async {
    try {
      final items = await _fetch();
      if (current) setState(() => _items = items);
    } catch (_) {
      if (current) setState(() => _items = []);
    }
  }

  Future<void> _open(String id) async {
    try {
      final currentRows = await _fetch();
      if (!current) return;
      setState(() => _items = currentRows);
      final r = currentRows.where((e) => e['id'] == id).firstOrNull;
      if (r == null || !mounted) return;
      await showDialog<void>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: Text(r['question']),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                if ((r['answer'] as String).isNotEmpty) Text(r['answer']),
                if (r['attachment'] != null)
                  _AnswerAttachment(
                    avatarId: widget.avatarId,
                    answerId: id,
                    scope: widget.scope,
                    name: r['attachment']['name'],
                  ),
              ],
            ),
          ),
          actions: [
            if (r['audio'] == true)
              PreparedVoiceButton(
                avatarId: widget.avatarId,
                answerId: id,
                text: r['answer'],
                scope: widget.scope,
              ),
            CloseButton(onPressed: () => Navigator.pop(ctx)),
          ],
        ),
      );
    } catch (_) {
      if (current) setState(() => _items = []);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_items.isEmpty || !current) return const SizedBox.shrink();
    return SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      child: Row(
        children: [
          for (final row in _items)
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 3),
              child: ActionChip(
                label: Text(row['question']),
                onPressed: () => _open(row['id']),
              ),
            ),
        ],
      ),
    );
  }
}
