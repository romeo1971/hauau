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
      'sellerEarnings': sellerEarnings,
      if (stripeFee != null) 'stripeFeeCents': (stripeFee! * 100).round(),
      if (adjustedStripeFeeCents != null)
        'adjustedStripeFeeCents': adjustedStripeFeeCents,
      'createdAt': Timestamp.fromDate(createdAt),
      'status': status,
    };
  }
}
