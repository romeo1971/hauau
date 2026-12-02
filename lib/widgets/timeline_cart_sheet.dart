import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:provider/provider.dart';
import 'timeline_product_row.dart';
import 'media_price_amount.dart';
import '../theme/app_theme.dart';
import '../models/media_money.dart';
import '../services/localization_service.dart';
import '../services/media_purchase_service.dart';
import '../services/moments_service.dart';
import '../services/timeline_cart.dart';
import '../web/web_helpers.dart' as web;
import 'immediate_delivery_consent.dart';
import 'media_purchase_dialog.dart';
import 'purchase_receipt_button.dart';
import 'seller_disclosure.dart';

class TimelineCartButton extends StatelessWidget {
  const TimelineCartButton({super.key});

  @override
  Widget build(BuildContext context) {
    final cart = TimelineCart.forAuth(FirebaseAuth.instance);
    final label = context.watch<LocalizationService>().t('campaignShop.cart');
    return ListenableBuilder(
      listenable: cart,
      builder: (context, _) => IconButton(
        tooltip: '$label (${cart.count})',
        icon: ExcludeSemantics(
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Icon(Icons.shopping_cart_outlined, color: Colors.white),
              Text(
                '(${cart.count})',
                maxLines: 1,
                style: const TextStyle(
                  color: Colors.white,
                  fontSize: 14,
                  fontFeatures: [FontFeature.tabularFigures()],
                ),
              ),
            ],
          ),
        ),
        onPressed: () => showTimelineCart(context, cart: cart),
      ),
    );
  }
}

/// Back dismisses this route alone. Cancel lets each entry point close its shopping flow.
Future<bool> showTimelineCart(
  BuildContext context, {
  required TimelineCart cart,
  ValueChanged<TimelineCartItem>? onReceived,
  void Function(String, List<TimelineCartItem>)? onRefreshed,
}) async =>
    await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      isDismissible: true,
      enableDrag: false,
      backgroundColor: const Color(0xFF1A1A1A),
      builder: (_) => ListenableBuilder(
        listenable: cart,
        builder: (_, _) => _CartSheet(
          key: ValueKey(cart.scope),
          cart: cart,
          onReceived: onReceived,
          onRefreshed: onRefreshed,
        ),
      ),
    ) ??
    false;

class _CartSheet extends StatefulWidget {
  const _CartSheet({
    super.key,
    required this.cart,
    this.onReceived,
    this.onRefreshed,
  });
  final TimelineCart cart;
  final ValueChanged<TimelineCartItem>? onReceived;
  final void Function(String, List<TimelineCartItem>)? onRefreshed;
  @override
  State<_CartSheet> createState() => _CartSheetState();
}

class _CartSheetState extends State<_CartSheet> {
  final _service = MediaPurchaseService();
  final _acceptedKinds = <String>{};
  final _receipts = <String, String>{};
  late final String? _buyer = widget.cart.buyer;
  late final _balance = _buyer == null
      ? null
      : FirebaseFirestore.instance.collection('users').doc(_buyer).snapshots();
  bool _busy = false;
  String? _message;
  String? _runningKey;

  bool get _sameBuyer {
    final user = FirebaseAuth.instance.currentUser;
    final uid = user == null || user.isAnonymous ? null : user.uid;
    return mounted && widget.cart.buyer == _buyer && uid == _buyer;
  }

  Future<void> _remove(TimelineCartItem item) async {
    final confirmed = await confirmTimelineRemoval(context, item);
    if (confirmed != true || !mounted || _busy) return;
    _acceptedKinds.clear();
    _message = null;
    widget.cart.select([item], false);
  }

  void _check(Iterable<TimelineCartItem> items, bool checked) {
    if (_busy) return;
    _acceptedKinds.clear();
    _message = null;
    widget.cart.setChecked(items, checked);
  }

  Future<bool> _refresh(List<TimelineCartItem> items) async {
    final artists = {for (final e in items) e.media.avatarId: e};
    final updates = await Future.wait(
      artists.entries.map((entry) async {
        final artist = entry.value;
        var offers = <TimelineMediaOffer>[];
        try {
          offers = await _service.timeline(entry.key);
        } on FirebaseFunctionsException catch (error) {
          if (error.code != 'permission-denied' && error.code != 'not-found') {
            rethrow;
          }
        }
        final rows = <String, TimelineCartItem>{};
        for (final offer in offers) {
          rows.putIfAbsent(
            offer.key,
            () => TimelineCartItem(
              offer,
              avatarName: artist.avatarName,
              avatarPhoto: artist.avatarPhoto,
            ),
          );
        }
        return (entry.key, rows.values.toList());
      }),
    );
    if (!mounted || !_sameBuyer) return false;
    bool changed = false;
    final reviewing = {for (final item in items) item.key};
    for (final update in updates) {
      if (widget.cart.reconcile(update.$1, update.$2, reviewing: reviewing)) {
        changed = true;
      }
      widget.onRefreshed?.call(update.$1, update.$2);
    }
    if (changed) {
      _acceptedKinds.clear();
      _message = context.read<LocalizationService>().t('timeline.cartUpdated');
    }
    return !changed;
  }

  Future<void> _submit({bool refreshOnly = false}) async {
    if (_busy) return;
    final cart = widget.cart, cash = cart.cash;
    final order = cart.checkedItems;
    if (!refreshOnly && order.isEmpty) return;
    setState(() {
      _busy = true;
      _message = null;
    });
    try {
      if (refreshOnly) {
        await _refresh(widget.cart.items);
        return;
      }
      if (_buyer == null && (!cash || order.every((item) => item.free))) {
        await Navigator.of(context).pushNamed('/sign-in');
        return;
      }
      if (!mounted || !_sameBuyer) return;
      if (!await _refresh(order) || !_sameBuyer) return;
      final keys = {for (final item in order) item.key};
      final confirmed = cart.checkedItems
          .where((item) => keys.contains(item.key))
          .toList();
      if (confirmed.length != order.length) return;
      if (_buyer == null) {
        if (confirmed.any(
          (item) =>
              !item.free &&
              (!item.cardAvailable ||
                  !item.sellerReady ||
                  !_acceptedKinds.contains(item.seller?['kind'])),
        )) {
          return;
        }
        final url = await _service.startAvatarGuestCheckout([
          for (final item in confirmed) item.offer,
        ]);
        if (!_sameBuyer) return;
        if (kIsWeb) {
          await web.navigateTo(url.toString());
        } else {
          await web.openEditorCheckout(() async => url);
        }
        return;
      }
      for (final item in confirmed) {
        if (!mounted || !_sameBuyer) return;
        setState(() => _runningKey = item.key);
        if (!item.sellerReady ||
            (!item.free && !_acceptedKinds.contains(item.seller?['kind']))) {
          return;
        }
        String? transactionId;
        if (cash && !item.free) {
          final result = await completeMediaCardPayment(
            context: context,
            service: _service,
            userId: _buyer,
            media: item.media,
            occurrence: item.offer.occurrence,
            accepted: true,
          );
          if (!_sameBuyer || result == null) return;
          transactionId = result.sessionId;
        } else {
          final result = await _service.purchaseMediaWithCredits(
            userId: _buyer,
            media: item.media,
            occurrence: item.offer.occurrence,
            immediateDelivery: !item.free,
          );
          if (!mounted || !_sameBuyer) return;
          if (result == null) {
            _message = context.read<LocalizationService>().t('training.failed');
            return;
          }
          transactionId = result.transactionId;
        }
        if (!item.free && transactionId != null) {
          _receipts[transactionId] = item.media.fileName;
        }
        cart.select([item], false);
        widget.onReceived?.call(item);
        MomentsService.refreshTicker.value++;
      }
      if (mounted && _receipts.isEmpty && cart.count == 0) {
        Navigator.pop(context, false);
      }
    } catch (error) {
      if (mounted) {
        _message = mediaPurchaseError(
          error,
          context.read<LocalizationService>(),
        );
      }
    } finally {
      if (mounted) {
        setState(() {
          _busy = false;
          _runningKey = null;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) => StreamBuilder(
    stream: _balance,
    builder: (context, snapshot) {
      final wallet = snapshot.data;
      final credits = wallet == null || snapshot.hasError
          ? null
          : walletCredits(wallet.data() ?? {});
      return _buildCart(context, credits);
    },
  );

  Widget _buildCart(BuildContext context, int? credits) {
    final loc = context.watch<LocalizationService>();
    final cart = widget.cart, items = cart.items, cash = cart.cash;
    final selected = cart.checkedItems;
    final paid = selected.where((e) => !e.free).toList();
    final hasPaidItems = items.any((e) => !e.free);
    final sellers = {for (final item in paid) item.media.avatarId: item};
    final kinds = paid
        .map((e) => e.seller?['kind'])
        .whereType<String>()
        .toSet();
    final sellerReady = paid.every((e) => e.sellerReady);
    final creditAllowed = paid.every((e) => e.media.priceInCredits != null);
    final methodAllowed = cash
        ? paid.every((e) => e.cardAvailable)
        : creditAllowed;
    final creditTotal = paid.fold<int>(
      0,
      (v, e) => v + (e.media.priceInCredits ?? 0),
    );
    final sums = <String, int>{};
    if (selected.isEmpty && cash) {
      for (final item in items.where((item) => !item.free)) {
        sums[mediaCurrencyCode(item.media.currency)] = 0;
      }
    }
    for (final item in paid) {
      final symbol = mediaCurrencyCode(item.media.currency);
      sums[symbol] = (sums[symbol] ?? 0) + mediaPriceCents(item.media.price!);
    }
    final total = paid.isEmpty && (selected.isNotEmpty || !hasPaidItems)
        ? loc.t('gallery.price.free')
        : cash
        ? sums.entries
              .map((e) => localizedMediaAmount(e.value / 100, e.key, loc))
              .join(' + ')
        : '${creditAllowed ? creditTotal : '—'} ${loc.t('campaignShop.creditUnit')}';
    final enough =
        cash || paid.isEmpty || (credits != null && credits >= creditTotal);
    final guestStripe = _buyer == null && cash && paid.isNotEmpty;
    final guestSignIn = _buyer == null && !guestStripe;
    final guestSelectionAllowed = selected.length <= 4 && sums.length == 1;
    final canPay =
        selected.isNotEmpty &&
        (!guestStripe || guestSelectionAllowed) &&
        (guestSignIn ||
            sellerReady &&
                methodAllowed &&
                enough &&
                _acceptedKinds.containsAll(kinds));
    return PopScope(
      canPop: !_busy,
      child: SafeArea(
        child: FractionallySizedBox(
          heightFactor: .82,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(14, 8, 14, 32),
            child: Column(
              children: [
                Row(
                  children: [
                    IconButton(
                      tooltip: MaterialLocalizations.of(
                        context,
                      ).backButtonTooltip,
                      onPressed: _busy
                          ? null
                          : () => Navigator.pop(context, false),
                      icon: const BackButtonIcon(),
                    ),
                    Expanded(
                      child: Text(
                        '${loc.t('campaignShop.cart')} (${cart.count})',
                        style: Theme.of(context).textTheme.titleLarge,
                      ),
                    ),
                    if (hasPaidItems)
                      SegmentedButton<bool>(
                        style: SegmentedButton.styleFrom(
                          visualDensity: VisualDensity.compact,
                          minimumSize: const Size(32, 30),
                          padding: const EdgeInsets.symmetric(horizontal: 8),
                          selectedBackgroundColor: AppColors.primaryGreen,
                          selectedForegroundColor: AppColors.black,
                          foregroundColor: Colors.white70,
                          side: const BorderSide(color: Colors.white30),
                        ).copyWith(iconSize: const WidgetStatePropertyAll(16)),
                        segments: [
                          ButtonSegment(
                            value: false,
                            icon: const Icon(Icons.diamond_outlined),
                            tooltip: loc.t('campaignShop.creditUnit'),
                          ),
                          ButtonSegment(
                            value: true,
                            icon: const Icon(Icons.payments_outlined),
                            tooltip: loc.t('timeline.cash'),
                          ),
                        ],
                        selected: {cash},
                        showSelectedIcon: false,
                        onSelectionChanged: _busy
                            ? null
                            : (value) {
                                _message = null;
                                _acceptedKinds.clear();
                                cart.chooseCash(value.single);
                              },
                      ),
                    if (items.isNotEmpty)
                      IconButton(
                        tooltip: loc.t('campaignShop.retryTranslation'),
                        onPressed: _busy
                            ? null
                            : () => _submit(refreshOnly: true),
                        icon: const Icon(Icons.refresh),
                      ),
                  ],
                ),
                if (_buyer != null || items.isNotEmpty)
                  Row(
                    children: [
                      if (_buyer != null)
                        Text(
                          '${loc.t('campaignShop.creditUnit')} (${credits ?? '—'})',
                        ),
                      const Spacer(),
                      if (items.isNotEmpty)
                        TimelineSelectAll(
                          count: items.length,
                          checked: selected.length,
                          onChanged: _busy ? null : (v) => _check(items, v),
                        ),
                    ],
                  ),
                Expanded(
                  child: ListView(
                    children: [
                      if (items.isEmpty && _receipts.isEmpty)
                        Padding(
                          padding: const EdgeInsets.symmetric(vertical: 24),
                          child: Text(
                            loc.t('campaignShop.emptyCart'),
                            textAlign: TextAlign.center,
                          ),
                        ),
                      for (final item in items) ...[
                        TimelineProductRow(
                          item: item,
                          cash: cash,
                          selected: cart.isChecked(item.key),
                          onSelect: _busy ? null : (v) => _check([item], v),
                          processing: _runningKey == item.key,
                          onRemove: _busy ? null : () => _remove(item),
                        ),
                        const Divider(height: 1),
                      ],
                      for (final item in sellers.values.where(
                        (item) => item.seller != null,
                      )) ...[
                        if (sellers.length > 1)
                          Text(
                            item.avatarName,
                            style: Theme.of(context).textTheme.titleSmall,
                          ),
                        SellerOfferDetails(item.seller),
                      ],
                      if (guestStripe)
                        Padding(
                          padding: const EdgeInsets.symmetric(vertical: 8),
                          child: Text(loc.t('campaignShop.guestDownload')),
                        ),
                      if (guestStripe && !guestSelectionAllowed)
                        Text(loc.t('timeline.guestSelection')),
                      if (!methodAllowed) Text(loc.t('campaignShop.noMethod')),
                      if (sellerReady && methodAllowed)
                        for (final kind in kinds)
                          ImmediateDeliveryConsent(
                            _acceptedKinds.contains(kind),
                            _busy
                                ? null
                                : (v) => setState(() {
                                    if (v) {
                                      _acceptedKinds.add(kind);
                                    } else {
                                      _acceptedKinds.remove(kind);
                                    }
                                  }),
                            privateSale: kind == 'private',
                          ),
                      if (_receipts.isNotEmpty) ...[
                        Text(
                          loc.t('campaignShop.purchasedFiles'),
                          style: Theme.of(context).textTheme.titleMedium,
                        ),
                        for (final r in _receipts.entries)
                          ListTile(
                            title: Text(r.value),
                            trailing: PurchaseReceiptButton(
                              buyerId: _buyer!,
                              transactionId: r.key,
                            ),
                          ),
                      ],
                    ],
                  ),
                ),
                if (_message != null)
                  Text(_message!, maxLines: 3, overflow: TextOverflow.ellipsis),
                Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    if (!cash &&
                        creditAllowed &&
                        credits != null &&
                        credits < creditTotal)
                      Text(loc.t('training.insufficient')),
                    if (items.isNotEmpty) ...[
                      const Divider(height: 24, color: Colors.white24),
                      Align(
                        alignment: AlignmentDirectional.centerEnd,
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.end,
                          children: [
                            Text(
                              loc.t('campaignShop.total'),
                              style: Theme.of(context).textTheme.labelMedium,
                            ),
                            const SizedBox(height: 4),
                            Text(
                              total,
                              textAlign: TextAlign.end,
                              style: Theme.of(context).textTheme.titleLarge
                                  ?.copyWith(fontWeight: FontWeight.w700),
                            ),
                          ],
                        ),
                      ),
                    ],
                    const SizedBox(height: 20),
                    OverflowBar(
                      alignment: MainAxisAlignment.spaceBetween,
                      children: [
                        TextButton(
                          onPressed: _busy
                              ? null
                              : () => Navigator.pop(context, true),
                          child: Text(loc.t('buttons.cancel')),
                        ),
                        if (items.isNotEmpty)
                          FilledButton(
                            onPressed: _busy || !canPay
                                ? null
                                : () => _submit(),
                            child: _busy
                                ? const SizedBox.square(
                                    dimension: 20,
                                    child: CircularProgressIndicator(
                                      strokeWidth: 2,
                                    ),
                                  )
                                : Text(
                                    loc.t(
                                      guestStripe
                                          ? 'campaignShop.payStripe'
                                          : guestSignIn
                                          ? 'campaignShop.signIn'
                                          : paid.isEmpty &&
                                                (selected.isNotEmpty ||
                                                    !hasPaidItems)
                                          ? 'campaignShop.getFree'
                                          : 'timeline.placeOrder',
                                    ),
                                  ),
                          ),
                      ],
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
