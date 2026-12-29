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
import '../services/owner_start_session.dart';
import '../widgets/confirmed_account_profile.dart';

/// Zahlungsmethoden verwalten (Karten + Stripe Connect für Seller)
class PaymentMethodsScreen extends StatefulWidget {
  const PaymentMethodsScreen({super.key});

  @override
  State<PaymentMethodsScreen> createState() => _PaymentMethodsScreenState();
}

class _PaymentMethodsScreenState extends State<PaymentMethodsScreen>
    with WidgetsBindingObserver {
  List<PaymentMethodData> _paymentMethods = [];
  StreamSubscription<User?>? _account;
  bool _loading = true;
  bool _loadFailed = false;
  bool _adding = false;
  bool _withdrawing = false;
  bool _openedCheckout = false;
  String? _requestId;
  String? _loadedUid;
  int _read = 0;
  Object? _cardAction;
  int _session = 0;
  String? _salesOwner;
  Stream<QuerySnapshot<Map<String, dynamic>>>? _unsettledSales;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _account = FirebaseAuth.instance.authStateChanges().listen((_) {
      _session++;
      _cardAction = null;
      _requestId = null;
      _adding = false;
      _withdrawing = false;
      _unsettledSales = null;
      _openingDashboard = false;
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
    if (_withdrawing || uid == null) return;
    final session = _session;
    bool current() =>
        mounted &&
        session == _session &&
        uid == FirebaseAuth.instance.currentUser?.uid;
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
              (await fn.call({'action': 'quote', 'expectedUserId': uid})).data
                  as Map,
            )
          : <String, dynamic>{'pending': pendingId};
      if (!current()) return;
      final id = quote['pending'] ?? quote['id'];
      if (quote['pending'] == null) {
        String line(String key, num cents) =>
            '${locale.t(key)}  ${money.format(cents / 100)}';
        final lines = [
          if (quote['destination'] case final String account)
            '${locale.t('payment.payout')} · …${account.substring(account.length > 8 ? account.length - 8 : 0)}',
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
      final result = await fn.call({
        ...quote,
        'id': id,
        'action': 'confirm',
        'expectedUserId': uid,
      });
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
      if (current()) setState(() => _withdrawing = false);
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
        _paymentMethods = [];
      }
      _loading = uid != null && _loadedUid == null;
      _loadFailed = false;
    });
    if (uid == null) return;
    try {
      final cards = await FirebaseFunctions.instance
          .httpsCallable('getPaymentMethods')
          .call();
      if (!mounted ||
          _read != sequence ||
          FirebaseAuth.instance.currentUser?.uid != uid) {
        return;
      }
      final rows = cards.data['paymentMethods'] as List;
      setState(() {
        _loadedUid = uid;
        _paymentMethods = rows
            .map(
              (row) => PaymentMethodData.fromMap(
                Map<String, dynamic>.from(row as Map),
              ),
            )
            .toList();
      });
    } catch (error) {
      if (mounted && _read == sequence) {
        setState(() {
          _loadFailed = true;
          if (error is FirebaseFunctionsException &&
              (error.code == 'permission-denied' ||
                  error.code == 'unauthenticated')) {
            _loadedUid = null;
            _paymentMethods = [];
          }
        });
      }
    } finally {
      if (mounted && _read == sequence) setState(() => _loading = false);
    }
  }

  Future<void> _addPaymentMethod() async {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (_adding || uid == null) return;
    final session = _session;
    bool current() =>
        mounted &&
        _session == session &&
        uid == FirebaseAuth.instance.currentUser?.uid;
    setState(() => _adding = true);
    _requestId ??= FirebaseFirestore.instance.collection('users').doc().id;
    try {
      final checkout = await FirebaseFunctions.instance
          .httpsCallable('createCardSetupCheckout')
          .call({'requestId': _requestId, 'expectedUserId': uid});
      if (!current()) return;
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
      if (current()) {
        _openedCheckout = false;
        _notice('avatars.details.saveFailed');
      }
    } finally {
      if (current()) {
        setState(() => _adding = false);
      }
    }
  }

  Future<void> _changeCard(
    PaymentMethodData pm,
    int session, {
    required bool remove,
  }) async {
    final uid = _loadedUid;
    bool current() =>
        mounted &&
        session == _session &&
        uid != null &&
        uid == FirebaseAuth.instance.currentUser?.uid &&
        uid == _loadedUid;
    if (!current() || _cardAction != null || !_paymentMethods.contains(pm)) {
      return;
    }
    final token = Object();
    setState(() => _cardAction = token);
    try {
      if (remove && !await _confirmRemoval(pm)) return;
      if (!current() || !_paymentMethods.contains(pm)) return;
      final result = await FirebaseFunctions.instance
          .httpsCallable(
            remove ? 'deletePaymentMethod' : 'setDefaultPaymentMethod',
          )
          .call({'paymentMethodId': pm.id, 'expectedUserId': uid});
      if (!mounted || !current()) return;
      if (result.data is! Map || result.data['success'] != true) {
        throw StateError('Unconfirmed payment method update');
      }
      final locale = context.read<LocalizationService>();
      final label = locale.t(remove ? 'access.deleted' : 'payment.defaultCard');
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text('$label · ${_getBrandName(pm.brand)} ****${pm.last4}'),
        ),
      );
      // If the reconciliation read fails, keep the just-confirmed card state.
      setState(() {
        _paymentMethods = [
          for (final card in _paymentMethods)
            if (!remove)
              card.withDefault(card.id == pm.id)
            else if (card.id != pm.id)
              card,
        ];
      });
      await _loadData();
    } catch (_) {
      if (current()) {
        _notice(
          remove
              ? 'avatars.details.deleteFailed'
              : 'avatars.details.saveFailed',
        );
      }
    } finally {
      if (mounted && identical(token, _cardAction)) {
        setState(() => _cardAction = null);
      }
    }
  }

  bool _openingDashboard = false;
  Future<void> _openStripeDashboard(UserProfile user) async {
    final login = currentOwnerLogin();
    final session = _session;
    final account = user.stripeConnectAccountId;
    if (_openingDashboard || login == null || login.uid != user.uid) return;
    if (account == null || account.isEmpty) {
      _notice('training.failed');
      return;
    }
    setState(() => _openingDashboard = true);
    try {
      final result = await FirebaseFunctions.instance
          .httpsCallable('createSellerDashboardLink')
          .call({'expectedUserId': login.uid, 'expectedAccountId': account});
      if (!mounted || session != _session || currentOwnerLogin() != login) {
        return;
      }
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
      if (mounted && session == _session && currentOwnerLogin() == login) {
        _notice('training.failed');
      }
    } finally {
      if (mounted && session == _session) {
        setState(() => _openingDashboard = false);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    context.watch<LocalizationService>();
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
          _label('menu.paymentMethods'),
          style: TextStyle(color: Colors.white, fontSize: 20),
        ),
      ),
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(24),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            // Gespeicherte Karten
            if (_loading)
              const Center(child: CircularProgressIndicator())
            else
              _buildSavedCardsSection(),
            const SizedBox(height: 32),

            // Stripe Connect (nur für Seller)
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
                  final data = snapshot.data?.data();
                  if (data == null) return const SizedBox.shrink();
                  final user = UserProfile.fromMap({...data, 'uid': uid});
                  if (!user.isSeller) {
                    if (data['pendingWithdrawal'] == null &&
                        data['sellerDeclaration'] == null &&
                        data['stripeConnectStatus'] != 'disabled') {
                      return const SizedBox.shrink();
                    }
                    return Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        if (data['pendingWithdrawal'] != null)
                          _buildWithdrawal(data),
                        _pendingSales(uid),
                        _resumeSeller('seller.connect'),
                      ],
                    );
                  }
                  return Padding(
                    padding: const EdgeInsets.only(bottom: 32),
                    child: _buildStripeConnectSection(user, data),
                  );
                },
              ),
          ],
        ),
      ),
    );
  }

  String _label(String key) => context.read<LocalizationService>().t(key);
  Widget _buildSavedCardsSection() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          '💳 ${_label('payment.cards')}',
          style: TextStyle(
            color: Colors.white,
            fontSize: 20,
            fontWeight: FontWeight.bold,
          ),
        ),
        const SizedBox(height: 8),
        Text(
          _label('payment.hint'),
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
          label: Text(_label('payment.add')),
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
                    _label('payment.empty'),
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
    final session = _session;
    final locale = context.watch<LocalizationService>();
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
                    '${_label('payment.expires')}: ${pm.expMonth.toString().padLeft(2, '0')}/${pm.expYear}',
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
                      child: Text(
                        locale.t('payment.defaultCard'),
                        style: const TextStyle(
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
              enabled: _cardAction == null,
              icon: const Icon(Icons.more_vert, color: Colors.white),
              onSelected: (value) =>
                  _changeCard(pm, session, remove: value == 'delete'),
              itemBuilder: (context) => [
                if (!pm.isDefault)
                  PopupMenuItem(
                    value: 'standard',
                    child: Text(locale.t('payment.makeDefault')),
                  ),
                PopupMenuItem(
                  value: 'delete',
                  child: Text(
                    locale.t('avatars.details.delete'),
                    style: const TextStyle(color: Colors.red),
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  Future<bool> _confirmRemoval(PaymentMethodData pm) async {
    final locale = context.read<LocalizationService>();
    final card = '${_getBrandName(pm.brand)} ****${pm.last4}';
    return await showDialog<bool>(
          context: context,
          builder: (context) => AlertDialog(
            backgroundColor: const Color(0xFF1A1A1A),
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(12),
            ),
            title: Text(
              locale.t('avatars.details.delete'),
              style: const TextStyle(color: Colors.white),
            ),
            content: Text(
              locale.t(
                'avatars.details.confirmDeleteFileContent',
                params: {'name': card},
              ),
              style: const TextStyle(color: Colors.white70),
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(context, false),
                child: Text(locale.t('buttons.cancel')),
              ),
              ElevatedButton(
                onPressed: () => Navigator.pop(context, true),
                style: ElevatedButton.styleFrom(backgroundColor: Colors.red),
                child: Text(locale.t('avatars.details.delete')),
              ),
            ],
          ),
        ) ??
        false;
  }

  Widget _resumeSeller(String action) => TextButton.icon(
    onPressed: () => Navigator.of(context).pushNamed('/seller-onboarding'),
    icon: const Icon(Icons.storefront_outlined),
    label: Text(_label(action)),
  );

  Widget _pendingSales(String uid) {
    // Read only outstanding seller positions. Never display a stale legacy
    // balance as the total of this account's pending Stripe transfers.
    if (_salesOwner != uid) {
      _unsettledSales = null;
      _salesOwner = uid;
    }
    _unsettledSales ??= FirebaseFirestore.instance
        .collection('users')
        .doc(uid)
        .collection('sales')
        .where('transferStatus', whereIn: ['pending', 'review'])
        .limit(51)
        .snapshots(includeMetadataChanges: true);
    return StreamBuilder<QuerySnapshot<Map<String, dynamic>>>(
      key: ValueKey((uid, _session)),
      stream: _unsettledSales,
      builder: (context, snapshot) {
        final rows = snapshot.data;
        final sales = rows?.docs;
        var amount = '…';
        if (snapshot.hasError) {
          amount = _label('payment.review');
        } else if (rows != null &&
            !rows.metadata.isFromCache &&
            sales != null) {
          if (sales.length > 50) {
            amount = '50+';
          } else if (sales.any(
            (s) =>
                s.data()['transferStatus'] == 'review' ||
                s.data()['netCents'] is! num,
          )) {
            amount = _label('payment.review');
          } else {
            final cents = sales.fold<num>(0, (n, s) {
              final data = s.data();
              final due =
                  (data['netCents'] as num) -
                  ((data['transferredCents'] as num?) ?? 0);
              return n + (due > 0 ? due : 0);
            });
            amount = NumberFormat.simpleCurrency(
              locale: context.read<LocalizationService>().activeCode,
              name: 'EUR',
            ).format(cents / 100);
          }
        }
        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              _label('seller.pendingTransfers'),
              style: const TextStyle(color: Colors.white70, fontSize: 12),
            ),
            Text(
              amount,
              style: const TextStyle(
                color: Colors.orange,
                fontSize: 18,
                fontWeight: FontWeight.bold,
              ),
            ),
            TextButton(
              onPressed: () => Navigator.of(context).pushNamed('/seller-sales'),
              child: Text(_label('wallet.mySales')),
            ),
          ],
        );
      },
    );
  }

  Widget _buildStripeConnectSection(
    UserProfile user,
    Map<String, dynamic> wallet,
  ) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          '💰 ${_label('payment.payout')}',
          style: TextStyle(
            color: Colors.white,
            fontSize: 20,
            fontWeight: FontWeight.bold,
          ),
        ),
        const SizedBox(height: 8),
        Text(
          _label('payment.seller'),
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
                          wallet['sellerDisconnecting'] == true
                              ? _label('seller.disconnecting')
                              : '${_label('mediaTariff.status')}: ${_getConnectStatusLabel(user.stripeConnectStatus)}',
                          style: const TextStyle(
                            color: Colors.white,
                            fontSize: 16,
                            fontWeight: FontWeight.w500,
                          ),
                        ),
                        if (user.payoutsEnabled &&
                            wallet['sellerDisconnecting'] != true)
                          Text(
                            '${_label('payment.enabled')} ✓',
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
              Wrap(
                alignment: WrapAlignment.spaceBetween,
                spacing: 12,
                runSpacing: 8,
                children: [
                  _pendingSales(user.uid),
                  Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        _label('payment.total'),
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

              if (sellerConnectionLabels(wallet)['sellerAction']
                  case final String action)
                _resumeSeller(action),
              _buildWithdrawal(wallet),
              // Dashboard öffnen
              ElevatedButton.icon(
                onPressed:
                    _openingDashboard || wallet['sellerDisconnecting'] == true
                    ? null
                    : () => _openStripeDashboard(user),
                icon: const Icon(Icons.dashboard),
                label: Text(_label('payment.dashboard')),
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

  Widget _buildWithdrawal(Map<String, dynamic> wallet) {
    final locale = context.watch<LocalizationService>();
    final available = (wallet['redeemableCredits'] as num?)?.toInt() ?? 0;
    final pending = wallet['pendingWithdrawal'] as String?;
    final held =
        wallet['sellerDisconnecting'] == true ||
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
              _withdrawing || (pending == null && (held || available <= 0))
              ? null
              : () => _withdraw(pending),
          child: Text(
            locale.t(
              pending == null ? 'wallet.withdrawal' : 'avatars.refreshTooltip',
            ),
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
      case 'reconnect_required':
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
      case 'reconnect_required':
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
        return _label('profile.phoneVerified');
      case 'pending':
        return _label('payment.review');
      case 'restricted':
        return _label('payment.restricted');
      case 'reconnect_required':
        return context.read<LocalizationService>().t('seller.reconnectNotice');
      case 'disabled':
        return _label('payment.disabled');
      default:
        return _label('payment.disconnected');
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

  PaymentMethodData withDefault(bool selected) => PaymentMethodData(
    id: id,
    brand: brand,
    last4: last4,
    expMonth: expMonth,
    expYear: expYear,
    isDefault: selected,
  );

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
