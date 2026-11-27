import 'dart:async';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:url_launcher/url_launcher.dart';
import '../models/media_models.dart';
import '../services/media_service.dart';
import 'media/avatar_setup_preview.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../services/localization_service.dart';
import '../services/prepared_content.dart';
import 'custom_text_field.dart';
import 'prepared_voice_button.dart';

class PreparedAnswersEditor extends StatelessWidget {
  final String avatarId;
  final Map<String, String>? scope;
  final bool compact;
  const PreparedAnswersEditor({
    super.key,
    required this.avatarId,
    this.scope,
    this.compact = false,
  });

  @override
  Widget build(BuildContext context) {
    final title = context.watch<LocalizationService>().t('qa.title');
    void open() => showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (_) => FractionallySizedBox(
        heightFactor: 0.85,
        child: _Editor(avatarId: avatarId, scope: scope),
      ),
    );
    return compact
        ? IconButton(
            tooltip: title,
            onPressed: open,
            icon: const Icon(Icons.question_answer_outlined),
          )
        : TextButton.icon(
            onPressed: open,
            icon: const Icon(Icons.question_answer_outlined),
            label: Text(title),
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
  final Map<String, String>? scope;
  const _Editor({required this.avatarId, this.scope});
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
  Map<String, String>? _attachment;
  String? _attachmentName;
  bool get current => mounted && _uid == FirebaseAuth.instance.currentUser?.uid;
  @override
  void initState() {
    super.initState();
    _select(null);
    unawaited(_load());
  }

  void _select(Map<String, dynamic>? row) {
    _id =
        row?['id'] ?? FirebaseFirestore.instance.collection('avatars').doc().id;
    _revision = row?['revision'] ?? 0;
    final linked = row?['attachment'];
    _attachment = linked == null
        ? null
        : Map<String, String>.from(linked['source'] as Map);
    _attachmentName = linked?['name'];
    _question.text = row?['question'] ?? '';
    _answer.text = row?['answer'] ?? '';
  }

  Future<void> _load() async {
    try {
      final list = await preparedContent(
        widget.avatarId,
        'list',
        scope: widget.scope,
      );
      if (current) {
        setState(() {
          _items = _rows(list);
          _failed = false;
        });
      }
    } catch (_) {
      if (current) setState(() => _failed = true);
    }
  }

  Future<void> _chooseAttachment() async {
    if (_saving || !current) return;
    setState(() => _saving = true);
    try {
      final gallery = await MediaService().list(widget.avatarId);
      if (!mounted || !current) return;
      final files = gallery.where((m) => m.isFreeMedia).toList();
      final loc = context.read<LocalizationService>();
      final chosen = await showDialog<AvatarMedia>(
        context: context,
        builder: (ctx) => SimpleDialog(
          title: Text(loc.t('qa.attachment')),
          children: [
            if (files.isEmpty)
              Padding(
                padding: const EdgeInsets.all(16),
                child: Text(loc.t('qa.noFiles')),
              ),
            for (final m in files)
              SimpleDialogOption(
                onPressed: () => Navigator.pop(ctx, m),
                child: Text(m.fileName),
              ),
            TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: Text(loc.t('buttons.cancel')),
            ),
          ],
        ),
      );
      if (current && chosen != null) {
        setState(() {
          _attachment = preparedMediaScope(chosen);
          _attachmentName = chosen.fileName;
        });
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
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _save() async {
    if (_saving ||
        !current ||
        _question.text.trim().isEmpty ||
        (_answer.text.trim().isEmpty && _attachment == null)) {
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
          'attachment': _attachment,
        },
      );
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
        selected['answer'] == _answer.text.trim() &&
        selected['attachment']?['source']?['documentId'] ==
            _attachment?['documentId'] &&
        selected['attachment']?['source']?['mediaType'] ==
            _attachment?['mediaType'];
    return ListView(
      padding: EdgeInsets.fromLTRB(
        16,
        12,
        16,
        MediaQuery.viewInsetsOf(context).bottom + 16,
      ),
      children: [
        Row(
          children: [
            Expanded(
              child: Text(
                loc.t('qa.title'),
                style: Theme.of(context).textTheme.titleLarge,
              ),
            ),
            IconButton(
              tooltip: loc.t('playlists.create'),
              onPressed: _saving ? null : () => setState(() => _select(null)),
              icon: const Icon(Icons.add),
            ),
          ],
        ),
        if (_failed)
          IconButton(onPressed: _load, icon: const Icon(Icons.refresh))
        else if (_items == null)
          const LinearProgressIndicator(),
        for (final row in _items ?? <Map<String, dynamic>>[])
          ListTile(
            selected: row['id'] == _id,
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
        Row(
          children: [
            Expanded(
              child: TextButton.icon(
                onPressed: _saving ? null : _chooseAttachment,
                icon: const Icon(Icons.attach_file),
                label: Text(_attachmentName ?? loc.t('qa.attachment')),
              ),
            ),
            if (_attachment != null)
              IconButton(
                icon: const Icon(Icons.link_off),
                onPressed: _saving
                    ? null
                    : () => setState(() {
                        _attachment = null;
                        _attachmentName = null;
                      }),
              ),
          ],
        ),
        Row(
          children: [
            TextButton.icon(
              onPressed:
                  _saving ||
                      saved ||
                      _question.text.trim().isEmpty ||
                      (_answer.text.trim().isEmpty && _attachment == null)
                  ? null
                  : _save,
              icon: const Icon(Icons.save_outlined),
              label: Text(loc.t('avatars.details.saveTooltip')),
            ),
            if (saved && _answer.text.trim().isNotEmpty)
              PreparedVoiceButton(
                key: ValueKey((_id, _revision)),
                avatarId: widget.avatarId,
                answerId: _id,
                text: _answer.text.trim(),
                scope: widget.scope,
                owner: true,
              ),
          ],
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
