import 'dart:async';
import 'package:flutter/material.dart';
import 'package:firebase_auth/firebase_auth.dart';
import '../widgets/confirmed_account_profile.dart';
import '../theme/app_theme.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:cloud_functions/cloud_functions.dart';
import '../models/user_profile.dart';
import 'transactions_screen.dart';
import 'circles_screen.dart';
import '../widgets/storage_plan_card.dart';
import 'package:provider/provider.dart';
import '../services/localization_service.dart';
import '../services/owner_start_session.dart';

/// Zahlungs-Übersicht: Credits, Transaktionen, Zahlungsmethoden, Warenkorb
class PaymentOverviewScreen extends StatefulWidget {
  const PaymentOverviewScreen({super.key});

  @override
  State<PaymentOverviewScreen> createState() => _PaymentOverviewScreenState();
}

class _PaymentOverviewScreenState extends State<PaymentOverviewScreen> {
  bool _checkingReturn = false;
  OwnerLogin? _returnBuyer;
  StreamSubscription<User?>? _accounts;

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

  @override
  void initState() {
    super.initState();
    _accounts = FirebaseAuth.instance.authStateChanges().listen((user) {
      if (!mounted) return;
      setState(() {});
      if (user == null) return;
      _checkSuccessArgOrUrl();
    });
  }

  @override
  void dispose() {
    _accounts?.cancel();
    super.dispose();
  }

  Future<void> _checkSuccessArgOrUrl() async {
    if (_checkingReturn) return;
    final buyer = currentOwnerLogin();
    if (buyer == null) return;
    final args = ModalRoute.of(context)?.settings.arguments as Map?;
    final uri = Uri.base;
    final sessionId =
        args?['sessionId'] as String? ??
        (uri.queryParameters['success'] == 'true'
            ? uri.queryParameters['session_id']
            : null);
    if (sessionId == null || sessionId.isEmpty) return;
    _returnBuyer ??= buyer;
    if (_returnBuyer != buyer) return;
    _checkingReturn = true;
    try {
      final prefs = await SharedPreferences.getInstance();
      final key = 'stripe_return:${buyer.uid}:$sessionId';
      if (prefs.getBool(key) == true ||
          !mounted ||
          currentOwnerLogin() != buyer) {
        return;
      }
      if (await _showSuccessDialog(sessionId, buyer) &&
          mounted &&
          currentOwnerLogin() == buyer) {
        await prefs.setBool(key, true);
      }
    } finally {
      _checkingReturn = false;
    }
  }

  Future<bool> _showSuccessDialog(String sessionId, OwnerLogin buyer) async {
    try {
      final fns = FirebaseFunctions.instanceFor(region: 'us-central1');
      final fn = fns.httpsCallable('getCreditsCheckoutDetails');
      final res = await fn.call({'sessionId': sessionId});
      final data = Map<String, dynamic>.from(res.data as Map);
      final credits = data['credits'] as int? ?? 0;
      final amountTotal = (data['amountTotal'] as int? ?? 0) / 100.0;
      final currency = (data['currency'] as String? ?? 'eur').toUpperCase();
      if (!mounted || currentOwnerLogin() != buyer) {
        return false;
      }
      final refund = data['packageRefundStatus'];
      if (refund == 'refunded' || refund == 'refund_review') {
        final loc = context.read<LocalizationService>();
        final message = loc.t(
          refund == 'refunded'
              ? 'creatorAd.refunded'
              : 'creatorAd.refundReview',
        );
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(message)));
        return refund == 'refunded';
      }
      final navigator = Navigator.of(context, rootNavigator: true);
      final loc = context.read<LocalizationService>();
      final receipt = DialogRoute<void>(
        context: context,
        themes: InheritedTheme.capture(from: context, to: navigator.context),
        builder: (context) => currentOwnerLogin() != buyer
            ? const SizedBox.shrink()
            : AlertDialog(
                backgroundColor: const Color(0xFF1A1A1A),
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(12),
                ),
                title: Row(
                  children: [
                    Icon(Icons.check_circle, color: Colors.white, size: 28),
                    SizedBox(width: 12),
                    Flexible(
                      child: Text(
                        loc.t('payment.success'),
                        style: const TextStyle(
                          color: Colors.white,
                          fontSize: 18,
                        ),
                      ),
                    ),
                  ],
                ),
                content: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      '${loc.t('campaignShop.creditUnit')}: $credits',
                      style: const TextStyle(color: Colors.white, fontSize: 16),
                    ),
                    const SizedBox(height: 8),
                    Text(
                      '${loc.t('payment.amount')}: ${amountTotal.toStringAsFixed(2)} $currency',
                      style: const TextStyle(color: Colors.white70),
                    ),
                  ],
                ),
                actions: [
                  TextButton(
                    onPressed: () => Navigator.pop(context),
                    child: Text(loc.t('avatars.details.ok')),
                  ),
                ],
              ),
      );
      // The root dialog can outlive the overview that opened it.
      final closed = navigator.push(receipt);
      final session = FirebaseAuth.instance.authStateChanges().listen((user) {
        if (ownerLoginFor(user) != buyer && receipt.isActive) {
          navigator.removeRoute(receipt);
        }
      });
      try {
        await closed;
        return mounted && currentOwnerLogin() == buyer;
      } finally {
        unawaited(session.cancel());
      }
    } catch (_) {
      if (!mounted || currentOwnerLogin() != buyer) {
        return false;
      }
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            context.read<LocalizationService>().t('training.pending'),
          ),
          action: SnackBarAction(
            label: MaterialLocalizations.of(
              context,
            ).refreshIndicatorSemanticLabel,
            onPressed: _checkSuccessArgOrUrl,
          ),
        ),
      );
      return false;
    }
  }

  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();
    return Scaffold(
      backgroundColor: Colors.black,
      appBar: AppBar(
        backgroundColor: Colors.black,
        elevation: 0,
        leading: IconButton(
          icon: const Icon(Icons.arrow_back, color: Colors.white),
          onPressed: () => Navigator.pop(context),
        ),
        title: Text(
          loc.t('payment.overview'),
          style: TextStyle(color: Colors.white, fontSize: 20),
        ),
      ),
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(24),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (FirebaseAuth.instance.currentUser?.uid case final String uid)
              GhostBalance(key: ValueKey(uid), uid: uid),
            // Credits-Übersicht
            if (FirebaseAuth.instance.currentUser?.uid case final String uid)
              ConfirmedAccountProfile(
                uid: uid,
                builder: (context, snapshot) {
                  if (snapshot.hasError) {
                    return Text(
                      context.watch<LocalizationService>().t(
                        'wallet.unavailable',
                      ),
                    );
                  }
                  final doc = snapshot.data;
                  if (doc == null) return Center(child: _gmbcSpinner());
                  final data = doc.data();
                  return _buildCreditsCard(
                    data == null
                        ? null
                        : UserProfile.fromMap({...data, 'uid': uid}),
                  );
                },
              )
            else
              _buildCreditsCard(null),
            const SizedBox(height: 24),

            if (FirebaseAuth.instance.currentUser?.uid
                case final String uid) ...[
              StoragePlanCard(key: ValueKey(('storagePlan', uid)), uid: uid),
              const SizedBox(height: 16),
            ],
            // Haupt-Aktionen
            _buildActionCard(
              icon: Icons.diamond,
              title: loc.t('campaignShop.buyCredits'),
              subtitle: loc.t('payment.buy'),
              onTap: () {
                Navigator.pushNamed(context, '/credits-shop');
              },
            ),
            const SizedBox(height: 16),

            _buildActionCard(
              icon: Icons.receipt_long,
              title: loc.t('payment.history'),
              subtitle: loc.t('payment.purchases'),
              onTap: () {
                Navigator.push(
                  context,
                  MaterialPageRoute(
                    builder: (context) => const TransactionsScreen(),
                  ),
                );
              },
            ),
            const SizedBox(height: 16),

            _buildActionCard(
              icon: Icons.payment,
              title: context.watch<LocalizationService>().t(
                'menu.paymentMethods',
              ),
              subtitle: context.watch<LocalizationService>().t(
                'profile.paymentSettings',
              ),
              onTap: () => Navigator.pushNamed(context, '/payment-methods'),
            ),
            const SizedBox(height: 16),

            // _buildActionCard(
            //   icon: Icons.shopping_cart,
            //   title: 'Warenkorb',
            //   subtitle: 'Vorgemerkte Medien (0)',
            //   onTap: () {
            //     // FEHLT NOCH Warenkorb-Screen
            //     ScaffoldMessenger.of(context).showSnackBar(
            //       const SnackBar(content: Text('Warenkorb folgt bald')),
            //     );
            //   },
            // ),
          ],
        ),
      ),
    );
  }

  /// Credits-Übersichtskarte
  Widget _buildCreditsCard(UserProfile? profile) {
    final loc = context.read<LocalizationService>();
    final credits = profile?.credits ?? 0;
    final earned = profile?.creditsEarned ?? 0;
    final spent = profile?.creditsSpent ?? 0;

    return Container(
      padding: const EdgeInsets.all(24),
      decoration: BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [
            Color(0xFFE91E63), // Magenta
            AppColors.lightBlue, // Blue
            Color(0xFF00E5FF), // Cyan
          ],
        ),
        borderRadius: BorderRadius.circular(16),
      ),
      child: Column(
        children: [
          Row(
            children: [
              const Icon(Icons.diamond, color: Colors.white, size: 32),
              const SizedBox(width: 12),
              Text(
                loc.t('payment.balance'),
                style: TextStyle(
                  color: Colors.white,
                  fontSize: 20,
                  fontWeight: FontWeight.bold,
                ),
              ),
            ],
          ),
          const SizedBox(height: 24),

          // Verfügbare Credits (groß)
          Text(
            '$credits',
            style: const TextStyle(
              color: Colors.white,
              fontSize: 56,
              fontWeight: FontWeight.bold,
            ),
          ),
          const SizedBox(height: 8),
          Text(
            loc.t('media.available').replaceFirst(RegExp(r'[:：]$'), ''),
            style: TextStyle(color: Colors.white, fontSize: 16),
          ),

          const SizedBox(height: 24),
          Divider(color: Colors.white.withValues(alpha: 0.3)),
          const SizedBox(height: 16),

          // Statistiken
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceAround,
            children: [
              _buildCreditStat(loc.t('payment.spent'), spent),
              Container(
                width: 1,
                height: 40,
                color: Colors.white.withValues(alpha: 0.3),
              ),
              _buildCreditStat(loc.t('payment.earned'), earned),
            ],
          ),
        ],
      ),
    );
  }

  Widget _buildCreditStat(String label, int value) {
    return Column(
      children: [
        Text(
          '$value',
          style: const TextStyle(
            color: Colors.white,
            fontSize: 24,
            fontWeight: FontWeight.bold,
          ),
        ),
        const SizedBox(height: 4),
        Text(
          label,
          style: TextStyle(
            color: Colors.white.withValues(alpha: 0.8),
            fontSize: 12,
          ),
        ),
      ],
    );
  }

  /// Aktions-Karte
  Widget _buildActionCard({
    required IconData icon,
    required String title,
    required String subtitle,
    required VoidCallback onTap,
  }) {
    return Container(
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
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.all(20),
            child: Row(
              children: [
                Container(
                  padding: const EdgeInsets.all(12),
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
                  child: Icon(icon, color: Colors.white, size: 28),
                ),
                const SizedBox(width: 16),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        title,
                        style: const TextStyle(
                          color: Colors.white,
                          fontSize: 18,
                          fontWeight: FontWeight.bold,
                        ),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        subtitle,
                        style: TextStyle(
                          color: Colors.white.withValues(alpha: 0.6),
                          fontSize: 14,
                        ),
                      ),
                    ],
                  ),
                ),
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
}
