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
        return const Scaffold(body: Center(child: Text('Nicht angemeldet')));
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
        whereIn: ['media_purchase', 'credit_spent', 'media_purchase_duplicate'],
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
            if (data['type'] == 'service_spent' ||
                data['type'] == 'service_refund') {
              continue;
            }
            final row = app.Transaction.fromMap(doc.id, {
              ...data,
              'userId': widget.uid,
            });
            if (filter != 'credits' ||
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
          },
          onError: (Object error) {
            if (_current && generation == _generation) {
              setState(() {
                _failed = true;
                _busy = false;
              });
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

  String _transactionTitle(app.Transaction transaction) {
    final key = transaction.titleKey;
    return key == null
        ? transaction.typeDescription
        : context.watch<LocalizationService>().t(key);
  }

  IconData _iconForTxType(app.TransactionType type) {
    switch (type) {
      case app.TransactionType.creditPurchase:
        return Icons.credit_card;
      case app.TransactionType.creditGift:
        return Icons.card_giftcard;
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
    final userId = FirebaseAuth.instance.currentUser?.uid;
    if (userId == null) {
      return const Scaffold(body: Center(child: Text('Nicht angemeldet')));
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
        title: const Text(
          'Transaktionen',
          style: TextStyle(color: Colors.white, fontSize: 20),
        ),
        actions: [
          // Filter-Buttons
          PopupMenuButton<String>(
            icon: const Icon(Icons.filter_list, color: Colors.white),
            onSelected: (value) => _navigate(filter: value),
            itemBuilder: (context) => [
              const PopupMenuItem(value: 'all', child: Text('Alle')),
              const PopupMenuItem(value: 'credits', child: Text('Nur Credits')),
              const PopupMenuItem(value: 'media', child: Text('Nur Media')),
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
                  const Text(
                    'Transaktionen konnten nicht geladen werden.',
                    style: TextStyle(color: Colors.white70),
                  ),
                  TextButton(
                    onPressed: () {
                      setState(() {
                        _failed = false;
                        _busy = true;
                      });
                      _subscribe();
                    },
                    child: const Text('Erneut laden'),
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
                                  : 'Keine Transaktionen auf dieser Seite',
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
                          return _buildTransactionCard(tx);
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
                      child: const Text('Zurück'),
                    ),
                    const SizedBox(width: 8),
                    Text(
                      'Seite ${_pages.length}',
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
                            : 'Weiter',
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
  Widget _buildTransactionCard(app.Transaction transaction) {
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
                            _transactionTitle(transaction),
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
                        if (transaction.amount != null)
                          Text(
                            transaction.formattedAmount,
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
                          'Rechnung: ${transaction.invoiceNumber}',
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
                  _buildStatusChip(transaction.status),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }

  /// Status-Chip
  Widget _buildStatusChip(String status) {
    Color color;
    String label;
    switch (status) {
      case 'pending':
        color = Colors.orange;
        label = 'Ausstehend';
        break;
      case 'failed':
        color = Colors.red;
        label = 'Fehlgeschlagen';
        break;
      case 'refunded':
      case 'duplicate_refunded':
        color = Colors.blue;
        label = 'Rückerstattet';
        break;
      case 'duplicate_refund_pending':
        color = Colors.orange;
        label = 'Rückerstattung ausstehend';
        break;
      case 'duplicate_review':
        color = Colors.orange;
        label = 'In Prüfung';
        break;
      default:
        color = Colors.green;
        label = 'Abgeschlossen';
    }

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
  Future<void> _showTransactionDetails(app.Transaction transaction) async {
    // Öffne Details SOFORT, Status wird im Hintergrund aktualisiert
    // Background fetch nur, wenn nicht bereits in Flight
    if (transaction.hasPurchaseInvoice &&
        !_anchorFetchInFlight.contains(transaction.id)) {
      _anchorFetchInFlight.add(transaction.id);
      _fns
          .httpsCallable('getInvoiceAnchorStatus')
          .call({'transactionId': transaction.id})
          .then((res) async {
            if (!_current) return;
            final data = Map<String, dynamic>.from(res.data as Map);
            final status = (data['status'] as String?) ?? 'unknown';
            if (mounted) {
              setState(() {
                _anchorStatus[transaction.id] = status;
                if (status == 'stamped') _anchorStamped.add(transaction.id);
              });
            }
            // spiegeln
            try {
              final uid = FirebaseAuth.instance.currentUser?.uid;
              if (uid == transaction.userId && _current) {
                await FirebaseFirestore.instance
                    .collection('users')
                    .doc(uid)
                    .collection('transactions')
                    .doc(transaction.id)
                    .set({'anchorStatus': status}, SetOptions(merge: true));
              }
            } catch (_) {}
          })
          .catchError((_) {})
          .whenComplete(() {
            _anchorFetchInFlight.remove(transaction.id);
          });
    }

    await showDialog(
      context: context,
      builder: (context) => StreamBuilder<User?>(
        stream: FirebaseAuth.instance.authStateChanges(),
        initialData: FirebaseAuth.instance.currentUser,
        builder: (_, auth) {
          if (!_current || auth.data?.uid != transaction.userId) {
            return AlertDialog(
              content: const Text('Konto gewechselt'),
              actions: [
                TextButton(
                  onPressed: () => Navigator.pop(context),
                  child: const Text('Schließen'),
                ),
              ],
            );
          }
          return StatefulBuilder(
            builder: (context, setStateDialog) {
              _dialogSetState = setStateDialog;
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
                        _transactionTitle(transaction),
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
                        'Datum',
                        _dateFormat.format(transaction.createdAt),
                      ),
                      if (transaction.amount != null)
                        _buildDetailRow('Betrag', transaction.formattedAmount),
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
                      if (transaction.sellerAdjustmentCents != null)
                        _buildDetailRow(
                          _transactionTitle(transaction),
                          _euro(transaction.sellerAdjustmentCents!),
                        ),
                      if (transaction.currency != null)
                        _buildDetailRow(
                          'Währung',
                          transaction.currency!.toUpperCase(),
                        ),
                      if (transaction.hasPurchaseInvoice)
                        _buildDetailRow(
                          'Rechnungsnr.',
                          transaction.invoiceNumber!,
                        ),
                      if (transaction.stripeSessionId != null)
                        _buildDetailRow(
                          'Stripe ID',
                          transaction.stripeSessionId!,
                          mono: true,
                        ),
                      _buildDetailRow('Status', transaction.status),
                      if (transaction.mediaName != null) ...[
                        const SizedBox(height: 16),
                        const Divider(color: Colors.white24),
                        const SizedBox(height: 16),
                        _buildDetailRow('Medium', transaction.mediaName!),
                        if (transaction.mediaType != null)
                          _buildDetailRow(
                            'Typ',
                            _getMediaTypeLabel(transaction.mediaType!),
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
                    child: const Text('Schließen'),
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

  String _getMediaTypeLabel(app.PurchasedMediaType type) {
    switch (type) {
      case app.PurchasedMediaType.image:
        return 'Bild';
      case app.PurchasedMediaType.video:
        return 'Video';
      case app.PurchasedMediaType.audio:
        return 'Audio';
      case app.PurchasedMediaType.bundle:
        return 'Bundle';
    }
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
      // Persistiere Status in der Transaktion (vermeidet Flackern beim erneuten Laden)
      try {
        final uid = FirebaseAuth.instance.currentUser?.uid;
        if (uid == transaction.userId && _current) {
          await FirebaseFirestore.instance
              .collection('users')
              .doc(uid)
              .collection('transactions')
              .doc(transaction.id)
              .set({'anchorStatus': status}, SetOptions(merge: true));
        }
      } catch (_) {}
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
