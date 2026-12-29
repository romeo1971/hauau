import 'package:flutter/material.dart';
import 'seller_disclosure.dart';
import 'package:provider/provider.dart';
import '../services/localization_service.dart';
import 'package:firebase_auth/firebase_auth.dart';
import '../services/media_checkout_return.dart';
import 'dart:async';
import '../models/media_money.dart';
import 'purchase_success_dialog.dart';
import 'immediate_delivery_consent.dart';
import 'media/timeline_media_overlay.dart';
import '../theme/app_theme.dart';
import '../models/media_models.dart';
import '../models/user_profile.dart';
import '../services/media_purchase_service.dart';
import '../services/owner_start_session.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import '../web/web_helpers.dart' as web;
import 'package:flutter_inappwebview/flutter_inappwebview.dart';

/// Dialog für Media-Kauf (Credits oder Stripe)
class MediaPurchaseDialog extends StatefulWidget {
  final AvatarMedia media;
  final OwnerLogin buyer;
  final VoidCallback? onPurchaseSuccess;
  final Map<String, dynamic>? occurrence;

  const MediaPurchaseDialog({
    super.key,
    required this.media,
    required this.buyer,
    this.onPurchaseSuccess,
    this.occurrence,
  });

  @override
  State<MediaPurchaseDialog> createState() => _MediaPurchaseDialogState();
}

class _MediaPurchaseDialogState extends State<MediaPurchaseDialog> {
  final _purchaseService = MediaPurchaseService();
  UserProfile? _userProfile;
  bool _loading = false;
  bool _purchasing = false;
  bool _accepted = false;
  bool get _sellerReady =>
      widget.occurrence?['sellerReady'] == true &&
      widget.occurrence?['sellerDisclosure'] is Map;

  @override
  void initState() {
    super.initState();
    _session = FirebaseAuth.instance.authStateChanges().listen((user) {
      if (!mounted || ownerLoginFor(user) == widget.buyer) return;
      final route = ModalRoute.of(context);
      if (route != null && route.isActive) {
        Navigator.of(context).removeRoute(route);
      }
    });
    if (_sameBuyer) _loadUserProfile();
  }

  late final StreamSubscription<User?> _session;
  bool get _sameBuyer => mounted && currentOwnerLogin() == widget.buyer;
  bool get _canAct =>
      !_purchasing && _sameBuyer && ModalRoute.isCurrentOf(context) == true;

  @override
  void dispose() {
    _session.cancel();
    super.dispose();
  }

  Future<void> _loadUserProfile() async {
    if (_loading || !_sameBuyer) return;
    setState(() => _loading = true);
    UserProfile? profile;
    try {
      final doc = await FirebaseFirestore.instance
          .collection('users')
          .doc(widget.buyer.uid)
          .get();
      final data = doc.data();
      if (data != null && _sameBuyer) {
        profile = UserProfile.fromMap({...data, 'uid': doc.id});
      }
    } catch (_) {
      // Missing and unreadable profiles both need a retry before checkout.
    } finally {
      if (_sameBuyer) {
        setState(() {
          _userProfile = profile;
          _loading = false;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    if (!_sameBuyer) return const SizedBox.shrink();
    final loc = context.watch<LocalizationService>();
    if (!_loading && _userProfile == null) {
      return AlertDialog(
        backgroundColor: const Color(0xFF1A1A1A),
        content: Text(loc.t('creatorAd.checkoutUnavailable')),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: Text(loc.t('buttons.cancel')),
          ),
          TextButton(
            onPressed: _loadUserProfile,
            child: Text(loc.t('creatorLanding.retry')),
          ),
        ],
      );
    }
    final price = widget.media.price ?? 0.0;
    final currency = mediaCurrencySymbol(widget.media.currency);
    final licensedMusic = requiresLicensedCardPayment(widget.occurrence);
    final requiredCredits = licensedMusic ? null : widget.media.priceInCredits;
    final userCredits = _userProfile?.credits ?? 0;
    final hasEnoughCredits =
        requiredCredits != null && userCredits >= requiredCredits;
    final canUseStripe =
        widget.occurrence?['cardSellerReady'] != false &&
        mediaCardAvailable(
          price,
          widget.media.currency,
          licensedMusic: licensedMusic,
          campaign: widget.occurrence?['campaignId'] != null,
        );

    final dialog = AlertDialog(
      backgroundColor: const Color(0xFF1A1A1A),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
      title: Row(
        children: [
          Container(
            padding: const EdgeInsets.all(8),
            decoration: BoxDecoration(
              gradient: LinearGradient(
                colors: [
                  Color(0xFFE91E63),
                  AppColors.lightBlue,
                  Color(0xFF00E5FF),
                ],
              ),
              borderRadius: BorderRadius.circular(8),
            ),
            child: Icon(
              _getMediaIcon(widget.media.type),
              color: Colors.white,
              size: 24,
            ),
          ),
          if (widget.occurrence case final occurrence?)
            IgnorePointer(
              ignoring: _purchasing,
              child: MediaOfferPreviewButton(
                media: widget.media,
                occurrence: occurrence,
              ),
            ),
          const SizedBox(width: 12),
          Expanded(
            child: Text(
              widget.media.originalFileName ?? 'Media',
              style: const TextStyle(
                color: Colors.white,
                fontSize: 16,
                fontWeight: FontWeight.bold,
              ),
              overflow: TextOverflow.ellipsis,
            ),
          ),
        ],
      ),
      content: _loading
          ? const SizedBox(
              height: 100,
              child: Center(child: CircularProgressIndicator()),
            )
          : SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  // Preis
                  Container(
                    padding: const EdgeInsets.all(16),
                    decoration: BoxDecoration(
                      gradient: LinearGradient(
                        colors: [
                          Color(0xFFE91E63).withValues(alpha: 0.3),
                          AppColors.lightBlue.withValues(alpha: 0.3),
                          Color(0xFF00E5FF).withValues(alpha: 0.3),
                        ],
                      ),
                      borderRadius: BorderRadius.circular(12),
                    ),
                    child: OverflowBar(
                      alignment: MainAxisAlignment.spaceBetween,
                      overflowAlignment: OverflowBarAlignment.start,
                      children: [
                        Text(
                          loc.t('media.price'),
                          style: const TextStyle(
                            color: Colors.white70,
                            fontSize: 16,
                          ),
                        ),
                        Text(
                          '${price.toStringAsFixed(2)} $currency',
                          style: const TextStyle(
                            color: Colors.white,
                            fontSize: 24,
                            fontWeight: FontWeight.bold,
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 24),

                  if (widget.occurrence?['musicTdmReserved'] == true)
                    SelectableText(
                      "${context.watch<LocalizationService>().t('campaignShop.musicTdm')} · kontakt@gema.de",
                    ),
                  if (price > 0)
                    SellerOfferDetails(
                      widget.occurrence?['sellerDisclosure'] as Map?,
                    ),
                  if (price > 0 && _sellerReady)
                    ImmediateDeliveryConsent(
                      _accepted,
                      _purchasing ? null : (v) => setState(() => _accepted = v),
                      privateSale:
                          widget.occurrence?['sellerDisclosure']?['kind'] ==
                          'private',
                    ),
                  if (requiredCredits == null)
                    Text(
                      context.watch<LocalizationService>().t(
                        'media.noCreditPrice',
                      ),
                    )
                  else
                    OverflowBar(
                      alignment: MainAxisAlignment.spaceBetween,
                      overflowAlignment: OverflowBarAlignment.start,
                      children: [
                        Text(
                          loc.t('media.required'),
                          style: const TextStyle(
                            color: Colors.white70,
                            fontSize: 14,
                          ),
                        ),
                        Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            const Icon(
                              Icons.diamond,
                              color: Colors.white,
                              size: 16,
                            ),
                            const SizedBox(width: 4),
                            Flexible(
                              child: Text(
                                "$requiredCredits ${loc.t('campaignShop.creditUnit')}",
                                style: const TextStyle(
                                  color: Colors.white,
                                  fontSize: 16,
                                  fontWeight: FontWeight.w500,
                                ),
                              ),
                            ),
                          ],
                        ),
                      ],
                    ),
                  const SizedBox(height: 12),
                  OverflowBar(
                    alignment: MainAxisAlignment.spaceBetween,
                    overflowAlignment: OverflowBarAlignment.start,
                    children: [
                      Text(
                        loc.t('media.available'),
                        style: const TextStyle(
                          color: Colors.white70,
                          fontSize: 14,
                        ),
                      ),
                      Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          const Icon(
                            Icons.diamond,
                            color: Colors.white,
                            size: 16,
                          ),
                          const SizedBox(width: 4),
                          Flexible(
                            child: Text(
                              "$userCredits ${loc.t('campaignShop.creditUnit')}",
                              style: TextStyle(
                                color: hasEnoughCredits
                                    ? Colors.green
                                    : Colors.red,
                                fontSize: 16,
                                fontWeight: FontWeight.w500,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ],
                  ),

                  if (requiredCredits != null && !hasEnoughCredits) ...[
                    const SizedBox(height: 16),
                    Container(
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        color: Colors.orange.withValues(alpha: 0.2),
                        borderRadius: BorderRadius.circular(8),
                        border: Border.all(
                          color: Colors.orange.withValues(alpha: 0.5),
                        ),
                      ),
                      child: Row(
                        children: [
                          const Icon(
                            Icons.warning,
                            color: Colors.orange,
                            size: 20,
                          ),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Text(
                              loc.t(
                                'media.creditsMissing',
                                params: {
                                  'count': '${requiredCredits - userCredits}',
                                },
                              ),
                              style: const TextStyle(
                                color: Colors.orange,
                                fontSize: 13,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],

                  if (price > 0 &&
                      (requiredCredits != null || licensedMusic) &&
                      !canUseStripe &&
                      !hasEnoughCredits) ...[
                    const SizedBox(height: 12),
                    Container(
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        color: Colors.blue.withValues(alpha: 0.2),
                        borderRadius: BorderRadius.circular(8),
                        border: Border.all(
                          color: Colors.blue.withValues(alpha: 0.5),
                        ),
                      ),
                      child: Text(
                        widget.occurrence?['cardSellerReady'] == false
                            ? context.watch<LocalizationService>().t(
                                'creatorAd.checkoutUnavailable',
                              )
                            : licensedMusic ||
                                  (widget.occurrence?['campaignId'] != null &&
                                      mediaCurrencyCode(
                                            widget.media.currency,
                                          ) ==
                                          'eur')
                            ? context.watch<LocalizationService>().t(
                                mediaCurrencyCode(widget.media.currency) ==
                                            'eur' &&
                                        price < 0.50
                                    ? 'campaignShop.cardMinimum'
                                    : 'creatorAd.checkoutUnavailable',
                              )
                            : price < 2
                            ? loc.t(
                                'media.creditsOnlyBelow',
                                params: {'amount': '2', 'currency': currency},
                              )
                            : loc.t('media.wholeYen'),
                        style: const TextStyle(
                          color: Colors.blue,
                          fontSize: 13,
                        ),
                      ),
                    ),
                  ],
                ],
              ),
            ),
      actions: [
        // Credits kaufen
        if (!_loading && requiredCredits != null && !hasEnoughCredits)
          TextButton.icon(
            onPressed: _purchasing
                ? null
                : () {
                    if (!_canAct) return;
                    Navigator.pop(context);
                    Navigator.pushNamed(context, '/credits-shop');
                  },
            icon: const Icon(Icons.diamond),
            label: Text(loc.t('campaignShop.buyCredits')),
            style: TextButton.styleFrom(foregroundColor: AppColors.lightBlue),
          ),

        // Abbrechen
        TextButton(
          onPressed: _purchasing
              ? null
              : () {
                  if (_canAct) Navigator.pop(context);
                },
          child: Text(loc.t('buttons.cancel')),
        ),

        // Mit Credits zahlen (immer verfügbar, aber disabled wenn nicht genug Credits)
        ElevatedButton.icon(
          onPressed:
              (_loading ||
                  _purchasing ||
                  !hasEnoughCredits ||
                  (price > 0 && (!_accepted || !_sellerReady)))
              ? null
              : _purchaseWithCredits,
          icon: _purchasing
              ? const SizedBox(
                  width: 16,
                  height: 16,
                  child: CircularProgressIndicator(strokeWidth: 2),
                )
              : const Icon(Icons.diamond),
          label: Text(
            loc.t(_purchasing ? 'media.purchasing' : 'media.payCredits'),
          ),
          style: ElevatedButton.styleFrom(
            backgroundColor: AppColors.lightBlue,
            disabledBackgroundColor: Colors.grey,
          ),
        ),

        // Mit Karte zahlen (Stripe)
        if (canUseStripe)
          ElevatedButton.icon(
            onPressed: _loading || _purchasing || !_accepted || !_sellerReady
                ? null
                : _purchaseWithStripe,
            icon: _purchasing
                ? const SizedBox(
                    width: 16,
                    height: 16,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : const Icon(Icons.credit_card),
            label: Text(
              loc.t(_purchasing ? 'media.purchasing' : 'media.payCard'),
            ),
            style: ElevatedButton.styleFrom(
              backgroundColor: Colors.green,
              disabledBackgroundColor: Colors.grey,
            ),
          ),
      ],
    );
    // Read the live flag even before the first frame after payment starts.
    return PopScope<void>(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop && _canAct) Navigator.pop(context);
      },
      child: dialog,
    );
  }

  Future<void> _purchaseWithCredits() async {
    if (!_canAct || _userProfile == null) return;
    debugPrint(
      '🔵 [MediaPurchase] Credit-Kauf gestartet für mediaId=${widget.media.id}, avatarId=${widget.media.avatarId}',
    );
    setState(() => _purchasing = true);

    final userId = FirebaseAuth.instance.currentUser?.uid;
    if (userId == null) {
      setState(() => _purchasing = false);
      debugPrint('🔴 [MediaPurchase] User nicht eingeloggt');
      return;
    }

    final price = widget.media.price ?? 0.0;
    final requiredCredits = widget.media.priceInCredits;
    debugPrint(
      '🔵 [MediaPurchase] Preis: $price, Credits benötigt: $requiredCredits',
    );

    // Cloud Function erstellt ALLES: Credits abziehen, Moment anlegen, Datei kopieren
    final ({String downloadUrl, String? transactionId})? purchase;
    try {
      purchase = await _purchaseService.purchaseMediaWithCredits(
        immediateDelivery: _accepted,
        userId: userId,
        media: widget.media,
        occurrence: widget.occurrence,
      );
    } catch (error) {
      if (mounted && _sameBuyer) {
        setState(() => _purchasing = false);
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              mediaPurchaseError(error, context.read<LocalizationService>()),
            ),
          ),
        );
      }
      return;
    }

    if (!mounted || !_sameBuyer || ModalRoute.isCurrentOf(context) != true) {
      return;
    }

    if (purchase != null) {
      debugPrint('✅ [MediaPurchase] Credits abgebucht, Moment angelegt');

      final avatarName =
          widget.occurrence?['avatarName'] as String? ?? 'Avatar';
      widget.onPurchaseSuccess?.call();
      final host = Navigator.of(context).overlay!.context;
      // Schließe Purchase-Dialog ZUERST
      Navigator.pop(context);

      // Success-Dialog anzeigen
      if (!host.mounted) return;
      await showPurchaseSuccessDialog(
        context: host,
        buyer: widget.buyer,
        data: PurchaseSuccessData(
          mediaName: widget.media.originalFileName ?? 'Media',
          avatarName: avatarName,
          source: 'dialog',
          variant: price > 0 ? 'credits' : 'accept',
          transactionId: purchase.transactionId,
          downloadUrl: purchase.downloadUrl,
        ),
      );

      debugPrint('✅ [MediaPurchase] Credit-Kauf abgeschlossen');
    } else {
      // ignore: avoid_print
      print(
        '🔴🔴🔴 [MediaPurchase] Credit-Kauf fehlgeschlagen (success=false)',
      );
      debugPrint('🔴 [MediaPurchase] Credit-Kauf fehlgeschlagen');
      setState(() => _purchasing = false);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            "❌ ${context.read<LocalizationService>().t('media.purchaseFailed')}",
          ),
          backgroundColor: Colors.red,
        ),
      );
    }
  }

  Future<void> _purchaseWithStripe() async {
    if (!_canAct || _userProfile == null) return;
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) return;
    setState(() => _purchasing = true);
    try {
      final result = await completeMediaCardPayment(
        context: context,
        service: _purchaseService,
        userId: uid,
        media: widget.media,
        occurrence: widget.occurrence,
        accepted: _accepted,
      );
      if (result == null ||
          !mounted ||
          !_sameBuyer ||
          ModalRoute.isCurrentOf(context) != true ||
          FirebaseAuth.instance.currentUser?.uid != uid) {
        return;
      }
      final receipt = result.receipt;
      widget.onPurchaseSuccess?.call();
      final host = Navigator.of(context).overlay!.context;
      Navigator.pop(context);
      if (!host.mounted) return;
      await showPurchaseSuccessDialog(
        context: host,
        buyer: widget.buyer,
        data: PurchaseSuccessData(
          mediaName: receipt['mediaName'] as String? ?? 'Media',
          avatarName: widget.occurrence?['avatarName'] as String? ?? 'Avatar',
          source: 'dialog',
          variant: 'cash',
          transactionId: result.sessionId,
          downloadUrl: receipt['downloadUrl'] as String?,
        ),
      );
    } catch (error) {
      if (mounted && _sameBuyer) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              mediaPurchaseError(error, context.read<LocalizationService>()),
            ),
          ),
        );
      }
    } finally {
      if (mounted) setState(() => _purchasing = false);
    }
  }

  IconData _getMediaIcon(AvatarMediaType type) {
    switch (type) {
      case AvatarMediaType.image:
        return Icons.image;
      case AvatarMediaType.video:
        return Icons.videocam;
      case AvatarMediaType.audio:
        return Icons.audiotrack;
      case AvatarMediaType.document:
        return Icons.description;
    }
  }
}

Future<({String sessionId, Map<String, dynamic> receipt})?>
completeMediaCardPayment({
  required BuildContext context,
  required MediaPurchaseService service,
  required String userId,
  required AvatarMedia media,
  required Map<String, dynamic>? occurrence,
  required bool accepted,
}) async {
  final login = currentOwnerLogin();
  if (login == null || login.uid != userId) return null;
  final checkout = await service.purchaseMediaWithStripe(
    immediateDelivery: accepted,
    userId: userId,
    media: media,
    occurrence: occurrence,
  );
  if (checkout == null || currentOwnerLogin() != login) {
    return null;
  }
  final url = checkout.url;
  bool current() => context.mounted && currentOwnerLogin() == login;
  Map<String, dynamic>? receipt;
  if (url == null) {
    receipt = await service.claimStripeReceipt(
      userId,
      checkout.sessionId,
      current: current,
    );
  } else if (context.mounted) {
    receipt = await showDialog<Map<String, dynamic>>(
      context: context,
      barrierDismissible: false,
      builder: (_) => _StripeCheckoutDialog(
        checkoutUrl: url,
        login: login,
        userId: userId,
        sessionId: checkout.sessionId,
      ),
    );
  }
  if (currentOwnerLogin() != login) return null;
  final issue = MediaCardPaymentIssue.fromReceipt(receipt);
  if (issue != null) throw issue;
  if (url != null &&
      receipt == null &&
      checkout.orderKey != null &&
      await service.closeCheckoutAndCheckForReceipt(
        checkout.orderKey!,
        checkout.sessionId,
      )) {
    receipt = await service.claimStripeReceipt(
      userId,
      checkout.sessionId,
      current: current,
    );
  }
  if (currentOwnerLogin() != login) return null;
  return receipt == null
      ? null
      : (sessionId: checkout.sessionId, receipt: receipt);
}

/// Stripe Checkout Dialog mit iframe
class _StripeCheckoutDialog extends StatefulWidget {
  final String checkoutUrl;
  final String userId;
  final String sessionId;

  final OwnerLogin login;
  const _StripeCheckoutDialog({
    required this.login,
    required this.checkoutUrl,
    required this.userId,
    required this.sessionId,
  });
  @override
  State<_StripeCheckoutDialog> createState() => _StripeCheckoutDialogState();
}

class _StripeCheckoutDialogState extends State<_StripeCheckoutDialog> {
  late final StreamSubscription<User?> _session;
  StreamSubscription<dynamic>? _messages;
  StreamSubscription<Map<String, dynamic>>? _receipt;
  Timer? _retry;
  bool _verifying = false;
  bool _finishing = false;
  Map<String, dynamic>? _pendingRefund;

  @override
  void initState() {
    super.initState();
    _session = FirebaseAuth.instance.authStateChanges().listen((user) {
      if (!mounted || ownerLoginFor(user) == widget.login) return;
      final route = ModalRoute.of(context);
      if (route != null && route.isActive) {
        Navigator.of(context).removeRoute(route);
      }
    });
    // An earlier Stripe session can return to a different hosting origin.
    // The verified buyer receipt is sufficient even if no message arrives.
    _watchReceipt();
    if (web.isWeb && currentOwnerLogin() == widget.login) {
      _createIframe();
      _messages = web.windowMessages().listen((event) {
        if (!mounted ||
            event.origin != Uri.base.origin ||
            _finishing ||
            _pendingRefund != null) {
          return;
        }
        if (event.data.toString() == 'stripe-cancel') {
          _cancelCheckout();
        } else if (event.data.toString() ==
            'stripe-success:${widget.sessionId}') {
          _verifyPayment();
        }
      });
    }
  }

  @override
  void dispose() {
    _session.cancel();
    _messages?.cancel();
    _receipt?.cancel();
    _retry?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Dialog(
      backgroundColor: Colors.transparent,
      insetPadding: const EdgeInsets.all(20),
      child: Container(
        width: MediaQuery.of(context).size.width * 0.9,
        height: MediaQuery.of(context).size.height * 0.9,
        decoration: BoxDecoration(
          color: const Color(0xFF1A1A1A),
          borderRadius: BorderRadius.circular(12),
        ),
        child: Column(
          children: [
            // Header
            Container(
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(
                color: Colors.black.withValues(alpha: 0.3),
                borderRadius: const BorderRadius.vertical(
                  top: Radius.circular(12),
                ),
              ),
              child: Row(
                children: [
                  const Text(
                    'Stripe Checkout',
                    style: TextStyle(
                      color: Colors.white,
                      fontSize: 18,
                      fontWeight: FontWeight.bold,
                    ),
                  ),
                  const Spacer(),
                  IconButton(
                    icon: const Icon(Icons.close, color: Colors.white),
                    onPressed: _cancelCheckout,
                  ),
                ],
              ),
            ),
            // Web (Browser): iframe, Mobile (iOS/Android): InAppWebView
            Expanded(
              child: _pendingRefund != null
                  ? Center(
                      child: Text(
                        context.watch<LocalizationService>().t(
                          'creatorAd.refundPending',
                        ),
                        style: const TextStyle(color: Colors.white),
                      ),
                    )
                  : web.isWeb
                  ? web.buildIframeView(
                      'stripe-checkout-${widget.checkoutUrl.hashCode}',
                    )
                  : InAppWebView(
                      initialUrlRequest: URLRequest(
                        url: WebUri(widget.checkoutUrl),
                      ),
                      initialSettings: InAppWebViewSettings(
                        javaScriptEnabled: true,
                        allowsInlineMediaPlayback: true,
                      ),
                      shouldOverrideUrlLoading: (controller, action) async {
                        final url = action.request.url?.toString() ?? '';
                        if (_maybeHandleSuccess(url)) {
                          return NavigationActionPolicy.CANCEL;
                        }
                        return NavigationActionPolicy.ALLOW;
                      },
                      onLoadStart: (controller, url) async {
                        final u = url?.toString() ?? '';
                        _maybeHandleSuccess(u);
                      },
                      onLoadStop: (controller, url) async {
                        final u = url?.toString() ?? '';
                        _maybeHandleSuccess(u);
                      },
                      onUpdateVisitedHistory:
                          (controller, url, androidIsReload) async {
                            final u = url?.toString() ?? '';
                            _maybeHandleSuccess(u);
                          },
                    ),
            ),
          ],
        ),
      ),
    );
  }

  void _createIframe() {
    web.registerViewFactory(
      'stripe-checkout-${widget.checkoutUrl.hashCode}',
      (int viewId) => web.createIFrame(widget.checkoutUrl),
    );
  }

  void _cancelCheckout() {
    if (!mounted || _finishing) return;
    _finishing = true;
    _closeCheckout(_pendingRefund);
  }

  void _closeCheckout(Map<String, dynamic>? result) {
    // A delayed callback must never dismiss the page behind this dialog.
    final route = ModalRoute.of<Map<String, dynamic>>(context);
    if (route == null || !route.isActive) return;
    final navigator = Navigator.of(context);
    if (route.isCurrent) {
      navigator.pop(result);
    } else {
      navigator.removeRoute(route, result);
    }
  }

  Future<void> _verifyPayment() async {
    if (_verifying || _finishing) return;
    _verifying = true;
    final pending = await MediaCheckoutReturn.remember(
      widget.sessionId,
      buyer: widget.userId,
    );
    if (!mounted || _finishing || currentOwnerLogin() != widget.login) {
      return;
    }
    if (!pending) {
      _cancelCheckout();
      return;
    }
    _watchReceipt();
  }

  void _watchReceipt() {
    if (!mounted ||
        _receipt != null ||
        _finishing ||
        currentOwnerLogin() != widget.login) {
      return;
    }
    _retry?.cancel();
    _receipt = MediaPurchaseService()
        .stripeReceipts(
          widget.userId,
          widget.sessionId,
          onPendingRefund: (receipt) {
            if (mounted &&
                !_finishing &&
                currentOwnerLogin() == widget.login &&
                _pendingRefund == null) {
              setState(() => _pendingRefund = receipt);
              unawaited(_verifyPayment());
            }
          },
        )
        .listen(
          (receipt) async {
            if (!mounted ||
                _finishing ||
                currentOwnerLogin() != widget.login ||
                ModalRoute.of(context)?.isActive != true) {
              return;
            }
            _finishing = true;
            final first = await MediaCheckoutReturn.confirm(widget.sessionId);
            if (mounted && currentOwnerLogin() == widget.login) {
              _closeCheckout(first ? receipt : null);
            }
          },
          onError: (Object error) {
            if (!mounted || currentOwnerLogin() != widget.login) {
              return;
            }
            _receipt = null;
            _retry = Timer(const Duration(seconds: 30), _watchReceipt);
          },
          cancelOnError: true,
        );
  }

  bool _maybeHandleSuccess(String value) {
    final uri = Uri.tryParse(value);
    if (uri == null) return false;
    if (value.contains('cancelled=true')) {
      if (!_verifying) _cancelCheckout();
      return true;
    }
    if (uri.path.endsWith('/stripe_success.html') &&
        uri.queryParameters['session_id'] == widget.sessionId) {
      _verifyPayment();
      return true;
    }
    return false;
  }
}
