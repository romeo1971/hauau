import 'dart:async';
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';
import 'package:url_launcher/url_launcher.dart';
import '../services/localization_service.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import '../theme/app_theme.dart';
import '../models/user_profile.dart';

/// Zahlungsmethoden verwalten (Karten + Stripe Connect für Seller)
class PaymentMethodsScreen extends StatefulWidget {
  const PaymentMethodsScreen({super.key});

  @override
  State<PaymentMethodsScreen> createState() => _PaymentMethodsScreenState();
}

class _PaymentMethodsScreenState extends State<PaymentMethodsScreen>
    with WidgetsBindingObserver {
  UserProfile? _userProfile;
  List<PaymentMethodData> _paymentMethods = [];
  StreamSubscription<User?>? _account;
  bool _loading = true;
  bool _loadFailed = false;
  bool _adding = false;
  bool _withdrawing = false;
  Stream<DocumentSnapshot<Map<String, dynamic>>>? _wallet;
  bool _openedCheckout = false;
  String? _requestId;
  String? _loadedUid;
  int _read = 0;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _account = FirebaseAuth.instance.authStateChanges().listen((account) {
      _wallet = account == null
          ? null
          : FirebaseFirestore.instance
                .collection('users')
                .doc(account.uid)
                .snapshots();
      _requestId = null;
      _adding = false;
      _openedCheckout = false;
      _loadData();
    });
    if (Uri.base.queryParameters['card_setup'] == 'cancelled') {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) _notice('auth.errorCancelledPopup');
      });
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed && _openedCheckout) {
      _openedCheckout = false;
      _requestId = null;
      _loadData();
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _account?.cancel();
    super.dispose();
  }

  Future<void> _withdraw(String? pendingId) async {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (_withdrawing || uid == null || _loadedUid != uid) return;
    bool current() => mounted && uid == FirebaseAuth.instance.currentUser?.uid;
    final locale = context.read<LocalizationService>();
    final money = NumberFormat.simpleCurrency(
      locale: locale.activeCode,
      name: 'EUR',
    );
    setState(() => _withdrawing = true);
    try {
      final fn = FirebaseFunctions.instance.httpsCallable('sellerWithdrawal');
      final quote = pendingId == null
          ? Map<String, dynamic>.from(
              (await fn.call({'action': 'quote'})).data as Map,
            )
          : <String, dynamic>{'pending': pendingId};
      if (!current()) return;
      final id = quote['pending'] ?? quote['id'];
      if (quote['pending'] == null) {
        String line(String key, num cents) =>
            '${locale.t(key)}  ${money.format(cents / 100)}';
        final lines = [
          line('wallet.available', quote['gross']),
          line('wallet.fee', quote['fee']),
          line('wallet.net', quote['net']),
          locale.t('wallet.bankSchedule'),
          if (quote['direct'] == true) locale.t('wallet.directFee'),
        ];
        if (!mounted) return;
        final ok = await showDialog<bool>(
          context: context,
          builder: (ctx) => AlertDialog(
            title: Text(locale.t('wallet.withdrawal')),
            content: SingleChildScrollView(child: Text(lines.join('\n\n'))),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(ctx, false),
                child: Text(locale.t('buttons.cancel')),
              ),
              FilledButton(
                onPressed: () => Navigator.pop(ctx, true),
                child: Text(locale.t('wallet.withdrawal')),
              ),
            ],
          ),
        );
        if (ok != true || !current()) return;
      }
      final result = await fn.call({...quote, 'id': id, 'action': 'confirm'});
      if (!current()) return;
      _notice(switch (result.data['state']) {
        'sent' => 'wallet.sent',
        'cancelled' => 'auth.errorCancelledPopup',
        _ => 'training.pending',
      });
      await _loadData();
    } on FirebaseFunctionsException catch (error) {
      if (!current()) return;
      final details = error.details;
      final reason = details is Map ? details['reason'] : null;
      _notice(switch (reason) {
        'frozen' => 'wallet.held',
        'tariff_missing' => 'wallet.noTariff',
        'fee_exceeds_proceeds' || 'insufficient' => 'wallet.low',
        'account_unavailable' => 'wallet.connect',
        'settlement_pending' => 'training.pending',
        _ =>
          error.code == 'unavailable'
              ? 'auth.errorNetworkFailed'
              : 'wallet.unavailable',
      });
    } catch (_) {
      if (current()) _notice('wallet.unavailable');
    } finally {
      if (mounted) setState(() => _withdrawing = false);
    }
  }

  void _notice(String key) {
    final message = context.read<LocalizationService>().t(key);
    ScaffoldMessenger.of(
      context,
    ).showSnackBar(SnackBar(content: Text(message)));
  }

  Future<void> _loadData() async {
    if (!mounted) return;
    final sequence = ++_read;
    final uid = FirebaseAuth.instance.currentUser?.uid;
    setState(() {
      if (uid != _loadedUid || uid == null) {
        _loadedUid = null;
        _userProfile = null;
        _paymentMethods = [];
      }
      _loading = uid != null && _loadedUid == null;
      _loadFailed = false;
    });
    if (uid == null) return;
    try {
      final (profile, cards) = await (
        FirebaseFirestore.instance.collection('users').doc(uid).get(),
        FirebaseFunctions.instance.httpsCallable('getPaymentMethods').call(),
      ).wait;
      if (!mounted ||
          _read != sequence ||
          FirebaseAuth.instance.currentUser?.uid != uid) {
        return;
      }
      final rows = cards.data['paymentMethods'] as List;
      setState(() {
        _loadedUid = uid;
        _userProfile = profile.exists
            ? UserProfile.fromMap({...profile.data()!, 'uid': uid})
            : null;
        _paymentMethods = rows
            .map(
              (row) => PaymentMethodData.fromMap(
                Map<String, dynamic>.from(row as Map),
              ),
            )
            .toList();
      });
    } catch (_) {
      if (mounted && _read == sequence) setState(() => _loadFailed = true);
    } finally {
      if (mounted && _read == sequence) setState(() => _loading = false);
    }
  }

  Future<void> _addPaymentMethod() async {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (_adding || uid == null) return;
    setState(() => _adding = true);
    _requestId ??= FirebaseFirestore.instance.collection('users').doc().id;
    try {
      final checkout = await FirebaseFunctions.instance
          .httpsCallable('createCardSetupCheckout')
          .call({'requestId': _requestId});
      if (!mounted || uid != FirebaseAuth.instance.currentUser?.uid) return;
      final url = Uri.parse(checkout.data['url'] as String);
      if (url.scheme != 'https') throw const FormatException();
      _openedCheckout = true;
      final opened = await launchUrl(
        url,
        mode: LaunchMode.externalApplication,
        webOnlyWindowName: '_self',
      );
      if (!opened) throw StateError('Checkout unavailable');
    } catch (_) {
      if (mounted && uid == FirebaseAuth.instance.currentUser?.uid) {
        _openedCheckout = false;
        _notice('avatars.details.saveFailed');
      }
    } finally {
      if (mounted && uid == FirebaseAuth.instance.currentUser?.uid) {
        setState(() => _adding = false);
      }
    }
  }

  Future<void> _deletePaymentMethod(String paymentMethodId) async {
    try {
      final callable = FirebaseFunctions.instance.httpsCallable(
        'deletePaymentMethod',
      );
      await callable.call({'paymentMethodId': paymentMethodId});

      if (!mounted) return;
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(const SnackBar(content: Text('Karte gelöscht')));

      // Neu laden
      _loadData();
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Fehler: $e'), backgroundColor: Colors.red),
      );
    }
  }

  Future<void> _setDefaultPaymentMethod(String paymentMethodId) async {
    try {
      final callable = FirebaseFunctions.instance.httpsCallable(
        'setDefaultPaymentMethod',
      );
      await callable.call({'paymentMethodId': paymentMethodId});

      if (!mounted) return;
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(const SnackBar(content: Text('Standard-Karte gesetzt')));

      // Neu laden
      _loadData();
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Fehler: $e'), backgroundColor: Colors.red),
      );
    }
  }

  Future<void> _openStripeDashboard() async {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) return;
    try {
      final result = await FirebaseFunctions.instance
          .httpsCallable('createSellerDashboardLink')
          .call();
      if (!mounted || FirebaseAuth.instance.currentUser?.uid != uid) return;
      final link = Uri.tryParse(result.data['url'] as String? ?? '');
      if (link == null ||
          link.scheme != 'https' ||
          link.host.isEmpty ||
          !await launchUrl(
            link,
            mode: LaunchMode.externalApplication,
            webOnlyWindowName: '_self',
          )) {
        throw StateError('Dashboard unavailable');
      }
    } catch (_) {
      if (mounted && FirebaseAuth.instance.currentUser?.uid == uid) {
        _notice('training.failed');
      }
    }
  }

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
        title: const Text(
          'Zahlungsmethoden',
          style: TextStyle(color: Colors.white, fontSize: 20),
        ),
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : SingleChildScrollView(
              padding: const EdgeInsets.all(24),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  // Gespeicherte Karten
                  _buildSavedCardsSection(),
                  const SizedBox(height: 32),

                  // Stripe Connect (nur für Seller)
                  if (_userProfile?.isSeller == true) ...[
                    _buildStripeConnectSection(),
                    const SizedBox(height: 32),
                  ],
                ],
              ),
            ),
    );
  }

  Widget _buildSavedCardsSection() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Text(
          '💳 Gespeicherte Karten',
          style: TextStyle(
            color: Colors.white,
            fontSize: 20,
            fontWeight: FontWeight.bold,
          ),
        ),
        const SizedBox(height: 8),
        Text(
          'Optional: Schnellerer Checkout ohne erneute Karteneingabe',
          style: TextStyle(
            color: Colors.white.withValues(alpha: 0.6),
            fontSize: 14,
          ),
        ),
        const SizedBox(height: 16),

        // + Karte hinzufügen
        ElevatedButton.icon(
          onPressed: _adding || FirebaseAuth.instance.currentUser == null
              ? null
              : _addPaymentMethod,
          icon: const Icon(Icons.add),
          label: const Text('Karte hinzufügen'),
          style: ElevatedButton.styleFrom(
            backgroundColor: AppColors.lightBlue,
            foregroundColor: Colors.white,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(8),
            ),
          ),
        ),
        const SizedBox(height: 16),

        // Karten-Liste
        if (_loadFailed)
          IconButton(
            onPressed: _loadData,
            icon: const Icon(Icons.refresh),
            tooltip: MaterialLocalizations.of(
              context,
            ).refreshIndicatorSemanticLabel,
          ),
        if (!_loadFailed && _paymentMethods.isEmpty)
          Container(
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              color: const Color(0xFF1A1A1A),
              borderRadius: BorderRadius.circular(12),
              border: Border.all(
                color: Colors.white.withValues(alpha: 0.1),
                width: 1,
              ),
            ),
            child: Row(
              children: [
                Icon(
                  Icons.credit_card_off,
                  color: Colors.white.withValues(alpha: 0.3),
                  size: 32,
                ),
                const SizedBox(width: 16),
                Expanded(
                  child: Text(
                    'Keine gespeicherten Karten',
                    style: TextStyle(
                      color: Colors.white.withValues(alpha: 0.6),
                      fontSize: 14,
                    ),
                  ),
                ),
              ],
            ),
          )
        else
          ..._paymentMethods.map((pm) => _buildPaymentMethodCard(pm)),
      ],
    );
  }

  Widget _buildPaymentMethodCard(PaymentMethodData pm) {
    return Container(
      margin: const EdgeInsets.only(bottom: 12),
      decoration: BoxDecoration(
        color: const Color(0xFF1A1A1A),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(
          color: pm.isDefault
              ? AppColors.lightBlue
              : Colors.white.withValues(alpha: 0.1),
          width: pm.isDefault ? 2 : 1,
        ),
      ),
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Row(
          children: [
            // Karten-Icon
            Icon(_getCardIcon(pm.brand), color: Colors.white, size: 32),
            const SizedBox(width: 16),
            // Details
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    '${_getBrandName(pm.brand)} ****${pm.last4}',
                    style: const TextStyle(
                      color: Colors.white,
                      fontSize: 16,
                      fontWeight: FontWeight.w500,
                    ),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    'Läuft ab: ${pm.expMonth.toString().padLeft(2, '0')}/${pm.expYear}',
                    style: TextStyle(
                      color: Colors.white.withValues(alpha: 0.6),
                      fontSize: 13,
                    ),
                  ),
                  if (pm.isDefault)
                    Container(
                      margin: const EdgeInsets.only(top: 8),
                      padding: const EdgeInsets.symmetric(
                        horizontal: 8,
                        vertical: 4,
                      ),
                      decoration: BoxDecoration(
                        color: AppColors.lightBlue.withValues(alpha: 0.2),
                        borderRadius: BorderRadius.circular(4),
                      ),
                      child: const Text(
                        'Standard',
                        style: TextStyle(
                          color: AppColors.lightBlue,
                          fontSize: 11,
                          fontWeight: FontWeight.bold,
                        ),
                      ),
                    ),
                ],
              ),
            ),
            // Aktionen
            PopupMenuButton<String>(
              icon: const Icon(Icons.more_vert, color: Colors.white),
              onSelected: (value) {
                if (value == 'standard') {
                  _setDefaultPaymentMethod(pm.id);
                } else if (value == 'delete') {
                  _showDeleteConfirmation(pm);
                }
              },
              itemBuilder: (context) => [
                if (!pm.isDefault)
                  const PopupMenuItem(
                    value: 'standard',
                    child: Text('Als Standard setzen'),
                  ),
                const PopupMenuItem(
                  value: 'delete',
                  child: Text('Löschen', style: TextStyle(color: Colors.red)),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  void _showDeleteConfirmation(PaymentMethodData pm) {
    showDialog(
      context: context,
      builder: (context) => AlertDialog(
        backgroundColor: const Color(0xFF1A1A1A),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
        title: const Text(
          'Karte löschen?',
          style: TextStyle(color: Colors.white),
        ),
        content: Text(
          'Möchtest du die Karte ${_getBrandName(pm.brand)} ****${pm.last4} wirklich löschen?',
          style: const TextStyle(color: Colors.white70),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('Abbrechen'),
          ),
          ElevatedButton(
            onPressed: () {
              Navigator.pop(context);
              _deletePaymentMethod(pm.id);
            },
            style: ElevatedButton.styleFrom(backgroundColor: Colors.red),
            child: const Text('Löschen'),
          ),
        ],
      ),
    );
  }

  Widget _buildStripeConnectSection() {
    final user = _userProfile;
    if (user == null) return const SizedBox.shrink();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Text(
          '💰 Auszahlungskonto',
          style: TextStyle(
            color: Colors.white,
            fontSize: 20,
            fontWeight: FontWeight.bold,
          ),
        ),
        const SizedBox(height: 8),
        Text(
          'Stripe Connect für Verkäufer-Auszahlungen',
          style: TextStyle(
            color: Colors.white.withValues(alpha: 0.6),
            fontSize: 14,
          ),
        ),
        const SizedBox(height: 16),

        Container(
          padding: const EdgeInsets.all(20),
          decoration: BoxDecoration(
            color: const Color(0xFF1A1A1A),
            borderRadius: BorderRadius.circular(12),
            border: Border.all(
              color: Colors.white.withValues(alpha: 0.1),
              width: 1,
            ),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Icon(
                    _getConnectStatusIcon(user.stripeConnectStatus),
                    color: _getConnectStatusColor(user.stripeConnectStatus),
                    size: 28,
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'Status: ${_getConnectStatusLabel(user.stripeConnectStatus)}',
                          style: const TextStyle(
                            color: Colors.white,
                            fontSize: 16,
                            fontWeight: FontWeight.w500,
                          ),
                        ),
                        if (user.payoutsEnabled)
                          Text(
                            'Auszahlungen aktiviert ✓',
                            style: TextStyle(
                              color: Colors.green.shade400,
                              fontSize: 13,
                            ),
                          ),
                      ],
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 16),

              // Earnings
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'Ausstehend',
                        style: TextStyle(
                          color: Colors.white.withValues(alpha: 0.6),
                          fontSize: 12,
                        ),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        '${user.pendingEarnings.toStringAsFixed(2)} €',
                        style: const TextStyle(
                          color: Colors.orange,
                          fontSize: 18,
                          fontWeight: FontWeight.bold,
                        ),
                      ),
                    ],
                  ),
                  Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'Gesamt verdient',
                        style: TextStyle(
                          color: Colors.white.withValues(alpha: 0.6),
                          fontSize: 12,
                        ),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        '${user.totalEarnings.toStringAsFixed(2)} €',
                        style: const TextStyle(
                          color: Colors.green,
                          fontSize: 18,
                          fontWeight: FontWeight.bold,
                        ),
                      ),
                    ],
                  ),
                ],
              ),
              const SizedBox(height: 16),

              StreamBuilder<DocumentSnapshot<Map<String, dynamic>>>(
                key: ValueKey(user.uid),
                stream: _wallet,
                builder: (ctx, snapshot) {
                  final locale = ctx.watch<LocalizationService>();
                  if (snapshot.hasError) {
                    return Text(locale.t('wallet.unavailable'));
                  }
                  if (!snapshot.hasData) return const LinearProgressIndicator();
                  final wallet = snapshot.data?.data();
                  if (wallet == null) {
                    return Text(locale.t('wallet.unavailable'));
                  }
                  final available =
                      (wallet['redeemableCredits'] as num?)?.toInt() ?? 0;
                  final pending = wallet['pendingWithdrawal'] as String?;
                  final held =
                      wallet['creditsFrozen'] == true ||
                      wallet['payoutsFrozen'] == true ||
                      (wallet['sellerDebtCents'] ?? 0) > 0;
                  final money = NumberFormat.simpleCurrency(
                    locale: locale.activeCode,
                    name: 'EUR',
                  );
                  return Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        '${locale.t('wallet.available')}  ${money.format(available / 100)}',
                      ),
                      if (held) Text(locale.t('wallet.held')),
                      TextButton(
                        onPressed:
                            _withdrawing ||
                                (pending == null && (held || available <= 0))
                            ? null
                            : () => _withdraw(pending),
                        child: Text(
                          locale.t(
                            pending == null
                                ? 'wallet.withdrawal'
                                : 'avatars.refreshTooltip',
                          ),
                        ),
                      ),
                    ],
                  );
                },
              ),
              // Dashboard öffnen
              ElevatedButton.icon(
                onPressed: _openStripeDashboard,
                icon: const Icon(Icons.dashboard),
                label: const Text('Stripe Dashboard öffnen'),
                style: ElevatedButton.styleFrom(
                  backgroundColor: const Color(0xFF635BFF), // Stripe Color
                  foregroundColor: Colors.white,
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(8),
                  ),
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }

  IconData _getCardIcon(String brand) {
    switch (brand.toLowerCase()) {
      case 'visa':
        return Icons.credit_card;
      case 'mastercard':
        return Icons.credit_card;
      case 'amex':
        return Icons.credit_card;
      default:
        return Icons.credit_card;
    }
  }

  String _getBrandName(String brand) {
    return brand[0].toUpperCase() + brand.substring(1).toLowerCase();
  }

  IconData _getConnectStatusIcon(String? status) {
    switch (status) {
      case 'active':
        return Icons.check_circle;
      case 'pending':
        return Icons.pending;
      case 'restricted':
        return Icons.warning;
      case 'disabled':
        return Icons.block;
      default:
        return Icons.help_outline;
    }
  }

  Color _getConnectStatusColor(String? status) {
    switch (status) {
      case 'active':
        return Colors.green;
      case 'pending':
        return Colors.orange;
      case 'restricted':
        return Colors.red;
      case 'disabled':
        return Colors.grey;
      default:
        return Colors.white70;
    }
  }

  String _getConnectStatusLabel(String? status) {
    switch (status) {
      case 'active':
        return 'Verifiziert';
      case 'pending':
        return 'In Prüfung';
      case 'restricted':
        return 'Eingeschränkt';
      case 'disabled':
        return 'Deaktiviert';
      default:
        return 'Nicht verbunden';
    }
  }
}

class PaymentMethodData {
  final String id;
  final String brand;
  final String last4;
  final int expMonth;
  final int expYear;
  final bool isDefault;

  PaymentMethodData({
    required this.id,
    required this.brand,
    required this.last4,
    required this.expMonth,
    required this.expYear,
    required this.isDefault,
  });

  factory PaymentMethodData.fromMap(Map<String, dynamic> map) {
    return PaymentMethodData(
      id: map['id'] as String,
      brand: map['brand'] as String,
      last4: map['last4'] as String,
      expMonth: (map['expMonth'] as num).toInt(),
      expYear: (map['expYear'] as num).toInt(),
      isDefault: (map['isDefault'] as bool?) ?? false,
    );
  }
}
