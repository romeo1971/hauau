import 'dart:async';
import 'dart:math' as math;

import 'package:cloud_functions/cloud_functions.dart';
import 'package:flutter/material.dart';
import '../services/media_purchase_service.dart' show mediaOrderDownloadPage;
import 'package:provider/provider.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:intl/intl.dart';
import '../services/moments_service.dart';
import '../services/moment_page_enrichment.dart';
import '../models/moment.dart';
import '../theme/app_theme.dart';
import '../services/localization_service.dart';
import '../web/web_helpers.dart' as web;
import 'ghost_labels_screen.dart';
import '../widgets/app_drawer.dart';
import '../widgets/moment_viewer.dart';

/// Filter feedback when no visible row exists for the current library page.
class MomentFilterStatus extends StatelessWidget {
  const MomentFilterStatus({
    super.key,
    required this.searching,
    required this.onContinue,
  });
  final bool searching;
  final VoidCallback? onContinue;

  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (searching)
              const Padding(
                padding: EdgeInsets.only(bottom: 12),
                child: CircularProgressIndicator(),
              ),
            Semantics(
              liveRegion: true,
              child: Text(
                loc.t(
                  searching
                      ? 'moments.searching'
                      : onContinue == null
                      ? 'moments.noMatches'
                      : 'moments.noMatchesYet',
                ),
                textAlign: TextAlign.center,
                style: const TextStyle(color: Colors.white70),
              ),
            ),
            if (!searching && onContinue != null)
              Padding(
                padding: const EdgeInsets.only(top: 12),
                child: FilledButton(
                  onPressed: onContinue,
                  child: Text(loc.t('moments.continueSearch')),
                ),
              ),
          ],
        ),
      ),
    );
  }
}

/// MomentsScreen – zeigt die vom Nutzer angenommenen/gekauften Medien
class MomentsScreen extends StatefulWidget {
  const MomentsScreen({super.key, this.onHeaderReady});
  final ValueChanged<VoidCallback>? onHeaderReady;

  @override
  State<MomentsScreen> createState() => _MomentsScreenState();
}

class _MomentsScreenState extends State<MomentsScreen> {
  final _svc = MomentsService();
  final _enrichment = MomentPageEnrichment();
  bool _loading = true;
  final _downloading = <(String, bool, String)>{};
  final _confirmedRemaining = <(String, bool, String), int>{};
  List<Moment> _items = [];
  StreamSubscription<User?>? _authSubscription;
  StreamSubscription<QuerySnapshot<Map<String, dynamic>>>? _reveals;
  StreamSubscription<DocumentSnapshot<Map<String, dynamic>>>?
  _directorySubscription;
  MomentArchive? _archive;
  Route<void>? _viewer;
  int? _resumePage;
  int _request = 0;
  bool _paging = false;
  bool _failed = false;
  bool _purchasesOnly = false;
  String? _checkedBuyer;
  String? _checkingBuyer;
  String? _purchaseNotice;
  Timer? _debounce;
  final _recoveredUrls = <(String, bool, String), String>{};
  final TextEditingController _searchCtrl = TextEditingController();
  // Pagination
  final int _pageSize = 10;
  int _page = 0; // 0-based

  // Filterzustände
  String? _selectedAvatarId; // null = alle
  final Set<String> _selectedTypes = {'image', 'video', 'audio', 'document'};
  final Map<String, String> _avatarNames = {}; // id -> display name
  final Map<String, String?> _avatarImageUrls = {}; // id -> hero image

  @override
  void initState() {
    super.initState();
    _authSubscription = FirebaseAuth.instance.authStateChanges().listen((user) {
      if (user?.uid != _archive?.uid) {
        final viewer = _viewer;
        if (viewer != null && viewer.isActive) {
          viewer.navigator?.removeRoute(viewer);
        }
        _viewer = null;
      }
      _checkingBuyer = _checkedBuyer = _purchaseNotice = null;
      _purchasesOnly = false;
      _searchCtrl.clear();
      _reset(user?.uid);
      _reveals?.cancel();
      if (user != null && !user.isAnonymous) {
        _reveals = FirebaseFirestore.instance
            .collection('users')
            .doc(user.uid)
            .collection('ghostReveals')
            .orderBy('releaseAt', descending: true)
            .limit(1)
            .snapshots()
            .where((s) => !s.metadata.isFromCache)
            .skip(1)
            .listen((_) {
              if (!mounted ||
                  FirebaseAuth.instance.currentUser?.uid != user.uid)
                return;
              _archive = _svc.openArchive(user.uid);
              _items = [];
              _enrichment.clear();
              unawaited(_showPage(_page));
            }, onError: (Object _) {});
      }
    });
    // Auto-Refresh wenn neue Momente erstellt/gelöscht wurden
    MomentsService.refreshTicker.addListener(_onMomentsChanged);
  }

  @override
  void dispose() {
    MomentsService.refreshTicker.removeListener(_onMomentsChanged);
    _enrichment.clear();
    _authSubscription?.cancel();
    _reveals?.cancel();
    _directorySubscription?.cancel();
    _debounce?.cancel();
    _searchCtrl.dispose();
    super.dispose();
  }

  Future<void> _download(Moment moment, {bool resumeOnly = false}) async {
    bool current() =>
        mounted && FirebaseAuth.instance.currentUser?.uid == moment.userId;
    if (!current()) return;
    final key = moment.libraryKey;
    if (!_downloading.add(key)) return;
    setState(() {});
    final loc = context.read<LocalizationService>();
    var message = loc.t('moments.downloadFailed');
    try {
      final uri = Uri.tryParse(
        moment.storedUrl.isNotEmpty ? moment.storedUrl : moment.originalUrl,
      );
      int? left;
      final opened = await web.openEditorCheckout(() async {
        final gateway =
            mediaOrderDownloadPage(uri?.toString() ?? '') ??
            mediaOrderDownloadPage(
              await _svc.originalDownloadPage(moment) ?? '',
            );
        if (!current()) return null;
        if (gateway != null) return gateway;
        if (resumeOnly) {
          message = loc.t('moments.downloadLimitReached');
          return null;
        }
        if (uri == null ||
            (uri.scheme != 'https' && uri.scheme != 'http') ||
            uri.host.isEmpty) {
          return null;
        }
        final remaining = await _svc.reserveDownload(moment);
        if (!current()) return null;
        left = remaining;
        _confirmedRemaining[key] = remaining;
        return mounted ? uri : null;
      });
      if (opened) {
        message = left == null
            ? ''
            : loc.t('moments.downloadStarted', params: {'count': '$left'});
      }
    } on FirebaseFunctionsException catch (e) {
      if (e.code == 'failed-precondition') {
        _confirmedRemaining[key] = 0;
        message = loc.t('moments.downloadLimitReached');
      }
    } catch (_) {
      // Keep the confirmed count if the external application could not open.
    } finally {
      _downloading.remove(key);
      if (mounted && current()) {
        setState(() {});
        if (message.isNotEmpty) {
          ScaffoldMessenger.of(
            context,
          ).showSnackBar(SnackBar(content: Text(message)));
        }
      }
    }
  }

  Future<void> _recoverGuestPurchases({bool refresh = false}) async {
    final user = FirebaseAuth.instance.currentUser;
    if (user == null ||
        user.isAnonymous ||
        _checkingBuyer == user.uid ||
        (!refresh && _checkedBuyer == user.uid)) {
      return;
    }
    bool current() =>
        mounted &&
        _checkingBuyer == user.uid &&
        FirebaseAuth.instance.currentUser?.uid == user.uid;
    setState(() {
      _checkingBuyer = user.uid;
      _purchaseNotice = null;
    });
    try {
      final recover = FirebaseFunctions.instance.httpsCallable(
        'campaignMediaCheckout',
      );
      String? after;
      var recovered = false;
      do {
        final result = await recover.call({
          'action': 'recoverGuests',
          'after': ?after,
        });
        if (!current()) return;
        if (result.data['verified'] != true) {
          _purchaseNotice = 'campaignShop.claimInstructions';
          return;
        }
        recovered = recovered || result.data['recovered'] == true;
        after = result.data['after'] as String?;
      } while (after != null);
      _checkedBuyer = user.uid;
      if (recovered || refresh) _reset(user.uid);
    } catch (_) {
      if (current()) _purchaseNotice = 'auth.errorNetworkFailed';
    } finally {
      if (current()) setState(() => _checkingBuyer = null);
    }
  }

  void _onMomentsChanged() {
    final archive = _archive;
    if (!MomentsService.purchaseAdded ||
        archive == null ||
        !_current(archive)) {
      _reset(FirebaseAuth.instance.currentUser?.uid);
      return;
    }
    unawaited(_refreshPurchases(archive));
  }

  Future<void> _refreshPurchases(MomentArchive archive) async {
    try {
      await archive.refreshPurchases(MomentsService.addedMoment);
      if (!_current(archive)) return;
      _items = [for (final row in archive.rows) Moment.fromMap(row)];
      await _showPage(_page);
    } catch (_) {
      if (_current(archive)) setState(() => _failed = true);
    }
  }

  void _reset(String? uid) {
    if (!mounted) return;
    ++_request;
    _enrichment.clear();
    _debounce?.cancel();
    _directorySubscription?.cancel();
    _directorySubscription = null;
    _archive = uid == null ? null : _svc.openArchive(uid);
    _resumePage = null;
    _page = 0;
    _items = [];
    _selectedAvatarId = null;
    _confirmedRemaining.clear();
    _recoveredUrls.clear();
    _avatarNames.clear();
    _avatarImageUrls.clear();
    setState(() {
      _loading = uid != null;
      _paging = false;
      _failed = false;
    });
    if (uid == null) return;
    _directorySubscription = FirebaseFirestore.instance
        .doc('publicAvatarDirectory/changes')
        .snapshots()
        .where((s) => !s.metadata.isFromCache)
        .skip(1)
        .listen((_) {
          if (!mounted ||
              _archive?.uid != uid ||
              FirebaseAuth.instance.currentUser?.uid != uid)
            return;
          _avatarNames.clear();
          _avatarImageUrls.clear();
          if (_paging) {
            setState(() {});
          } else {
            unawaited(_showPage(_page, readArchive: false));
          }
        }, onError: (Object _) {});
    unawaited(_showPage(0));
  }

  bool _current(MomentArchive archive) =>
      mounted &&
      identical(_archive, archive) &&
      FirebaseAuth.instance.currentUser?.uid == archive.uid;

  Future<void> _showPage(
    int target, {
    bool moreAvatars = false,
    bool readArchive = true,
  }) async {
    final archive = _archive;
    if (archive == null || !_current(archive)) return;
    final request = ++_request;
    bool current() => _current(archive) && _request == request;
    setState(() {
      _paging = true;
      _failed = false;
    });
    final known = _avatarNames.keys.toSet();
    try {
      bool needsMore() => moreAvatars
          ? !_items.any(
              (m) => m.avatarId.isNotEmpty && !known.contains(m.avatarId),
            )
          : _filteredItems.length < (target + 1) * _pageSize;
      if (readArchive) {
        await archive.scanPage(
          current: current,
          needsMore: needsMore,
          onBatch: () =>
              _items = [for (final row in archive.rows) Moment.fromMap(row)],
        );
      }
      if (!current()) return;
      if (readArchive && !moreAvatars) {
        _resumePage = archive.hasMore && needsMore() ? target : null;
      }
      final filtered = _filteredItems;
      _page = target.clamp(
        0,
        filtered.isEmpty ? 0 : (filtered.length - 1) ~/ _pageSize,
      );
      final visible = _visibleItems(filtered);
      final ids = visible
          .map((m) => m.avatarId)
          .where((id) => id.isNotEmpty && !_avatarNames.containsKey(id))
          .toSet();
      if (moreAvatars) {
        ids.addAll(
          _items
              .map((m) => m.avatarId)
              .where((id) => id.isNotEmpty && !known.contains(id)),
        );
      }
      final visibleKeys = {for (final m in visible) m.libraryKey};
      final needsRecovery = archive.rows.where((row) {
        final key = (
          archive.uid,
          row['_purchaseReceipt'] == true,
          row['id'] as String,
        );
        return visibleKeys.contains(key) &&
            !_recoveredUrls.containsKey(key) &&
            MomentsService.needsRecovery(row);
      }).toList();
      _enrichment.show(
        current: current,
        publish: () => setState(() {
          _loading = false;
          _paging = false;
        }),
        tasks: [
          if (ids.isNotEmpty) (valid) => _loadLabels(ids, valid),
          for (final row in needsRecovery)
            (valid) async {
              final result = await _svc.resolveMoment(archive.uid, row);
              if (valid() &&
                  result.storedUrl.isNotEmpty &&
                  result.storedUrl != row['storedUrl']) {
                setState(
                  () => _recoveredUrls[result.libraryKey] = result.storedUrl,
                );
              }
            },
        ],
      );
    } catch (_) {
      if (current()) {
        setState(() {
          _failed = true;
          _loading = false;
          _paging = false;
        });
      }
    }
  }

  Future<void> _loadLabels(Set<String> ids, bool Function() current) async {
    final list = ids.toList();
    for (var offset = 0; offset < list.length && current(); offset += 30) {
      final batch = list.skip(offset).take(30).toList();
      final response = await FirebaseFunctions.instance
          .httpsCallable('getMomentAvatarLabels')
          .call({'ids': batch});
      if (!current()) return;
      setState(() {
        for (final id in batch) {
          _avatarNames[id] = '';
          _avatarImageUrls[id] = null;
        }
        for (final label in response.data as List) {
          _avatarNames[label['id'] as String] = label['name'] as String;
          _avatarImageUrls[label['id'] as String] = label['image'] as String?;
        }
      });
    }
  }

  void _filterChanged({bool debounce = false}) {
    _debounce?.cancel();
    ++_request;
    setState(() {
      _page = 0;
      _resumePage = null;
      _paging = true;
    });
    if (debounce) {
      _debounce = Timer(const Duration(milliseconds: 250), () => _showPage(0));
    } else {
      unawaited(_showPage(0));
    }
  }

  List<Moment> get _filteredItems {
    final q = _searchCtrl.text.trim().toLowerCase();
    return _items.where((m) {
      if (_purchasesOnly &&
          m.paymentMethod != 'stripe' &&
          m.paymentMethod != 'credits' &&
          (m.price ?? 0) <= 0) {
        return false;
      }
      if (_selectedAvatarId != null && m.avatarId != _selectedAvatarId) {
        return false;
      }
      // Typ-Defensiv: akzeptiere Aliasse (pdf/doc/documents)
      final t = (m.type).toLowerCase();
      final norm = (t == 'documents' || t == 'pdf' || t == 'doc')
          ? 'document'
          : t;
      if (!_selectedTypes.contains(norm)) return false;
      if (q.isEmpty) return true;
      final inName = (m.originalFileName ?? '').toLowerCase().contains(q);
      final inTags = (m.tags ?? const []).any(
        (t) => t.toLowerCase().contains(q),
      );
      final inUrl = m.storedUrl.toLowerCase().contains(q);
      return inName || inTags || inUrl;
    }).toList();
  }

  Moment _withDelivery(Moment m) {
    final url = _recoveredUrls[m.libraryKey];
    return url == null
        ? m
        : Moment.fromMap({
            ...m.toMap(),
            'storedUrl': url,
            '_purchaseReceipt': m.fromPurchaseReceipt,
          });
  }

  List<Moment> _visibleItems(List<Moment> list) {
    final start = (_page * _pageSize).clamp(0, list.length);
    final end = (start + _pageSize).clamp(0, list.length);
    return list.sublist(start, end).map(_withDelivery).toList();
  }

  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();
    String avatarLabel(String? name) =>
        name == null || name.isEmpty ? loc.t('moments.avatar') : name;
    final filtered = _filteredItems;
    final visible = _visibleItems(filtered);
    return Scaffold(
      backgroundColor: Colors.black,
      drawer: const AppDrawer(),
      appBar: AppBar(
        backgroundColor: Colors.black,
        elevation: 0,
        leading: Builder(
          builder: (context) {
            final openMenu = Scaffold.of(context).openDrawer;
            widget.onHeaderReady?.call(openMenu);
            return IconButton(
              icon: const Icon(Icons.menu, color: Colors.white),
              onPressed: openMenu,
            );
          },
        ),
        title: Text(
          context.watch<LocalizationService>().t('navigation.moments'),
        ),
        actions: [
          if (FirebaseAuth.instance.currentUser != null)
            IconButton(
              icon: const Icon(Icons.notifications_outlined),
              tooltip: loc.t('ghost.reveal'),
              onPressed: () => openGhostInbox(context),
            ),
          FilterChip(
            label: Text(
              context.watch<LocalizationService>().t('moments.myPurchases'),
            ),
            selected: _purchasesOnly,
            onSelected: (selected) {
              setState(() => _purchasesOnly = selected);
              _filterChanged();
              if (selected) unawaited(_recoverGuestPurchases());
            },
          ),
          if (_purchasesOnly &&
              _checkingBuyer == null &&
              _purchaseNotice == null)
            IconButton(
              tooltip: context.watch<LocalizationService>().t(
                'campaignShop.retryClaim',
              ),
              onPressed: () => _recoverGuestPurchases(refresh: true),
              icon: const Icon(Icons.refresh),
            ),
          const SizedBox(width: 8),
        ],
        bottom: _purchasesOnly && _checkingBuyer != null
            ? const PreferredSize(
                preferredSize: Size.fromHeight(3),
                child: LinearProgressIndicator(),
              )
            : null,
      ),
      persistentFooterButtons: _purchasesOnly && _purchaseNotice != null
          ? [
              Text(context.watch<LocalizationService>().t(_purchaseNotice!)),
              TextButton(
                onPressed: () => _recoverGuestPurchases(refresh: true),
                child: Text(
                  context.watch<LocalizationService>().t(
                    'campaignShop.retryClaim',
                  ),
                ),
              ),
            ]
          : null,
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _failed
          ? Center(
              child: TextButton(
                onPressed: () => _showPage(_page),
                child: Text(loc.t('campaignAdmin.files.retry')),
              ),
            )
          : _items.isEmpty && _archive?.hasMore != true
          ? Center(
              child: Text(
                _purchasesOnly
                    ? context.watch<LocalizationService>().t(
                        'campaignShop.noPurchases',
                      )
                    : loc.t('moments.empty'),
                style: const TextStyle(color: Colors.white70),
              ),
            )
          : Column(
              children: [
                // Filterleiste
                Padding(
                  padding: const EdgeInsets.fromLTRB(12, 8, 12, 4),
                  child: Row(
                    children: [
                      // Avatar Dropdown (fixe Breite, um Overflow zu vermeiden)
                      SizedBox(
                        width: 140,
                        child: PopupMenuButton<String>(
                          tooltip: loc.t('moments.filterAvatar'),
                          onSelected: (id) {
                            if (id == '/') {
                              unawaited(_showPage(_page, moreAvatars: true));
                              return;
                            }
                            _selectedAvatarId = id.isEmpty ? null : id;
                            _filterChanged();
                          },
                          itemBuilder: (_) => [
                            PopupMenuItem(
                              value: '',
                              child: Text(loc.t('access.all')),
                            ),
                            for (final entry in _avatarNames.entries)
                              PopupMenuItem(
                                value: entry.key,
                                child: Text(avatarLabel(entry.value)),
                              ),
                            if (_archive?.hasMore == true ||
                                _items.any(
                                  (m) =>
                                      m.avatarId.isNotEmpty &&
                                      !_avatarNames.containsKey(m.avatarId),
                                ))
                              PopupMenuItem(
                                value: '/',
                                child: Text(loc.t('moments.moreAvatars')),
                              ),
                          ],
                          child: ListTile(
                            dense: true,
                            contentPadding: EdgeInsets.zero,
                            title: Text(
                              _selectedAvatarId == null
                                  ? loc.t('moments.allAvatars')
                                  : avatarLabel(
                                      _avatarNames[_selectedAvatarId],
                                    ),
                              overflow: TextOverflow.ellipsis,
                            ),
                            trailing: const Icon(Icons.arrow_drop_down),
                          ),
                        ),
                      ),
                      const SizedBox(width: 4),
                      // Suche
                      Expanded(
                        flex: 2,
                        child: TextField(
                          controller: _searchCtrl,
                          onChanged: (_) => _filterChanged(debounce: true),
                          style: const TextStyle(color: Colors.white),
                          decoration: InputDecoration(
                            hintText: loc.t('moments.search'),
                            hintStyle: TextStyle(color: Colors.white38),
                            prefixIcon: Icon(
                              Icons.search,
                              color: Colors.white54,
                            ),
                            isDense: true,
                            contentPadding: EdgeInsets.symmetric(
                              horizontal: 12,
                              vertical: 10,
                            ),
                            enabledBorder: OutlineInputBorder(
                              borderSide: BorderSide(color: Colors.white24),
                            ),
                            focusedBorder: OutlineInputBorder(
                              borderSide: BorderSide(color: Colors.white54),
                            ),
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
                // Typenfilter (nur Icons) – mobil horizontal scrollbar, mehr Abstand
                Padding(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 12,
                    vertical: 6,
                  ),
                  child: SingleChildScrollView(
                    scrollDirection: Axis.horizontal,
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        _typeIcon(
                          'image',
                          Icons.image,
                          loc.t('campaignShop.photos'),
                        ),
                        const SizedBox(width: 16),
                        _typeIcon(
                          'video',
                          Icons.videocam,
                          loc.t('campaignShop.video'),
                        ),
                        const SizedBox(width: 16),
                        _typeIcon(
                          'document',
                          Icons.description,
                          loc.t('campaignShop.document'),
                        ),
                        const SizedBox(width: 16),
                        _typeIcon(
                          'audio',
                          Icons.audiotrack,
                          loc.t('campaignShop.audio'),
                        ),
                        const SizedBox(width: 8),
                      ],
                    ),
                  ),
                ),
                const Divider(height: 1, color: Colors.white12),
                if (visible.isNotEmpty && _paging)
                  LinearProgressIndicator(
                    semanticsLabel: context.watch<LocalizationService>().t(
                      'moments.searching',
                    ),
                  ),
                // Liste
                Expanded(
                  child: visible.isEmpty
                      ? MomentFilterStatus(
                          searching: _paging,
                          onContinue: _archive?.hasMore == true
                              ? () => _showPage(_resumePage ?? _page)
                              : null,
                        )
                      : ListView.separated(
                          itemCount: visible.length,
                          separatorBuilder: (_, _) =>
                              const Divider(height: 1, color: Colors.white12),
                          itemBuilder: (context, i) {
                            final m = visible[i];
                            final avatarName = avatarLabel(
                              _avatarNames[m.avatarId],
                            );
                            final dt = DateTime.fromMillisecondsSinceEpoch(
                              m.acquiredAt,
                            ).toLocal();
                            final subtitle = DateFormat(
                              'yyyy-MM-dd HH:mm',
                            ).format(dt);

                            return Builder(
                              builder: (context) {
                                final avatarImg = _avatarImageUrls[m.avatarId];
                                final saved =
                                    (m.maxDownloads ?? 5) -
                                    (m.downloadCount ?? 0);
                                final remaining = math.min(
                                  saved,
                                  _confirmedRemaining[m.libraryKey] ?? saved,
                                );
                                final available =
                                    m.storedUrl.isNotEmpty ||
                                    m.originalUrl.isNotEmpty;
                                final gateway = mediaOrderDownloadPage(
                                  m.storedUrl.isEmpty
                                      ? m.originalUrl
                                      : m.storedUrl,
                                );
                                final resumeOnly = remaining <= 0;
                                final canDownload =
                                    available &&
                                    (!resumeOnly ||
                                        gateway != null ||
                                        m.fromPurchaseReceipt);
                                return ListTile(
                                  leading: CircleAvatar(
                                    radius: 18,
                                    backgroundColor: Colors.white12,
                                    backgroundImage:
                                        (avatarImg != null &&
                                            avatarImg.isNotEmpty)
                                        ? NetworkImage(avatarImg)
                                        : null,
                                    child:
                                        (avatarImg == null || avatarImg.isEmpty)
                                        ? const Icon(
                                            Icons.person,
                                            color: Colors.white54,
                                          )
                                        : null,
                                  ),
                                  title: Text(
                                    m.originalFileName ??
                                        m.storedUrl.split('/').last,
                                    style: const TextStyle(color: Colors.white),
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                  ),
                                  subtitle: Text(
                                    [
                                      if (m.explicitContent)
                                        context.watch<LocalizationService>().t(
                                          'release.advisory',
                                        ),
                                      '$avatarName  •  $subtitle',
                                    ].join(' · '),
                                    style: const TextStyle(
                                      color: Colors.white38,
                                      fontSize: 12,
                                    ),
                                  ),
                                  trailing: Row(
                                    mainAxisSize: MainAxisSize.min,
                                    children: [
                                      // Payment Badge
                                      if (m.price != null &&
                                          m.price! > 0.0 &&
                                          m.paymentMethod != null)
                                        _buildPaymentBadge(m.paymentMethod!),
                                      const SizedBox(width: 8),
                                      // Downloads verbleibend
                                      Container(
                                        padding: const EdgeInsets.symmetric(
                                          horizontal: 8,
                                          vertical: 4,
                                        ),
                                        decoration: BoxDecoration(
                                          color: Colors.white12,
                                          borderRadius: BorderRadius.circular(
                                            10,
                                          ),
                                        ),
                                        child: Text(
                                          '${remaining.clamp(0, m.maxDownloads ?? 5)} / ${m.maxDownloads ?? 5}',
                                          style: const TextStyle(
                                            color: Colors.white70,
                                            fontSize: 12,
                                          ),
                                        ),
                                      ),
                                      const SizedBox(width: 8),
                                      // Download Icon
                                      IconButton(
                                        tooltip: loc.t(
                                          !available
                                              ? 'gallery.bundle.unavailable'
                                              : !canDownload
                                              ? 'moments.downloadLimitReached'
                                              : resumeOnly
                                              ? 'campaignShop.retryClaim'
                                              : 'campaignShop.downloadFile',
                                        ),
                                        onPressed:
                                            canDownload &&
                                                !_downloading.contains(
                                                  m.libraryKey,
                                                )
                                            ? () => _download(
                                                m,
                                                resumeOnly: resumeOnly,
                                              )
                                            : null,
                                        icon: Icon(
                                          resumeOnly && canDownload
                                              ? Icons.refresh
                                              : Icons.download,
                                          color: canDownload
                                              ? Colors.lightBlueAccent
                                              : Colors.white24,
                                        ),
                                      ),
                                      const SizedBox(width: 8),
                                      const Icon(
                                        Icons.chevron_right,
                                        color: Colors.white54,
                                      ),
                                    ],
                                  ),
                                  onTap: () {
                                    if (gateway != null) {
                                      unawaited(
                                        _download(m, resumeOnly: resumeOnly),
                                      );
                                      return;
                                    }
                                    // Fullscreen Viewer über aktuell gefilterte Liste
                                    final all = filtered
                                        .map(_withDelivery)
                                        .where(
                                          (item) =>
                                              mediaOrderDownloadPage(
                                                item.storedUrl.isEmpty
                                                    ? item.originalUrl
                                                    : item.storedUrl,
                                              ) ==
                                              null,
                                        )
                                        .toList();
                                    final idx = all.indexWhere(
                                      (e) => e.libraryKey == m.libraryKey,
                                    );
                                    if (idx >= 0 &&
                                        _viewer == null &&
                                        FirebaseAuth
                                                .instance
                                                .currentUser
                                                ?.uid ==
                                            m.userId) {
                                      final route = _viewer =
                                          MaterialPageRoute<void>(
                                            builder: (_) => MomentViewer(
                                              moments: all,
                                              initialIndex: idx,
                                            ),
                                            fullscreenDialog: true,
                                          );
                                      Navigator.of(
                                        context,
                                      ).push(route).whenComplete(() {
                                        if (identical(_viewer, route)) {
                                          _viewer = null;
                                        }
                                      });
                                    }
                                  },
                                );
                              },
                            );
                          },
                        ),
                ),
                // Pagination-Leiste
                if (visible.isNotEmpty)
                  Padding(
                    padding: const EdgeInsets.fromLTRB(12, 6, 12, 12),
                    child: Wrap(
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: [
                        TextButton(
                          onPressed: _page > 0
                              ? () => _showPage(_page - 1)
                              : null,
                          child: Text(
                            context.watch<LocalizationService>().t(
                              'avatars.setup.back',
                            ),
                          ),
                        ),
                        const SizedBox(width: 8),
                        Builder(
                          builder: (_) {
                            final total = filtered.length;
                            if (total == 0) return const SizedBox();
                            final start = (_page * _pageSize) + 1;
                            final end = ((_page * _pageSize) + _pageSize).clamp(
                              1,
                              total,
                            );
                            return Text(
                              _archive?.hasMore == true
                                  ? '$start–$end'
                                  : '$start–$end/$total',
                              style: const TextStyle(color: Colors.white70),
                            );
                          },
                        ),
                        const SizedBox(width: 8),
                        TextButton(
                          onPressed:
                              !_paging &&
                                  (((_page + 1) * _pageSize) <
                                          filtered.length ||
                                      _archive?.hasMore == true)
                              ? () => _showPage(_resumePage ?? (_page + 1))
                              : null,
                          child: Text(
                            context.watch<LocalizationService>().t(
                              _resumePage != null
                                  ? 'moments.continueSearch'
                                  : 'avatars.setup.next',
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
              ],
            ),
    );
  }

  Widget _typeIcon(String key, IconData icon, String tooltip) {
    final selected = _selectedTypes.contains(key);
    return Tooltip(
      message: tooltip,
      child: GestureDetector(
        onTap: () {
          if (selected) {
            _selectedTypes.remove(key);
            if (_selectedTypes.isEmpty) {
              _selectedTypes.add(key); // mindestens ein Typ aktiv
            }
          } else {
            _selectedTypes.add(key);
          }
          _filterChanged();
        },
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
          decoration: BoxDecoration(
            gradient: selected
                ? const LinearGradient(
                    colors: [
                      Color(0xFFE91E63),
                      AppColors.lightBlue,
                      Color(0xFF00E5FF),
                    ],
                  )
                : null,
            color: selected ? null : Colors.transparent,
            border: Border.all(
              color: selected ? Colors.white70 : Colors.white38,
              width: 1,
            ),
            borderRadius: BorderRadius.circular(22),
          ),
          child: Icon(
            icon,
            color: selected ? Colors.white : Colors.white60,
            size: 20,
          ),
        ),
      ),
    );
  }

  /// Badge für Zahlungsmethode
  Widget _buildPaymentBadge(String paymentMethod) {
    if (paymentMethod == 'credits') {
      return ShaderMask(
        shaderCallback: (bounds) => const LinearGradient(
          colors: [Color(0xFFE91E63), AppColors.lightBlue, Color(0xFF00E5FF)],
        ).createShader(bounds),
        child: const Icon(Icons.diamond, color: Colors.white, size: 20),
      );
    } else if (paymentMethod == 'stripe') {
      return const Icon(Icons.attach_money, color: Colors.green, size: 20);
    }
    return const SizedBox.shrink();
  }
}
