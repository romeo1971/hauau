import 'package:cloud_firestore/cloud_firestore.dart' show Timestamp;

import 'media_money.dart';

enum AvatarMediaType { image, video, audio, document }

enum MediaPriceSource { free, individual, global, unset }

typedef ResolvedMediaPrice = ({
  double amount,
  String currency,
  MediaPriceSource source,
});

/// Audio Cover Image (max 5 pro Audio Asset)
class AudioCoverImage {
  final String url; // Full-size Cover URL
  final String thumbUrl; // Thumbnail URL
  final double aspectRatio; // 9:16 oder 16:9
  final int index; // Position (0-4)

  const AudioCoverImage({
    required this.url,
    required this.thumbUrl,
    required this.aspectRatio,
    required this.index,
  });

  factory AudioCoverImage.fromMap(Map<String, dynamic> map) {
    return AudioCoverImage(
      url: (map['url'] as String?) ?? '',
      thumbUrl: (map['thumbUrl'] as String?) ?? '',
      aspectRatio: (map['aspectRatio'] as num?)?.toDouble() ?? 1.0,
      index: (map['index'] as int?) ?? 0,
    );
  }

  static List<AudioCoverImage>? readList(List<dynamic>? raw) {
    if (raw == null) return null;
    return raw
        .whereType<Map>()
        .map((e) => AudioCoverImage.fromMap(Map<String, dynamic>.from(e)))
        .toList()
      ..sort((a, b) => a.index.compareTo(b.index));
  }

  Map<String, dynamic> toMap() {
    return {
      'url': url,
      'thumbUrl': thumbUrl,
      'aspectRatio': aspectRatio,
      'index': index,
    };
  }
}

class AvatarMedia {
  final String id;

  /// Snapshot key for legacy rows whose stored ID differs from their path.
  final String? firestoreDocumentId;
  String get documentId => firestoreDocumentId ?? id;
  (String, AvatarMediaType, String) get identity =>
      (avatarId, type, documentId);

  final String avatarId;
  final AvatarMediaType type;
  final String url;
  final String? thumbUrl;
  final int createdAt;

  /// Immutable server time of this incarnation. Historical rows have no stamp.
  final Timestamp? mediaCreatedAt;
  final String? rightsMode;
  final Timestamp? rightsAt;
  final String? rightsUid;
  final String? rightsReceipt;
  final bool saleSuspended;
  bool hasSaleRightsFor(String? sellerUid) =>
      sellerUid != null &&
      rightsUid == sellerUid &&
      rightsMode == 'paid' &&
      rightsAt != null &&
      rightsReceipt?.isNotEmpty == true &&
      !saleSuspended;

  final int? durationMs;
  final int? posterPositionMs;
  final String? posterRevision;
  final bool explicitContent;

  /// Calendar date of the release, independent of upload time and time zone.
  final String? releaseDate;
  final double?
  aspectRatio; // width / height (z.B. 9/16 für Portrait, 16/9 für Landscape)
  final List<String>? tags; // KI-generierte Tags für Bilderkennung
  final String? originalFileName; // Originaler Dateiname für Anzeige
  final bool? isFree; // true = kostenlos, false = kostenpflichtig
  final double? _individualPrice;
  final String? _individualCurrency;
  final int? creditPriceEurCents;
  int? get priceInCredits => mediaPriceCredits(
    isFreeMedia ? 0 : price!,
    currency,
    creditPriceEurCents,
  );
  final ResolvedMediaPrice? resolvedPrice;
  double? get price => resolvedPrice?.source == MediaPriceSource.unset
      ? null
      : resolvedPrice?.amount ?? _individualPrice;
  String? get currency => resolvedPrice?.currency ?? _individualCurrency;
  final bool useGlobalPrice;
  final double? platformFeePercent; // Platform-Provision (0-100), Default: 20%
  final bool? voiceClone; // true = Voice Clone Audio für ElevenLabs
  final List<AudioCoverImage>?
  coverImages; // Audio Cover Images (max 5), nur für Audio

  const AvatarMedia({
    required this.id,
    required this.avatarId,
    this.firestoreDocumentId,
    required this.type,
    required this.url,
    this.thumbUrl,
    required this.createdAt,
    this.mediaCreatedAt,
    this.rightsMode,
    this.rightsAt,
    this.rightsUid,
    this.rightsReceipt,
    this.saleSuspended = false,
    this.durationMs,
    this.posterPositionMs,
    this.posterRevision,
    this.explicitContent = false,
    this.releaseDate,
    this.aspectRatio,
    this.tags,
    this.originalFileName,
    this.isFree,
    double? price,
    this.useGlobalPrice = false,
    String? currency,
    this.resolvedPrice,
    this.creditPriceEurCents,
    this.platformFeePercent,
    this.voiceClone,
    this.coverImages,
  }) : _individualPrice = price,
       _individualCurrency = currency;

  AvatarMedia withCovers(List<AudioCoverImage> covers) => AvatarMedia(
    id: id,
    firestoreDocumentId: firestoreDocumentId,
    avatarId: avatarId,
    type: type,
    url: url,
    thumbUrl: thumbUrl,
    createdAt: createdAt,
    mediaCreatedAt: mediaCreatedAt,
    rightsMode: rightsMode,
    rightsAt: rightsAt,
    rightsUid: rightsUid,
    rightsReceipt: rightsReceipt,
    saleSuspended: saleSuspended,
    durationMs: durationMs,
    posterPositionMs: posterPositionMs,
    posterRevision: posterRevision,
    explicitContent: explicitContent,
    releaseDate: releaseDate,
    aspectRatio: aspectRatio,
    tags: tags,
    originalFileName: originalFileName,
    isFree: isFree,
    price: _individualPrice,
    useGlobalPrice: useGlobalPrice,
    currency: _individualCurrency,
    resolvedPrice: resolvedPrice,
    creditPriceEurCents: creditPriceEurCents,
    platformFeePercent: platformFeePercent,
    voiceClone: voiceClone,
    coverImages: covers,
  );

  String get fileName {
    final name = originalFileName;
    if (name != null && name.isNotEmpty) return name;
    final path = Uri.tryParse(url)?.pathSegments.lastOrNull;
    return path == null || path.isEmpty ? id : path.split('/').last;
  }

  bool get isPortrait => aspectRatio != null && aspectRatio! < 1.0;
  bool get isLandscape => aspectRatio != null && aspectRatio! > 1.0;

  bool isSameItem(AvatarMedia other) => identity == other.identity;

  Object get priceSourceVersion => mediaCreatedAt ?? (id, createdAt, url);
  bool isSamePriceSource(AvatarMedia other) =>
      isSameItem(other) && priceSourceVersion == other.priceSourceVersion;

  ResolvedMediaPrice resolvePrice(Map? standard) => _resolvePrice(
    isFree,
    _individualPrice,
    _individualCurrency,
    useGlobalPrice,
    standard,
  );

  static ResolvedMediaPrice _resolvePrice(
    bool? isFree,
    double? price,
    String? currency,
    bool useGlobalPrice,
    Map? standard,
  ) {
    final globalCurrency = standard?['currency'] as String? ?? 'EUR';
    if (isFree == true) {
      return (
        amount: 0,
        currency: currency ?? globalCurrency,
        source: MediaPriceSource.free,
      );
    }
    if (standard?['enabled'] == true && (useGlobalPrice || price == null)) {
      return (
        amount: (standard?['price'] as num?)?.toDouble() ?? 0,
        currency: globalCurrency,
        source: MediaPriceSource.global,
      );
    }
    if (price != null) {
      return (
        amount: price,
        currency: currency ?? 'EUR',
        source: MediaPriceSource.individual,
      );
    }
    return (
      amount: 0,
      currency: globalCurrency,
      source: MediaPriceSource.unset,
    );
  }

  // Ist Media kostenlos? (isFree=true ODER price=0 ODER price=null)
  bool get isFreeMedia => isFree == true || price == null || price == 0.0;

  factory AvatarMedia.fromMap(
    Map<String, dynamic> map, {
    Map? globalPricing,
    String? documentId,
  }) {
    int toMillis(dynamic v) {
      if (v == null) return 0;
      if (v is num) return v.toInt();
      // Firestore Timestamp (lazy import avoidance): use toString fallback patterns
      final s = v.toString();
      // Try parsing ISO8601 or numeric string
      final parsedInt = int.tryParse(s);
      if (parsedInt != null) return parsedInt;
      final parsedDate = DateTime.tryParse(s);
      if (parsedDate != null) return parsedDate.millisecondsSinceEpoch;
      try {
        // Try common firestore Timestamp shape: has millisecondsSinceEpoch getter
        final msEpoch = (v as dynamic).millisecondsSinceEpoch as int?;
        if (msEpoch != null) return msEpoch;
      } catch (_) {}
      try {
        final dt = (v as dynamic).toDate() as DateTime?;
        if (dt != null) return dt.millisecondsSinceEpoch;
      } catch (_) {}
      return 0;
    }

    int? toMillisNullable(dynamic v) {
      if (v == null) return null;
      if (v is num) return v.toInt();
      final s = v.toString();
      final parsedInt = int.tryParse(s);
      if (parsedInt != null) return parsedInt;
      final parsedDate = DateTime.tryParse(s);
      if (parsedDate != null) return parsedDate.millisecondsSinceEpoch;
      try {
        final msEpoch = (v as dynamic).millisecondsSinceEpoch as int?;
        if (msEpoch != null) return msEpoch;
      } catch (_) {}
      try {
        final dt = (v as dynamic).toDate() as DateTime?;
        if (dt != null) return dt.millisecondsSinceEpoch;
      } catch (_) {}
      return null;
    }

    final typeStr = (map['type'] as String?) ?? 'image';
    final AvatarMediaType mediaType;
    switch (typeStr) {
      case 'video':
        mediaType = AvatarMediaType.video;
        break;
      case 'audio':
        mediaType = AvatarMediaType.audio;
        break;
      case 'document':
        mediaType = AvatarMediaType.document;
        break;
      default:
        mediaType = AvatarMediaType.image;
    }

    final price = (map['price'] as num?)?.toDouble();
    final currency = map['currency'] as String?;
    final isFree = map['isFree'] as bool?;
    final useGlobalPrice = map['useGlobalPrice'] == true;
    return AvatarMedia(
      resolvedPrice: globalPricing == null
          ? null
          : _resolvePrice(
              isFree,
              price,
              currency,
              useGlobalPrice,
              globalPricing[mediaType.name] as Map?,
            ),
      id: (map['id'] as String?) ?? documentId ?? '',
      firestoreDocumentId: documentId,
      avatarId: (map['avatarId'] as String?) ?? '',
      type: mediaType,
      url: (map['url'] as String?) ?? '',
      thumbUrl: map['thumbUrl'] as String?,
      createdAt: toMillis(map['createdAt']),
      mediaCreatedAt: map['mediaCreatedAt'] as Timestamp?,
      rightsMode: map['rightsMode'] as String?,
      rightsUid: map['rightsUid'] as String?,
      rightsReceipt: map['rightsReceipt'] as String?,
      saleSuspended: map['saleSuspended'] == true,
      rightsAt: map['rightsAt'] as Timestamp?,
      durationMs: toMillisNullable(map['durationMs']),
      posterPositionMs: map['posterPositionMs'] is int
          ? map['posterPositionMs'] as int
          : null,
      posterRevision: map['posterRevision'] is String
          ? map['posterRevision'] as String
          : null,
      explicitContent: map['explicitContent'] == true,
      releaseDate: map['releaseDate'] is String
          ? map['releaseDate'] as String
          : null,
      aspectRatio: (map['aspectRatio'] as num?)?.toDouble(),
      tags: (map['tags'] as List<dynamic>?)?.cast<String>(),
      originalFileName: map['originalFileName'] as String?,
      isFree: isFree,
      price: price,
      creditPriceEurCents: readCreditPriceEurCents(map['creditPriceEurCents']),
      useGlobalPrice: useGlobalPrice,
      currency: currency,
      platformFeePercent: (map['platformFeePercent'] as num?)?.toDouble(),
      voiceClone: map['voiceClone'] as bool?,
      coverImages: AudioCoverImage.readList(
        map['coverImages'] as List<dynamic>?,
      ),
    );
  }

  Map<String, dynamic> toMap() {
    String typeStr;
    switch (type) {
      case AvatarMediaType.video:
        typeStr = 'video';
        break;
      case AvatarMediaType.audio:
        typeStr = 'audio';
        break;
      case AvatarMediaType.image:
        typeStr = 'image';
        break;
      case AvatarMediaType.document:
        typeStr = 'document';
        break;
    }

    return {
      'id': id,
      'avatarId': avatarId,
      'type': typeStr,
      'url': url,
      'thumbUrl': thumbUrl,
      'createdAt': createdAt,
      if (mediaCreatedAt != null) 'mediaCreatedAt': mediaCreatedAt,
      if (rightsMode != null) 'rightsMode': rightsMode,
      if (rightsAt != null) 'rightsAt': rightsAt,
      if (rightsUid != null) 'rightsUid': rightsUid,
      if (rightsReceipt != null) 'rightsReceipt': rightsReceipt,
      if (saleSuspended) 'saleSuspended': true,
      'durationMs': durationMs,
      'posterPositionMs': ?posterPositionMs,
      'posterRevision': ?posterRevision,
      if (explicitContent) 'explicitContent': true,
      if (releaseDate != null) 'releaseDate': releaseDate,
      if (aspectRatio != null) 'aspectRatio': aspectRatio,
      if (tags != null) 'tags': tags,
      if (originalFileName != null) 'originalFileName': originalFileName,
      if (isFree != null) 'isFree': isFree,
      if (_individualPrice != null) 'price': _individualPrice,
      if (creditPriceEurCents != null)
        'creditPriceEurCents': creditPriceEurCents,
      if (useGlobalPrice) 'useGlobalPrice': true,
      if (_individualCurrency != null) 'currency': _individualCurrency,
      if (platformFeePercent != null) 'platformFeePercent': platformFeePercent,
      if (voiceClone != null) 'voiceClone': voiceClone,
      if (coverImages != null)
        'coverImages': coverImages!.map((e) => e.toMap()).toList(),
    };
  }
}
