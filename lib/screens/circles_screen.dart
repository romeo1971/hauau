import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:intl/intl.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../services/circle_service.dart';
import '../services/ghost_credit_service.dart';
import '../services/localization_service.dart';
import '../widgets/account_session_view.dart';
import 'circle_editor.dart';
import 'deferred_fan_videos.dart';
import '../widgets/circle_ad_booking.dart';
import 'circle_post_screen.dart';

class CircleNavigation extends StatelessWidget {
  const CircleNavigation({super.key, required this.avatar, this.navigation});
  final ValueNotifier<String?> avatar;
  final Widget? navigation;
  @override
  Widget build(BuildContext context) => ValueListenableBuilder<String?>(
    valueListenable: avatar,
    builder: (ctx, id, _) {
      if (id == null) return navigation ?? const SizedBox.shrink();
      final action = SafeArea(
        top: false,
        child: SizedBox(
          height: 64,
          child: TextButton(
            onPressed: () {
              if (avatar.value != id) return;
              Navigator.of(ctx).push(
                MaterialPageRoute<void>(
                  builder: (_) =>
                      AccountSessionView(child: CirclesScreen(avatarId: id)),
                ),
              );
            },
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Icon(Icons.trip_origin, size: 20),
                Text(
                  ctx.watch<LocalizationService>().t('circles.name'),
                  style: const TextStyle(fontSize: 9),
                ),
              ],
            ),
          ),
        ),
      );
      return ColoredBox(
        color: Colors.black,
        child: Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            if (navigation != null) Expanded(flex: 4, child: navigation!),
            Flexible(child: action),
          ],
        ),
      );
    },
  );
}

class CirclesScreen extends StatefulWidget {
  const CirclesScreen({super.key, required this.avatarId, this.manage = false});
  final String avatarId;
  final bool manage;
  @override
  State<CirclesScreen> createState() => _CirclesScreenState();
}

class _CirclesScreenState extends State<CirclesScreen> {
  late final service = CircleService(widget.avatarId);
  final rows = <CircleRow>[];
  String? after;
  bool busy = false;
  Object? error;
  bool retryReset = true;
  final _detailRequests = <CircleRow, Object>{};
  final _detailErrors = <CircleRow>{};
  @override
  void initState() {
    super.initState();
    if (FirebaseAuth.instance.currentUser?.isAnonymous == false) {
      load(reset: true);
    }
  }

  Future<void> load({bool reset = false}) async {
    if (busy || (!reset && after == null)) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      final page = await service.call(widget.manage ? 'manageList' : 'list', {
        if (!reset) 'after': after,
      });
      if (!mounted) return;
      final items = (page['items'] as List)
          .map((r) => CircleRow.from(r as Map))
          .toList();
      final next = page['after'] as String?;
      setState(() {
        if (reset) {
          rows.clear();
          _detailRequests.clear();
          _detailErrors.clear();
        }
        rows.addAll(items);
        after = next;
      });
    } catch (e) {
      if (mounted) {
        setState(() {
          retryReset = reset;
          error = e;
        });
      }
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> open(CircleRow? row, [int? index]) async {
    if (widget.manage) {
      final saved = await Navigator.push<bool>(
        context,
        MaterialPageRoute(
          builder: (_) => AccountSessionView(
            ownerAvatarId: widget.avatarId,
            child: CircleEditor(service: service, draft: row),
          ),
        ),
      );
      if (saved == true && mounted) await load(reset: true);
      return;
    }
    if (FirebaseAuth.instance.currentUser?.isAnonymous != false) {
      await Navigator.pushNamed(context, '/sign-in');
      if (!mounted || FirebaseAuth.instance.currentUser?.isAnonymous != false) {
        return;
      }
    }
    if (row == null) return;
    _detailRequests.remove(row);
    await Navigator.push<void>(
      context,
      MaterialPageRoute(
        builder: (_) => AccountSessionView(
          child: CirclePostScreen(
            service: service,
            circle: row,
            postIndex: index,
          ),
        ),
      ),
    );
    if (mounted) await _refreshDetail(row);
  }

  Future<void> _refreshDetail(CircleRow row) async {
    if (_detailRequests.containsKey(row) || !rows.contains(row)) return;
    final request = _detailRequests[row] = Object();
    bool current() => mounted && _detailRequests[row] == request;
    if (_detailErrors.contains(row)) setState(() => _detailErrors.remove(row));
    try {
      final updated = await service.call('detail', {
        'circleId': row['id'],
        'revision': row['revision'],
      });
      if (current()) setState(() => row.addAll(updated));
    } catch (e) {
      if (!current()) return;
      final unavailable =
          e is FirebaseFunctionsException &&
          const {
            'permission-denied',
            'unauthenticated',
            'not-found',
            'failed-precondition',
          }.contains(e.code);
      setState(() {
        if (unavailable) {
          rows.remove(row);
        } else {
          _detailErrors.add(row);
        }
      });
    } finally {
      if (current()) _detailRequests.remove(row);
    }
  }

  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();
    final account = FirebaseAuth.instance.currentUser;
    if (account == null || account.isAnonymous) {
      return Scaffold(
        appBar: AppBar(),
        body: const Center(child: Icon(Icons.lock_outline)),
      );
    }
    final uid = account.uid;
    return Scaffold(
      appBar: AppBar(
        title: Text(loc.t('circles.name')),
        actions: [
          if (widget.manage)
            IconButton(
              icon: const Icon(Icons.video_library_outlined),
              tooltip: loc.t('feed.comments'),
              onPressed: () => Navigator.push(
                context,
                MaterialPageRoute<void>(
                  builder: (_) => AccountSessionView(
                    ownerAvatarId: widget.avatarId,
                    child: Scaffold(
                      appBar: AppBar(title: Text(loc.t('feed.comments'))),
                      body: SingleChildScrollView(
                        padding: const EdgeInsets.all(16),
                        child: FanVideoSection(
                          avatarId: widget.avatarId,
                          manage: true,
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
          if (widget.manage)
            IconButton(
              icon: const Icon(Icons.add),
              tooltip: loc.t('circles.create'),
              onPressed: () => open(null),
            ),
        ],
      ),
      body: ListView(
        children: [
          if (!widget.manage)
            GhostBalance(
              key: ValueKey((uid, widget.avatarId)),
              uid: uid,
              avatarId: widget.avatarId,
            ),
          for (final row in rows) ...[
            ListTile(
              title: Text(row['title'] as String),
              subtitle: widget.manage
                  ? Text(
                      loc.t(
                        row['active'] == true
                            ? 'circles.published'
                            : 'circles.draft',
                      ),
                    )
                  : Text('${row['total']} · ${loc.t('circles.posts')}'),
              trailing: Icon(
                widget.manage ? Icons.edit_outlined : Icons.chevron_right,
              ),
              onTap: () => open(row),
            ),
            if (_detailErrors.contains(row))
              ListTile(
                title: Text(loc.t('auth.errorNetworkFailed')),
                trailing: IconButton(
                  icon: const Icon(Icons.refresh),
                  tooltip: loc.t('offer.retry'),
                  onPressed: () => _refreshDetail(row),
                ),
              ),
            if (widget.manage && row['active'] == true)
              CircleAdBooking(
                key: ValueKey((widget.avatarId, row['id'])),
                avatarId: widget.avatarId,
                circle: row,
              ),
            if (!widget.manage)
              for (final p in (row['posts'] as List? ?? []).take(
                row['seen'] as int? ?? 0,
              ))
                ListTile(
                  contentPadding: const EdgeInsetsDirectional.only(
                    start: 36,
                    end: 16,
                  ),
                  leading: const Icon(Icons.history),
                  title: Text(p['title']),
                  onTap: () => open(row, p['index'] as int),
                ),
          ],
          if (busy) const Center(child: CircularProgressIndicator()),
          if (error != null)
            ListTile(
              title: Text('$error'),
              trailing: IconButton(
                icon: const Icon(Icons.refresh),
                onPressed: () => load(reset: retryReset),
              ),
            ),
          if (!busy && error == null && rows.isEmpty)
            Center(child: Text(loc.t('circles.empty'))),
          if (after != null && !busy && error == null)
            IconButton(icon: const Icon(Icons.expand_more), onPressed: load),
        ],
      ),
    );
  }
}

Future<void> showGhostJournal(
  BuildContext context,
  String uid, {
  bool seller = false,
  String? avatarId,
}) => Navigator.push(
  context,
  MaterialPageRoute<void>(
    builder: (_) => AccountSessionView(
      child: _GhostJournal(uid: uid, seller: seller, avatarId: avatarId),
    ),
  ),
);

class _GhostJournal extends StatefulWidget {
  const _GhostJournal({required this.uid, required this.seller, this.avatarId});
  final String? avatarId;
  final String uid;
  final bool seller;
  @override
  State<_GhostJournal> createState() => _GhostJournalState();
}

class _GhostJournalState extends State<_GhostJournal> {
  final rows = <QueryDocumentSnapshot<CircleRow>>[];
  bool more = true, loading = false;
  Object? error;
  @override
  void initState() {
    super.initState();
    page();
  }

  Future<void> page() async {
    if (loading || FirebaseAuth.instance.currentUser?.uid != widget.uid) return;
    setState(() {
      loading = true;
      error = null;
    });
    try {
      final db = FirebaseFirestore.instance;
      final collection = widget.seller
          ? db
                .collection('users')
                .doc(widget.uid)
                .collection('ghostRedemptions')
          : db.collection('ghostWallets').doc(widget.uid).collection('entries');
      Query<CircleRow> q = collection;
      if (widget.avatarId != null) {
        q = q.where('avatarId', isEqualTo: widget.avatarId);
      }
      q = q.orderBy('at', descending: true).limit(25);
      if (rows.isNotEmpty) q = q.startAfterDocument(rows.last);
      final next = await q.get();
      if (mounted && FirebaseAuth.instance.currentUser?.uid == widget.uid) {
        setState(() {
          rows.addAll(next.docs);
          more = next.size == 25;
        });
      }
    } catch (e) {
      if (mounted) setState(() => error = e);
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();
    final zero = NumberFormat.simpleCurrency(
      locale: loc.activeCode,
      name: 'EUR',
    ).format(0);
    return Scaffold(
      appBar: AppBar(title: Text(loc.t('circles.credits'))),
      body: ListView(
        children: [
          for (final doc in rows)
            Builder(
              builder: (ctx) {
                final r = doc.data(),
                    n = (r['points'] ?? r['ghostPoints']) as int;
                final label = widget.seller
                    ? r['mediaName'] as String
                    : loc.t(switch (r['reason']) {
                        'redeem' => 'circles.redeem',
                        'chat' => 'feed.private',
                        'share' => 'campaignShop.share',
                        _ => 'circles.posts',
                      });
                return ListTile(
                  title: Text(label),
                  subtitle: Text(
                    DateFormat.yMd(
                      loc.activeCode,
                    ).add_jm().format((r['at'] as Timestamp).toDate()),
                  ),
                  trailing: Text(
                    '${n > 0 && !widget.seller ? '+' : ''}$n · $zero',
                  ),
                );
              },
            ),
          if (error != null) Text('$error'),
          if (loading)
            const LinearProgressIndicator()
          else if (more)
            IconButton(onPressed: page, icon: const Icon(Icons.expand_more)),
          if (!loading && !more && rows.isEmpty)
            ListTile(title: Text(loc.t('circles.empty'))),
        ],
      ),
    );
  }
}

class GhostBalance extends StatefulWidget {
  const GhostBalance({super.key, required this.uid, this.avatarId});
  final String? avatarId;
  final String uid;
  @override
  State<GhostBalance> createState() => _GhostBalanceState();
}

class _GhostBalanceState extends State<GhostBalance> {
  @override
  void initState() {
    super.initState();
    if (widget.avatarId != null) {
      GhostCreditService.prepare(widget.uid).ignore();
    }
  }

  late final wallet = FirebaseFirestore.instance
      .collection('ghostWallets')
      .doc(widget.uid)
      .collection('avatars')
      .doc(widget.avatarId!)
      .snapshots();
  @override
  Widget build(BuildContext context) => widget.avatarId == null
      ? ListTile(
          leading: const Icon(Icons.receipt_long_outlined),
          title: Text(
            context.watch<LocalizationService>().t('circles.credits'),
          ),
          onTap: () => showGhostJournal(context, widget.uid),
        )
      : StreamBuilder<DocumentSnapshot<CircleRow>>(
          stream: wallet,
          builder: (ctx, s) => ListTile(
            onTap: () =>
                showGhostJournal(ctx, widget.uid, avatarId: widget.avatarId),
            leading: const Icon(Icons.account_balance_wallet_outlined),
            title: Text(ctx.watch<LocalizationService>().t('circles.credits')),
            trailing: Text(
              s.hasData ? "${s.data!.data()?['balance'] ?? 0}" : '…',
            ),
          ),
        );
}
