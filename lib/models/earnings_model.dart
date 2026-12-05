import 'package:cloud_firestore/cloud_firestore.dart';

/// Verkaufs-Eintrag (pro Media-Kauf)
class Sale {
  final String id;
  final String sellerId; // User ID (Verkäufer)
  final String avatarId; // Über welchen Avatar verkauft
  final String mediaId; // Welches Media
  final String? mediaName;
  final String buyerId; // Käufer
  final int credits; // Credits bezahlt
  final double amount; // Euro-Wert
  final double platformFee; // Eure Provision
  final double? stripeFee;
  final int? adjustedStripeFeeCents;
  final int reversedGrossCents;
  final int? adjustedPlatformFeeCents;
  final int? licenseReserveCents;
  final int? adjustedLicenseReserveCents;
  final int? commissionExactMicros;
  final int? licenseLiabilityMicros;
  final List<String>? licenseSocieties;
  final int? commissionRoundingMicros;
  final int? licenseRoundingMicros;
  final int? roundingRevenueMicros;
  final int? feeCurrencyAdjustmentCents;
  final int? feeCurrencyAdjustmentMicros;
  final String? chargeCurrency;
  final int? chargeAmountMinor;
  final String? referenceDate;
  final int? unitsPerEuroMicros;
  final String? payoutMethod;
  final String? transferStatus;
  final int? transferredCents;
  final int? availableAt;
  final int? merchantTaxCents;
  final int uncoveredCents;
  final double sellerEarnings; // Verkäufer erhält
  final DateTime createdAt;
  final String status; // pending, completed, refunded

  Sale({
    required this.id,
    required this.sellerId,
    required this.avatarId,
    required this.mediaId,
    this.mediaName,
    required this.buyerId,
    required this.credits,
    required this.amount,
    required this.platformFee,
    this.stripeFee,
    this.adjustedStripeFeeCents,
    this.reversedGrossCents = 0,
    this.adjustedPlatformFeeCents,
    this.licenseReserveCents,
    this.adjustedLicenseReserveCents,
    this.commissionExactMicros,
    this.licenseLiabilityMicros,
    this.licenseSocieties,
    this.commissionRoundingMicros,
    this.licenseRoundingMicros,
    this.roundingRevenueMicros,
    this.feeCurrencyAdjustmentCents,
    this.feeCurrencyAdjustmentMicros,
    this.chargeCurrency,
    this.chargeAmountMinor,
    this.referenceDate,
    this.unitsPerEuroMicros,
    this.payoutMethod,
    this.transferStatus,
    this.transferredCents,
    this.availableAt,
    this.merchantTaxCents,
    this.uncoveredCents = 0,
    required this.sellerEarnings,
    required this.createdAt,
    required this.status,
  });

  factory Sale.fromFirestore(DocumentSnapshot doc) {
    final data = doc.data() as Map<String, dynamic>;
    return Sale.fromMap(doc.id, data);
  }

  factory Sale.fromMap(String id, Map<String, dynamic> map) {
    final stripeFeeCents = map['stripeFeeCents'] as num?;
    return Sale(
      id: id,
      sellerId: map['sellerId'] as String,
      avatarId: map['avatarId'] as String,
      mediaId: map['mediaId'] as String,
      mediaName: map['mediaName'] as String?,
      buyerId: map['buyerId'] as String,
      credits:
          ((map['credits'] as num?)?.toInt() ?? 0) *
          (map['creditUnit'] == 'cent' ? 1 : 10),
      amount: (map['amount'] as num).toDouble(),
      platformFee: (map['platformFee'] as num).toDouble(),
      stripeFee: stripeFeeCents == null ? null : stripeFeeCents / 100,
      adjustedStripeFeeCents: (map['adjustedStripeFeeCents'] as num?)?.toInt(),
      reversedGrossCents: (map['reversedGrossCents'] as num?)?.toInt() ?? 0,
      adjustedPlatformFeeCents: (map['adjustedPlatformFeeCents'] as num?)
          ?.toInt(),
      licenseReserveCents: (map['licenseReserveCents'] as num?)?.toInt(),
      adjustedLicenseReserveCents: (map['adjustedLicenseReserveCents'] as num?)
          ?.toInt(),
      commissionExactMicros:
          ((map['adjustedCommissionExactMicros'] ??
                      map['commissionExactMicros'])
                  as num?)
              ?.toInt(),
      licenseLiabilityMicros: (map['licenseLiabilityMicros'] as num?)?.toInt(),
      licenseSocieties: (map['licenseSocieties'] as List?)
          ?.whereType<String>()
          .toList(),
      commissionRoundingMicros:
          ((map['adjustedCommissionRoundingMicros'] ??
                      map['commissionRoundingMicros'])
                  as num?)
              ?.toInt(),
      licenseRoundingMicros:
          ((map['adjustedLicenseRoundingMicros'] ??
                      map['licenseRoundingMicros'])
                  as num?)
              ?.toInt(),
      feeCurrencyAdjustmentCents:
          ((map['adjustedFeeCurrencyAdjustmentCents'] ??
                      map['feeCurrencyAdjustmentCents'])
                  as num?)
              ?.toInt(),
      roundingRevenueMicros:
          ((map['adjustedRoundingRevenueMicros'] ??
                      map['roundingRevenueMicros'])
                  as num?)
              ?.toInt(),
      feeCurrencyAdjustmentMicros:
          ((map['adjustedFeeCurrencyAdjustmentMicros'] ??
                      map['feeCurrencyAdjustmentMicros'])
                  as num?)
              ?.toInt(),
      chargeCurrency: map['chargeCurrency'] as String?,
      chargeAmountMinor: (map['chargeAmountMinor'] as num?)?.toInt(),
      referenceDate: map['referenceRate']?['date'] as String?,
      unitsPerEuroMicros: (map['referenceRate']?['unitsPerEuroMicros'] as num?)
          ?.toInt(),
      payoutMethod: map['payoutMethod'] as String?,
      transferStatus: map['transferStatus'] as String?,
      transferredCents: (map['transferredCents'] as num?)?.toInt(),
      availableAt: (map['availableAt'] as num?)?.toInt(),
      merchantTaxCents:
          ((map['adjustedMerchantTaxCents'] ?? map['merchantTaxCents']) as num?)
              ?.toInt(),
      uncoveredCents: (map['uncoveredCents'] as num?)?.toInt() ?? 0,
      sellerEarnings: (map['sellerEarnings'] as num).toDouble(),
      createdAt: (map['createdAt'] as Timestamp).toDate(),
      status: (map['status'] as String?) ?? 'completed',
    );
  }

  Map<String, dynamic> toMap() {
    return {
      'sellerId': sellerId,
      'avatarId': avatarId,
      'mediaId': mediaId,
      if (mediaName != null) 'mediaName': mediaName,
      'buyerId': buyerId,
      'credits': credits,
      'creditUnit': 'cent',
      'amount': amount,
      'platformFee': platformFee,
      if (reversedGrossCents != 0) 'reversedGrossCents': reversedGrossCents,
      if (adjustedPlatformFeeCents != null)
        'adjustedPlatformFeeCents': adjustedPlatformFeeCents,
      if (licenseReserveCents != null)
        'licenseReserveCents': licenseReserveCents,
      if (adjustedLicenseReserveCents != null)
        'adjustedLicenseReserveCents': adjustedLicenseReserveCents,
      if (commissionExactMicros != null)
        'commissionExactMicros': commissionExactMicros,
      if (licenseSocieties != null) 'licenseSocieties': licenseSocieties,
      if (licenseLiabilityMicros != null)
        'licenseLiabilityMicros': licenseLiabilityMicros,
      if (commissionRoundingMicros != null)
        'commissionRoundingMicros': commissionRoundingMicros,
      if (licenseRoundingMicros != null)
        'licenseRoundingMicros': licenseRoundingMicros,
      if (feeCurrencyAdjustmentCents != null)
        'feeCurrencyAdjustmentCents': feeCurrencyAdjustmentCents,
      if (roundingRevenueMicros != null)
        'roundingRevenueMicros': roundingRevenueMicros,
      if (feeCurrencyAdjustmentMicros != null)
        'feeCurrencyAdjustmentMicros': feeCurrencyAdjustmentMicros,
      if (chargeCurrency != null) 'chargeCurrency': chargeCurrency,
      if (chargeAmountMinor != null) 'chargeAmountMinor': chargeAmountMinor,
      if (referenceDate != null)
        'referenceRate': {
          'date': referenceDate,
          'unitsPerEuroMicros': unitsPerEuroMicros,
        },
      if (payoutMethod != null) 'payoutMethod': payoutMethod,
      if (transferStatus != null) 'transferStatus': transferStatus,
      if (transferredCents != null) 'transferredCents': transferredCents,
      if (availableAt != null) 'availableAt': availableAt,
      if (merchantTaxCents != null) 'merchantTaxCents': merchantTaxCents,
      if (uncoveredCents != 0) 'uncoveredCents': uncoveredCents,
      'sellerEarnings': sellerEarnings,
      if (stripeFee != null) 'stripeFeeCents': (stripeFee! * 100).round(),
      if (adjustedStripeFeeCents != null)
        'adjustedStripeFeeCents': adjustedStripeFeeCents,
      'createdAt': Timestamp.fromDate(createdAt),
      'status': status,
    };
  }
}
