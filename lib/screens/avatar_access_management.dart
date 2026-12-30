import 'dart:async';
import '../services/avatar_section_session.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../services/localization_service.dart';
import '../widgets/deleted_comment_author.dart';
import 'private_avatar_screen.dart';
import 'fan_videos_screen.dart';

class AvatarAccessManagement extends StatefulWidget {
  const AvatarAccessManagement({
    super.key,
    required this.id,
    required this.members,
    required this.onBack,
  });
  final String id;
  final bool members;
  final ValueChanged<BuildContext> onBack;
  @override
  State<AvatarAccessManagement> createState() => _AvatarAccessManagementState();
}

class _AvatarAccessManagementState extends State<AvatarAccessManagement> {
  late final section = AvatarSectionSession.lookup(widget.id)!;
  late final lists = _ownerLists[section] ??= {};
  late final list = lists.putIfAbsent(
    widget.members,
    () => _ManagementList(section, widget.members),
  );
  late final root = FirebaseFirestore.instance
      .collection('avatars')
      .doc(widget.id);
  late final mode = root
      .snapshots()
      .map((row) => row.exists && row.data()?['isPublic'] != true)
      .distinct();
  bool pending = false;
  bool choosingOrigin = false;
  Future<void> run(Future<void> Function() action) async {
    if (pending) return;
    setState(() => pending = true);
    try {
      await action();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(e.toString())));
      }
    } finally {
      if (mounted) setState(() => pending = false);
    }
  }

  Future<void> setPassword() => _sectionDialog<void>(
    context: context,
    section: section,
    builder: (_) => _MemberPasswordDialog(section: section),
  );

  Future<bool> confirmAction(String action, String? subject) async {
    final loc = context.read<LocalizationService>();
    final deleting = action == 'delete';
    final label = loc.t(deleting ? 'avatars.details.delete' : 'access.$action');
    return await showDialog<bool>(
          context: context,
          builder: (ctx) => AlertDialog(
            title: Text(deleting ? loc.t('access.deleteComment') : label),
            content: subject == null || subject.isEmpty ? null : Text(subject),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(ctx, false),
                child: Text(MaterialLocalizations.of(ctx).cancelButtonLabel),
              ),
              TextButton(
                onPressed: () => Navigator.pop(ctx, true),
                child: Text(label),
              ),
            ],
          ),
        ) ==
        true;
  }

  bool get sessionActive =>
      mounted && identical(AvatarSectionSession.lookup(widget.id), section);

  Future<void> moderate(Map<String, dynamic> row, String action) async {
    if (row['authorDeleted'] == true) return;
    if (row['author'] == section.uid &&
        (action == 'block' || action == 'unblock')) {
      return;
    }
    if (action == 'delete' || action == 'block' || action == 'hold') {
      final subject = action == 'block'
          ? row['name']
          : row['excerpt'] ?? row['name'];
      if (!await confirmAction(action, subject)) return;
    }
    if (!sessionActive) return;
    await FirebaseFunctions.instance.httpsCallable('moderateAvatar').call({
      'avatarId': widget.id,
      'id': row['id'],
      'kind': row['kind'],
      'action': action,
      if (row['circleId'] != null) ...{
        'circleId': row['circleId'],
        'revision': row['revision'],
        'index': row['index'],
      },
    });
  }

  Widget member(
    QueryDocumentSnapshot<Map<String, dynamic>> row,
    LocalizationService loc,
  ) {
    final r = row.data(), blocked = r['blocked'] == true;
    return ExpansionTile(
      key: PageStorageKey((widget.id, row.id)),
      title: Text(r['name'] ?? row.id),
      subtitle: Text(
        [
          if (blocked) loc.t('access.blocked'),
          if (r['passwordJoined'] == true)
            loc.t('access.passwordJoin')
          else if (r['following'] == true)
            loc.t('navigation.favorites'),
        ].join(' · '),
      ),
      children: [
        TextButton(
          onPressed: pending || row.id == section.uid
              ? null
              : () => run(() async {
                  if (!blocked &&
                      !await confirmAction('block', r['name'] ?? row.id)) {
                    return;
                  }
                  if (!sessionActive) return;
                  await avatarAccess(widget.id, 'block', {
                    'uid': row.id,
                    'blocked': !blocked,
                  });
                }),
          child: Text(loc.t(blocked ? 'access.unblock' : 'access.block')),
        ),
        StreamBuilder<QuerySnapshot<Map<String, dynamic>>>(
          stream: row.reference
              .collection('history')
              .orderBy('at', descending: true)
              .limit(30)
              .snapshots(),
          builder: (_, s) => Column(
            children: [
              for (final event in s.data?.docs ?? [])
                ListTile(
                  dense: true,
                  title: Text(
                    loc.t(
                      event['blocked'] ? 'access.blocked' : 'access.allowed',
                    ),
                  ),
                  subtitle: Text(
                    (event['at'] as Timestamp?)
                            ?.toDate()
                            .toLocal()
                            .toString() ??
                        '',
                  ),
                ),
            ],
          ),
        ),
      ],
    );
  }

  Widget report(Map<String, dynamic> row, LocalizationService loc) {
    final circle = row['circleId'];
    final author = row['author'];
    final ownPost = author == section.uid;
    final retired = row['authorDeleted'] == true;
    return ExpansionTile(
      key: PageStorageKey((widget.id, row['kind'], row['circleId'], row['id'])),
      title: retired
          ? Text.rich(
              deletedCommentAuthor(
                context,
                row['name'] as String?,
                loc.t('feed.deletedUser'),
              ),
            )
          : Text(row['name'] ?? ''),
      subtitle: Text(
        [
          if (circle != null)
            '${row['circleTitle'] ?? circle} · ${(row['index'] as int) + 1}${row['postTitle'] == null ? '' : ' · ${row['postTitle']}'}',
          row['excerpt'] ?? '',
          if (retired && row['adminNote'] is String)
            "${loc.t('feed.adminNote')} · ${row['adminNote']}",
          loc.t('access.${row['status']}'),
        ].where((s) => s.isNotEmpty).join('\n'),
      ),
      children: [
        if (!retired)
          Wrap(
            children: [
              if (row['kind'] == 'video' && row['status'] != 'deleted')
                IconButton(
                  tooltip: loc.t('fan.avatar'),
                  onPressed: pending
                      ? null
                      : () => run(
                          () =>
                              openReportedVideo(context, widget.id, row['id']),
                        ),
                  icon: const Icon(Icons.play_circle_outline),
                ),
              for (final action in [
                if (row['status'] != 'deleted') ...[
                  row['status'] == 'held' ? 'restore' : 'hold',
                  'delete',
                ],
              ])
                TextButton(
                  onPressed: pending
                      ? null
                      : () => run(() => moderate(row, action)),
                  child: Text(
                    loc.t(
                      action == 'delete'
                          ? 'avatars.details.delete'
                          : 'access.$action',
                    ),
                  ),
                ),
              if (row['status'] != 'deleted' &&
                  !ownPost &&
                  author is String &&
                  author.isNotEmpty)
                StreamBuilder<DocumentSnapshot<Map<String, dynamic>>>(
                  key: ValueKey(author),
                  stream: root
                      .collection('avatarMembers')
                      .doc(author)
                      .snapshots(),
                  builder: (_, s) {
                    final action = s.data?.data()?['blocked'] == true
                        ? 'unblock'
                        : 'block';
                    return TextButton(
                      onPressed: pending || !s.hasData
                          ? null
                          : () => run(() => moderate(row, action)),
                      child: Text(
                        "${loc.t('access.members')} · ${loc.t('access.$action')}",
                      ),
                    );
                  },
                ),
            ],
          ),
        if (ownPost && row['kind'] == 'video')
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
            child: Text(
              loc.t('access.cannotBlockSelf'),
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.bodySmall,
            ),
          ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();
    final material = MaterialLocalizations.of(context);
    return Scaffold(
      appBar: AppBar(
        leading: BackButton(onPressed: () => widget.onBack(context)),
        title: Text(
          loc.t(widget.members ? 'access.members' : 'access.reports'),
        ),
        actionsPadding: const EdgeInsetsDirectional.only(end: 8),
        actions: [
          ListenableBuilder(
            listenable: list,
            builder: (context, _) => IconButton(
              tooltip: [
                if (list.failed) loc.t('access.unavailable'),
                loc.t('avatars.refreshTooltip'),
              ].join(' · '),
              onPressed: list.refreshing ? null : list.refresh,
              icon: const Icon(Icons.refresh),
            ),
          ),
        ],
      ),
      body: ListenableBuilder(
        listenable: list,
        builder: (context, _) {
          final docs = list.rows;
          final canAdvance =
              docs != null && docs.length > _ManagementList.pageSize;
          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (widget.members)
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
                  child: StreamBuilder<bool>(
                    stream: mode,
                    initialData:
                        section.hasLiveOwner &&
                        section.avatarFields?['isPublic'] != true,
                    builder: (_, state) {
                      final status = DropdownButton<String>(
                        value: list.status,
                        items: [
                          for (final key in ['all', 'allowed', 'blocked'])
                            DropdownMenuItem(
                              value: key,
                              child: Text(loc.t('access.$key')),
                            ),
                        ],
                        onChanged: (value) {
                          if (value != null) list.select(status: value);
                        },
                      );
                      if (state.data != true) {
                        const labels = {
                          'all': 'allMembers',
                          'passwordJoin': 'privateMembers',
                          'otherMembers': 'publicMembers',
                        };
                        final selected = loc.t('access.${labels[list.origin]}');
                        return Row(
                          children: [
                            Flexible(
                              child: Align(
                                alignment: AlignmentDirectional.centerStart,
                                child: status,
                              ),
                            ),
                            Flexible(
                              child: Align(
                                alignment: AlignmentDirectional.centerEnd,
                                child: PopupMenuButton<String>(
                                  tooltip: selected,
                                  initialValue: list.origin,
                                  onSelected: (origin) =>
                                      list.select(origin: origin),
                                  itemBuilder: (_) => [
                                    for (final item in labels.entries)
                                      PopupMenuItem(
                                        value: item.key,
                                        child: Text(
                                          loc.t('access.${item.value}'),
                                        ),
                                      ),
                                  ],
                                  child: ConstrainedBox(
                                    constraints: const BoxConstraints(
                                      minHeight: 48,
                                    ),
                                    child: Row(
                                      mainAxisSize: MainAxisSize.min,
                                      children: [
                                        Flexible(
                                          child: Text(
                                            selected,
                                            style: const TextStyle(
                                              fontSize: 12,
                                            ),
                                            maxLines: 2,
                                            textAlign: TextAlign.end,
                                          ),
                                        ),
                                        const Icon(
                                          Icons.arrow_drop_down,
                                          size: 18,
                                        ),
                                      ],
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          ],
                        );
                      }
                      return Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Wrap(
                            spacing: 8,
                            runSpacing: 8,
                            crossAxisAlignment: WrapCrossAlignment.center,
                            children: [
                              status,
                              TextButton.icon(
                                style: TextButton.styleFrom(
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 8,
                                  ),
                                ),
                                icon: const Icon(Icons.filter_list, size: 20),
                                label: Text(
                                  loc.t(
                                    list.origin == 'all'
                                        ? 'auth.password'
                                        : 'access.${list.origin}',
                                  ),
                                ),
                                onPressed: () => setState(
                                  () => choosingOrigin = !choosingOrigin,
                                ),
                              ),
                              IconButton(
                                tooltip: loc.t('auth.password'),
                                icon: const Icon(Icons.key),
                                onPressed: pending
                                    ? null
                                    : () => run(setPassword),
                              ),
                            ],
                          ),
                          if (choosingOrigin)
                            Padding(
                              padding: const EdgeInsets.only(top: 8),
                              child: Wrap(
                                spacing: 8,
                                runSpacing: 6,
                                children: [
                                  for (final origin in [
                                    'all',
                                    'passwordJoin',
                                    'otherMembers',
                                  ])
                                    ChoiceChip(
                                      label: Text(loc.t('access.$origin')),
                                      selected: list.origin == origin,
                                      onSelected: (_) {
                                        list.select(origin: origin);
                                        setState(() => choosingOrigin = false);
                                      },
                                    ),
                                ],
                              ),
                            ),
                        ],
                      );
                    },
                  ),
                ),
              if (pending ||
                  (widget.members && !list.indexReady && !list.failed))
                const LinearProgressIndicator(),
              Expanded(
                child: list.failed && (docs == null || docs.isEmpty)
                    ? Semantics(
                        liveRegion: true,
                        label: loc.t('access.unavailable'),
                        child: const SizedBox.shrink(),
                      )
                    : docs == null
                    ? const Center(child: CircularProgressIndicator())
                    : docs.isEmpty
                    ? Center(
                        child: Text(
                          loc.t(
                            widget.members && !list.indexReady
                                ? 'creatorAd.loading'
                                : 'access.empty',
                          ),
                        ),
                      )
                    : ListView.builder(
                        key: PageStorageKey((
                          widget.id,
                          widget.members,
                          list.status,
                          list.origin,
                          list.page,
                        )),
                        itemCount: docs.length.clamp(
                          0,
                          _ManagementList.pageSize,
                        ),
                        itemBuilder: (_, i) => widget.members
                            ? member(docs[i], loc)
                            : report(docs[i].data(), loc),
                      ),
              ),
              if (list.page > 1 || canAdvance)
                SafeArea(
                  top: false,
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      IconButton(
                        tooltip: material.previousPageTooltip,
                        onPressed: list.page > 1 ? list.previous : null,
                        icon: const Icon(Icons.chevron_left),
                      ),
                      Text('${list.page}'),
                      IconButton(
                        tooltip: material.nextPageTooltip,
                        onPressed: canAdvance ? list.next : null,
                        icon: const Icon(Icons.chevron_right),
                      ),
                    ],
                  ),
                ),
            ],
          );
        },
      ),
    );
  }
}

typedef _Row = QueryDocumentSnapshot<Map<String, dynamic>>;

// Root dialogs can outlive the account section. Remove only the two routes
// belonging to this exact session, including a nested removal confirmation.
Future<T?> _sectionDialog<T>({
  required BuildContext context,
  required AvatarSectionSession section,
  required WidgetBuilder builder,
}) async {
  if (!identical(AvatarSectionSession.lookup(section.avatarId), section)) {
    return null;
  }
  final navigator = Navigator.of(context, rootNavigator: true);
  final route = DialogRoute<T>(context: context, builder: builder);
  final closed = navigator.push(route);
  final listener = section.closed.listen((_) {
    if (route.isActive) navigator.removeRoute(route);
  });
  try {
    return await closed;
  } finally {
    unawaited(listener.cancel());
  }
}

class _MemberPasswordDialog extends StatefulWidget {
  const _MemberPasswordDialog({required this.section});
  final AvatarSectionSession section;

  @override
  State<_MemberPasswordDialog> createState() => _MemberPasswordDialogState();
}

class _MemberPasswordDialogState extends State<_MemberPasswordDialog> {
  String draft = '';
  bool passwordVisible = false;
  bool protected = false;
  bool linksPending = false;
  String? version;
  Object? error;
  bool saving = false;
  bool loadingVersion = false;
  bool get current => identical(
    AvatarSectionSession.lookup(widget.section.avatarId),
    widget.section,
  );

  @override
  void initState() {
    super.initState();
    loadVersion();
  }

  Future<void> loadVersion() async {
    if (loadingVersion) return;
    loadingVersion = true;
    try {
      final settings = await avatarAccess(widget.section.avatarId, 'settings');
      if (mounted && current) {
        setState(() {
          version = settings['version'] as String;
          protected = settings['protected'] == true;
          linksPending = settings['linksPending'] == true;
        });
      }
    } catch (e) {
      if (mounted) setState(() => error = e);
    } finally {
      loadingVersion = false;
    }
  }

  Future<void> save() async {
    if (saving || version == null || !current) return;
    setState(() {
      saving = true;
      error = null;
    });
    try {
      if (linksPending) {
        final status = await avatarAccess(
          widget.section.avatarId,
          'retryLinks',
        );
        if (!mounted || !current) return;
        if (status['linksPending'] != false) {
          setState(() => saving = false);
          return;
        }
        final loc = context.read<LocalizationService>();
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(loc.t('access.linksDone'))));
        Navigator.pop(context);
        return;
      }
      if (protected && draft.isEmpty) {
        final loc = context.read<LocalizationService>();
        final remove = await _sectionDialog<bool>(
          context: context,
          section: widget.section,
          builder: (dialog) => AlertDialog(
            icon: const Icon(Icons.lock_open),
            title: Text(loc.t('auth.password')),
            content: Text(loc.t('access.optionalPassword')),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(dialog, false),
                child: Text(MaterialLocalizations.of(dialog).cancelButtonLabel),
              ),
              TextButton(
                onPressed: () => Navigator.pop(dialog, true),
                child: Text(loc.t('profile.remove')),
              ),
            ],
          ),
        );
        if (!mounted) return;
        if (remove != true || !current) {
          setState(() => saving = false);
          return;
        }
      }
      final saved = await avatarAccess(widget.section.avatarId, 'setPassword', {
        'password': draft,
        'version': version,
      });
      if (!mounted || !current) return;
      if (saved['version'] is! String) throw StateError('Avatar unavailable');
      if (saved['linksPending'] == true) {
        setState(() {
          version = saved['version'] as String;
          protected = draft.isNotEmpty;
          draft = '';
          linksPending = true;
          passwordVisible = false;
          saving = false;
        });
        return;
      }
      Navigator.pop(context);
    } catch (e) {
      if (!mounted) return;
      final conflict =
          e is FirebaseFunctionsException && e.code == 'failed-precondition';
      setState(() {
        saving = false;
        error = e;
        if (conflict) version = null;
      });
      if (conflict && current) await loadVersion();
    }
  }

  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();
    final ready = current && version != null && !saving;
    return PopScope(
      canPop: !saving,
      child: AlertDialog(
        title: Text(loc.t('auth.password')),
        scrollable: true,
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (linksPending)
              Text(loc.t('access.linksPending'))
            else
              TextField(
                autofocus: true,
                obscureText: !passwordVisible,
                autocorrect: false,
                enableSuggestions: false,
                enableIMEPersonalizedLearning: false,
                enabled: !saving,
                onChanged: (value) {
                  if (value.isEmpty != draft.isEmpty) {
                    setState(() => draft = value);
                  } else {
                    draft = value;
                  }
                },
                decoration: InputDecoration(
                  prefixIcon: protected ? const Icon(Icons.lock_outline) : null,
                  hintText: loc.t('access.optionalPassword'),
                  hintMaxLines: 2,
                  suffixIcon: IconButton(
                    tooltip: loc.t('auth.password'),
                    isSelected: passwordVisible,
                    icon: const Icon(Icons.visibility_outlined),
                    selectedIcon: const Icon(Icons.visibility_off_outlined),
                    onPressed: saving
                        ? null
                        : () => setState(
                            () => passwordVisible = !passwordVisible,
                          ),
                  ),
                ),
              ),
            if (!linksPending && draft.isNotEmpty)
              Text(loc.t('access.replaceLinks')),
            if (error != null)
              Text(
                loc.t(
                  linksPending || version == null
                      ? 'auth.errorNetworkFailed'
                      : 'avatars.details.saveFailed',
                ),
                style: TextStyle(color: Theme.of(context).colorScheme.error),
              ),
            if (error != null && version == null && current)
              TextButton(
                onPressed: () {
                  setState(() => error = null);
                  loadVersion();
                },
                child: Text(loc.t('creatorLanding.retry')),
              ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: saving ? null : () => Navigator.pop(context),
            style: TextButton.styleFrom(
              foregroundColor: const Color(0xffd3d3d3),
            ),
            child: Text(MaterialLocalizations.of(context).cancelButtonLabel),
          ),
          TextButton(
            onPressed: ready ? save : null,
            style: TextButton.styleFrom(
              backgroundColor: Colors.white,
              disabledBackgroundColor: Colors.white,
              shape: const StadiumBorder(),
              visualDensity: VisualDensity.compact,
            ),
            child: saving
                ? const SizedBox.square(
                    dimension: 14,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : ShaderMask(
                    blendMode: BlendMode.srcIn,
                    shaderCallback: (bounds) => const LinearGradient(
                      colors: [Color(0xffb51b67), Color(0xff4058a1)],
                    ).createShader(bounds),
                    child: Text(
                      loc.t(
                        linksPending
                            ? 'creatorAd.refresh'
                            : 'avatars.details.saveTooltip',
                      ),
                      style: TextStyle(
                        color: ready ? Colors.white : Colors.white54,
                      ),
                    ),
                  ),
          ),
        ],
      ),
    );
  }
}

final _ownerLists = Expando<Map<bool, _ManagementList>>();

// Keep the current page subscribed on return, scoped to the verified owner
// session. Account changes, ownership loss and session eviction release it.
class _ManagementList extends ChangeNotifier {
  _ManagementList(AvatarSectionSession section, this.members)
    : root = FirebaseFirestore.instance
          .collection('avatars')
          .doc(section.avatarId) {
    section.closed.first.then((_) => close());
    watch();
    if (members) watchIndex();
  }
  static const pageSize = 30;
  final bool members;
  final DocumentReference<Map<String, dynamic>> root;
  final cursors = <_Row?>[null];
  int get page => cursors.length;
  String status = 'all', origin = 'all';
  List<_Row>? rows;
  StreamSubscription<QuerySnapshot<Map<String, dynamic>>>? _changes;
  StreamSubscription<DocumentSnapshot<Map<String, dynamic>>>? _index;
  bool indexReady = false,
      _starting = false,
      _indexError = false,
      _queryError = false,
      _closed = false;
  bool get failed => _indexError || _queryError;

  void watchIndex() {
    _index?.cancel();
    _index = root
        .collection('memberIndex')
        .doc('favorites')
        .snapshots(includeMetadataChanges: true)
        .listen(
          (doc) async {
            if (_closed || doc.metadata.isFromCache) return;
            if (doc.data()?['ready'] == true) {
              indexReady = true;
              _index?.cancel();
              notifyListeners();
            } else if (!doc.exists && !_starting) {
              _starting = true;
              try {
                await avatarAccess(root.id, 'indexMembers');
              } catch (_) {
                if (!_closed) {
                  _indexError = true;
                  notifyListeners();
                }
              } finally {
                _starting = false;
              }
            }
          },
          onError: (Object error) {
            if (!_closed) {
              _indexError = true;
              notifyListeners();
            }
          },
        );
  }

  bool refreshing = false;

  void refresh() {
    if (refreshing) return;
    refreshing = true;
    if (_indexError) {
      _indexError = false;
      watchIndex();
    }
    watch(keepRows: true);
    notifyListeners();
  }

  void select({String? status, String? origin}) {
    if ((status ?? this.status) == this.status &&
        (origin ?? this.origin) == this.origin) {
      return;
    }
    this.status = status ?? this.status;
    this.origin = origin ?? this.origin;
    cursors
      ..clear()
      ..add(null);
    watch();
    notifyListeners();
  }

  void next() {
    final docs = rows;
    if (docs == null || docs.length <= pageSize) return;
    cursors.add(docs[pageSize - 1]);
    watch();
    notifyListeners();
  }

  void previous() {
    if (page <= 1) return;
    cursors.removeLast();
    watch();
    notifyListeners();
  }

  void watch({bool keepRows = false}) {
    _changes?.cancel();
    if (!keepRows) {
      rows = null;
      refreshing = false;
    }
    _queryError = false;
    Query<Map<String, dynamic>> query = root.collection(
      members ? 'avatarMembers' : 'commentReports',
    );
    if (members) {
      if (status != 'blocked') {
        query = query.where('following', isEqualTo: true);
      }
      if (status != 'all') {
        query = query.where('blocked', isEqualTo: status == 'blocked');
      }
      if (origin != 'all') {
        query = query.where(
          'passwordJoined',
          isEqualTo: origin == 'passwordJoin',
        );
      }
      query = query.orderBy(FieldPath.documentId);
    } else {
      query = query.orderBy('at', descending: true);
    }
    final cursor = cursors.last;
    if (cursor != null) query = query.startAfterDocument(cursor);
    _changes = query
        .limit(pageSize + 1)
        .snapshots(includeMetadataChanges: true)
        .listen(
          (snapshot) {
            if (_closed || snapshot.metadata.isFromCache) return;
            if (snapshot.docs.isEmpty && page > 1) {
              previous();
              return;
            }
            refreshing = false;
            rows = snapshot.docs;
            notifyListeners();
          },
          onError: (Object error) {
            if (!_closed) {
              refreshing = false;
              if (error is FirebaseException &&
                  [
                    'permission-denied',
                    'unauthenticated',
                  ].contains(error.code)) {
                rows = null;
              }
              _queryError = true;
              notifyListeners();
            }
          },
        );
  }

  void close() {
    _closed = true;
    _changes?.cancel();
    _index?.cancel();
    rows = null;
    notifyListeners();
  }
}
