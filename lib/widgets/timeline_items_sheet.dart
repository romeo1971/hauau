import 'dart:async';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../models/media_models.dart';
import '../services/localization_service.dart';
import '../services/media_purchase_service.dart';
import '../services/timeline_cart.dart';
import '../theme/app_theme.dart';
import 'timeline_product_row.dart';
import 'timeline_cart_sheet.dart';

class TimelineItemsSheet extends StatefulWidget {
  final String avatarId;
  final String avatarName;
  final String? avatarPhoto;
  const TimelineItemsSheet({
    super.key,
    required this.avatarId,
    required this.avatarName,
    this.avatarPhoto,
  });

  @override
  State<TimelineItemsSheet> createState() => _TimelineItemsSheetState();
}

class _TimelineItemsSheetState extends State<TimelineItemsSheet> {
  final _purchases = MediaPurchaseService();
  late final _cart = TimelineCart.forAuth(FirebaseAuth.instance);
  late final StreamSubscription<User?> _authChanges;
  List<TimelineCartItem> _items = [];
  bool _loading = true, _error = false, _paid = false;
  AvatarMediaType? _type;
  int _loadVersion = 0;
  String? _offersUser;
  String? get _uid {
    final user = FirebaseAuth.instance.currentUser;
    return user == null || user.isAnonymous ? null : user.uid;
  }

  @override
  void initState() {
    super.initState();
    _offersUser = _uid;
    _cart.addListener(_basketChanged);
    _authChanges = FirebaseAuth.instance.authStateChanges().listen((_) {
      if (_offersUser == _uid) return;
      _offersUser = _uid;
      _load();
    });
    _load();
  }

  @override
  void didUpdateWidget(covariant TimelineItemsSheet oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.avatarId != oldWidget.avatarId) {
      _type = null;
      _paid = false;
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
    final version = ++_loadVersion, uid = _uid;
    setState(() {
      _loading = true;
      _error = false;
      _items = [];
    });
    try {
      final offers = await _purchases.timeline(widget.avatarId);
      if (!mounted || version != _loadVersion || uid != _uid) return;
      final rows = <String, TimelineCartItem>{};
      for (final offer in offers) {
        rows.putIfAbsent(
          offer.key,
          () => TimelineCartItem(
            offer,
            avatarName: widget.avatarName,
            avatarPhoto: widget.avatarPhoto,
          ),
        );
      }
      _cart.reconcile(widget.avatarId, rows.values);
      setState(() {
        _items = rows.values.toList();
        _chooseAvailableTab();
        _loading = false;
      });
    } catch (_) {
      if (mounted && version == _loadVersion && uid == _uid) {
        setState(() {
          _loading = false;
          _error = true;
        });
      }
    }
  }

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
          setState(() {
            _items = items;
            _chooseAvailableTab();
          });
        }
      },
      onReceived: (item) {
        if (mounted) {
          setState(() {
            _items.removeWhere((e) => e.key == item.key);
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
    final rows = _items
        .where(
          (e) => e.free != _paid && (_type == null || e.media.type == _type),
        )
        .toList();
    final count = '${loc.t('campaignShop.cart')} (${_cart.count})';
    final selectedCount = rows.where((item) => _cart.contains(item.key)).length;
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
                      style: Theme.of(context).textTheme.titleMedium,
                    ),
                  ),
                  TextButton.icon(
                    icon: const Icon(Icons.shopping_cart_outlined),
                    label: Text(count),
                    onPressed: _openCart,
                  ),
                ],
              ),
            ),
            if (_loading)
              const Expanded(child: Center(child: CircularProgressIndicator()))
            else if (_error)
              Expanded(
                child: Center(
                  child: TextButton.icon(
                    icon: const Icon(Icons.refresh),
                    label: Text(loc.t('campaignShop.retryTranslation')),
                    onPressed: _load,
                  ),
                ),
              )
            else ...[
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
                                padding: const EdgeInsetsDirectional.only(
                                  end: 6,
                                ),
                                child: ChoiceChip(
                                  label: Text(
                                    loc.t(
                                      paid
                                          ? 'gallery.price.paid'
                                          : 'gallery.price.free',
                                    ),
                                  ),
                                  selected: _paid == paid,
                                  onSelected: (_) =>
                                      setState(() => _paid = paid),
                                ),
                              ),
                          ],
                        ),
                      ),
                    ),
                    TimelineSelectAll(
                      count: rows.length,
                      checked: selectedCount,
                      onChanged: (v) => _cart.select(rows, v),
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
                child: rows.isEmpty
                    ? Center(child: Text(loc.t('sharedMoments.empty')))
                    : ListView.separated(
                        key: PageStorageKey((widget.avatarId, _paid, _type)),
                        itemCount: rows.length,
                        separatorBuilder: (_, _) =>
                            const Divider(height: 1, color: Colors.white12),
                        itemBuilder: (_, index) {
                          final item = rows[index];
                          final selected = _cart.contains(item.key);
                          return Padding(
                            padding: const EdgeInsets.symmetric(horizontal: 14),
                            child: TimelineProductRow(
                              item: item,
                              cash: _cart.cash,
                              showBothPrices: true,
                              selected: selected,
                              onSelect: (value) => _cart.select([item], value),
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
          ],
        ),
      ),
    );
  }
}
