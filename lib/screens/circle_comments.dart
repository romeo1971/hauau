import 'dart:async';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter/foundation.dart' show kDebugMode;
import 'package:flutter/material.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:provider/provider.dart';
import '../services/localization_service.dart';
import '../widgets/deleted_comment_author.dart';
import '../services/circle_service.dart';
import '../services/comment_writes.dart';
import '../services/comment_authors.dart';
import '../services/comment_names.dart';
import '../services/account_profile_documents.dart';
import '../services/owner_start_session.dart';

/// Kept by the post while the comments route is closed. List access is
/// confirmed by the callable, independently of the membership revision.
class CircleDiscussion {
  CircleDiscussion(this.scope) : login = currentOwnerLogin();
  final Map<String, dynamic> scope;
  final OwnerLogin? login;
  final writes = CommentWrites();
  final authors = CommentAuthors();
  TextEditingValue draft = TextEditingValue.empty;
  Future<HttpsCallableResult>? firstPage;
  bool active = true;

  void clear() {
    active = false;
    draft = TextEditingValue.empty;
    firstPage = null;
    writes.clear();
  }
}

class CircleComments extends StatefulWidget {
  const CircleComments({super.key, required this.discussion});
  final CircleDiscussion discussion;
  @override
  State<CircleComments> createState() => _CircleCommentsState();
}

class _CircleCommentsState extends State<CircleComments> {
  late final discussion = widget.discussion;
  late final writes = discussion.writes;
  late final authors = discussion.authors;
  late final text = TextEditingController.fromValue(discussion.draft);
  final scroll = ScrollController();
  final rows = <Map>[];
  final names = <String, Map>{};
  final visibleRows = <String, BuildContext>{};
  final queued = <String>{};
  final loadingNames = <String>{};
  Timer? nameTimer;
  String? next;
  bool loading = false;
  final subscriptions = <StreamSubscription>[];
  bool revoked = false;
  Object? error;
  late final login = discussion.login;
  bool get current =>
      mounted &&
      !revoked &&
      discussion.active &&
      login != null &&
      currentOwnerLogin() == login;
  void closeAccess() {
    if (!mounted || revoked) return;
    text.clear();
    discussion.clear();
    setState(() {
      revoked = true;
      rows.clear();
      nameTimer?.cancel();
      names.clear();
      visibleRows.clear();
      queued.clear();
      next = null;
    });
  }

  Future<void> load({bool more = false, int attempt = 0}) async {
    if (loading || !current) return;
    setState(() {
      loading = true;
      error = null;
    });
    try {
      Future<HttpsCallableResult> page() =>
          FirebaseFunctions.instance.httpsCallable('avatarCommunity').call({
            ...discussion.scope,
            'action': 'list',
            if (more) 'after': next,
          });
      final session = discussion;
      // Only replace comments already acknowledged before this read. A
      // later acknowledgement can belong to a newer post than this page.
      final sentBeforeRead = {
        if (!more && session.firstPage == null)
          for (final item in writes.comments.values)
            if (item.status == CommentStatus.sent) item.id,
      };
      final reply = await (more
          ? page()
          : session.firstPage ??= page().whenComplete(
              () => session.firstPage = null,
            ));
      if (!current) return;
      final items = (reply.data['items'] as List).cast<Map>();
      for (final id in sentBeforeRead) {
        writes.comments.remove(id);
      }
      for (final item in items) {
        writes.comments.remove(item['id']);
      }
      if (!more) rows.clear();
      rows.addAll(items);
      next = reply.data['next'];
    } catch (e) {
      if (current) {
        if (e is FirebaseFunctionsException &&
            (e.code == 'permission-denied' || e.code == 'unauthenticated')) {
          closeAccess();
        } else {
          final delay = commentReadDelay(e, attempt);
          if (delay == null) {
            error = e;
          } else {
            await Future<void>.delayed(delay);
            if (current) {
              loading = false;
              await load(more: more, attempt: attempt + 1);
            }
          }
        }
      }
    } finally {
      if (current) {
        setState(() => loading = false);
      }
    }
  }

  // Re-entering the viewport mounts a new Builder. Rebuilding the same row
  // (e.g. after a report) should not trigger another profile read.
  void queueName(String id, BuildContext tile) {
    if (!current || identical(visibleRows[id], tile)) return;
    visibleRows.removeWhere((_, element) => !element.mounted);
    visibleRows[id] = tile;
    if (loadingNames.contains(id)) return;
    queued.add(id);
    nameTimer ??= Timer(const Duration(milliseconds: 45), () async {
      nameTimer = null;
      if (!current || queued.isEmpty) return;
      final ids = queued
          .where((key) => visibleRows[key]?.mounted == true)
          .toList();
      queued.clear();
      if (ids.isEmpty) return;
      loadingNames.addAll(ids);
      try {
        final parents = rows
            .where((row) => ids.contains(row['id']))
            .map((row) => row['parentCommentId'])
            .whereType<String>()
            .toSet();
        final result = await visibleCommentNames(
          discussion.scope,
          ids,
          isVisible: (key) => current && visibleRows[key]?.mounted == true,
          candidates: [
            if (parents.isNotEmpty)
              for (final row in rows)
                if (parents.contains(row['parentCommentId']) &&
                    !ids.contains(row['id']))
                  row['id'] as String,
          ],
        );
        if (!current) return;
        setState(() {
          for (final id in ids) {
            if (result[id] is Map) names[id] = result[id] as Map;
          }
        });
      } catch (e) {
        if (!current) return;
        if (e is FirebaseFunctionsException &&
            (e.code == 'permission-denied' || e.code == 'unauthenticated')) {
          closeAccess();
        } else if (kDebugMode && e is FirebaseFunctionsException) {
          debugPrint('visibleNames: ${e.code}');
        }
      } finally {
        loadingNames.removeAll(ids);
      }
    });
  }

  Widget savedComment(BuildContext tile, LocalizationService loc, Map row) {
    final id = row['id'] as String;
    queueName(id, tile);
    final label = names[id];
    final retired =
        row['authorDeleted'] == true || label?['authorDeleted'] == true;
    final profiles = AccountProfileDocuments.instance;
    String? name(String key, String own) =>
        label?[own] == true && profiles.confirmed(login!.uid) != null
        ? profiles.commentName(login!.uid)
        : label?[key] as String?;
    final reply = row['parentCommentId'] == null
        ? null
        : name('replyToName', 'mentionsMe');
    final retiredName = row['authorDeleted'] == true
        ? row['displayName'] as String?
        : label?['displayName'] as String?;
    return commentTile(
      loc,
      id,
      retired ? retiredName : name('displayName', 'mine'),
      row['text'] ?? '',
      reply: reply,
      replyDeleted: label?['replyToDeleted'] == true,
      retired: retired,
      adminNote: row['adminNote'] as String?,
    );
  }

  void send(LocalComment item) {
    if (!current) return;
    writes.send(item, (data) async {
      await FirebaseFunctions.instance.httpsCallable('avatarCommunity').call({
        ...discussion.scope,
        ...data,
      });
    });
  }

  void post() {
    final value = text.text.trim();
    if (value.isEmpty || !current || !authors.ready) return;
    final item = LocalComment(
      id: FirebaseFirestore.instance.collection('avatars').doc().id,
      text: value,
      authorAvatarId: authors.selected,
      name: AccountProfileDocuments.instance.commentName(login!.uid),
    );
    text.clear();
    if (scroll.hasClients) scroll.jumpTo(0);
    send(item);
  }

  Widget commentTile(
    LocalizationService loc,
    String id,
    String? name,
    String value, {
    LocalComment? local,
    String? reply,
    bool replyDeleted = false,
    bool retired = false,
    String? adminNote,
  }) {
    final report = writes.reports[id];
    final status = local?.status;
    final failed = status == CommentStatus.failed;
    final reporting = report == CommentStatus.sending;
    final reported = report == CommentStatus.sent;
    return ListTile(
      key: ValueKey(id),
      title: retired
          ? Text.rich(
              deletedCommentAuthor(context, name, loc.t('feed.deletedUser')),
            )
          : name == null
          ? null
          : Text(name.isEmpty ? loc.t('feed.member') : name),
      subtitle: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (reply == null)
            Text(value)
          else
            Text.rich(
              TextSpan(
                text: '@',
                children: [
                  replyDeleted
                      ? deletedCommentAuthor(
                          context,
                          reply,
                          loc.t('feed.deletedUser'),
                        )
                      : TextSpan(
                          text: reply.isEmpty ? loc.t('feed.member') : reply,
                        ),
                  TextSpan(text: ' $value'),
                ],
              ),
            ),
          if (retired && adminNote != null)
            Text(
              "${loc.t('feed.adminNote')} · $adminNote",
              style: Theme.of(context).textTheme.labelMedium,
            ),
          if (!retired && (failed || report == CommentStatus.failed))
            Text(loc.t('avatars.details.saveFailed'))
          else if (!retired && (reporting || status == CommentStatus.sending))
            Text(loc.t('feed.sending'))
          else if (!retired && reported)
            Text(loc.t('access.reportSent')),
        ],
      ),
      trailing: retired
          ? null
          : failed
          ? IconButton(
              tooltip: loc.t('campaignShop.retryTranslation'),
              onPressed: () => send(local!),
              icon: const Icon(Icons.refresh),
            )
          : status == CommentStatus.sending
          ? null
          : IconButton(
              icon: Icon(reported ? Icons.flag : Icons.flag_outlined),
              tooltip: loc.t('access.report'),
              onPressed: reporting || reported
                  ? null
                  : () {
                      if (!current) return;
                      writes.report(id, () async {
                        await FirebaseFunctions.instance
                            .httpsCallable('moderateAvatar')
                            .call({
                              ...discussion.scope,
                              'kind': 'text',
                              'id': id,
                              'action': 'report',
                            });
                      });
                    },
            ),
    );
  }

  Future<void> loadAuthors() async {
    await authors.load(discussion.scope);
    if (current) setState(() {});
  }

  void changed() {
    if (current) setState(() {});
  }

  @override
  void initState() {
    super.initState();
    if (!current) {
      revoked = true;
      return;
    }
    writes.addListener(changed);
    unawaited(loadAuthors());
    subscriptions.add(
      AccountProfileDocuments.instance
          .watch(login!.uid)
          .listen((_) => changed(), onError: (Object _) => changed()),
    );
    subscriptions.add(
      FirebaseAuth.instance.authStateChanges().listen((u) {
        if (ownerLoginFor(u) != login) closeAccess();
      }),
    );
    final service = CircleService(discussion.scope['avatarId']);
    subscriptions.add(
      service.memberRevisions(discussion.scope['circleId'], login!.uid).listen((
        revision,
      ) {
        if (revision != discussion.scope['revision']) closeAccess();
      }, onError: (_) => closeAccess()),
    );
    load();
  }

  @override
  void dispose() {
    nameTimer?.cancel();
    writes.removeListener(changed);
    if (current) discussion.draft = text.value;
    scroll.dispose();
    for (final s in subscriptions) {
      s.cancel();
    }
    text.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();
    if (!current) {
      return Scaffold(
        appBar: AppBar(),
        body: Center(child: Text(loc.t('access.unavailable'))),
      );
    }
    return Scaffold(
      appBar: AppBar(title: Text(loc.t('feed.comments'))),
      body: SafeArea(
        child: Column(
          children: [
            if (loading) const LinearProgressIndicator(),
            if (error != null) Text(loc.t('access.unavailable')),
            Expanded(
              child: ListView(
                controller: scroll,
                cacheExtent: 0,
                children: [
                  for (final item in writes.comments.values.toList().reversed)
                    commentTile(
                      loc,
                      item.id,
                      AccountProfileDocuments.instance.commentName(login!.uid),
                      item.text,
                      local: item,
                    ),
                  for (final r in rows)
                    Builder(
                      key: ValueKey(r['id']),
                      builder: (tile) => savedComment(tile, loc, r),
                    ),
                  if (next != null)
                    TextButton(
                      onPressed: loading ? null : () => load(more: true),
                      child: Text(
                        MaterialLocalizations.of(context).nextPageTooltip,
                      ),
                    ),
                ],
              ),
            ),
            if (authors.failed)
              TextButton(
                onPressed: loadAuthors,
                child: Text(loc.t('campaignShop.retryTranslation')),
              )
            else if ((authors.items?.length ?? 0) > 1)
              DropdownButton<String>(
                isExpanded: true,
                value: authors.selected,
                hint: Text(loc.t('feed.chooseAvatar')),
                items: [
                  for (final option in authors.items!)
                    DropdownMenuItem(
                      value: option['id'],
                      child: Text(
                        option['name']!,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                ],
                onChanged: (id) => setState(() => authors.selected = id),
              ),
            Row(
              children: [
                Expanded(
                  child: TextField(
                    controller: text,
                    maxLength: 1200,
                    decoration: InputDecoration(labelText: loc.t('feed.write')),
                  ),
                ),
                ValueListenableBuilder(
                  valueListenable: text,
                  builder: (_, value, _) => IconButton(
                    onPressed: value.text.trim().isEmpty || !authors.ready
                        ? null
                        : post,
                    icon: const Icon(Icons.send),
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
