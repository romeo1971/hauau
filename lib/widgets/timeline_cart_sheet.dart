import 'dart:async';
import 'package:cloud_functions/cloud_functions.dart';
import '../services/embed_session.dart';
import 'avatar_embed.dart';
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
import 'purchase_receipt_button.dart';
import 'seller_disclosure.dart';

class TimelineCartButton extends StatelessWidget {
  const TimelineCartButton({super.key});

  @override
  Widget build(BuildContext context) {
    final cart = TimelineCart.forAuth(EmbedSession.auth);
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
  bool _deliveryAccepted = false;
  String? _termsKey;
  MediaBasketQuote? _quote;
  String? _quoteError;
  Timer? _expiry;
  int _quoteRequest = 0;
  final _receipts = <String, String>{};
  final _bundleDownloads = <String, Uri>{};
  late final String? _buyer = widget.cart.buyer;
  late final _balance = _buyer == null
      ? null
      : EmbedSession.firestore.collection('users').doc(_buyer).snapshots();
  bool _busy = false;
  String? _message;
  String? _runningKey;

  bool get _sameBuyer {
    final user = EmbedSession.auth.currentUser;
    final uid = user == null || user.isAnonymous ? null : user.uid;
    return mounted && widget.cart.buyer == _buyer && uid == _buyer;
  }

  @override
  void initState() {
    super.initState();
    widget.cart.addListener(_syncQuote);
    _syncQuote();
  }

  @override
  void dispose() {
    widget.cart.removeListener(_syncQuote);
    _expiry?.cancel();
    super.dispose();
  }

  void _syncQuote({bool force = false}) {
    final chosen = widget.cart.checkedItems;
    final offers = chosen.map((item) => item.offer).toList();
    final key =
        widget.cart.cash &&
            chosen.any((item) => !item.free) &&
            chosen.every((item) => item.cardAvailable && item.sellerReady)
        ? _service.basketTermsKey(offers)
        : null;
    if (!force && _termsKey == key) return;
    _expiry?.cancel();
    final request = ++_quoteRequest;
    setState(() {
      _termsKey = key;
      _quote = null;
      _quoteError = null;
      _deliveryAccepted = false;
    });
    if (key == null) return;
    _service
        .quoteAvatarBasket(offers, refresh: force)
        .then(
          (value) {
            if (!_sameBuyer || request != _quoteRequest) return;
            setState(() => _quote = value);
            _expiry = Timer(value.expiresAt.difference(DateTime.now()), () {
              if (mounted && !_busy) _syncQuote(force: true);
            });
          },
          onError: (Object error) {
            if (!_sameBuyer || request != _quoteRequest) return;
            setState(
              () => _quoteError = mediaPurchaseError(
                error,
                context.read<LocalizationService>(),
              ),
            );
          },
        );
  }

  Future<void> _remove(TimelineCartItem item) async {
    final confirmed = await confirmTimelineRemoval(context, item);
    if (confirmed != true || !mounted || _busy) return;
    _deliveryAccepted = false;
    _message = null;
    widget.cart.select([item], false);
  }

  void _check(Iterable<TimelineCartItem> items, bool checked) {
    if (_busy) return;
    _deliveryAccepted = false;
    _message = null;
    widget.cart.setChecked(items, checked);
  }

  Future<bool> _refresh(List<TimelineCartItem> items) async {
    final artists = {for (final e in items) e.offer.avatarId: e};
    final updates = await Future.wait(
      artists.entries.map((entry) async {
        final artist = entry.value;
        var offers = <TimelineOffer>[];
        try {
          if (items.any(
            (i) =>
                i.offer.avatarId == entry.key &&
                i.offer.occurrence['timelineAdId'] == null,
          )) {
            offers = await _service.shopOffers(entry.key);
          }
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
        for (final item in items.where((i) => i.offer.avatarId == entry.key)) {
          final id = item.offer.occurrence['timelineAdId'];
          if (id is! String) continue;
          rows.remove(item.key);
          try {
            final fresh = await _service.refreshAdOffer(id);
            rows[item.key] = TimelineCartItem(
              fresh,
              avatarName: item.avatarName,
              avatarPhoto: item.avatarPhoto,
            );
          } on FirebaseFunctionsException catch (error) {
            if (!const {
              'failed-precondition',
              'not-found',
              'permission-denied',
            }.contains(error.code))
              rethrow;
          }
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
      _deliveryAccepted = false;
      _message = context.read<LocalizationService>().t('timeline.cartUpdated');
    }
    return !changed;
  }

  Future<void> _submit({bool refreshOnly = false}) async {
    if (_busy) return;
    final cart = widget.cart, cash = cart.cash;
    final order = cart.checkedItems;
    if (!refreshOnly && order.isEmpty) return;
    // Keep the cart and its unchecked items in this tab while Stripe is open.
    // Browsers allow a new tab during the click, before the server-side checks.
    final handoff =
        kIsWeb && !refreshOnly && cash && order.any((item) => !item.free)
        ? Completer<Uri?>()
        : null;
    final opening = handoff == null
        ? null
        : web
              .openEditorCheckout(() => handoff.future)
              .catchError((Object _) => false);
    setState(() {
      _busy = true;
      _message = null;
    });
    try {
      if (refreshOnly) {
        await _refresh(widget.cart.items);
        if (mounted && _quoteError != null) _syncQuote(force: true);
        return;
      }
      if (_buyer == null && (!cash || order.every((item) => item.free))) {
        if (AvatarEmbed.of(context) case final id?) {
          await AvatarEmbed.openSignIn(context, id);
        } else {
          await Navigator.of(context).pushNamed('/sign-in');
        }
        return;
      }
      if (!mounted || !_sameBuyer) return;
      if (!await _refresh(order) || !_sameBuyer) return;
      final keys = {for (final item in order) item.key};
      final confirmed = cart.checkedItems
          .where((item) => keys.contains(item.key))
          .toList();
      if (confirmed.length != order.length) return;
      if (confirmed.any((item) => !item.free) && !_deliveryAccepted) return;
      if (cash && confirmed.any((item) => !item.free)) {
        if (confirmed.any(
          (item) => !item.free && (!item.cardAvailable || !item.sellerReady),
        )) {
          return;
        }
        final quote = _quote;
        if (quote == null || !quote.valid) {
          _syncQuote(force: true);
          return;
        }
        final basket = await _service.startAvatarBasket(
          confirmed.map((i) => i.offer).toList(),
          _buyer,
          quote,
        );
        if (!_sameBuyer) return;
        var status = basket.status;
        final waitingForRefund =
            status.state == 'review' &&
            const {'pending', 'requires_action'}.contains(status.refundStatus);
        if (status.state == 'open' || waitingForRefund) {
          handoff?.complete(waitingForRefund ? null : basket.page);
          final alreadyOpened = await opening ?? false;
          if (!mounted || !_sameBuyer) return;
          final completed = await showDialog<MediaBasketStatus>(
            context: context,
            builder: (_) => _BundlePayment(
              service: _service,
              uid: _buyer,
              order: basket.id,
              checkout: basket.page,
              basketToken: basket.token,
              initialRefund: waitingForRefund ? status : null,
              alreadyOpened: alreadyOpened,
            ),
          );
          if (!_sameBuyer || completed == null) return;
          status = completed;
          if (status.state == 'paid' ||
              status.state == 'expired' ||
              (status.state == 'review' &&
                  status.refundStatus == 'succeeded')) {
            await basket.finishAttempt();
          }
        }
        if (!mounted || !_sameBuyer) return;
        final purchased = status.paidItems;
        if (purchased.length != confirmed.length) {
          _deliveryAccepted = false;
          _message = context.read<LocalizationService>().t(
            status.state == 'expired' &&
                    status.reason == 'card_authorization_declined'
                ? 'campaignShop.cardAuthorizationDeclined'
                : status.state == 'expired' &&
                      status.reason == 'seller_tax_review'
                ? 'mediaTariff.saleUnavailable'
                : status.state == 'review' && status.refundStatus != null
                ? MediaCardPaymentIssue.refund(status.refundStatus).label
                : status.state == 'review'
                ? 'campaignShop.paymentReview'
                : status.state == 'expired'
                ? 'creatorAd.expired'
                : 'creatorAd.checkoutUnavailable',
          );
        }
        final received = [
          for (final i in purchased.toSet())
            if (i >= 0 && i < confirmed.length) confirmed[i],
        ];
        if (received.isEmpty) return;
        _receipts[basket.id] = received.map((i) => i.offer.title).join(', ');
        _bundleDownloads[basket.id] = basket.page;
        cart.select(received, false);
        for (final item in received) {
          widget.onReceived?.call(item);
        }
        MomentsService.refreshTicker.value++;
        return;
      }
      if (_buyer == null) return;
      if (!cash && confirmed.length > 1 && confirmed.any((i) => !i.free)) {
        final page = await _service.purchaseAvatarCartWithCredits(
          confirmed.map((i) => i.offer).toList(),
          _buyer,
        );
        if (!_sameBuyer) return;
        final id = page.queryParameters['order']!;
        _receipts[id] = confirmed.map((i) => i.offer.title).join(', ');
        _bundleDownloads[id] = page;
        cart.select(confirmed, false);
        for (final item in confirmed) {
          widget.onReceived?.call(item);
        }
        MomentsService.refreshTicker.value++;
        return;
      }
      for (final item in confirmed) {
        if (!mounted || !_sameBuyer) return;
        setState(() => _runningKey = item.key);
        if (!item.sellerReady || (!item.free && !_deliveryAccepted)) {
          return;
        }
        String? transactionId;
        if (item.offer case final TimelineBundleOffer bundle) {
          final result = await _service.startBundle(bundle, _buyer, cash: cash);
          if (!mounted || !_sameBuyer) return;
          if (result.checkout case final checkout?) {
            final paid = await showDialog<bool>(
              context: context,
              builder: (_) => _BundlePayment(
                service: _service,
                uid: _buyer,
                order: result.order,
                checkout: checkout,
              ),
            );
            if (!_sameBuyer || paid != true) return;
          }
          _bundleDownloads[bundle.key] = result.purchasePage;
          _receipts[bundle.key] = bundle.title;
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
          _receipts[transactionId] = item.offer.title;
        }
        cart.select([item], false);
        widget.onReceived?.call(item);
        // Single purchases already publish the confirmed Moment ID.
        if (item.offer is TimelineBundleOffer) {
          MomentsService.refreshTicker.value++;
        }
      }
      if (mounted && _receipts.isEmpty && cart.count == 0) {
        Navigator.pop(context, false);
      }
    } catch (error) {
      if (mounted) {
        if (error is FirebaseFunctionsException &&
            error.details is Map &&
            const {
              'quote_expired',
              'quote_changed',
            }.contains(error.details['reason'])) {
          _syncQuote(force: true);
        }
        _message = mediaPurchaseError(
          error,
          context.read<LocalizationService>(),
        );
      }
    } finally {
      if (handoff != null && !handoff.isCompleted) handoff.complete(null);
      if (mounted) {
        setState(() {
          _busy = false;
          _runningKey = null;
        });
        if (_quote != null && !_quote!.valid) _syncQuote(force: true);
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
    final sellers = {for (final item in paid) item.sellerKey: item};
    final sellerReady = paid.every((e) => e.sellerReady);
    final creditAllowed = paid.every((e) => e.offer.credits != null);
    final methodAllowed = cash
        ? paid.every((e) => e.cardAvailable)
        : creditAllowed;
    final creditTotal = paid.fold<int>(0, (v, e) => v + (e.offer.credits ?? 0));
    final quote = _quote;
    final currencies = paid
        .map((i) => mediaCurrencyCode(i.offer.currency))
        .toSet();
    final total = paid.isEmpty && (selected.isNotEmpty || !hasPaidItems)
        ? loc.t('gallery.price.free')
        : cash
        ? selected.isEmpty
              ? localizedMediaAmount(0, items.firstOrNull?.offer.currency, loc)
              : quote == null
              ? currencies.length == 1
                    ? localizedMediaAmount(
                        paid.fold<int>(
                              0,
                              (n, i) => n + mediaPriceCents(i.offer.price),
                            ) /
                            100,
                        currencies.single,
                        loc,
                      )
                    : '—'
              : localizedMediaAmount(quote.total / 100, quote.currency, loc)
        : '${creditAllowed ? creditTotal : '—'} ${loc.t('campaignShop.creditUnit')}';
    final enough =
        cash || paid.isEmpty || (credits != null && credits >= creditTotal);
    final guestStripe = _buyer == null && cash && paid.isNotEmpty;
    final guestSignIn = _buyer == null && !guestStripe;
    final guestSelectionAllowed = selected.length <= 4;
    final canPay =
        selected.isNotEmpty &&
        (!guestStripe || guestSelectionAllowed) &&
        (guestSignIn ||
            sellerReady &&
                methodAllowed &&
                enough &&
                (paid.isEmpty ||
                    (_deliveryAccepted && (!cash || quote?.valid == true))));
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
                                _deliveryAccepted = false;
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
                          convertedPrice: quote?.converted[item.key] == null
                              ? null
                              : localizedMediaAmount(
                                  quote!.converted[item.key]! / 100,
                                  quote.currency,
                                  loc,
                                ),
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
                      if (paid.isNotEmpty &&
                          !guestSignIn &&
                          sellerReady &&
                          methodAllowed)
                        ImmediateDeliveryConsent(
                          _deliveryAccepted,
                          _busy || cash && quote?.valid != true
                              ? null
                              : (v) => setState(() => _deliveryAccepted = v),
                          cart: true,
                        ),
                      if (_quoteError != null) Text(_quoteError!),
                      if (_receipts.isNotEmpty) ...[
                        Text(
                          loc.t('campaignShop.purchasedFiles'),
                          style: Theme.of(context).textTheme.titleMedium,
                        ),
                        for (final r in _receipts.entries)
                          ListTile(
                            title: Text(r.value),
                            trailing: _bundleDownloads.containsKey(r.key)
                                ? IconButton(
                                    tooltip: loc.t(
                                      'campaignShop.purchasedFiles',
                                    ),
                                    icon: const Icon(Icons.download_outlined),
                                    onPressed: () => web.openNewTab(
                                      _bundleDownloads[r.key]!.toString(),
                                    ),
                                  )
                                : PurchaseReceiptButton(
                                    buyerId: _buyer!,
                                    transactionId: r.key,
                                  ),
                          ),
                      ],
                    ],
                  ),
                ),
                if (_message != null)
                  Text(_message!, style: Theme.of(context).textTheme.bodySmall),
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

class _BundlePayment extends StatefulWidget {
  const _BundlePayment({
    required this.service,
    required this.uid,
    required this.order,
    required this.checkout,
    this.basketToken,
    this.initialRefund,
    this.alreadyOpened = false,
  });
  final MediaPurchaseService service;
  final String? uid, basketToken;
  final MediaBasketStatus? initialRefund;
  final String order;
  final Uri checkout;
  final bool alreadyOpened;
  @override
  State<_BundlePayment> createState() => _BundlePaymentState();
}

class _BundlePaymentState extends State<_BundlePayment>
    with WidgetsBindingObserver {
  bool _opened = false, _busy = false, _unavailable = false;
  MediaBasketStatus? _refund;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _opened = widget.alreadyOpened;
    _refund = widget.initialRefund;
    if (_refund != null) return;
    if (widget.basketToken != null) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted) return;
        if (_opened) {
          _check();
        } else if (!kIsWeb) {
          _open();
        }
      });
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if ((_opened || _refund != null) && state == AppLifecycleState.resumed) {
      _check();
    }
  }

  Future<void> _check() async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      if (widget.basketToken case final token?) {
        final state = await widget.service.avatarBasketState(
          widget.order,
          token,
        );
        if (!mounted) return;
        if (state.state == 'review' &&
            const {'pending', 'requires_action'}.contains(state.refundStatus)) {
          _refund = state;
          _unavailable = false;
          return;
        }
        if (state.state == 'paid' ||
            state.state == 'expired' ||
            state.state == 'review') {
          Navigator.pop(context, state);
          return;
        }
        _unavailable = false;
      } else {
        final result = await widget.service.avatarOrderStatus(
          widget.order,
          widget.uid!,
        );
        if (!mounted) return;
        if (result['paid'] == true) {
          Navigator.pop(context, true);
          return;
        }
        _unavailable = result['expired'] == true || result['review'] == true;
      }
    } catch (_) {
      if (mounted) _unavailable = true;
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _open() async {
    if (_busy) return;
    final user = EmbedSession.auth.currentUser;
    if ((user == null || user.isAnonymous ? null : user.uid) != widget.uid) {
      Navigator.pop(context);
      return;
    }
    setState(() => _busy = true);
    try {
      _opened = await web.openEditorCheckout(() async => widget.checkout);
      _unavailable = !_opened;
    } catch (_) {
      _unavailable = true;
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();
    return AlertDialog(
      title: Text(loc.t('campaignShop.checkoutTitle')),
      content: _refund != null && !_unavailable
          ? Text(
              loc.t(MediaCardPaymentIssue.refund(_refund!.refundStatus).label),
            )
          : _opened || _unavailable
          ? Text(
              loc.t(
                _unavailable
                    ? 'creatorAd.checkoutUnavailable'
                    : 'campaignShop.paymentPending',
              ),
            )
          : null,
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context, _refund),
          child: Text(
            loc.t(_refund == null ? 'buttons.cancel' : 'campaignShop.close'),
          ),
        ),
        if (_opened || _refund != null)
          IconButton(
            onPressed: _busy ? null : _check,
            tooltip: loc.t('avatars.refreshTooltip'),
            icon: const Icon(Icons.refresh),
          ),
        if (_refund == null)
          FilledButton(
            onPressed: _busy ? null : _open,
            child: Text(loc.t('campaignShop.payStripe')),
          ),
      ],
    );
  }
}
