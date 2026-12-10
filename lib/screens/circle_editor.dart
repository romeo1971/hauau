import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';
import '../models/media_models.dart';
import '../services/avatar_section_session.dart';
import '../services/circle_service.dart';
import '../services/localization_service.dart';
import '../services/media_service.dart';
import '../widgets/account_session_view.dart';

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
  final pageCursors = <AvatarMediaType, List<String?>>{};
  AvatarMediaType? lastType;

  Future<void> addPost() async {
    if (busy || posts.length >= 5) return;
    final choice = await showModalBottomSheet<AvatarMedia>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      showDragHandle: true,
      builder: (context) => AccountSessionView(
        ownerAvatarId: widget.service.avatarId,
        child: _PostMediaPicker(
          avatarId: widget.service.avatarId,
          posts: posts,
          initialType: lastType,
          cursors: pageCursors,
          onTypeChanged: (type) => lastType = type,
        ),
      ),
    );
    if (!mounted || choice == null) return;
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
    if (action != 'withdraw' &&
        (posts.isEmpty || !(form.currentState?.validate() ?? false))) {
      return;
    }
    setState(() {
      busy = true;
      error = null;
    });
    try {
      if (action == 'withdraw' || action == 'publish') {
        final publishing = action == 'publish';
        final label = loc.t(
          publishing ? 'creatorLanding.publish' : 'circles.withdraw',
        );
        final ok = await showDialog<bool>(
          context: context,
          builder: (ctx) => AlertDialog(
            title: Text(label),
            content: publishing ? Text(loc.t('circles.postRights')) : null,
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(ctx, false),
                child: Text(loc.t('buttons.cancel')),
              ),
              FilledButton(
                onPressed: () => Navigator.pop(ctx, true),
                child: Text(label),
              ),
            ],
          ),
        );
        if (ok != true || !mounted) return;
      }
      await widget.service.call(action, {
        'circleId': id,
        'edit': widget.draft?['edit'] ?? 0,
        'title': title,
        'posts': posts,
        if (action == 'publish') 'rightsTerms': 'circle-post-rights-v1',
      });
      if (mounted) Navigator.pop(context, true);
    } catch (e) {
      if (mounted) setState(() => error = e);
    } finally {
      if (mounted) setState(() => busy = false);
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
              const SizedBox(height: 12),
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

class _PostMediaPicker extends StatefulWidget {
  const _PostMediaPicker({
    required this.avatarId,
    required this.posts,
    required this.initialType,
    required this.cursors,
    required this.onTypeChanged,
  });
  final String avatarId;
  final List<CircleRow> posts;
  final AvatarMediaType? initialType;
  final Map<AvatarMediaType, List<String?>> cursors;
  final ValueChanged<AvatarMediaType> onTypeChanged;
  @override
  State<_PostMediaPicker> createState() => _PostMediaPickerState();
}

class _PostMediaPickerState extends State<_PostMediaPicker> {
  static const kinds = {
    AvatarMediaType.image: ('campaignShop.image', Icons.image_outlined),
    AvatarMediaType.video: ('campaignShop.video', Icons.movie_outlined),
    AvatarMediaType.document: (
      'campaignShop.document',
      Icons.description_outlined,
    ),
  };
  final media = MediaService();
  late AvatarMediaType? type = widget.initialType;
  Future<List<AvatarMedia>>? page;
  List<String?> get cursors => widget.cursors.putIfAbsent(type!, () => [null]);

  @override
  void initState() {
    super.initState();
    if (type != null) loadPage();
  }

  void loadPage() {
    page = media.pickerPage(
      widget.avatarId,
      type!,
      after: cursors.last,
      visit: AvatarSectionSession.lookup(widget.avatarId),
    );
  }

  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();
    final material = MaterialLocalizations.of(context);
    return SafeArea(
      top: false,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
        child: ConstrainedBox(
          constraints: BoxConstraints(
            maxHeight: MediaQuery.sizeOf(context).height * .68,
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                loc.t('campaignAdmin.files.kind'),
                style: Theme.of(context).textTheme.titleMedium,
              ),
              const SizedBox(height: 8),
              Wrap(
                spacing: 8,
                runSpacing: 6,
                children: [
                  for (final entry in kinds.entries)
                    ChoiceChip(
                      showCheckmark: false,
                      avatar: Icon(entry.value.$2, size: 18),
                      label: Text(loc.t(entry.value.$1)),
                      selected: type == entry.key,
                      onSelected: (_) {
                        if (type == entry.key) return;
                        setState(() {
                          type = entry.key;
                          widget.onTypeChanged(entry.key);
                          loadPage();
                        });
                      },
                    ),
                ],
              ),
              if (type != null)
                Flexible(
                  child: FutureBuilder<List<AvatarMedia>>(
                    key: ValueKey((type, cursors.last)),
                    future: page,
                    builder: (context, snapshot) {
                      if (snapshot.hasError) {
                        return TextButton.icon(
                          onPressed: () => setState(loadPage),
                          icon: const Icon(Icons.refresh),
                          label: Text(loc.t('creatorLanding.retry')),
                        );
                      }
                      if (!snapshot.hasData) {
                        return const LinearProgressIndicator();
                      }
                      final rows = snapshot.requireData;
                      final count = rows.length.clamp(
                        0,
                        MediaService.pickerPageSize,
                      );
                      return Column(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          const Divider(),
                          if (rows.isEmpty)
                            Padding(
                              padding: const EdgeInsets.all(12),
                              child: Text(loc.t('circles.empty')),
                            ),
                          if (rows.isNotEmpty)
                            Flexible(
                              child: ListView.builder(
                                shrinkWrap: true,
                                itemCount: count,
                                itemBuilder: (_, i) {
                                  final file = rows[i];
                                  final used = widget.posts.any(
                                    (p) =>
                                        p['type'] == file.type.name &&
                                        p['documentId'] == file.documentId,
                                  );
                                  return ListTile(
                                    contentPadding: EdgeInsets.zero,
                                    leading: Icon(kinds[type]!.$2),
                                    title: Text(
                                      file.fileName,
                                      maxLines: 2,
                                      overflow: TextOverflow.ellipsis,
                                    ),
                                    enabled: !used,
                                    trailing: used
                                        ? const Icon(Icons.check)
                                        : null,
                                    onTap: used
                                        ? null
                                        : () => Navigator.pop(context, file),
                                  );
                                },
                              ),
                            ),
                          if (cursors.length > 1 || rows.length > count)
                            Row(
                              mainAxisAlignment: MainAxisAlignment.center,
                              children: [
                                IconButton(
                                  tooltip: material.previousPageTooltip,
                                  icon: const Icon(Icons.chevron_left),
                                  onPressed: cursors.length <= 1
                                      ? null
                                      : () => setState(() {
                                          cursors.removeLast();
                                          loadPage();
                                        }),
                                ),
                                Text('${cursors.length}'),
                                IconButton(
                                  tooltip: material.nextPageTooltip,
                                  icon: const Icon(Icons.chevron_right),
                                  onPressed: rows.length <= count
                                      ? null
                                      : () => setState(() {
                                          cursors.add(
                                            rows[count - 1].documentId,
                                          );
                                          loadPage();
                                        }),
                                ),
                              ],
                            ),
                        ],
                      );
                    },
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}
