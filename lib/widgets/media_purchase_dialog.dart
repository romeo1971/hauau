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
import '../services/moments_service.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import '../web/web_helpers.dart' as web;
import 'package:flutter_inappwebview/flutter_inappwebview.dart';

/// Dialog für Media-Kauf (Credits oder Stripe)
class MediaPurchaseDialog extends StatefulWidget {
  final AvatarMedia media;
  final VoidCallback? onPurchaseSuccess;
  final Map<String, dynamic>? occurrence;

  const MediaPurchaseDialog({
    super.key,
    required this.media,
    this.onPurchaseSuccess,
    this.occurrence,
  });

  @override
  State<MediaPurchaseDialog> createState() => _MediaPurchaseDialogState();
}

class _MediaPurchaseDialogState extends State<MediaPurchaseDialog> {
  final _purchaseService = MediaPurchaseService();
  UserProfile? _userProfile;
  bool _loading = true;
  bool _purchasing = false;
  bool _accepted = false;
  bool get _sellerReady =>
      widget.occurrence?['sellerReady'] == true &&
      widget.occurrence?['sellerDisclosure'] is Map;

  @override
  void initState() {
    super.initState();
    _loadUserProfile();
  }

  Future<void> _loadUserProfile() async {
    final userId = FirebaseAuth.instance.currentUser?.uid;
    if (userId == null) return;

    try {
      final doc = await FirebaseFirestore.instance
          .collection('users')
          .doc(userId)
          .get();

      if (doc.exists && mounted) {
        setState(() {
          _userProfile = UserProfile.fromMap({...doc.data()!, 'uid': doc.id});
          _loading = false;
        });
      }
    } catch (e) {
      debugPrint('Fehler beim Laden des Profils: $e');
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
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
        );

    return AlertDialog(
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
            MediaOfferPreviewButton(
              media: widget.media,
              occurrence: occurrence,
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
                    child: Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        const Text(
                          'Preis:',
                          style: TextStyle(color: Colors.white70, fontSize: 16),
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
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        const Text(
                          'Benötigt:',
                          style: TextStyle(color: Colors.white70, fontSize: 14),
                        ),
                        Row(
                          children: [
                            const Icon(
                              Icons.diamond,
                              color: Colors.white,
                              size: 16,
                            ),
                            const SizedBox(width: 4),
                            Text(
                              '$requiredCredits Credits',
                              style: const TextStyle(
                                color: Colors.white,
                                fontSize: 16,
                                fontWeight: FontWeight.w500,
                              ),
                            ),
                          ],
                        ),
                      ],
                    ),
                  const SizedBox(height: 12),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      const Text(
                        'Verfügbar:',
                        style: TextStyle(color: Colors.white70, fontSize: 14),
                      ),
                      Row(
                        children: [
                          const Icon(
                            Icons.diamond,
                            color: Colors.white,
                            size: 16,
                          ),
                          const SizedBox(width: 4),
                          Text(
                            '$userCredits Credits',
                            style: TextStyle(
                              color: hasEnoughCredits
                                  ? Colors.green
                                  : Colors.red,
                              fontSize: 16,
                              fontWeight: FontWeight.w500,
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
                              'Nicht genug Credits! Du brauchst noch ${requiredCredits - userCredits} Credits.',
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

                  if (requiredCredits != null &&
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
                        licensedMusic
                            ? 'Kartenzahlung ist ab 0,50 € möglich.'
                            : price < 2
                            ? 'Zahlungen unter 2$currency sind nur mit Credits möglich.'
                            : 'Kartenzahlungen in Yen benötigen einen ganzzahligen Betrag.',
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
        if (requiredCredits != null && !hasEnoughCredits)
          TextButton.icon(
            onPressed: () {
              Navigator.pop(context);
              Navigator.pushNamed(context, '/credits-shop');
            },
            icon: const Icon(Icons.diamond),
            label: const Text('Credits kaufen'),
            style: TextButton.styleFrom(foregroundColor: AppColors.lightBlue),
          ),

        // Abbrechen
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('Abbrechen'),
        ),

        // Mit Credits zahlen (immer verfügbar, aber disabled wenn nicht genug Credits)
        ElevatedButton.icon(
          onPressed:
              (_purchasing ||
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
          label: Text(_purchasing ? 'Kaufe...' : 'Mit Credits zahlen'),
          style: ElevatedButton.styleFrom(
            backgroundColor: AppColors.lightBlue,
            disabledBackgroundColor: Colors.grey,
          ),
        ),

        // Mit Karte zahlen (Stripe)
        if (canUseStripe)
          ElevatedButton.icon(
            onPressed: _purchasing || !_accepted || !_sellerReady
                ? null
                : _purchaseWithStripe,
            icon: _purchasing
                ? const SizedBox(
                    width: 16,
                    height: 16,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : const Icon(Icons.credit_card),
            label: Text(_purchasing ? 'Kaufe...' : 'Mit Karte zahlen'),
            style: ElevatedButton.styleFrom(
              backgroundColor: Colors.green,
              disabledBackgroundColor: Colors.grey,
            ),
          ),
      ],
    );
  }

  Future<void> _purchaseWithCredits() async {
    if (_purchasing) return;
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
      if (mounted) {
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

    if (!mounted) return;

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
        const SnackBar(
          content: Text('❌ Kauf fehlgeschlagen'),
          backgroundColor: Colors.red,
        ),
      );
    }
  }

  Future<void> _purchaseWithStripe() async {
    if (_purchasing) return;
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
          FirebaseAuth.instance.currentUser?.uid != uid) {
        return;
      }
      final receipt = result.receipt;
      widget.onPurchaseSuccess?.call();
      MomentsService.refreshTicker.value++;
      final host = Navigator.of(context).overlay!.context;
      Navigator.pop(context);
      if (!host.mounted) return;
      await showPurchaseSuccessDialog(
        context: host,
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
      if (mounted) {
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
  final checkout = await service.purchaseMediaWithStripe(
    immediateDelivery: accepted,
    userId: userId,
    media: media,
    occurrence: occurrence,
  );
  if (checkout == null || FirebaseAuth.instance.currentUser?.uid != userId) {
    return null;
  }
  final url = checkout.url;
  Map<String, dynamic>? receipt;
  if (url == null) {
    receipt = await service.stripeReceipt(userId, checkout.sessionId);
  } else if (context.mounted) {
    receipt = await showDialog<Map<String, dynamic>>(
      context: context,
      barrierDismissible: false,
      builder: (_) => _StripeCheckoutDialog(
        checkoutUrl: url,
        userId: userId,
        sessionId: checkout.sessionId,
      ),
    );
  }
  if (FirebaseAuth.instance.currentUser?.uid != userId) return null;
  final issue = MediaCardPaymentIssue.fromReceipt(receipt);
  if (issue != null) throw issue;
  if (receipt == null &&
      checkout.orderKey != null &&
      await service.cancelCheckout(checkout.orderKey!, checkout.sessionId)) {
    receipt = await service.stripeReceipt(userId, checkout.sessionId);
  }
  return receipt == null
      ? null
      : (sessionId: checkout.sessionId, receipt: receipt);
}

/// Stripe Checkout Dialog mit iframe
class _StripeCheckoutDialog extends StatefulWidget {
  final String checkoutUrl;
  final String userId;
  final String sessionId;

  const _StripeCheckoutDialog({
    required this.checkoutUrl,
    required this.userId,
    required this.sessionId,
  });
  @override
  State<_StripeCheckoutDialog> createState() => _StripeCheckoutDialogState();
}

class _StripeCheckoutDialogState extends State<_StripeCheckoutDialog> {
  StreamSubscription<dynamic>? _messages;
  StreamSubscription<Map<String, dynamic>>? _receipt;
  Timer? _retry;
  bool _verifying = false;

  @override
  void initState() {
    super.initState();
    if (web.isWeb) {
      _createIframe();
      _messages = web.windowMessages().listen((event) {
        if (!mounted || event.origin != Uri.base.origin) return;
        if (event.data.toString() == 'stripe-cancel') {
          Navigator.pop(context);
        } else if (event.data.toString() ==
            'stripe-success:${widget.sessionId}') {
          _verifyPayment();
        }
      });
    }
  }

  @override
  void dispose() {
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
                    onPressed: () => Navigator.pop(context),
                  ),
                ],
              ),
            ),
            // Web (Browser): iframe, Mobile (iOS/Android): InAppWebView
            Expanded(
              child: web.isWeb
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

  Future<void> _verifyPayment() async {
    if (_verifying) return;
    _verifying = true;
    await MediaCheckoutReturn.remember(widget.sessionId);
    if (!mounted || FirebaseAuth.instance.currentUser?.uid != widget.userId) {
      return;
    }
    _receipt = MediaPurchaseService()
        .stripeReceipts(widget.userId, widget.sessionId)
        .listen(
          (receipt) async {
            if (!mounted ||
                FirebaseAuth.instance.currentUser?.uid != widget.userId) {
              return;
            }
            final first = await MediaCheckoutReturn.confirm(widget.sessionId);
            if (mounted &&
                FirebaseAuth.instance.currentUser?.uid == widget.userId) {
              Navigator.pop(context, first ? receipt : null);
            }
          },
          onError: (Object error) {
            if (!mounted ||
                FirebaseAuth.instance.currentUser?.uid != widget.userId) {
              return;
            }
            _verifying = false;
            _retry = Timer(const Duration(seconds: 30), _verifyPayment);
          },
          cancelOnError: true,
        );
  }

  bool _maybeHandleSuccess(String value) {
    final uri = Uri.tryParse(value);
    if (uri == null) return false;
    if (value.contains('cancelled=true')) {
      if (mounted && !_verifying) Navigator.pop(context);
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
