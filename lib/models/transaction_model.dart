import 'package:cloud_firestore/cloud_firestore.dart';

/// Transaktionstypen
enum TransactionType {
  creditPurchase, // Credits gekauft
  creditGift, // Geschenk vom Hauptadmin
  walletAdjustment,
  sellerWithdrawal,
  mediaDirectSale,
  mediaConnectSale,
  mediaDirectAdjustment,
  mediaConnectAdjustment,
  creditSpent, // Credits ausgegeben
  creditEarned, // Credits durch Verkäufe erhalten
  mediaPurchase, // Media direkt gekauft (ohne Credits)
  duplicateMediaPayment, // Zweite Zahlung für ein bereits gekauftes Medium
}

/// Media-Typ für Transaktionen
enum PurchasedMediaType {
  image,
  video,
  audio,
  bundle, // Mehrere Medien
}

/// Transaktion Model
class Transaction {
  final String id;
  final String userId;
  final TransactionType type;
  final String? action;
  final String? reason;
  final int? sellerAdjustmentCents;
  final int? feeCents;
  final int? netCents;
  final int? grossCents;
  final int? debtOffsetCents;
  final int? credits; // Credits amount (bei credit-bezogenen Transaktionen)
  final double? amount; // Geld amount in EUR/USD
  final String? currency; // eur, usd
  final double? exchangeRate; // Wechselkurs bei USD
  final String? stripeSessionId; // Stripe Checkout Session ID
  final String? paymentIntent; // Stripe Payment Intent
  final String status; // pending, completed, failed, refunded
  final DateTime createdAt;

  // Für Media-Käufe
  final bool isMediaRefund;
  final String? mediaId; // ID des gekauften Mediums
  final PurchasedMediaType? mediaType; // Typ des Mediums
  final String? mediaUrl; // URL des Mediums
  final String? mediaName; // Name des Mediums
  final String? avatarId; // Avatar dem das Medium gehört
  final List<String>? mediaIds; // Bei Bundle: Mehrere Media IDs

  // Rechnungs-Daten
  final String? invoiceNumber; // Rechnungsnummer
  final String? invoicePdfUrl; // URL zur PDF-Rechnung
  // Nachweis-Status (OTS): pending | stamped | stored | not_anchored | error
  final String? anchorStatus;

  Transaction({
    required this.id,
    required this.userId,
    required this.type,
    this.action,
    this.reason,
    this.sellerAdjustmentCents,
    this.feeCents,
    this.netCents,
    this.grossCents,
    this.debtOffsetCents,
    this.credits,
    this.amount,
    this.currency,
    this.exchangeRate,
    this.stripeSessionId,
    this.paymentIntent,
    required this.status,
    required this.createdAt,
    this.isMediaRefund = false,
    this.mediaId,
    this.mediaType,
    this.mediaUrl,
    this.mediaName,
    this.avatarId,
    this.mediaIds,
    this.invoiceNumber,
    this.invoicePdfUrl,
    this.anchorStatus,
  });

  factory Transaction.fromFirestore(DocumentSnapshot doc) {
    final data = doc.data() as Map<String, dynamic>;
    return Transaction.fromMap(doc.id, data);
  }

  factory Transaction.fromMap(String id, Map<String, dynamic> map) {
    // Parse TransactionType
    TransactionType type;
    switch (map['type'] as String?) {
      case 'credit_purchase':
        type = TransactionType.creditPurchase;
        break;
      case 'credit_gift':
        type = TransactionType.creditGift;
        break;
      case 'wallet_adjustment':
        type = TransactionType.walletAdjustment;
        break;
      case 'seller_withdrawal':
        type = TransactionType.sellerWithdrawal;
        break;
      case 'media_direct_sale':
        type = TransactionType.mediaDirectSale;
        break;
      case 'media_connect_sale':
        type = TransactionType.mediaConnectSale;
        break;
      case 'media_direct_adjustment':
        type = TransactionType.mediaDirectAdjustment;
        break;
      case 'media_connect_adjustment':
        type = TransactionType.mediaConnectAdjustment;
        break;
      case 'service_spent':
      case 'credit_spent':
        type = TransactionType.creditSpent;
        break;
      case 'service_refund':
      case 'credit_earned':
        type = TransactionType.creditEarned;
        break;
      case 'media_purchase_duplicate':
        type = TransactionType.duplicateMediaPayment;
        break;
      case 'media_purchase_refund':
      case 'media_purchase':
        type = TransactionType.mediaPurchase;
        break;
      default:
        type = TransactionType.creditPurchase;
    }

    // Parse PurchasedMediaType
    PurchasedMediaType? mediaType;
    if (map['mediaType'] != null) {
      switch (map['mediaType'] as String) {
        case 'image':
          mediaType = PurchasedMediaType.image;
          break;
        case 'video':
          mediaType = PurchasedMediaType.video;
          break;
        case 'audio':
          mediaType = PurchasedMediaType.audio;
          break;
        case 'bundle':
          mediaType = PurchasedMediaType.bundle;
          break;
      }
    }

    return Transaction(
      id: id,
      userId: map['userId'] as String,
      type: type,
      action: const {'service_spent', 'service_refund'}.contains(map['type'])
          ? map['type'] as String
          : map['action'] as String?,
      reason: map['reason'] as String?,
      sellerAdjustmentCents: (map['sellerAdjustmentCents'] as num?)?.toInt(),
      feeCents: (map['feeCents'] as num?)?.toInt(),
      netCents: (map['netCents'] as num?)?.toInt(),
      grossCents: (map['grossCents'] as num?)?.toInt(),
      debtOffsetCents: map['type'] == 'service_refund'
          ? (map['debtOffsetCents'] as num?)?.toInt()
          : null,
      credits: (map['credits'] as num?) == null
          ? null
          : (map['credits'] as num).toInt() *
                (map['creditUnit'] == 'cent' ? 1 : 10),
      amount: (map['amount'] as num?)?.toDouble(),
      currency: map['currency'] as String?,
      exchangeRate: (map['exchangeRate'] as num?)?.toDouble(),
      stripeSessionId: map['stripeSessionId'] as String?,
      paymentIntent: map['paymentIntent'] as String?,
      status:
          (map['packageRefundStatus'] as String?) ??
          (map['status'] as String?) ??
          'pending',
      createdAt: (map['createdAt'] as Timestamp).toDate(),
      isMediaRefund: map['type'] == 'media_purchase_refund',
      mediaId: map['mediaId'] as String?,
      mediaType: mediaType,
      mediaUrl: map['mediaUrl'] as String?,
      mediaName: map['mediaName'] as String?,
      avatarId: map['avatarId'] as String?,
      mediaIds: (map['mediaIds'] as List<dynamic>?)?.cast<String>(),
      invoiceNumber: map['invoiceNumber'] as String?,
      invoicePdfUrl: map['invoicePdfUrl'] as String?,
      anchorStatus: map['anchorStatus'] as String?,
    );
  }

  Map<String, dynamic> toMap() {
    String typeStr;
    switch (type) {
      case TransactionType.creditPurchase:
        typeStr = 'credit_purchase';
        break;
      case TransactionType.creditGift:
        typeStr = 'credit_gift';
        break;
      case TransactionType.creditSpent:
        typeStr = action == 'service_spent' ? 'service_spent' : 'credit_spent';
        break;
      case TransactionType.walletAdjustment:
        typeStr = 'wallet_adjustment';
        break;
      case TransactionType.sellerWithdrawal:
        typeStr = 'seller_withdrawal';
        break;
      case TransactionType.creditEarned:
        typeStr = action == 'service_refund'
            ? 'service_refund'
            : 'credit_earned';
        break;
      case TransactionType.mediaDirectSale:
        typeStr = 'media_direct_sale';
        break;
      case TransactionType.mediaConnectSale:
        typeStr = 'media_connect_sale';
        break;
      case TransactionType.mediaDirectAdjustment:
        typeStr = 'media_direct_adjustment';
        break;
      case TransactionType.mediaConnectAdjustment:
        typeStr = 'media_connect_adjustment';
        break;
      case TransactionType.duplicateMediaPayment:
        typeStr = 'media_purchase_duplicate';
        break;
      case TransactionType.mediaPurchase:
        typeStr = isMediaRefund ? 'media_purchase_refund' : 'media_purchase';
        break;
    }

    String? mediaTypeStr;
    if (mediaType != null) {
      switch (mediaType!) {
        case PurchasedMediaType.image:
          mediaTypeStr = 'image';
          break;
        case PurchasedMediaType.video:
          mediaTypeStr = 'video';
          break;
        case PurchasedMediaType.audio:
          mediaTypeStr = 'audio';
          break;
        case PurchasedMediaType.bundle:
          mediaTypeStr = 'bundle';
          break;
      }
    }

    return {
      'userId': userId,
      'type': typeStr,
      if (action != null) 'action': action,
      if (reason != null) 'reason': reason,
      if (sellerAdjustmentCents != null)
        'sellerAdjustmentCents': sellerAdjustmentCents,
      if (feeCents != null) 'feeCents': feeCents,
      if (netCents != null) 'netCents': netCents,
      if (grossCents != null) 'grossCents': grossCents,
      if (credits != null) ...{'credits': credits, 'creditUnit': 'cent'},
      if (debtOffsetCents != null) 'debtOffsetCents': debtOffsetCents,
      if (amount != null) 'amount': amount,
      if (currency != null) 'currency': currency,
      if (exchangeRate != null) 'exchangeRate': exchangeRate,
      if (stripeSessionId != null) 'stripeSessionId': stripeSessionId,
      if (paymentIntent != null) 'paymentIntent': paymentIntent,
      'status': status,
      'createdAt': Timestamp.fromDate(createdAt),
      if (mediaId != null) 'mediaId': mediaId,
      'mediaType': ?mediaTypeStr,
      if (mediaUrl != null) 'mediaUrl': mediaUrl,
      if (mediaName != null) 'mediaName': mediaName,
      if (avatarId != null) 'avatarId': avatarId,
      if (mediaIds != null) 'mediaIds': mediaIds,
      if (invoiceNumber != null) 'invoiceNumber': invoiceNumber,
      if (invoicePdfUrl != null) 'invoicePdfUrl': invoicePdfUrl,
      if (anchorStatus != null) 'anchorStatus': anchorStatus,
    };
  }

  /// Betrag in Hauptwährungseinheit (z. B. EUR) – Firestore speichert Cents
  double get amountMajorUnit => (amount ?? 0.0) / 100.0;

  // The ledger normalizes even historical JPY amounts to hundredths.
  String get currencyCode => switch (currency?.trim().toUpperCase()) {
    null || '' || '€' => 'EUR',
    r'$' || r'US$' => 'USD',
    '£' => 'GBP',
    '¥' => 'JPY',
    final code => code,
  };

  String get formattedAmount {
    final symbol = switch (currencyCode) {
      'USD' => r'$',
      'EUR' => '€',
      final code => code,
    };
    final wholeYen = currencyCode == 'JPY' && (amount ?? 0) % 100 == 0;
    return '${amountMajorUnit.toStringAsFixed(wholeYen ? 0 : 2)} $symbol';
  }

  /// Formatiert Credits für Anzeige
  String get formattedCredits {
    if (credits == null) return '-';
    return '$credits 💎';
  }

  /// Icon basierend auf Transaktionstyp
  String get typeIcon {
    switch (type) {
      case TransactionType.creditPurchase:
        return '💳';
      case TransactionType.creditGift:
        return '🎁';
      case TransactionType.sellerWithdrawal:
        return '🏦';
      case TransactionType.mediaDirectSale:
      case TransactionType.mediaConnectSale:
      case TransactionType.mediaDirectAdjustment:
      case TransactionType.mediaConnectAdjustment:
      case TransactionType.walletAdjustment:
        return '📋';
      case TransactionType.creditSpent:
      case TransactionType.creditEarned:
        return '💎';
      case TransactionType.duplicateMediaPayment:
      case TransactionType.mediaPurchase:
        return '🖼️';
    }
  }

  bool get isSellerSale =>
      type == TransactionType.mediaDirectSale ||
      type == TransactionType.mediaConnectSale;
  bool get isSellerAdjustment =>
      type == TransactionType.mediaDirectAdjustment ||
      type == TransactionType.mediaConnectAdjustment;

  bool get hasPurchaseInvoice =>
      invoiceNumber != null &&
      !isSellerSale &&
      !isSellerAdjustment &&
      !(type == TransactionType.creditEarned && id.startsWith('sale_'));

  int? get creditDelta {
    final value = credits;
    if (value == null || isSellerSale || isSellerAdjustment) return null;
    if (action == 'service_refund') return value - (debtOffsetCents ?? 0);
    if (type == TransactionType.walletAdjustment &&
        value == 0 &&
        sellerAdjustmentCents == null) {
      return null;
    }
    return type == TransactionType.creditSpent ? -value.abs() : value;
  }

  String? get titleKey {
    if (action == 'service_spent') return 'payment.spent';
    if (action == 'service_refund') return 'creatorAd.refunded';
    if (type == TransactionType.creditGift) return 'transactions.creditGift';
    if (type == TransactionType.sellerWithdrawal) return 'wallet.sent';
    if (isSellerSale) return 'wallet.gross';
    if (isSellerAdjustment) {
      return switch (action) {
        'sale_reversal' => 'wallet.reversal',
        'sale_reinstated' => 'wallet.reinstated',
        _ => 'wallet.adjustment',
      };
    }
    if (type != TransactionType.walletAdjustment) return null;
    return switch (action) {
      'freeze' => 'wallet.frozen',
      'unfreeze' => 'wallet.unfrozen',
      'holdPayout' => 'wallet.held',
      'releasePayout' => 'wallet.released',
      'debit' => 'wallet.debit',
      'timeline_ad_package' => 'timelineAd.title',
      'timeline_ad_reservation' => 'creatorAd.budget',
      'timeline_ad_return' => 'creatorAd.refunded',
      'package_refund' => 'creatorAd.refunded',
      'sale_reversal' => 'wallet.reversal',
      'sale_reinstated' => 'wallet.reinstated',
      _ => 'wallet.adjustment',
    };
  }

  /// Beschreibung basierend auf Typ
  String get typeDescription {
    switch (type) {
      case TransactionType.creditPurchase:
        return 'Credits gekauft';
      case TransactionType.creditGift:
        return 'Credits geschenkt bekommen';
      case TransactionType.sellerWithdrawal:
        return 'Auszahlung';
      case TransactionType.mediaDirectSale:
      case TransactionType.mediaConnectSale:
        return mediaName ?? titleKey!;
      case TransactionType.mediaDirectAdjustment:
      case TransactionType.mediaConnectAdjustment:
      case TransactionType.walletAdjustment:
        return 'Kontobuchung';
      case TransactionType.creditSpent:
        return mediaName ?? 'Media freigeschaltet';
      case TransactionType.creditEarned:
        return 'Credits aus Verkauf';
      case TransactionType.duplicateMediaPayment:
        return 'Doppelte Medienzahlung';
      case TransactionType.mediaPurchase:
        return mediaName ?? 'Media gekauft';
    }
  }
}
