import 'dart:async';
import 'package:flutter/material.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:provider/provider.dart';
import '../services/localization_service.dart';
import '../theme/app_theme.dart';

/// Credits Shop Screen - Kaufe Credits für bequeme Zahlungen
class CreditsShopScreen extends StatefulWidget {
  const CreditsShopScreen({super.key});

  @override
  State<CreditsShopScreen> createState() => _CreditsShopScreenState();
}

class _CreditsShopScreenState extends State<CreditsShopScreen>
    with WidgetsBindingObserver {
  bool _subscriptionBusy = false;
  StreamSubscription<User?>? _accounts;
  int _accountVersion = 0;
  Map<String, dynamic> _subscription = {};
  bool _checkoutBusy = false;
  String _currency = '€'; // € oder $
  List<Map<String, dynamic>> _creditPackages = [];
  bool _catalogError = false;

  Future<void> _refreshPackages() async {
    try {
      final response = await FirebaseFunctions.instance
          .httpsCallable('promotionAction')
          .call({'action': 'prices'});
      final packs = (response.data['values']['packages'] as List)
          .map((e) => Map<String, dynamic>.from(e as Map))
          .toList();
      if (mounted) {
        setState(() {
          _creditPackages = packs;
          _catalogError = false;
        });
      }
    } catch (_) {
      if (mounted) setState(() => _catalogError = true);
    }
  }

  double _exchangeRate = 1.10; // EUR -> USD (wird live aktualisiert)
  // ignore: unused_field
  bool _loadingExchangeRate = false;
  Widget _gmbcSpinner({double size = 32, double strokeWidth = 3}) {
    return SizedBox(
      width: size,
      height: size,
      child: ShaderMask(
        blendMode: BlendMode.srcIn,
        shaderCallback: (bounds) => const LinearGradient(
          colors: [Color(0xFFE91E63), AppColors.lightBlue, Color(0xFF00E5FF)],
          stops: [0.0, 0.5, 1.0],
        ).createShader(Rect.fromLTWH(0, 0, bounds.width, bounds.height)),
        child: CircularProgressIndicator(
          strokeWidth: strokeWidth,
          valueColor: const AlwaysStoppedAnimation<Color>(Colors.white),
        ),
      ),
    );
  }

  Future<void> _manageSubscription(String action, {String? plan}) async {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    final version = _accountVersion;
    bool sameAccount() =>
        _accountVersion == version &&
        FirebaseAuth.instance.currentUser?.uid == uid;
    if (_subscriptionBusy || !mounted || uid == null) return;
    setState(() => _subscriptionBusy = true);
    try {
      final result = await FirebaseFunctions.instance
          .httpsCallable('manageCreditSubscription')
          .call({
            'action': action,
            'plan': ?plan,
            if (action == 'cancel') 'orderId': _subscription['orderId'],
          });
      if (!mounted || !sameAccount()) return;
      final state = Map<String, dynamic>.from(result.data as Map);
      setState(() => _subscription = state);
      if (state['url'] case final String url) {
        if (!await launchUrl(
          Uri.parse(url),
          mode: LaunchMode.externalApplication,
        )) {
          throw StateError('Checkout');
        }
      }
    } catch (_) {
      if (!mounted || !sameAccount()) return;
      if (action == 'status') {
        setState(() => _subscription = {'status': 'error'});
      }
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            context.read<LocalizationService>().t('shop.subscriptionError'),
          ),
        ),
      );
    } finally {
      if (mounted && sameAccount()) setState(() => _subscriptionBusy = false);
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _manageSubscription('status');
  }

  @override
  void dispose() {
    _accounts?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  Future<void> _cancelSubscription() async {
    final version = _accountVersion;
    final order = _subscription['orderId'];
    final loc = context.read<LocalizationService>();
    final message = _subscription['status'] == 'open'
        ? loc.t('buttons.cancel')
        : loc.t('shop.cancelSubscription');
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(message),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: Text(MaterialLocalizations.of(context).cancelButtonLabel),
          ),
          TextButton(
            onPressed: () => Navigator.pop(context, true),
            child: Text(MaterialLocalizations.of(context).okButtonLabel),
          ),
        ],
      ),
    );
    if (confirmed == true &&
        mounted &&
        version == _accountVersion &&
        order == _subscription['orderId']) {
      await _manageSubscription('cancel');
    }
  }

  Widget _buildSubscriptionCard(String plan, int euros, int credits) {
    final loc = context.watch<LocalizationService>();
    final status = _subscription['status'],
        selected = _subscription['plan'] == plan;
    final active =
        selected &&
        (status == 'active' ||
            status == 'ending' ||
            status == 'paymentPending');
    final open = selected && status == 'open';
    final paymentPending = selected && _subscription['paymentPending'] == true;

    final labels = MaterialLocalizations.of(context);
    final end = _subscription['periodEnd'];
    return Card(
      color: const Color(0xFF1A1A1A),
      child: Column(
        children: [
          ListTile(
            leading: Icon(
              paymentPending
                  ? Icons.pending_actions
                  : active
                  ? Icons.check_circle
                  : Icons.workspace_premium,
              color: AppColors.lightBlue,
            ),
            title: Text(
              loc.t(plan == 'year' ? 'shop.yearly' : 'shop.monthly'),
              style: const TextStyle(color: Colors.white),
            ),
            subtitle: Text(
              '$credits Credits',
              style: const TextStyle(color: Colors.white70),
            ),
            trailing: Text(
              '$euros €',
              style: const TextStyle(
                color: Colors.white,
                fontWeight: FontWeight.bold,
              ),
            ),
          ),
          if (paymentPending)
            Text(
              loc.t('shop.paymentPending'),
              style: const TextStyle(color: Colors.amber),
            ),
          if (open || (active && status != 'ending'))
            Align(
              alignment: Alignment.centerRight,
              child: TextButton(
                onPressed: _subscriptionBusy ? null : _cancelSubscription,
                child: Text(
                  open
                      ? labels.cancelButtonLabel
                      : loc.t('shop.cancelSubscription'),
                ),
              ),
            ),
          if (selected && status == 'ending' && end is int)
            Padding(
              padding: const EdgeInsets.all(8),
              child: Text(
                loc.t(
                  'shop.endsOn',
                  params: {
                    'date': labels.formatMediumDate(
                      DateTime.fromMillisecondsSinceEpoch(end * 1000),
                    ),
                  },
                ),
                style: const TextStyle(color: Colors.white70),
              ),
            ),
        ],
      ),
    );
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _accounts = FirebaseAuth.instance.authStateChanges().listen((user) {
      if (!mounted) return;
      setState(() {
        _accountVersion++;
        _subscription = {};
        _subscriptionBusy = false;
        _checkoutBusy = false;
      });
      if (user != null) _manageSubscription('status');
    });
    _fetchExchangeRate();
    _refreshPackages();

    // Check für Success/Cancel Parameter (nach Stripe Redirect)
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _checkStripeResult();
    });
  }

  /// Prüft ob Stripe Success/Cancel Parameter vorhanden sind
  void _checkStripeResult() {
    try {
      final uri = Uri.base;
      final success = uri.queryParameters['success'] == 'true';
      final cancelled = uri.queryParameters['cancelled'] == 'true';
      final sessionId = uri.queryParameters['session_id'];
      if (!success && !cancelled) return;

      if (cancelled) {
        if (!mounted) return;
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(const SnackBar(content: Text('Zahlung abgebrochen.')));
        return;
      }

      if (success && sessionId != null && sessionId.isNotEmpty) {
        Navigator.pushReplacementNamed(
          context,
          '/payment-overview',
          arguments: {'sessionId': sessionId},
        );
      }
    } catch (_) {}
  }

  // Erfolg-Dialog wird nur in "Zahlungen & Credits" angezeigt

  /// Holt aktuellen EUR/USD Wechselkurs
  Future<void> _fetchExchangeRate() async {
    setState(() => _loadingExchangeRate = true);
    try {
      // FEHLT NOCH: API-Call für aktuellen Wechselkurs
      // final response = await http.get(
      //   Uri.parse('https://api.exchangerate-api.com/v4/latest/EUR'),
      // );
      // final data = json.decode(response.body);
      // _exchangeRate = data['rates']['USD'];

      // PLACEHOLDER: Standard-Kurs
      _exchangeRate = 1.10; // 1 EUR = 1.10 USD
    } catch (e) {
      debugPrint('Fehler beim Laden des Wechselkurses: $e');
      _exchangeRate = 1.10; // Fallback
    } finally {
      if (mounted) {
        setState(() => _loadingExchangeRate = false);
      }
    }
  }

  double _displayCents(int cents) =>
      (cents * (_currency == '\$' ? _exchangeRate : 1)).round() / 100;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Colors.black,
      appBar: AppBar(
        backgroundColor: Colors.black,
        elevation: 0,
        leading: IconButton(
          icon: const Icon(Icons.arrow_back, color: Colors.white),
          onPressed: () => Navigator.pop(context),
        ),
        title: Row(
          children: [
            ShaderMask(
              shaderCallback: (bounds) => LinearGradient(
                colors: [
                  Color(0xFFE91E63), // Magenta
                  AppColors.lightBlue, // Blue
                  Color(0xFF00E5FF), // Cyan
                ],
                stops: [0.0, 0.5, 1.0],
              ).createShader(bounds),
              child: const Icon(Icons.diamond, size: 28, color: Colors.white),
            ),
            const SizedBox(width: 12),
            const Flexible(
              child: Text(
                'Credits kaufen',
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  color: Colors.white,
                  fontSize: 20,
                  fontWeight: FontWeight.bold,
                ),
              ),
            ),
          ],
        ),
      ),
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(24),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            // Erklärung: Warum Credits?
            _buildExplanationCard(),
            const SizedBox(height: 32),

            if (_subscriptionBusy) const LinearProgressIndicator(),
            if (_subscription['status'] == 'error')
              IconButton(
                onPressed: () => _manageSubscription('status'),
                icon: const Icon(Icons.refresh),
                tooltip: MaterialLocalizations.of(
                  context,
                ).refreshIndicatorSemanticLabel,
              ),
            if (_subscription['plan'] == 'year')
              _buildSubscriptionCard('year', 108, 12000),
            if (_subscription['plan'] == 'month')
              _buildSubscriptionCard('month', 10, 1000),
            const SizedBox(height: 32),
            _buildCurrencySelector(),
            const SizedBox(height: 24),

            // Einmalige Credit-Pakete
            const Text(
              'Einmalige Credits:',
              style: TextStyle(
                color: Colors.white,
                fontSize: 18,
                fontWeight: FontWeight.bold,
              ),
            ),
            const SizedBox(height: 16),
            if (_catalogError)
              IconButton(
                onPressed: _refreshPackages,
                icon: const Icon(Icons.refresh),
              ),
            if (!_catalogError && _creditPackages.isEmpty)
              const LinearProgressIndicator(),
            ..._creditPackages.map(_buildCreditPackageCard),

            const SizedBox(height: 32),

            // Info: Stripe-Gebühr
            if (_creditPackages.isNotEmpty) _buildStripeInfoCard(),
          ],
        ),
      ),
    );
  }

  /// Erklärung: Warum Credits kaufen?
  Widget _buildExplanationCard() {
    return Container(
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        gradient: const LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [
            Color(0xFFE91E63), // Magenta
            AppColors.lightBlue, // Blue
            Color(0xFF00E5FF), // Cyan
          ],
          stops: [0.0, 0.5, 1.0],
        ),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Row(
            children: [
              Icon(Icons.diamond, color: Colors.white, size: 28),
              SizedBox(width: 12),
              Flexible(
                child: Text(
                  'Warum Credits?',
                  style: TextStyle(
                    color: Colors.white,
                    fontSize: 20,
                    fontWeight: FontWeight.bold,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 16),
          _buildBulletPoint('Keine Transaktionsgebühren pro Kauf'),
          const SizedBox(height: 8),
          _buildBulletPoint('Schnelle Zahlung ohne erneute Stripe-Gebühr'),
          const SizedBox(height: 8),
          _buildBulletPoint('Mehr Geld für dich – spare Gebühren!'),
          const SizedBox(height: 8),
          _buildBulletPoint('Sicher & bequem im Chat/Avatar zahlen'),
          const SizedBox(height: 16),
          Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: Colors.white.withValues(alpha: 0.2),
              borderRadius: BorderRadius.circular(8),
            ),
            child: Text(
              context.watch<LocalizationService>().t('shop.cardThreshold'),
              style: const TextStyle(
                color: Colors.white,
                fontSize: 13,
                height: 1.4,
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildBulletPoint(String text) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const SizedBox(width: 8),
        Expanded(
          child: Text(
            text,
            style: const TextStyle(
              color: Colors.white,
              fontSize: 15,
              height: 1.4,
            ),
          ),
        ),
      ],
    );
  }

  /// Währungsauswahl: € oder $
  Widget _buildCurrencySelector() {
    return Row(
      children: [
        const Text(
          'Währung:',
          style: TextStyle(color: Colors.white70, fontSize: 16),
        ),
        const SizedBox(width: 16),
        _buildCurrencyChip('€'),
        const SizedBox(width: 12),
        _buildCurrencyChip('\$'),
      ],
    );
  }

  Widget _buildCurrencyChip(String currency) {
    final isSelected = _currency == currency;
    return GestureDetector(
      onTap: () => setState(() => _currency = currency),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 12),
        decoration: BoxDecoration(
          gradient: isSelected
              ? LinearGradient(
                  colors: [
                    Color(0xFFE91E63),
                    AppColors.lightBlue,
                    Color(0xFF00E5FF),
                  ],
                )
              : null,
          color: isSelected ? null : Colors.white.withValues(alpha: 0.1),
          borderRadius: BorderRadius.circular(24),
          border: Border.all(
            color: isSelected ? Colors.transparent : Colors.white30,
            width: 1,
          ),
        ),
        child: Text(
          currency,
          style: TextStyle(
            color: Colors.white,
            fontSize: 18,
            fontWeight: isSelected ? FontWeight.bold : FontWeight.normal,
          ),
        ),
      ),
    );
  }

  /// Credit-Paket-Karte
  Widget _buildCreditPackageCard(Map<String, dynamic> pack) {
    final credits = pack['credits'] as int;
    final euroAmount = pack['cents'] as int;
    final price = _displayCents(euroAmount);
    final totalPrice = _displayCents(
      (euroAmount * (100 - (pack['discount'] as int)) / 100).round(),
    );
    final currencySymbol = _currency;

    return Container(
      margin: const EdgeInsets.only(bottom: 16),
      decoration: BoxDecoration(
        color: const Color(0xFF1A1A1A),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(
          color: Colors.white.withValues(alpha: 0.1),
          width: 1,
        ),
      ),
      child: Material(
        color: Colors.transparent,
        child: InkWell(
          borderRadius: BorderRadius.circular(12),
          onTap: _checkoutBusy
              ? null
              : () => _purchaseCredits(euroAmount, credits, price, totalPrice),
          child: Padding(
            padding: const EdgeInsets.all(20),
            child: Row(
              children: [
                // Credit-Icon + Anzahl
                Container(
                  padding: const EdgeInsets.all(16),
                  decoration: BoxDecoration(
                    gradient: LinearGradient(
                      colors: [
                        Color(0xFFE91E63),
                        AppColors.lightBlue,
                        Color(0xFF00E5FF),
                      ],
                    ),
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: Row(
                    children: [
                      const Icon(Icons.diamond, color: Colors.white, size: 24),
                      const SizedBox(width: 8),
                      Text(
                        '$credits',
                        style: const TextStyle(
                          color: Colors.white,
                          fontSize: 24,
                          fontWeight: FontWeight.bold,
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: 20),
                // Preis-Info
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        '${price.toStringAsFixed(2)} $currencySymbol',
                        style: const TextStyle(
                          color: Colors.white,
                          fontSize: 22,
                          fontWeight: FontWeight.bold,
                        ),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        'Gesamt: ${totalPrice.toStringAsFixed(2)} $currencySymbol',
                        style: TextStyle(
                          color: Colors.white.withValues(alpha: 0.6),
                          fontSize: 13,
                        ),
                      ),
                    ],
                  ),
                ),
                // Pfeil
                Icon(
                  Icons.arrow_forward_ios,
                  color: Colors.white.withValues(alpha: 0.4),
                  size: 20,
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  /// Stripe-Gebühr Info
  Widget _buildStripeInfoCard() {
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: Colors.white.withValues(alpha: 0.05),
        borderRadius: BorderRadius.circular(8),
        border: Border.all(
          color: Colors.white.withValues(alpha: 0.1),
          width: 1,
        ),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(
            Icons.info_outline,
            color: Colors.white.withValues(alpha: 0.7),
            size: 20,
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Text(
              context.watch<LocalizationService>().t('campaign.creditValue'),
              style: TextStyle(
                color: Colors.white.withValues(alpha: 0.7),
                fontSize: 12,
                height: 1.5,
              ),
            ),
          ),
        ],
      ),
    );
  }

  /// Kaufe Credits
  Future<void> _purchaseCredits(
    int euroAmount,
    int credits,
    double price,
    double totalPrice,
  ) async {
    if (_checkoutBusy) return;
    final buyer = FirebaseAuth.instance.currentUser?.uid;
    if (buyer == null) return;
    final version = _accountVersion;
    setState(() => _checkoutBusy = true);
    bool answered = false;
    try {
      final confirmed = await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
          backgroundColor: const Color(0xFF1A1A1A),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(12),
          ),
          title: Row(
            children: [
              ShaderMask(
                shaderCallback: (bounds) => LinearGradient(
                  colors: [
                    Color(0xFFE91E63),
                    AppColors.lightBlue,
                    Color(0xFF00E5FF),
                  ],
                ).createShader(bounds),
                child: const Icon(Icons.diamond, size: 28, color: Colors.white),
              ),
              const SizedBox(width: 12),
              const Text(
                'Credits kaufen',
                style: TextStyle(color: Colors.white, fontSize: 18),
              ),
            ],
          ),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                'Du kaufst:',
                style: TextStyle(
                  color: Colors.white.withValues(alpha: 0.7),
                  fontSize: 14,
                ),
              ),
              const SizedBox(height: 12),
              Row(
                children: [
                  const Icon(Icons.diamond, color: Colors.white, size: 20),
                  const SizedBox(width: 8),
                  Text(
                    '$credits Credits',
                    style: const TextStyle(
                      color: Colors.white,
                      fontSize: 18,
                      fontWeight: FontWeight.bold,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 16),
              Divider(color: Colors.white.withValues(alpha: 0.2)),
              const SizedBox(height: 16),
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Text(
                    'Preis:',
                    style: TextStyle(
                      color: Colors.white.withValues(alpha: 0.7),
                      fontSize: 14,
                    ),
                  ),
                  Text(
                    '${price.toStringAsFixed(2)} $_currency',
                    style: const TextStyle(color: Colors.white, fontSize: 16),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Text(
                    context.read<LocalizationService>().t('campaign.discount'),
                    style: TextStyle(
                      color: Colors.white.withValues(alpha: 0.7),
                      fontSize: 14,
                    ),
                  ),
                  Text(
                    '${(price - totalPrice).toStringAsFixed(2)} $_currency',
                    style: const TextStyle(color: Colors.white, fontSize: 16),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              Divider(color: Colors.white.withValues(alpha: 0.2)),
              const SizedBox(height: 8),
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  const Text(
                    'Gesamt:',
                    style: TextStyle(
                      color: Colors.white,
                      fontSize: 16,
                      fontWeight: FontWeight.bold,
                    ),
                  ),
                  Text(
                    '${totalPrice.toStringAsFixed(2)} $_currency',
                    style: const TextStyle(
                      color: Colors.white,
                      fontSize: 18,
                      fontWeight: FontWeight.bold,
                    ),
                  ),
                ],
              ),
            ],
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context),
              child: Text(
                'Abbrechen',
                style: TextStyle(color: Colors.white.withValues(alpha: 0.7)),
              ),
            ),
            ElevatedButton(
              onPressed: () {
                if (answered) return;
                answered = true;
                Navigator.pop(context, true);
              },
              style: ElevatedButton.styleFrom(
                backgroundColor: AppColors.lightBlue,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(8),
                ),
              ),
              child: const Text('Jetzt kaufen'),
            ),
          ],
        ),
      );
      if (confirmed == true && mounted && version == _accountVersion) {
        if (FirebaseAuth.instance.currentUser?.uid != buyer) return;
        await _startStripeCheckout(
          euroAmount,
          credits,
          totalPrice,
          buyer,
          version,
        );
      }
    } finally {
      if (mounted && version == _accountVersion) {
        setState(() => _checkoutBusy = false);
      }
    }
  }

  /// Startet Stripe-Checkout via Cloud Function
  Future<void> _startStripeCheckout(
    int euroAmount,
    int credits,
    double totalPrice,
    String uid,
    int version,
  ) async {
    bool currentBuyer() =>
        mounted &&
        version == _accountVersion &&
        FirebaseAuth.instance.currentUser?.uid == uid;
    final nav = Navigator.of(context, rootNavigator: true);
    final loading = DialogRoute<void>(
      context: context,
      barrierDismissible: false,
      builder: (context) => Center(child: _gmbcSpinner()),
    );
    nav.push(loading);
    try {
      // Cloud Function aufrufen
      final functions = FirebaseFunctions.instance;
      final callable = functions.httpsCallable('createCreditsCheckoutSession');

      final currency = _currency == '€' ? 'eur' : 'usd';
      final prefs = await SharedPreferences.getInstance();
      final db = FirebaseFirestore.instance;
      final key =
          'credits.checkout.cent.${db.app.options.projectId}.$uid.$currency.$credits.${(totalPrice * 100).round()}';
      final requestId = prefs.getString(key) ?? db.collection('users').doc().id;
      if (!currentBuyer() ||
          !await prefs.setString(key, requestId) ||
          !currentBuyer()) {
        throw StateError('Checkout unavailable');
      }
      Future<void> release() async {
        if (prefs.getString(key) == requestId) await prefs.remove(key);
      }

      final result = await callable.call({
        'expectedBuyerId': uid,
        'amount': (totalPrice * 100).round(),
        'currency': currency,
        'credits': credits,
        'requestId': requestId,
      });

      // Loading schließen
      if (loading.isActive) nav.removeRoute(loading);
      if (!currentBuyer()) return;

      if (result.data['status'] == 'complete' ||
          result.data['status'] == 'expired') {
        await release();
        if (!currentBuyer()) return;
        if (mounted && result.data['status'] == 'complete') {
          nav.pushNamed(
            '/payment-overview',
            arguments: {'sessionId': result.data['sessionId']},
          );
        } else if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text(
                context.read<LocalizationService>().t('training.failed'),
              ),
            ),
          );
        }
        return;
      }
      if (result.data['status'] == 'pending') {
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text(
                context.read<LocalizationService>().t('shop.paymentPending'),
              ),
            ),
          );
        }
        return;
      }
      final checkoutUrl = result.data['url'] as String?;
      if (checkoutUrl == null) {
        throw Exception('Keine Checkout-URL erhalten');
      }

      // Stripe Checkout öffnen (External Browser)
      final uri = Uri.parse(checkoutUrl);
      if (await canLaunchUrl(uri)) {
        if (!currentBuyer()) return;
        if (!await launchUrl(uri, mode: LaunchMode.externalApplication)) {
          throw StateError('Checkout');
        }
        await release();

        // Info für User
        if (!mounted || !currentBuyer()) return;
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: const Text(
              '💳 Stripe Checkout geöffnet...\n\n'
              'Nach erfolgreicher Zahlung werden deine Credits automatisch gutgeschrieben. '
              'Kehre danach zur App zurück!',
            ),
            backgroundColor: AppColors.lightBlue,
            duration: const Duration(seconds: 8),
            action: SnackBarAction(
              label: 'OK',
              textColor: Colors.white,
              onPressed: () {},
            ),
          ),
        );
      } else {
        throw Exception('Kann Checkout-URL nicht öffnen');
      }
    } catch (_) {
      // Loading schließen falls noch offen
      if (loading.isActive) nav.removeRoute(loading);

      if (!mounted || !currentBuyer()) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            context.read<LocalizationService>().t(
              'creatorAd.checkoutUnavailable',
            ),
          ),
          backgroundColor: Colors.red,
          duration: const Duration(seconds: 5),
        ),
      );
    }
  }
}
