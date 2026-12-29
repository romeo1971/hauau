import 'dart:async';
import 'dart:math';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';

import '../models/media_models.dart';
import '../widgets/media/parental_advisory.dart';
import '../models/media_money.dart';
import '../services/localization_service.dart';
import '../services/media_purchase_service.dart';
import '../services/moments_service.dart';
import '../services/owner_start_session.dart';
import '../widgets/account_session_view.dart';
import '../web/web_helpers.dart' as web;

typedef _Row = Map<String, dynamic>;
String _t(BuildContext c, String key) => c.read<LocalizationService>().t(key);
String _date(BuildContext c, int time) => DateFormat.yMMMd(
  Localizations.localeOf(c).toLanguageTag(),
).add_Hm().format(DateTime.fromMillisecondsSinceEpoch(time));
String _zero(BuildContext c) => NumberFormat.currency(
  locale: Localizations.localeOf(c).toLanguageTag(),
  name: 'EUR',
  symbol: '€',
).format(0);
Future<_Row> _call(String action, _Row data, {bool purchase = false}) async {
  final buyer = currentOwnerLogin();
  final result = await FirebaseFunctions.instanceFor(region: 'us-central1')
      .httpsCallable(
        purchase ? 'purchaseMediaWithCredits' : 'ghostLabelAction',
        options: HttpsCallableOptions(timeout: const Duration(minutes: 5)),
      )
      .call({if (!purchase) 'action': action, ...data});
  if (currentOwnerLogin() != buyer) throw StateError('Account changed');
  return Map<String, dynamic>.from(result.data as Map);
}

void _open(BuildContext c, Widget child, {String? owner}) =>
    Navigator.of(c).push(
      MaterialPageRoute<void>(
        builder: (_) => AccountSessionView(ownerAvatarId: owner, child: child),
      ),
    );
void openGhostGallery(BuildContext c, String avatarId) =>
    _open(c, _GhostGallery(avatarId));
void openGhostSubmission(
  BuildContext c,
  String avatarId,
  List<AvatarMedia> files,
) => _open(c, _GhostSubmission(files), owner: avatarId);
void openGhostInbox(BuildContext c) => _open(c, const _GhostInbox());
void _error(BuildContext c, String key) =>
    ScaffoldMessenger.of(c).showSnackBar(SnackBar(content: Text(_t(c, key))));

class _GhostGallery extends StatefulWidget {
  const _GhostGallery(this.avatar);
  final String avatar;
  @override
  State<_GhostGallery> createState() => _GhostGalleryState();
}

class _GhostGalleryState extends State<_GhostGallery>
    with WidgetsBindingObserver {
  final rows = <_Row>[], pending = <String>{};
  late final avatarId = widget.avatar;
  final _deliveredDuringLoad = <String, String>{};
  Map? next;
  bool loading = true;
  Object? failure;
  Timer? release;
  int revision = 0;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _load();
  }

  @override
  void dispose() {
    release?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  Future<void> _load({bool more = false}) async {
    if (more && (loading || next == null)) return;
    final rev = ++revision;
    _deliveredDuringLoad.clear();
    setState(() {
      loading = true;
      failure = null;
    });
    try {
      final r = await _call('list', {
        'avatarId': avatarId,
        if (more) 'after': next,
      });
      if (!mounted || revision != rev) return;
      final incoming = (r['rows'] as List)
          .map((v) => _Row.from(v as Map))
          .toList();
      setState(() {
        if (!more) rows.clear();
        rows.addAll(incoming);
        for (final row in rows) {
          final delivered = _deliveredDuringLoad[row['id']];
          if (delivered != null) row['page'] = delivered;
        }
        _deliveredDuringLoad.clear();
        next = r['next'] as Map?;
        loading = false;
      });
      // The listing can confirm a pending checkout before the status callback.
      // Already owned files on initial load must not invalidate the archive.
      if (checkouts.isNotEmpty) {
        final uid = FirebaseAuth.instance.currentUser?.uid;
        for (final row in incoming) {
          final id = row['id'], page = row['page'];
          if (uid != null &&
              id is String &&
              page is String &&
              checkouts[id]?.uid == uid) {
            _delivered(id, page);
          }
        }
      }
      final times =
          rows
              .where((v) => v['revealed'] == false)
              .map((v) => v['releaseAt'] as int)
              .toList()
            ..sort();
      release?.cancel();
      if (times.isNotEmpty) {
        release = Timer(
          Duration(milliseconds: max(50, times.first - (r['now'] as int) + 50)),
          _load,
        );
      }
    } catch (e) {
      if (mounted && rev == revision) {
        setState(() {
          failure = e;
          loading = false;
          rows.clear();
          next = null;
        });
      }
    }
  }

  final checkouts = <String, ({String order, String uid})>{};

  // Both GHOST checkout paths store the Moment as ghost_<label id>. The
  // redemption response may describe a retry after the first reply was lost.
  void _delivered(String id, String page) {
    if (mediaOrderDownloadPage(page) == null) {
      if (mounted) _error(context, 'moments.downloadFailed');
      return;
    }
    checkouts.remove(id);
    if (mounted) {
      setState(() {
        if (loading) _deliveredDuringLoad[id] = page;
        for (final current in rows.where((row) => row['id'] == id)) {
          current['page'] = page;
        }
      });
    }
    MomentsService.notifyDelivery({
      'momentId': 'ghost_$id',
    }, avatarId: avatarId);
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      for (final entry in checkouts.entries.toList()) {
        unawaited(refreshOrder(entry.key, entry.value));
      }
    }
  }

  Future<void> refreshOrder(
    String id,
    ({String order, String uid}) attempt,
  ) async {
    if (FirebaseAuth.instance.currentUser?.uid != attempt.uid) {
      checkouts.remove(id);
      return;
    }
    try {
      final response =
          await FirebaseFunctions.instanceFor(region: 'us-central1')
              .httpsCallable('ghostCashCheckout')
              .call({'action': 'status', 'order': attempt.order});
      if (!mounted ||
          checkouts[id] != attempt ||
          FirebaseAuth.instance.currentUser?.uid != attempt.uid) {
        return;
      }
      if (response.data['state'] == 'pending') return;
      checkouts.remove(id);
      if (response.data['state'] == 'review' ||
          response.data['state'] == 'refunded') {
        final label = response.data['state'] == 'review'
            ? 'payment.review'
            : 'creatorAd.refunded';
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(_t(context, label))));
        return;
      }
      final page = response.data['page'];
      if (response.data['state'] == 'paid' && page is String) {
        _delivered(id, page);
      }
    } on FirebaseFunctionsException {
      // The next return or an explicit purchase retry can recover the same order.
    }
  }

  Future<void> _pay(_Row row) async {
    final id = row['id'] as String;
    if (!pending.add(id)) return;
    setState(() {});
    try {
      final user = FirebaseAuth.instance.currentUser;
      if (user == null || user.isAnonymous) {
        await Navigator.pushNamed(context, '/sign-in');
        return;
      }
      bool consent = false;
      Future<bool>? pendingLaunch;
      final price = NumberFormat.simpleCurrency(
        locale: Localizations.localeOf(context).toLanguageTag(),
        name: 'EUR',
      ).format(row['cashCents'] / 100);
      await showDialog<void>(
        context: context,
        builder: (dialog) => StatefulBuilder(
          builder: (ctx, refresh) => AlertDialog(
            title: Text(row['name']),
            scrollable: true,
            content: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                if (row['explicitContent'] == true) const ParentalAdvisory(),
                Text('Cloudriza UG (haftungsbeschränkt) · $price'),
                Text(
                  '${_t(ctx, 'release.date')} · ${_date(ctx, row['releaseAt'])}',
                ),
                TextButton(
                  onPressed: () =>
                      web.openEditorCheckout(() async => webLegalTerms()),
                  child: Text(_t(ctx, 'campaignShop.terms')),
                ),
                CheckboxListTile(
                  value: consent,
                  onChanged: (v) => refresh(() => consent = v == true),
                  title: Text(_t(ctx, 'media.immediateDelivery')),
                ),
              ],
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(ctx),
                child: Text(_t(ctx, 'buttons.cancel')),
              ),
              FilledButton(
                onPressed: !consent
                    ? null
                    : () {
                        if (!consent) return;
                        consent = false;
                        Navigator.pop(ctx);
                        final launch = web.openEditorCheckout(() async {
                          if (FirebaseAuth.instance.currentUser?.uid !=
                              user.uid) {
                            return null;
                          }
                          final result =
                              await FirebaseFunctions.instanceFor(
                                region: 'us-central1',
                              ).httpsCallable('ghostCashCheckout').call({
                                'action': 'start',
                                'id': id,
                                'expectedCents': row['cashCents'],
                                'deliveryConsent': 'digital-media-v1',
                                'origin': Uri.base.toString(),
                              });
                          if (!mounted ||
                              FirebaseAuth.instance.currentUser?.uid !=
                                  user.uid) {
                            return null;
                          }
                          final page = result.data['page'];
                          if (page is String) {
                            _delivered(id, page);
                            return mediaOrderDownloadPage(page);
                          }
                          checkouts[id] = (
                            order: result.data['order'] as String,
                            uid: user.uid,
                          );
                          return Uri.parse(result.data['url'] as String);
                        });
                        pendingLaunch = launch;
                      },
                child: Text('${_t(ctx, 'campaignShop.buyNow')} · $price'),
              ),
            ],
          ),
        ),
      );
      await pendingLaunch;
    } catch (_) {
      if (mounted) _error(context, 'media.purchaseFailed');
    } finally {
      if (mounted) setState(() => pending.remove(id));
    }
  }

  Uri webLegalTerms() => Uri.https(
    '${FirebaseAuth.instance.app.options.projectId}.web.app',
    '/terms.html',
  );

  Future<void> _action(_Row row, {bool preview = false}) async {
    final key = row['id'] as String;
    if (!pending.add(key)) return;
    setState(() {});
    try {
      if (preview) {
        await web.openEditorCheckout(() async {
          final r = await _call('preview', {'id': key});
          return mounted ? Uri.parse(r['url'] as String) : null;
        });
      } else if (row['page'] != null) {
        await web.openEditorCheckout(
          () async => mediaOrderDownloadPage(row['page']),
        );
      } else {
        final user = FirebaseAuth.instance.currentUser;
        if (user == null || user.isAnonymous) {
          await Navigator.of(context).pushNamed('/sign-in');
          return;
        }
        final buyer = currentOwnerLogin();
        final ok = await showDialog<bool>(
          context: context,
          builder: (c) => AlertDialog(
            title: Text(row['name']),
            content: Text(
              '${row['points']} ${_t(c, 'circles.credits')} · ${_zero(c)}',
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(c, false),
                child: Text(_t(c, 'buttons.cancel')),
              ),
              FilledButton(
                onPressed: () => Navigator.pop(c, true),
                child: Text(_t(c, 'circles.redeem')),
              ),
            ],
          ),
        );
        if (ok != true || !mounted || currentOwnerLogin() != buyer) {
          return;
        }
        final result = await _call('', {
          'expectedBuyerId': user.uid,
          'whiteLabelId': key,
          'expectedPoints': row['points'],
          'paymentMethod': 'ghost',
        }, purchase: true);
        if (currentOwnerLogin() != buyer) return;
        _delivered(key, result['page'] as String);
      }
    } catch (_) {
      if (mounted) {
        _error(
          context,
          preview || row['page'] != null
              ? 'moments.downloadFailed'
              : 'media.purchaseFailed',
        );
      }
    } finally {
      if (mounted) setState(() => pending.remove(key));
    }
  }

  @override
  Widget build(BuildContext c) => Scaffold(
    appBar: AppBar(
      title: Text(c.watch<LocalizationService>().t('ghost.whiteLabels')),
      actions: [
        IconButton(
          onPressed: loading ? null : _load,
          tooltip: _t(c, 'creatorLanding.retry'),
          icon: const Icon(Icons.refresh),
        ),
      ],
    ),
    body: ListView(
      padding: const EdgeInsets.all(16),
      children: [
        if (loading) const LinearProgressIndicator(),
        if (failure != null)
          TextButton(
            onPressed: _load,
            child: Text(_t(c, 'creatorLanding.retry')),
          ),
        if (!loading && failure == null && rows.isEmpty)
          Text(_t(c, 'circles.empty')),
        for (final row in rows)
          Card(
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    row['revealed'] == true
                        ? '${row['artist']} – ${row['title']}'
                        : row['name'],
                    style: Theme.of(c).textTheme.titleMedium,
                  ),
                  if (row['explicitContent'] == true) const ParentalAdvisory(),
                  if (row['revealed'] == true) Text(row['name']),
                  Text(
                    '${_t(c, 'release.date')} · ${_date(c, row['releaseAt'])}',
                  ),
                  Wrap(
                    children: [
                      if (row['previewAllowed'] != false)
                        TextButton(
                          onPressed: pending.contains(row['id'])
                              ? null
                              : () => _action(row, preview: true),
                          child: Text(_t(c, 'campaignAdmin.files.preview')),
                        ),
                      if (row['page'] == null &&
                          row['revealed'] == false &&
                          row['cashCents'] is int)
                        OutlinedButton(
                          onPressed: pending.contains(row['id'])
                              ? null
                              : () => _pay(row),
                          child: Text(
                            '${_t(c, "campaignShop.buyNow")} · ${NumberFormat.simpleCurrency(locale: Localizations.localeOf(c).toLanguageTag(), name: "EUR").format(row["cashCents"] / 100)}',
                          ),
                        ),
                      if (row['page'] != null ||
                          row['revealed'] == false &&
                              row['creditEligible'] != false)
                        FilledButton(
                          onPressed: pending.contains(row['id'])
                              ? null
                              : () => _action(row),
                          child: Text(
                            row['page'] != null
                                ? _t(c, 'campaignShop.downloadFile')
                                : '${_t(c, 'circles.redeem')} · ${row['points']} ${_t(c, 'circles.credits')} · ${_zero(c)}',
                          ),
                        ),
                    ],
                  ),
                ],
              ),
            ),
          ),
        if (next != null)
          TextButton(
            onPressed: loading ? null : () => _load(more: true),
            child: Text(_t(c, 'campaignAdmin.files.more')),
          ),
      ],
    ),
  );
}

class _GhostSubmission extends StatefulWidget {
  const _GhostSubmission(this.files);
  final List<AvatarMedia> files;
  @override
  State<_GhostSubmission> createState() => _GhostSubmissionState();
}

class _GhostSubmissionState extends State<_GhostSubmission> {
  late AvatarMedia file = widget.files.first;
  final artist = TextEditingController(),
      title = TextEditingController(),
      points = TextEditingController(text: '1'),
      edition = TextEditingController();
  final requestId = List.generate(
    24,
    (_) => Random.secure().nextInt(16).toRadixString(16),
  ).join();
  DateTime? release;
  int weeks = 1;
  bool rights = false, cash = false, busy = false;
  int get cents => mediaPriceCents(file.price ?? 0);
  bool get canSell => mediaCurrencyCode(file.currency) == 'eur' && cents >= 50;
  @override
  void dispose() {
    for (final x in [artist, title, points, edition]) {
      x.dispose();
    }
    super.dispose();
  }

  Future<void> submit() async {
    final date = release, n = int.tryParse(points.text);
    if (busy ||
        !rights ||
        date == null ||
        n == null ||
        n < 1 ||
        artist.text.trim().isEmpty ||
        title.text.trim().isEmpty) {
      return;
    }
    setState(() => busy = true);
    try {
      await _call('submit', {
        'requestId': requestId,
        'avatarId': file.avatarId,
        'mediaType': file.type.name,
        'mediaId': file.id,
        'documentId': file.documentId,
        'artist': artist.text,
        'title': title.text,
        'releaseAt': date.millisecondsSinceEpoch,
        'offset': date.timeZoneOffset.inMinutes,
        'weeks': weeks,
        'points': n,
        'rights': rights,
        if (cash) ...{'cashRights': true, 'expectedCents': cents},
        if (file.type == AvatarMediaType.document) 'neutralText': edition.text,
      });
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(_t(context, 'avatars.details.dataSavedSuccessfully')),
          ),
        );
        Navigator.pop(context);
      }
    } catch (_) {
      if (mounted) _error(context, 'avatars.details.saveFailed');
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  InputDecoration field(String key) => InputDecoration(
    labelText: _t(context, key),
    enabledBorder: OutlineInputBorder(
      borderRadius: BorderRadius.circular(12),
      borderSide: const BorderSide(color: Colors.white24),
    ),
    contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 15),
  );

  Future<void> pickRelease() async {
    final now = DateTime.now();
    final tomorrow = DateTime(now.year, now.month, now.day + 1);
    final date = await showDatePicker(
      context: context,
      initialDate: release != null && !release!.isBefore(tomorrow)
          ? release
          : tomorrow,
      firstDate: tomorrow,
      lastDate: DateTime(9999),
    );
    if (mounted && date != null) setState(() => release = date);
  }

  @override
  Widget build(BuildContext c) => Scaffold(
    appBar: AppBar(title: Text(_t(c, 'ghost.submit'))),
    body: ListView(
      padding: const EdgeInsets.fromLTRB(16, 16, 16, 24),
      children: [
        DropdownButtonFormField<AvatarMedia>(
          initialValue: file,
          decoration: field('campaignShop.oneFile'),
          isExpanded: true,
          items: [
            for (final media in widget.files)
              DropdownMenuItem(
                value: media,
                child: Text(
                  media.originalFileName ?? media.id,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
              ),
          ],
          onChanged: busy
              ? null
              : (value) {
                  if (value == null || value == file) return;
                  setState(() {
                    file = value;
                    cash = false;
                    rights = false;
                  });
                },
        ),
        for (final entry in [
          (artist, 'ghost.artist'),
          (title, 'circles.title'),
        ]) ...[
          const SizedBox(height: 16),
          TextField(
            controller: entry.$1,
            enabled: !busy,
            onChanged: (_) => setState(() {}),
            textInputAction: TextInputAction.next,
            decoration: field(entry.$2),
          ),
        ],
        if (file.type == AvatarMediaType.document) ...[
          const SizedBox(height: 16),
          TextField(
            controller: edition,
            enabled: !busy,
            maxLines: 5,
            decoration: field('ghost.neutralText'),
          ),
        ],
        const SizedBox(height: 20),
        LayoutBuilder(
          builder: (context, constraints) {
            final paired =
                constraints.maxWidth >= 350 &&
                MediaQuery.textScalerOf(context).scale(16) <= 19;
            final material = MaterialLocalizations.of(context);
            return Wrap(
              spacing: 12,
              runSpacing: 16,
              children: [
                SizedBox(
                  width: paired
                      ? (constraints.maxWidth - 12) * .55
                      : constraints.maxWidth,
                  child: InkWell(
                    borderRadius: BorderRadius.circular(12),
                    onTap: busy ? null : pickRelease,
                    child: InputDecorator(
                      decoration: field('ghost.releaseDate').copyWith(
                        suffixIcon: const Icon(
                          Icons.calendar_today_outlined,
                          size: 19,
                        ),
                      ),
                      child: Text(
                        release == null
                            ? material.dateHelpText
                            : '${material.formatCompactDate(release!)} · ${release!.timeZoneName}',
                      ),
                    ),
                  ),
                ),
                SizedBox(
                  width: paired
                      ? (constraints.maxWidth - 12) * .45
                      : min(200.0, constraints.maxWidth),
                  child: DropdownButtonFormField<int>(
                    initialValue: weeks,
                    isExpanded: true,
                    decoration: field('ghost.leadWeeks'),
                    items: [
                      for (final value in [1, 2, 3, 4])
                        DropdownMenuItem(value: value, child: Text('$value')),
                    ],
                    onChanged: busy
                        ? null
                        : (value) {
                            if (value != null) setState(() => weeks = value);
                          },
                  ),
                ),
              ],
            );
          },
        ),
        const Divider(height: 36),
        Align(
          alignment: AlignmentDirectional.centerStart,
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 200),
            child: TextField(
              controller: points,
              enabled: !busy,
              keyboardType: TextInputType.number,
              onChanged: (_) => setState(() {}),
              decoration: field('circles.credits'),
            ),
          ),
        ),
        if (canSell) ...[
          const SizedBox(height: 12),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            value: cash,
            onChanged: busy
                ? null
                : (value) => setState(() {
                    cash = value;
                    rights = false;
                  }),
            title: Text(_t(c, 'ghost.cashSale')),
            subtitle: Text(
              NumberFormat.simpleCurrency(
                locale: Localizations.localeOf(c).toLanguageTag(),
                name: 'EUR',
              ).format(cents / 100),
            ),
          ),
        ],
        const Divider(height: 28),
        CheckboxListTile(
          controlAffinity: ListTileControlAffinity.leading,
          contentPadding: EdgeInsets.zero,
          value: rights,
          onChanged: busy
              ? null
              : (value) => setState(() => rights = value == true),
          title: Text(
            _t(c, cash ? 'ghost.cashRights' : 'ghost.rights'),
            style: Theme.of(c).textTheme.bodyMedium,
          ),
        ),
        const SizedBox(height: 16),
        FilledButton(
          onPressed:
              busy ||
                  !rights ||
                  release == null ||
                  (int.tryParse(points.text) ?? 0) < 1 ||
                  artist.text.trim().isEmpty ||
                  title.text.trim().isEmpty
              ? null
              : submit,
          child: Text(_t(c, 'ghost.submit')),
        ),
      ],
    ),
  );
}

class _GhostInbox extends StatefulWidget {
  const _GhostInbox();
  @override
  State<_GhostInbox> createState() => _GhostInboxState();
}

class _GhostInboxState extends State<_GhostInbox> {
  int limit = 30;
  late Stream<QuerySnapshot<_Row>> stream = _messages();
  Stream<QuerySnapshot<_Row>> _messages() => FirebaseFirestore.instance
      .collection('users')
      .doc(FirebaseAuth.instance.currentUser!.uid)
      .collection('ghostReveals')
      .orderBy('releaseAt', descending: true)
      .limit(limit + 1)
      .snapshots();
  @override
  Widget build(BuildContext c) => Scaffold(
    appBar: AppBar(
      title: Text(c.watch<LocalizationService>().t('ghost.reveal')),
    ),
    body: FirebaseAuth.instance.currentUser == null
        ? const SizedBox()
        : StreamBuilder<QuerySnapshot<_Row>>(
            stream: stream,
            builder: (c, s) {
              if (s.hasError) {
                return Center(
                  child: TextButton(
                    onPressed: () => setState(() => stream = _messages()),
                    child: Text(_t(c, 'creatorLanding.retry')),
                  ),
                );
              }
              if (!s.hasData) {
                return const Center(child: CircularProgressIndicator());
              }
              final rows = s.requireData.docs;
              if (rows.isEmpty) {
                return Center(child: Text(_t(c, 'circles.empty')));
              }
              return ListView(
                children: [
                  for (final x in rows.take(limit))
                    ListTile(
                      title: Text("${x.get('artist')} – ${x.get('title')}"),
                      subtitle: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(x.get('name')),
                          if (x.data()['explicitContent'] == true)
                            const ParentalAdvisory(),
                        ],
                      ),
                      trailing: IconButton(
                        tooltip: _t(c, 'campaignShop.downloadFile'),
                        icon: const Icon(Icons.download),
                        onPressed: () async {
                          try {
                            await web.openEditorCheckout(
                              () async =>
                                  mediaOrderDownloadPage(x.get('officialPage')),
                            );
                          } catch (_) {
                            if (c.mounted) _error(c, 'moments.downloadFailed');
                          }
                        },
                      ),
                    ),
                  if (rows.length > limit)
                    TextButton(
                      onPressed: () => setState(() {
                        limit += 30;
                        stream = _messages();
                      }),
                      child: Text(_t(c, 'campaignAdmin.files.more')),
                    ),
                ],
              );
            },
          ),
  );
}
