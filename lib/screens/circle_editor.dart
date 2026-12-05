import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';
import '../models/media_models.dart';
import '../services/avatar_section_session.dart';
import '../services/circle_service.dart';
import '../services/localization_service.dart';
import '../services/media_service.dart';

class CircleEditor extends StatefulWidget {
  const CircleEditor({super.key, required this.service, this.draft});
  final CircleService service;
  final CircleRow? draft;
  @override
  State<CircleEditor> createState() => _CircleEditorState();
}

class _CircleEditorState extends State<CircleEditor> {
  late final String id =
      widget.draft?['id'] as String? ?? CircleService.newId();
  late String title = widget.draft?['title'] as String? ?? '';
  late final posts = (widget.draft?['posts'] as List? ?? [])
      .map((p) => CircleRow.from(p as Map))
      .toList();
  final form = GlobalKey<FormState>();
  bool busy = false;
  Object? error;
  Future<List<AvatarMedia>>? available;
  Future<void> addPost() async {
    if (busy || posts.length >= 5) return;
    final service = MediaService(), aid = widget.service.avatarId;
    final visit = AvatarSectionSession.lookup(aid);
    available ??= Future.wait(
      [
        AvatarMediaType.video,
        AvatarMediaType.audio,
        AvatarMediaType.image,
        AvatarMediaType.document,
      ].map((type) => service.listByType(aid, type, visit: visit)),
    ).then((groups) => groups.expand((g) => g).toList());
    final choice = await showModalBottomSheet<AvatarMedia>(
      context: context,
      builder: (ctx) => FutureBuilder<List<AvatarMedia>>(
        future: available,
        builder: (ctx, s) {
          if (s.hasError) return Center(child: Text('${s.error}'));
          if (!s.hasData)
            return const Center(child: CircularProgressIndicator());
          final choices = s.data!.where(
            (m) => !posts.any(
              (p) =>
                  p['documentId'] == m.documentId && p['type'] == m.type.name,
            ),
          );
          return ListView(
            children: [
              if (choices.isEmpty)
                ListTile(
                  title: Text(
                    ctx.watch<LocalizationService>().t('circles.empty'),
                  ),
                ),
              for (final m in choices)
                ListTile(
                  leading: Icon(switch (m.type) {
                    AvatarMediaType.video => Icons.movie,
                    AvatarMediaType.audio => Icons.music_note,
                    AvatarMediaType.image => Icons.image,
                    AvatarMediaType.document => Icons.description,
                  }),
                  title: Text(m.fileName),
                  onTap: () => Navigator.pop(ctx, m),
                ),
            ],
          );
        },
      ),
    );
    if (!mounted) return;
    if (choice == null) {
      available = null;
      return;
    }
    setState(
      () => posts.add({
        'documentId': choice.documentId,
        'type': choice.type.name,
        'title': choice.fileName,
        'caption': '',
        'points': 5,
        'redeemPoints': 0,
      }),
    );
  }

  Future<void> save(String action) async {
    if (busy) return;
    final loc = context.read<LocalizationService>();
    if (action == 'withdraw') {
      final ok = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: Text(loc.t('circles.withdraw')),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: Text(loc.t('buttons.cancel')),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: Text(loc.t('circles.withdraw')),
            ),
          ],
        ),
      );
      if (ok != true || !mounted) return;
    } else if (posts.isEmpty || !(form.currentState?.validate() ?? false)) {
      return;
    }
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await widget.service.call(action, {
        'circleId': id,
        'edit': widget.draft?['edit'] ?? 0,
        'title': title,
        'posts': posts,
      });
      if (mounted) Navigator.pop(context, true);
    } catch (e) {
      if (mounted)
        setState(() {
          busy = false;
          error = e;
        });
    }
  }

  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();
    final requiredText = loc.t('circles.price');
    return Scaffold(
      appBar: AppBar(title: Text(loc.t('circles.name'))),
      body: AbsorbPointer(
        absorbing: busy,
        child: Form(
          key: form,
          child: ListView(
            padding: const EdgeInsets.all(16),
            children: [
              TextFormField(
                initialValue: title,
                maxLength: 180,
                decoration: InputDecoration(labelText: loc.t('circles.title')),
                onChanged: (s) => title = s,
                validator: (s) => s == null || s.trim().isEmpty
                    ? loc.t('circles.title')
                    : null,
              ),
              for (final (i, p) in posts.indexed)
                Card(
                  key: ValueKey((p['type'], p['documentId'])),
                  child: Padding(
                    padding: const EdgeInsets.all(12),
                    child: Column(
                      children: [
                        Row(
                          children: [
                            Text('${i + 1}/${posts.length}'),
                            const Spacer(),
                            IconButton(
                              icon: const Icon(Icons.arrow_upward),
                              onPressed: i == 0
                                  ? null
                                  : () => setState(
                                      () => posts.insert(
                                        i - 1,
                                        posts.removeAt(i),
                                      ),
                                    ),
                            ),
                            IconButton(
                              icon: const Icon(Icons.arrow_downward),
                              onPressed: i + 1 == posts.length
                                  ? null
                                  : () => setState(
                                      () => posts.insert(
                                        i + 1,
                                        posts.removeAt(i),
                                      ),
                                    ),
                            ),
                            IconButton(
                              tooltip: loc.t('profile.remove'),
                              icon: const Icon(Icons.close),
                              onPressed: () =>
                                  setState(() => posts.removeAt(i)),
                            ),
                          ],
                        ),
                        TextFormField(
                          initialValue: p['title'] as String,
                          maxLength: 180,
                          decoration: InputDecoration(
                            labelText: loc.t('circles.title'),
                          ),
                          onChanged: (s) => p['title'] = s,
                          validator: (s) => s == null || s.trim().isEmpty
                              ? loc.t('circles.title')
                              : null,
                        ),
                        TextFormField(
                          initialValue: p['caption'] as String,
                          maxLength: 1600,
                          minLines: 1,
                          maxLines: 4,
                          decoration: InputDecoration(
                            labelText: loc.t('circles.context'),
                          ),
                          onChanged: (s) => p['caption'] = s,
                        ),
                        DropdownButtonFormField<int>(
                          initialValue: p['points'] as int,
                          decoration: InputDecoration(
                            labelText: loc.t('circles.reward'),
                          ),
                          items: [
                            for (int n = 5; n <= 10; n++)
                              DropdownMenuItem(value: n, child: Text('$n')),
                          ],
                          onChanged: (n) {
                            if (n != null) p['points'] = n;
                          },
                        ),
                        TextFormField(
                          initialValue: p['redeemPoints'] == 0
                              ? ''
                              : p['redeemPoints'].toString(),
                          keyboardType: TextInputType.number,
                          inputFormatters: [
                            FilteringTextInputFormatter.digitsOnly,
                          ],
                          decoration: InputDecoration(
                            labelText: loc.t('circles.price'),
                          ),
                          validator: (s) =>
                              s != null &&
                                  s.isNotEmpty &&
                                  (int.tryParse(s) == null ||
                                      int.parse(s) > 9007199254740991)
                              ? requiredText
                              : null,
                          onChanged: (s) =>
                              p['redeemPoints'] = int.tryParse(s) ?? 0,
                        ),
                      ],
                    ),
                  ),
                ),
              if (posts.length < 5)
                OutlinedButton.icon(
                  onPressed: addPost,
                  icon: const Icon(Icons.add),
                  label: Text(loc.t('circles.posts')),
                ),
              if (error != null) Text('$error'),
              if (busy) const LinearProgressIndicator(),
              Wrap(
                spacing: 12,
                children: [
                  TextButton(
                    onPressed: posts.isEmpty ? null : () => save('draft'),
                    child: Text(loc.t('avatars.details.saveTooltip')),
                  ),
                  FilledButton(
                    onPressed: posts.isEmpty ? null : () => save('publish'),
                    child: Text(loc.t('creatorLanding.publish')),
                  ),
                  if (widget.draft?['active'] == true)
                    TextButton(
                      onPressed: () => save('withdraw'),
                      child: Text(loc.t('circles.withdraw')),
                    ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}
