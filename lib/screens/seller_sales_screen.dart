import 'package:flutter/material.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import '../theme/app_theme.dart';
import '../models/earnings_model.dart';
import 'circles_screen.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';
import '../services/localization_service.dart';

/// Verkäufe des Users (nach Avatar filterbar)
class SellerSalesScreen extends StatefulWidget {
  const SellerSalesScreen({super.key});

  @override
  State<SellerSalesScreen> createState() => _SellerSalesScreenState();
}

class _SellerSalesScreenState extends State<SellerSalesScreen> {
  String? _selectedAvatarId; // null = alle Avatare
  Map<String, String> _avatars = {}; // avatarId → name

  @override
  void initState() {
    super.initState();
    _loadAvatars();
  }

  Future<void> _loadAvatars() async {
    final userId = FirebaseAuth.instance.currentUser?.uid;
    if (userId == null) return;

    final snapshot = await FirebaseFirestore.instance
        .collection('avatars')
        .where('userId', isEqualTo: userId)
        .get();

    if (!mounted || FirebaseAuth.instance.currentUser?.uid != userId) return;
    setState(() {
      _avatars = {
        for (var doc in snapshot.docs)
          doc.id: ['displayName', 'name', 'nickname', 'firstName']
              .map((key) => doc.data()[key])
              .whereType<String>()
              .map((v) => v.trim())
              .firstWhere(
                (value) => value.isNotEmpty,
                orElse: () => 'Unbekannt',
              ),
      };
    });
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
        title: Text(
          context.watch<LocalizationService>().t('wallet.mySales'),
          style: const TextStyle(color: Colors.white, fontSize: 20),
        ),
        actions: [
          IconButton(
            icon: const Icon(Icons.trip_origin),
            tooltip: context.read<LocalizationService>().t('circles.credits'),
            onPressed: () => showGhostJournal(context, userId, seller: true),
          ),
          // Avatar Filter
          if (_avatars.isNotEmpty)
            PopupMenuButton<String?>(
              icon: const Icon(Icons.filter_list, color: Colors.white),
              onSelected: (value) => setState(() => _selectedAvatarId = value),
              itemBuilder: (context) => [
                const PopupMenuItem(value: null, child: Text('Alle Avatare')),
                ..._avatars.entries.map(
                  (e) => PopupMenuItem(value: e.key, child: Text(e.value)),
                ),
              ],
            ),
        ],
      ),
      body: StreamBuilder<QuerySnapshot>(
        stream: _selectedAvatarId == null
            ? FirebaseFirestore.instance
                  .collection('users')
                  .doc(userId)
                  .collection('sales')
                  .orderBy('createdAt', descending: true)
                  .snapshots()
            : FirebaseFirestore.instance
                  .collection('users')
                  .doc(userId)
                  .collection('sales')
                  .where('avatarId', isEqualTo: _selectedAvatarId)
                  .orderBy('createdAt', descending: true)
                  .snapshots(),
        builder: (context, snapshot) {
          if (snapshot.hasError) {
            return Center(child: Text('Fehler: ${snapshot.error}'));
          }

          if (snapshot.connectionState == ConnectionState.waiting) {
            return const Center(child: CircularProgressIndicator());
          }

          final sales = snapshot.data!.docs
              .map((doc) => Sale.fromFirestore(doc))
              .toList();

          if (sales.isEmpty) {
            return Center(
              child: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Icon(
                    Icons.shopping_bag,
                    size: 64,
                    color: Colors.white.withValues(alpha: 0.3),
                  ),
                  const SizedBox(height: 16),
                  Text(
                    'Noch keine Verkäufe',
                    style: TextStyle(
                      color: Colors.white.withValues(alpha: 0.6),
                      fontSize: 16,
                    ),
                  ),
                ],
              ),
            );
          }

          return ListView.builder(
            padding: const EdgeInsets.all(16),
            itemCount: sales.length,
            itemBuilder: (context, index) {
              final sale = sales[index];
              return SellerSaleCard(
                key: ValueKey(sale.id),
                sale: sale,
                avatarName: _avatars[sale.avatarId] ?? 'Unbekannt',
              );
            },
          );
        },
      ),
    );
  }
}

class SellerSaleCard extends StatelessWidget {
  const SellerSaleCard({
    super.key,
    required this.sale,
    required this.avatarName,
  });

  final Sale sale;
  final String avatarName;
  static final _dateFormat = DateFormat('dd.MM.yyyy HH:mm');

  @override
  Widget build(BuildContext context) {
    final locale = context.watch<LocalizationService>();
    final money = NumberFormat.simpleCurrency(
      locale: locale.activeCode,
      name: 'EUR',
    );

    final connect = sale.payoutMethod == 'stripe_connect';
    final direct = sale.payoutMethod == 'stripe_direct';
    final preciseMoney = NumberFormat.currency(
      locale: locale.activeCode,
      symbol: money.currencySymbol,
      decimalDigits: 6,
    )..minimumFractionDigits = 2;
    final reserve =
        sale.adjustedLicenseReserveCents ?? sale.licenseReserveCents;
    final platformFee =
        sale.adjustedPlatformFeeCents ?? (sale.platformFee * 100).round();
    final stripeFee =
        sale.adjustedStripeFeeCents ?? ((sale.stripeFee ?? 0) * 100).round();
    final transferLabel = switch (sale.transferStatus) {
      'transferred' => 'wallet.sent',
      'adjusted' || 'uncovered' => 'wallet.adjustment',
      'review' => 'wallet.unavailable',
      'no_transfer' => 'wallet.net',
      _ => 'facts.status.pending',
    };
    Widget amountRow(String label, double value, {bool exact = false}) => Row(
      mainAxisAlignment: MainAxisAlignment.spaceBetween,
      children: [
        Expanded(child: Text(label)),
        Text((exact ? preciseMoney : money).format(value)),
      ],
    );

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
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                // Avatar Badge
                Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 12,
                    vertical: 6,
                  ),
                  decoration: BoxDecoration(
                    gradient: LinearGradient(
                      colors: [
                        Color(0xFFE91E63),
                        AppColors.lightBlue,
                        Color(0xFF00E5FF),
                      ],
                    ),
                    borderRadius: BorderRadius.circular(16),
                  ),
                  child: Text(
                    avatarName,
                    style: const TextStyle(
                      color: Colors.white,
                      fontSize: 12,
                      fontWeight: FontWeight.bold,
                    ),
                  ),
                ),
                const Spacer(),
                // Earnings
                Column(
                  crossAxisAlignment: CrossAxisAlignment.end,
                  children: [
                    Text(
                      money.format(sale.sellerEarnings),
                      style: const TextStyle(
                        color: Colors.green,
                        fontSize: 18,
                        fontWeight: FontWeight.bold,
                      ),
                    ),
                    if (!connect && !direct)
                      Text(
                        '${sale.stripeFee == null ? sale.credits : (sale.sellerEarnings * 100).round()} Credits',
                        style: TextStyle(
                          color: Colors.white.withValues(alpha: 0.6),
                          fontSize: 12,
                        ),
                      ),
                  ],
                ),
              ],
            ),
            const SizedBox(height: 12),
            // Media Name
            Text(
              sale.mediaName ?? 'Media',
              style: const TextStyle(
                color: Colors.white,
                fontSize: 16,
                fontWeight: FontWeight.w500,
              ),
            ),
            const SizedBox(height: 8),
            amountRow(locale.t('wallet.gross'), sale.amount),
            if (sale.reversedGrossCents != 0)
              amountRow(
                locale.t('wallet.reversal'),
                -sale.reversedGrossCents / 100,
              ),
            if ((sale.merchantTaxCents ?? 0) > 0)
              amountRow(
                locale.t('wallet.merchantVat'),
                -sale.merchantTaxCents! / 100,
              ),
            amountRow('hauau', -platformFee / 100),
            if (reserve != null && reserve != 0)
              amountRow(locale.t('wallet.musicLicenseRounded'), -reserve / 100),
            if (sale.stripeFee != null)
              amountRow(locale.t('wallet.processingFee'), -stripeFee / 100),
            if ((sale.feeCurrencyAdjustmentCents ?? 0) != 0)
              amountRow(
                locale.t('wallet.currencyAdjustment'),
                -sale.feeCurrencyAdjustmentCents! / 100,
              ),
            if (direct || sale.availableAt != null)
              amountRow(locale.t('wallet.net'), sale.sellerEarnings),
            if (connect) ...[
              amountRow(
                locale.t(
                  sale.availableAt == null ? 'wallet.net' : 'wallet.sent',
                ),
                (sale.transferredCents ?? 0) / 100,
              ),
              if (sale.availableAt != null && sale.transferStatus == 'pending')
                Text(
                  '${locale.t(transferLabel)} · ${_dateFormat.format(DateTime.fromMillisecondsSinceEpoch(sale.availableAt!))}',
                )
              else if (sale.transferStatus != 'no_transfer')
                Text(locale.t(transferLabel)),
              if (sale.uncoveredCents > 0)
                amountRow(
                  locale.t('wallet.uncoveredAmount'),
                  -sale.uncoveredCents / 100,
                ),
            ],
            if (sale.commissionExactMicros != null)
              ExpansionTile(
                key: PageStorageKey('sale-fees-${sale.id}'),
                title: Text(locale.t('wallet.feeDetails')),
                tilePadding: EdgeInsets.zero,
                dense: true,
                shape: const Border(),
                children: [
                  amountRow(
                    'hauau',
                    sale.commissionExactMicros! / 1000000,
                    exact: true,
                  ),
                  amountRow(
                    '${locale.t('wallet.roundingRevenue')} (hauau)',
                    (sale.commissionRoundingMicros ?? 0) / 1000000,
                    exact: true,
                  ),
                  if ((sale.licenseLiabilityMicros ?? 0) > 0) ...[
                    amountRow(
                      sale.licenseSocieties?.join(', ') ?? 'GEMA',
                      sale.licenseLiabilityMicros! / 1000000,
                      exact: true,
                    ),
                    amountRow(
                      '${locale.t('wallet.roundingRevenue')} (${sale.licenseSocieties?.join(', ') ?? 'GEMA'})',
                      (sale.licenseRoundingMicros ?? 0) / 1000000,
                      exact: true,
                    ),
                  ],
                  if ((sale.feeCurrencyAdjustmentMicros ?? 0) != 0)
                    amountRow(
                      locale.t('wallet.currencyAdjustment'),
                      sale.feeCurrencyAdjustmentMicros! / 1000000,
                      exact: true,
                    ),
                  if (sale.chargeAmountMinor != null &&
                      sale.chargeCurrency != null &&
                      sale.chargeCurrency != 'eur')
                    Text(
                      '${locale.t('wallet.gross')} · ${NumberFormat.currency(locale: locale.activeCode, name: sale.chargeCurrency!.toUpperCase()).format(sale.chargeAmountMinor! / (sale.chargeCurrency == 'jpy' ? 1 : 100))}',
                    ),
                  if (sale.referenceDate != null &&
                      sale.unitsPerEuroMicros != null)
                    Text(
                      'ECB · ${sale.referenceDate} · 1 EUR = ${NumberFormat('0.######', locale.activeCode).format(sale.unitsPerEuroMicros! / 1000000)} ${sale.chargeCurrency?.toUpperCase()}',
                    ),
                ],
              ),
            const SizedBox(height: 8),
            // Details
            Row(
              children: [
                Icon(
                  Icons.access_time,
                  size: 14,
                  color: Colors.white.withValues(alpha: 0.6),
                ),
                const SizedBox(width: 4),
                Text(
                  _dateFormat.format(sale.createdAt),
                  style: TextStyle(
                    color: Colors.white.withValues(alpha: 0.6),
                    fontSize: 13,
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
