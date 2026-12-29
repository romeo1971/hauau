import 'dart:async';

import 'package:flutter/material.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:url_launcher/url_launcher.dart';
import '../theme/app_theme.dart';
import '../models/transaction_model.dart' as app;
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';
import '../services/localization_service.dart';
import '../services/owner_start_session.dart';
import '../widgets/purchase_receipt_button.dart';

/// Transaktions-Screen mit eRechnung Download
class TransactionsScreen extends StatelessWidget {
  const TransactionsScreen({super.key});
  @override
  Widget build(BuildContext context) => StreamBuilder<User?>(
    stream: FirebaseAuth.instance.authStateChanges(),
    initialData: FirebaseAuth.instance.currentUser,
    builder: (_, snapshot) {
      final uid = snapshot.data?.uid;
      if (uid == null || FirebaseAuth.instance.currentUser?.uid != uid) {
        return Scaffold(
          body: Center(
            child: Text(
              context.watch<LocalizationService>().t('transactions.signedOut'),
            ),
          ),
        );
      }
      return _TransactionHistory(key: ValueKey(uid), uid: uid);
    },
  );
}

class _TransactionHistory extends StatefulWidget {
  const _TransactionHistory({super.key, required this.uid});
  final String uid;
  @override
  State<_TransactionHistory> createState() => _TransactionsScreenState();
}

class _TransactionsScreenState extends State<_TransactionHistory> {
  static const _pageSize = 10;
  final _dateFormat = DateFormat('dd.MM.yyyy HH:mm');
  String _filter = 'all';
  final _pages = <QueryDocumentSnapshot<Map<String, dynamic>>?>[null];
  List<app.Transaction> _transactions = [];
  QueryDocumentSnapshot<Map<String, dynamic>>? _next;
  StreamSubscription<Object>? _subscription;
  bool _busy = true, _failed = false;
  int _generation = 0;
  bool get _current =>
      mounted && FirebaseAuth.instance.currentUser?.uid == widget.uid;

  @override
  void initState() {
    super.initState();
    _subscribe();
  }

  void _subscribe() {
    final generation = ++_generation;
    _subscription?.cancel();
    var query = FirebaseFirestore.instance
        .collection('users')
        .doc(widget.uid)
        .collection('transactions')
        .orderBy('createdAt', descending: true);
    if (_filter == 'media') {
      query = query.where(
        'type',
        whereIn: [
          'media_purchase',
          'credit_spent',
          'media_purchase_duplicate',
          'media_purchase_refund',
        ],
      );
    }
    final after = _pages.last;
    if (after != null) query = query.startAfterDocument(after);
    // The extra row proves another page exists, even when service or historic
    // rows are filtered out. A head insertion cannot reset an older page.
    final filter = _filter;
    _subscription = query
        .limit(_pageSize + 1)
        .snapshots()
        .map((snapshot) {
          final window = snapshot.docs.take(_pageSize);
          final rows = <app.Transaction>[];
          for (final doc in window) {
            final data = doc.data();
            final row = app.Transaction.fromMap(doc.id, {
              ...data,
              'userId': widget.uid,
            });
            if (filter != 'credits' ||
                row.type == app.TransactionType.creditSpent ||
                row.type == app.TransactionType.creditGift ||
                row.type == app.TransactionType.walletAdjustment ||
                row.type == app.TransactionType.sellerWithdrawal ||
                row.type == app.TransactionType.creditPurchase ||
                row.type == app.TransactionType.creditEarned) {
              rows.add(row);
            }
          }
          return (
            rows: rows,
            next: snapshot.size > _pageSize ? window.last : null,
          );
        })
        .listen(
          (page) {
            if (!_current || generation != _generation) return;
            setState(() {
              _transactions = page.rows;
              _next = page.next;
              _busy = _failed = false;
            });
            _dialogSetState?.call(() {});
          },
          onError: (Object error) {
            if (_current && generation == _generation) {
              setState(() {
                _failed = true;
                _busy = false;
              });
              _dialogSetState?.call(() {});
            }
          },
        );
  }

  void _navigate({String? filter, bool previous = false}) {
    if (filter != null) {
      _filter = filter;
      _pages.removeRange(1, _pages.length);
    } else if (previous) {
      if (_pages.length == 1) return;
      _pages.removeLast();
    } else {
      if (_next == null) return;
      _pages.add(_next);
    }
    setState(() {
      _busy = true;
      _failed = false;
      _next = null;
    });
    _subscribe();
  }

  @override
  void dispose() {
    _dialogSetState = null;
    _subscription?.cancel();
    super.dispose();
  }

  // OTS-Status je Transaktion (stamped/pending/…)
  final Map<String, String> _anchorStatus = {};
  final Set<String> _anchorStamped = {};
  final Set<String> _anchorFetchInFlight = {};
  final Set<String> _autoUpgradeAttempted =
      {}; // verhindert wiederholte Upgrades & UI-Flackern
  FirebaseFunctions get _fns =>
      FirebaseFunctions.instanceFor(region: 'us-central1');
  void Function(VoidCallback fn)?
  _dialogSetState; // Rebuild-Funktion für Details-Dialog

  String _transactionTitle(
    app.Transaction transaction,
    LocalizationService labels,
  ) {
    final key = transaction.titleKey;
    if (key != null) return labels.t(key);
    if ((transaction.type == app.TransactionType.creditSpent ||
            transaction.type == app.TransactionType.mediaPurchase) &&
        transaction.mediaName?.isNotEmpty == true) {
      return transaction.mediaName!;
    }
    return labels.t('transactions.${transaction.type.name}');
  }

  Widget _refundBreakdown(app.Transaction row, LocalizationService labels) =>
      Text(
        labels.t(
          'transactions.refundBreakdown',
          params: {
            'gross': '${row.credits}',
            'offset': '${row.debtOffsetCents}',
            'delta': '${row.creditDelta}',
          },
        ),
      );

  IconData _iconForTxType(app.TransactionType type) {
    switch (type) {
      case app.TransactionType.creditPurchase:
        return Icons.credit_card;
      case app.TransactionType.creditGift:
        return Icons.card_giftcard;
      case app.TransactionType.mediaDirectSale:
      case app.TransactionType.mediaConnectSale:
      case app.TransactionType.mediaDirectAdjustment:
      case app.TransactionType.mediaConnectAdjustment:
      case app.TransactionType.walletAdjustment:
        return Icons.receipt_long;
      case app.TransactionType.sellerWithdrawal:
        return Icons.account_balance;
      case app.TransactionType.creditSpent:
      case app.TransactionType.creditEarned:
        return Icons.diamond;
      case app.TransactionType.duplicateMediaPayment:
      case app.TransactionType.mediaPurchase:
        return Icons.shopping_bag;
    }
  }

  @override
  Widget build(BuildContext context) {
    final labels = context.watch<LocalizationService>();
    final userId = FirebaseAuth.instance.currentUser?.uid;
    if (userId == null) {
      return Scaffold(
        body: Center(child: Text(labels.t('transactions.signedOut'))),
      );
    }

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
          labels.t('payment.history'),
          style: const TextStyle(color: Colors.white, fontSize: 20),
        ),
        actions: [
          // Filter-Buttons
          PopupMenuButton<String>(
            icon: const Icon(Icons.filter_list, color: Colors.white),
            onSelected: (value) => _navigate(filter: value),
            itemBuilder: (context) => [
              PopupMenuItem(
                value: 'all',
                child: Text(labels.t('timeline.all')),
              ),
              PopupMenuItem(
                value: 'credits',
                child: Text(labels.t('transactions.onlyCredits')),
              ),
              PopupMenuItem(
                value: 'media',
                child: Text(labels.t('transactions.onlyMedia')),
              ),
            ],
          ),
        ],
      ),
      body: Builder(
        builder: (context) {
          if (_failed) {
            return Center(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    labels.t('transactions.loadError'),
                    style: const TextStyle(color: Colors.white70),
                  ),
                  TextButton(
                    onPressed: () {
                      setState(() {
                        _failed = false;
                        _busy = true;
                      });
                      _subscribe();
                    },
                    child: Text(labels.t('creatorLanding.retry')),
                  ),
                ],
              ),
            );
          }
          if (_busy) return const Center(child: CircularProgressIndicator());
          final pageItems = _transactions;

          return Column(
            children: [
              Expanded(
                child: pageItems.isEmpty
                    ? Center(
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Icon(
                              Icons.receipt_long,
                              size: 64,
                              color: Colors.white.withValues(alpha: 0.3),
                            ),
                            const SizedBox(height: 16),
                            Text(
                              _next != null
                                  ? context.watch<LocalizationService>().t(
                                      'moments.noMatchesYet',
                                    )
                                  : labels.t('transactions.emptyPage'),
                              style: const TextStyle(color: Colors.white70),
                            ),
                          ],
                        ),
                      )
                    : ListView.builder(
                        padding: const EdgeInsets.all(16),
                        itemCount: pageItems.length,
                        itemBuilder: (context, index) {
                          final tx = pageItems[index];
                          return _buildTransactionCard(tx, labels);
                        },
                      ),
              ),
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
                child: Row(
                  children: [
                    TextButton(
                      onPressed: _pages.length > 1
                          ? () => _navigate(previous: true)
                          : null,
                      child: Text(labels.t('avatars.setup.back')),
                    ),
                    const SizedBox(width: 8),
                    Text(
                      labels.t(
                        'transactions.page',
                        params: {'page': '${_pages.length}'},
                      ),
                      style: const TextStyle(color: Colors.white70),
                    ),
                    const SizedBox(width: 8),
                    TextButton(
                      onPressed: _next == null ? null : () => _navigate(),
                      child: Text(
                        pageItems.isEmpty && _next != null
                            ? context.watch<LocalizationService>().t(
                                'moments.continueSearch',
                              )
                            : labels.t('avatars.setup.next'),
                      ),
                    ),
                  ],
                ),
              ),
            ],
          );
        },
      ),
    );
  }

  /// Transaktionskarte
  Widget _buildTransactionCard(
    app.Transaction transaction,
    LocalizationService labels,
  ) {
    final sellerCents = transaction.isSellerSale
        ? transaction.grossCents
        : transaction.isSellerAdjustment
        ? transaction.sellerAdjustmentCents
        : null;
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
          onTap: () => _showTransactionDetails(transaction),
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    // Icon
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
                        borderRadius: BorderRadius.circular(8),
                      ),
                      child: Icon(
                        _iconForTxType(transaction.type),
                        color: Colors.white,
                        size: 24,
                      ),
                    ),
                    const SizedBox(width: 16),

                    // Details
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            _transactionTitle(transaction, labels),
                            style: const TextStyle(
                              color: Colors.white,
                              fontSize: 16,
                              fontWeight: FontWeight.bold,
                            ),
                          ),
                          const SizedBox(height: 4),
                          Text(
                            _dateFormat.format(transaction.createdAt),
                            style: TextStyle(
                              color: Colors.white.withValues(alpha: 0.6),
                              fontSize: 13,
                            ),
                          ),
                        ],
                      ),
                    ),

                    // Betrag/Credits
                    Column(
                      crossAxisAlignment: CrossAxisAlignment.end,
                      children: [
                        if (sellerCents != null || transaction.amount != null)
                          Text(
                            sellerCents == null
                                ? transaction.formattedAmount
                                : _euro(sellerCents),
                            style: const TextStyle(
                              color: Colors.white,
                              fontSize: 18,
                              fontWeight: FontWeight.bold,
                            ),
                          ),
                        if (transaction.creditDelta != null) ...[
                          const SizedBox(height: 4),
                          Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              ShaderMask(
                                shaderCallback: (bounds) =>
                                    const LinearGradient(
                                      colors: [
                                        Color(0xFFE91E63),
                                        AppColors.lightBlue,
                                        Color(0xFF00E5FF),
                                      ],
                                    ).createShader(bounds),
                                child: const Icon(
                                  Icons.diamond,
                                  color: Colors.white,
                                  size: 16,
                                ),
                              ),
                              const SizedBox(width: 4),
                              Text(
                                '${transaction.creditDelta}',
                                style: TextStyle(
                                  color: Colors.white.withValues(alpha: 0.8),
                                  fontSize: 14,
                                ),
                              ),
                            ],
                          ),
                        ],
                      ],
                    ),
                  ],
                ),

                if ((transaction.debtOffsetCents ?? 0) > 0 &&
                    transaction.credits != null) ...[
                  const SizedBox(height: 8),
                  DefaultTextStyle(
                    style: const TextStyle(color: Colors.white70, fontSize: 13),
                    child: _refundBreakdown(transaction, labels),
                  ),
                ],
                // Rechnung verfügbar?
                if (transaction.hasPurchaseInvoice) ...[
                  const SizedBox(height: 12),
                  Divider(color: Colors.white.withValues(alpha: 0.1)),
                  const SizedBox(height: 12),
                  Row(
                    children: [
                      const Icon(
                        Icons.description,
                        size: 16,
                        color: Colors.white70,
                      ),
                      const SizedBox(width: 8),
                      GestureDetector(
                        onTap: () => _showTransactionDetails(transaction),
                        child: Text(
                          '${labels.t("transactions.invoice")}: ${transaction.invoiceNumber}',
                          style: const TextStyle(
                            color: Colors.white70,
                            fontSize: 13,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ),
                      const Spacer(),
                      PurchaseReceiptButton(
                        buyerId: widget.uid,
                        transactionId: transaction.id,
                      ),
                    ],
                  ),
                ],

                // Status
                if (transaction.status != 'completed') ...[
                  const SizedBox(height: 12),
                  _buildStatusChip(transaction.status, labels),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }

  /// Status-Chip
  (Color, String) _status(String status, LocalizationService labels) =>
      switch (status) {
        'pending' => (Colors.orange, labels.t('payment.pending')),
        'failed' => (Colors.red, labels.t('transactions.failed')),
        'refunded' ||
        'duplicate_refunded' => (Colors.blue, labels.t('creatorAd.refunded')),
        'refund_pending' || 'duplicate_refund_pending' => (
          Colors.orange,
          labels.t('creatorAd.refundPending'),
        ),
        'refund_review' ||
        'duplicate_review' => (Colors.orange, labels.t('payment.review')),
        'completed' => (Colors.green, labels.t('transactions.completed')),
        _ => (Colors.orange, status),
      };

  Widget _buildStatusChip(String status, LocalizationService labels) {
    final (color, label) = _status(status, labels);

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.2),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: color.withValues(alpha: 0.5)),
      ),
      child: Text(
        label,
        style: TextStyle(
          color: color,
          fontSize: 12,
          fontWeight: FontWeight.bold,
        ),
      ),
    );
  }

  /// Zeigt Transaktions-Details
  Future<void> _showTransactionDetails(app.Transaction selected) async {
    // The signed-in ledger already contains the invoice number and status.
    // Opening details must never issue a write to a financial record.
    final login = currentOwnerLogin();
    if (!_current || login == null || login.uid != selected.userId) return;
    await showDialog(
      context: context,
      builder: (context) => StreamBuilder<User?>(
        stream: FirebaseAuth.instance.authStateChanges(),
        initialData: FirebaseAuth.instance.currentUser,
        builder: (_, auth) {
          final labels = context.watch<LocalizationService>();
          return StatefulBuilder(
            builder: (context, setStateDialog) {
              _dialogSetState = (change) {
                if (context.mounted) setStateDialog(change);
              };
              final sameLogin =
                  _current &&
                  !auth.hasError &&
                  ownerLoginFor(auth.data) == login &&
                  currentOwnerLogin() == login;
              // The list can move while this route is open. Resolve by ID
              // against its latest snapshot, never by position or title.
              final transaction = sameLogin && !_failed
                  ? _transactions
                        .where(
                          (row) =>
                              row.id == selected.id && row.userId == login.uid,
                        )
                        .firstOrNull
                  : null;
              if (transaction == null) {
                return AlertDialog(
                  content: Text(
                    labels.t(
                      sameLogin
                          ? 'transactions.loadError'
                          : 'transactions.accountChanged',
                    ),
                  ),
                  actions: [
                    TextButton(
                      onPressed: () => Navigator.pop(context),
                      child: Text(labels.t('campaignShop.close')),
                    ),
                  ],
                );
              }
              return AlertDialog(
                backgroundColor: const Color(0xFF1A1A1A),
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(16),
                ),
                title: Row(
                  children: [
                    Text(
                      transaction.typeIcon,
                      style: const TextStyle(fontSize: 28),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Text(
                        _transactionTitle(transaction, labels),
                        style: const TextStyle(
                          color: Colors.white,
                          fontSize: 18,
                        ),
                      ),
                    ),
                  ],
                ),
                content: SingleChildScrollView(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      _buildDetailRow(
                        labels.t('transactions.date'),
                        _dateFormat.format(transaction.createdAt),
                      ),
                      if (transaction.amount != null)
                        _buildDetailRow(
                          labels.t('payment.amount'),
                          transaction.formattedAmount,
                        ),
                      if (transaction.isSellerSale &&
                          transaction.grossCents != null)
                        _buildDetailRow(
                          _transactionTitle(transaction, labels),
                          _euro(transaction.grossCents!),
                        ),
                      if (transaction.reason?.isNotEmpty == true &&
                          transaction.action != 'sale_reversal' &&
                          transaction.action != 'sale_reinstated')
                        Text(transaction.reason!),
                      if (transaction.type ==
                          app.TransactionType.sellerWithdrawal) ...[
                        if (transaction.feeCents != null)
                          _buildDetailRow(
                            context.watch<LocalizationService>().t(
                              'wallet.fee',
                            ),
                            _euro(transaction.feeCents!),
                          ),
                        if (transaction.netCents != null)
                          _buildDetailRow(
                            context.watch<LocalizationService>().t(
                              'wallet.net',
                            ),
                            _euro(transaction.netCents!),
                          ),
                      ],
                      if (transaction.creditDelta != null)
                        _buildCreditsRow(transaction.creditDelta!),
                      if ((transaction.debtOffsetCents ?? 0) > 0 &&
                          transaction.credits != null)
                        _refundBreakdown(transaction, labels),
                      if (transaction.sellerAdjustmentCents != null)
                        _buildDetailRow(
                          _transactionTitle(transaction, labels),
                          _euro(transaction.sellerAdjustmentCents!),
                        ),
                      if (transaction.currency != null)
                        _buildDetailRow(
                          labels.t('transactions.currency'),
                          transaction.currencyCode,
                        ),
                      if (transaction.hasPurchaseInvoice)
                        _buildDetailRow(
                          labels.t('transactions.invoiceNumber'),
                          transaction.invoiceNumber!,
                        ),
                      if (transaction.stripeSessionId != null)
                        _buildDetailRow(
                          'Stripe ID',
                          transaction.stripeSessionId!,
                          mono: true,
                        ),
                      _buildDetailRow(
                        labels.t('transactions.status'),
                        _status(transaction.status, labels).$2,
                      ),
                      if (transaction.mediaName != null) ...[
                        const SizedBox(height: 16),
                        const Divider(color: Colors.white24),
                        const SizedBox(height: 16),
                        _buildDetailRow(
                          labels.t('transactions.media'),
                          transaction.mediaName!,
                        ),
                        if (transaction.mediaType != null)
                          _buildDetailRow(
                            labels.t('transactions.type'),
                            labels.t(
                              transaction.mediaType ==
                                      app.PurchasedMediaType.bundle
                                  ? 'transactions.bundle'
                                  : 'campaignShop.${transaction.mediaType!.name}',
                            ),
                          ),
                      ],
                    ],
                  ),
                ),
                actions: [
                  TextButton(
                    onPressed: () {
                      _dialogSetState = null;
                      Navigator.pop(context);
                    },
                    child: Text(labels.t('campaignShop.close')),
                  ),
                ],
              );
            },
          );
        },
      ),
    );
    _dialogSetState = null;
  }

  String _euro(int cents) => NumberFormat.simpleCurrency(
    locale: context.read<LocalizationService>().activeCode,
    name: 'EUR',
  ).format(cents / 100);

  Widget _buildDetailRow(String label, String value, {bool mono = false}) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            width: 120,
            child: Text(
              '$label:',
              style: TextStyle(
                color: Colors.white.withValues(alpha: 0.6),
                fontSize: 14,
              ),
            ),
          ),
          Expanded(
            child: Text(
              value,
              style: TextStyle(
                color: Colors.white,
                fontSize: 14,
                fontWeight: FontWeight.w500,
                fontFamily: mono ? 'monospace' : null,
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildCreditsRow(int credits) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            width: 120,
            child: Text(
              'Credits:',
              style: TextStyle(
                color: Colors.white.withValues(alpha: 0.6),
                fontSize: 14,
              ),
            ),
          ),
          Expanded(
            child: Row(
              children: [
                ShaderMask(
                  shaderCallback: (bounds) => const LinearGradient(
                    colors: [
                      Color(0xFFE91E63),
                      AppColors.lightBlue,
                      Color(0xFF00E5FF),
                    ],
                  ).createShader(bounds),
                  child: const Icon(
                    Icons.diamond,
                    color: Colors.white,
                    size: 18,
                  ),
                ),
                const SizedBox(width: 6),
                Text(
                  '$credits',
                  style: const TextStyle(
                    color: Colors.white,
                    fontSize: 14,
                    fontWeight: FontWeight.w500,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  // Status-Auflösung: nimmt lokalen Override vor, sonst den aus Firestore-Objekt
  String? _resolveAnchorStatus(app.Transaction tx) {
    return _anchorStatus[tx.id] ?? tx.anchorStatus;
  }

  String _anchorActionLabel(String txId) {
    final s = _anchorStatus[txId];
    if (s == 'stamped') return 'Nachweis anzeigen';
    if (s == 'pending') return 'Nachweis in Prüfung';
    return 'Nachweis erstellen';
  }

  // Triggert bei Anzeige automatisch ein Einzel‑Upgrade für pending
  void _maybeAutoUpgrade(app.Transaction tx) {
    if (_resolveAnchorStatus(tx) != 'pending') return;
    if (_autoUpgradeAttempted.contains(tx.id)) {
      return; // pro Session nur ein Versuch
    }
    if (_anchorFetchInFlight.contains(tx.id)) return;
    _anchorFetchInFlight.add(tx.id);
    _autoUpgradeAttempted.add(tx.id);
    try {
      final upgrade = _fns.httpsCallable('upgradeInvoiceForTransaction');
      upgrade.call({'transactionId': tx.id}).whenComplete(() {
        _anchorFetchInFlight.remove(tx.id);
        // Status frisch abfragen
        _fns
            .httpsCallable('getInvoiceAnchorStatus')
            .call({'transactionId': tx.id})
            .then((res) {
              final data = Map<String, dynamic>.from(res.data as Map);
              final s = (data['status'] as String?) ?? 'unknown';
              final prev = _anchorStatus[tx.id];
              if (prev != s && mounted) {
                setState(() {
                  _anchorStatus[tx.id] = s;
                  if (s == 'stamped') _anchorStamped.add(tx.id);
                });
              }
            })
            .catchError((_) {
              _anchorFetchInFlight.remove(tx.id);
            });
      });
    } catch (_) {
      _anchorFetchInFlight.remove(tx.id);
    }
  }

  Future<void> _handleAnchorAction(app.Transaction transaction) async {
    if (!_current) return;
    try {
      // Sofort pending setzen und Button sperren
      setState(() {
        _anchorStatus[transaction.id] = 'pending';
      });
      _dialogSetState?.call(() {});
      final ensure = _fns.httpsCallable('ensureInvoiceForTransaction');
      await ensure.call({'transactionId': transaction.id});
      if (!_current) return;
      // Versuche sofortiges Upgrade (sofern OTS-Service konfiguriert)
      try {
        final upgrade = _fns.httpsCallable('upgradeInvoiceForTransaction');
        await upgrade.call({'transactionId': transaction.id});
      } catch (_) {}
      final statusFn = _fns.httpsCallable('getInvoiceAnchorStatus');
      if (!_current) return;
      final res = await statusFn.call({'transactionId': transaction.id});
      if (!_current) return;
      final data = Map<String, dynamic>.from(res.data as Map);
      final status = (data['status'] as String?) ?? 'unknown';
      final nr = (data['invoiceNumber'] as String?) ?? '';
      final otsUrl = data['otsUrl'] as String?;
      setState(() {
        _anchorStatus[transaction.id] = status;
        if (status == 'stamped') _anchorStamped.add(transaction.id);
      });
      _dialogSetState?.call(() {});
      final msg = status == 'stamped'
          ? 'Echtheitsnachweis verifiziert'
          : (status == 'pending'
                ? 'Erstellung des Nachweises läuft…'
                : 'Nachweis erstellt');
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('$msg${nr.isNotEmpty ? ' ($nr)' : ''}')),
        );
      }
      if (_current &&
          status == 'stamped' &&
          otsUrl != null &&
          otsUrl.isNotEmpty) {
        final uri = Uri.parse(otsUrl);
        if (await canLaunchUrl(uri)) {
          await launchUrl(uri, mode: LaunchMode.externalApplication);
        }
      }
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text('Nachweis fehlgeschlagen: $e')));
    }
  }
}
