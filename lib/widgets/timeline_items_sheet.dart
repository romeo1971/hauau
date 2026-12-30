import 'dart:async';
import 'dart:convert';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../models/media_models.dart';
import '../services/localization_service.dart';
import '../services/embed_session.dart';
import '../services/media_purchase_service.dart';
import '../services/moments_service.dart';
import '../services/owner_start_session.dart';
import '../services/timeline_cart.dart';
import '../theme/app_theme.dart';
import '../web/web_helpers.dart' as web;
import 'timeline_product_row.dart';
import 'timeline_ad_slot.dart';
import 'timeline_cart_sheet.dart';

/// Kept by the avatar view, so closing the sheet does not discard its result.
class AvatarTimelineView {
  AvatarTimelineView(
    this.avatarId, {
    this.version = '',
    DateTime Function() now = DateTime.now,
  }) : _now = now;
  final DateTime Function() _now;
  final String avatarId;
  final String version;
  static const _browserKey = 'hauau.timeline.first.v3';
  final _service = MediaPurchaseService();
  (OwnerLogin?, int, int)? _scope;
  Future<TimelineOfferPage>? _request;
  TimelineOfferPage? _firstPage;
  final _pages = <String, Future<TimelineOfferPage>>{};
  DateTime? _expires;
  bool paid = false;
  bool listMode = false;
  AvatarMediaType? type;

  Future<TimelineOfferPage> more(Map<String, dynamic> after) {
    final key = jsonEncode(after);
    final cached = _pages[key];
    if (cached != null) return cached;
    final request = _pages[key] = _service.timelinePage(avatarId, after: after);
    request.then<void>(
      (_) {},
      onError: (Object _, StackTrace _) {
        if (identical(_pages[key], request)) _pages.remove(key);
      },
    );
    return request;
  }

  Future<TimelineOfferPage> load() {
    final now = _now();
    final scope = (
      currentOwnerLogin(),
      now.timeZoneOffset.inMinutes,
      MomentsService.timelineRevision(avatarId),
    );
    if (scope != _scope) {
      if (_scope?.$1 != scope.$1 || _scope?.$2 != scope.$2) {
        if (_scope != null && kIsWeb) web.removeSessionStorage(_browserKey);
        listMode = false;
        paid = false;
        type = null;
      }
      _scope = scope;
      _request = null;
      _firstPage = null;
      _pages.clear();
      _expires = null;
    }
    final request = _request;
    if (request != null && (_expires == null || now.isBefore(_expires!))) {
      return request;
    }
    final login = scope.$1;
    final key = !kIsWeb || login?.login == null
        ? null
        : jsonEncode([
            login!.project,
            login.uid,
            login.login,
            avatarId,
            version,
            scope.$2,
            scope.$3,
          ]);
    final raw = key == null ? null : web.getSessionStorage(_browserKey);
    if (raw != null) {
      try {
        final saved = jsonDecode(raw);
        final expiry = DateTime.fromMillisecondsSinceEpoch(saved['expires']);
        if (saved['key'] == key &&
            expiry.isAfter(now) &&
            expiry.difference(now) <= MomentsService.timelineLifetime) {
          final page = TimelineOfferPage.decode(saved['page']);
          if (page.items.every((offer) => offer.avatarId == avatarId)) {
            _expires = expiry;
            _firstPage = page;
            return _request = Future.value(page);
          }
        }
      } catch (_) {
        // A missing or incomplete tab entry falls through to the callable.
      }
    }
    _pages.clear();
    _expires = null;
    _firstPage = null;
    final next = _request = _service.timelinePage(avatarId);
    next.then<void>(
      (page) {
        if (identical(next, _request) &&
            currentOwnerLogin() == login &&
            MomentsService.timelineRevision(avatarId) == scope.$3) {
          _firstPage = page;
          final nextMinute = now
              .copyWith(second: 0, millisecond: 0, microsecond: 0)
              .add(const Duration(minutes: 1));
          final limit = now.add(MomentsService.timelineLifetime);
          _expires = limit.isBefore(nextMinute) ? limit : nextMinute;
          if (key != null &&
              page.items.length <= 8 &&
              _expires!.isAfter(_now())) {
            final entry = jsonEncode({
              'key': key,
              'expires': _expires!.millisecondsSinceEpoch,
              'page': {
                'items': [for (final offer in page.items) offer.occurrence],
                'next': page.next,
              },
            });
            if (entry.length <= 128 * 1024) {
              web.setSessionStorage(_browserKey, entry);
            }
          }
        }
      },
      onError: (Object _, StackTrace _) {
        if (identical(next, _request)) invalidate();
      },
    );
    return next;
  }

  void invalidate() {
    _request = null;
    _firstPage = null;
    _pages.clear();
    _expires = null;
    if (kIsWeb) web.removeSessionStorage(_browserKey);
  }
}

class TimelineItemsSheet extends StatefulWidget {
  final String avatarId;
  final String avatarName;
  final String? avatarPhoto;
  final AvatarTimelineView? view;
  final VoidCallback? onClose;
  const TimelineItemsSheet({
    super.key,
    required this.avatarId,
    required this.avatarName,
    this.view,
    this.avatarPhoto,
    this.onClose,
  });

  @override
  State<TimelineItemsSheet> createState() => _TimelineItemsSheetState();
}

class _TimelineItemsSheetState extends State<TimelineItemsSheet> {
  late final _cart = TimelineCart.forAuth(EmbedSession.auth);
  late final StreamSubscription<User?> _authChanges;
  List<TimelineCartItem> _items = [];
  bool _loading = true, _error = false;
  late AvatarTimelineView _view;
  bool get _paid => _view.paid;
  set _paid(bool value) => _view.paid = value;
  AvatarMediaType? get _type => _view.type;
  set _type(AvatarMediaType? value) => _view.type = value;
  int _loadVersion = 0;
  Map<String, dynamic>? _next;
  Future<void>? _pendingPage;
  final _expandedBundles = <String>{};
  bool _pageError = false;
  OwnerLogin? _offersUser;

  @override
  void initState() {
    super.initState();
    _view = widget.view ?? AvatarTimelineView(widget.avatarId);
    _offersUser = currentOwnerLogin();
    _cart.addListener(_basketChanged);
    _authChanges = EmbedSession.auth.authStateChanges().listen((_) {
      final session = currentOwnerLogin();
      if (_offersUser == session) return;
      _offersUser = session;
      _load();
    });
    _load();
  }

  @override
  void didUpdateWidget(covariant TimelineItemsSheet oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.avatarId != oldWidget.avatarId ||
        widget.view != oldWidget.view) {
      _view = widget.view ?? AvatarTimelineView(widget.avatarId);
      _load();
    }
  }

  @override
  void dispose() {
    _authChanges.cancel();
    _cart.removeListener(_basketChanged);
    super.dispose();
  }

  void _basketChanged() {
    if (mounted) setState(() {});
  }

  Future<void> _load() async {
    final version = ++_loadVersion, session = currentOwnerLogin();
    setState(() {
      _pendingPage = null;
      _next = null;
      _pageError = false;
      _loading = true;
      _error = false;
      _items = [];
    });
    try {
      final request = _view.load();
      final ready = _view._firstPage;
      // Fill the sheet during its first build when the authorized page is ready.
      // Notify the shared cart after the build, just like a network response.
      if (ready != null) _append(ready);
      final page = await request;
      if (!mounted ||
          version != _loadVersion ||
          session != currentOwnerLogin()) {
        return;
      }
      if (ready == null) _append(page);
      _cart.reconcile(widget.avatarId, _items, complete: _next == null);
    } catch (_) {
      if (mounted &&
          version == _loadVersion &&
          session == currentOwnerLogin()) {
        setState(() {
          _loading = false;
          _error = true;
        });
      }
    }
  }

  void _append(TimelineOfferPage page) {
    final firstItems = _items.isEmpty;
    final rows = {for (final item in _items) item.key: item};
    for (final offer in page.items) {
      rows.putIfAbsent(
        offer.key,
        () => TimelineCartItem(
          offer,
          avatarName: widget.avatarName,
          avatarPhoto: widget.avatarPhoto,
        ),
      );
    }
    setState(() {
      _items = rows.values.toList();
      _next = page.next;
      _loading = false;
      if (firstItems) _chooseAvailableTab();
    });
  }

  Future<void> _loadMore() {
    final next = _next;
    if (next == null) return Future.value();
    return _pendingPage ??= _readMore(next, _loadVersion, currentOwnerLogin());
  }

  Future<void> _readMore(
    Map<String, dynamic> next,
    int version,
    OwnerLogin? session,
  ) async {
    try {
      final page = await _view.more(next);
      if (mounted &&
          version == _loadVersion &&
          session == currentOwnerLogin()) {
        _pageError = false;
        _append(page);
        _cart.reconcile(widget.avatarId, _items, complete: _next == null);
      }
    } catch (_) {
      if (mounted &&
          version == _loadVersion &&
          session == currentOwnerLogin()) {
        setState(() => _pageError = true);
      }
    } finally {
      if (version == _loadVersion) _pendingPage = null;
    }
  }

  Future<void> _selectAll(bool selected) async {
    final version = _loadVersion, type = _type, paid = _paid;
    final session = currentOwnerLogin();
    while (_next != null) {
      await _loadMore();
      if (!mounted ||
          version != _loadVersion ||
          _pageError ||
          session != currentOwnerLogin() ||
          paid != _paid ||
          type != _type) {
        return;
      }
    }
    _cart.select(_visibleRows, selected);
  }

  Future<void> _bundleExpanded(
    TimelineBundleOffer bundle,
    bool expanded,
  ) async {
    if (!expanded) {
      _expandedBundles.remove(bundle.key);
      return;
    }
    _expandedBundles.add(bundle.key);
    final version = _loadVersion, session = currentOwnerLogin();
    final members = {
      for (final m in bundle.members.where((m) => m['bundleOnly'] != true))
        (m['mediaType'], m['documentId']),
    };
    while (_next?['files'] != null &&
        !_pageError &&
        _expandedBundles.contains(bundle.key)) {
      final known = {
        for (final item in _items)
          if (item.offer case TimelineMediaOffer(:final media))
            (media.type.name, media.documentId),
      };
      if (known.containsAll(members)) return;
      await _loadMore();
      if (!mounted ||
          version != _loadVersion ||
          currentOwnerLogin() != session) {
        return;
      }
    }
  }

  List<TimelineCartItem> get _visibleRows => _items
      .where(
        (e) =>
            e.free != _paid && (_type == null || e.offer.includesType(_type!)),
      )
      .toList();

  void _chooseAvailableTab() {
    if (_items.isNotEmpty && !_items.any((item) => item.free != _paid)) {
      _paid = !_paid;
    }
  }

  Future<void> _openCart() async {
    final cancel = await showTimelineCart(
      context,
      cart: _cart,
      onRefreshed: (avatarId, items) {
        if (mounted && widget.avatarId == avatarId) {
          _view.invalidate();
          ++_loadVersion;
          setState(() {
            _next = null;
            _pendingPage = null;
            _loading = false;
            _error = false;
            _items = items;
            _chooseAvailableTab();
          });
        }
      },
      onReceived: (item) {
        if (mounted) {
          _view.invalidate();
          setState(() {
            final received = item.files.toSet();
            _items.removeWhere(
              (e) =>
                  e.key == item.key ||
                  e.offer is TimelineMediaOffer &&
                      e.files.any(received.contains),
            );
            _chooseAvailableTab();
          });
        }
      },
    );
    if (cancel && mounted && ModalRoute.isCurrentOf(context) == true) {
      Navigator.pop(context);
    }
  }

  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();
    final rows = _visibleRows;
    final singles = {
      for (final row in _items)
        if (row.offer case TimelineMediaOffer(:final media))
          (media.type.name, media.documentId): row,
    };
    final count = '${loc.t('campaignShop.cart')} (${_cart.count})';
    final selectableRows = rows.where(
      (item) => item.selectable && !_cart.coveredByBundle(item),
    );
    final selectedCount = selectableRows
        .where((item) => _cart.contains(item.key))
        .length;
    return SafeArea(
      child: SizedBox(
        height: MediaQuery.sizeOf(context).height * .7,
        child: Column(
          children: [
            const SizedBox(height: 8),
            Container(
              width: 36,
              height: 4,
              decoration: BoxDecoration(
                color: Colors.white24,
                borderRadius: BorderRadius.circular(2),
              ),
            ),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 12),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      loc.t('timeline.current'),
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.titleMedium,
                    ),
                  ),
                  IconButton(
                    tooltip: loc.t(
                      _view.listMode ? 'release.detail' : 'release.list',
                    ),
                    isSelected: _view.listMode,
                    icon: const Icon(Icons.format_list_numbered),
                    selectedIcon: const Icon(Icons.view_agenda_outlined),
                    onPressed: () =>
                        setState(() => _view.listMode = !_view.listMode),
                  ),
                  if (_offersUser != null &&
                      EmbedSession.auth.currentUser?.isAnonymous == false)
                    IconButton(
                      icon: const Icon(Icons.tune),
                      tooltip: loc.t('timelineAd.personalize'),
                      onPressed: () async {
                        final login = _offersUser!;
                        await showTimelineAdPreference(context, login);
                      },
                    ),
                  if (EmbedSession.auth.currentUser?.isAnonymous != false)
                    IconButton(
                      icon: const Icon(Icons.tune),
                      tooltip: loc.t('campaignShop.privacy'),
                      onPressed: () => showGuestMeasurement(context),
                    ),
                  Expanded(
                    flex: 2,
                    child: LayoutBuilder(
                      builder: (context, constraints) {
                        final compact = constraints.maxWidth < 144;
                        return Align(
                          alignment: AlignmentDirectional.centerStart,
                          child: Tooltip(
                            message: count,
                            child: TextButton.icon(
                              icon: const Icon(Icons.shopping_cart_outlined),
                              label: Text(
                                compact ? '(${_cart.count})' : count,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                              ),
                              onPressed: _openCart,
                            ),
                          ),
                        );
                      },
                    ),
                  ),
                  CloseButton(color: Colors.white, onPressed: widget.onClose),
                ],
              ),
            ),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 12),
              child: Row(
                children: [
                  Expanded(
                    child: SingleChildScrollView(
                      scrollDirection: Axis.horizontal,
                      child: Row(
                        children: [
                          for (final paid in [false, true])
                            Padding(
                              padding: const EdgeInsetsDirectional.only(end: 6),
                              child: ChoiceChip(
                                showCheckmark:
                                    MediaQuery.sizeOf(context).width > 360,
                                visualDensity: VisualDensity.compact,
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 2,
                                ),
                                labelPadding: const EdgeInsets.symmetric(
                                  horizontal: 6,
                                ),
                                label: Text(
                                  loc.t(
                                    paid
                                        ? 'gallery.price.paid'
                                        : 'gallery.price.free',
                                  ),
                                ),
                                selected: _paid == paid,
                                onSelected: (_) => setState(() => _paid = paid),
                              ),
                            ),
                        ],
                      ),
                    ),
                  ),
                  TimelineSelectAll(
                    count:
                        selectableRows.length +
                        (_next != null && rows.isNotEmpty ? 1 : 0),
                    checked: selectedCount,
                    onChanged: _selectAll,
                  ),
                ],
              ),
            ),
            Row(
              children: [
                for (final type in [
                  null,
                  AvatarMediaType.image,
                  AvatarMediaType.video,
                  AvatarMediaType.document,
                  AvatarMediaType.audio,
                ])
                  Expanded(
                    child: IconButton(
                      tooltip: loc.t(
                        type == null
                            ? 'campaignAdmin.files.allTypes'
                            : 'campaignShop.${type.name}',
                      ),
                      isSelected: _type == type,
                      color: _type == type
                          ? AppColors.lightBlue
                          : Colors.white70,
                      icon: Icon(mediaTypeIcon(type)),
                      onPressed: () => setState(() => _type = type),
                    ),
                  ),
              ],
            ),
            Expanded(
              child: _loading
                  ? const Center(child: CircularProgressIndicator())
                  : _error
                  ? Center(
                      child: TextButton.icon(
                        icon: const Icon(Icons.refresh),
                        label: Text(loc.t('campaignShop.retryTranslation')),
                        onPressed: _load,
                      ),
                    )
                  : rows.isEmpty && _next == null
                  ? Center(child: Text(loc.t('sharedMoments.empty')))
                  : ListView.separated(
                      key: PageStorageKey((widget.avatarId, _paid, _type)),
                      cacheExtent: 0,
                      itemCount: rows.length + (_next == null ? 0 : 1),
                      separatorBuilder: (_, _) =>
                          const Divider(height: 1, color: Colors.white12),
                      itemBuilder: (_, index) {
                        if (index == rows.length) {
                          if (_pageError) {
                            return Center(
                              child: IconButton(
                                tooltip: loc.t('campaignShop.retryTranslation'),
                                icon: const Icon(Icons.refresh),
                                onPressed: _loadMore,
                              ),
                            );
                          }
                          final cursor = _next;
                          WidgetsBinding.instance.addPostFrameCallback((_) {
                            if (mounted && _next == cursor && !_pageError) {
                              _loadMore();
                            }
                          });
                          return const Center(
                            child: CircularProgressIndicator(),
                          );
                        }
                        final item = rows[index];
                        final selected = _cart.contains(item.key);
                        return Padding(
                          padding: const EdgeInsets.symmetric(horizontal: 14),
                          child: TimelineProductRow(
                            item: item,
                            onBundleExpanded: item.offer is TimelineBundleOffer
                                ? (open) => _bundleExpanded(
                                    item.offer as TimelineBundleOffer,
                                    open,
                                  )
                                : null,
                            buildMemberOffer: (member, position) {
                              final single =
                                  singles[(
                                    member['mediaType'],
                                    member['documentId'],
                                  )];
                              if (single == null) return null;
                              return TimelineProductRow(
                                item: single,
                                listPosition: position,
                                cash: _cart.cash,
                                showBothPrices: true,
                                selected: _cart.contains(single.key),
                                onSelect:
                                    !single.selectable ||
                                        _cart.coveredByBundle(single)
                                    ? null
                                    : (value) => _cart.select([single], value),
                              );
                            },
                            listPosition: _view.listMode ? index + 1 : null,
                            cash: _cart.cash,
                            showBothPrices: true,
                            selected: selected,
                            onSelect:
                                !item.selectable || _cart.coveredByBundle(item)
                                ? null
                                : (value) => _cart.select([item], value),
                            onRemove: !selected
                                ? null
                                : () async {
                                    final scope = _cart.scope;
                                    if (await confirmTimelineRemoval(
                                          context,
                                          item,
                                        ) &&
                                        mounted &&
                                        _cart.scope == scope) {
                                      _cart.select([item], false);
                                    }
                                  },
                          ),
                        );
                      },
                    ),
            ),
          ],
        ),
      ),
    );
  }
}
