enum AvatarMediaType { image, video, audio, document }

enum MediaPriceSource { free, individual, global, unset }

typedef ResolvedMediaPrice = ({
  double amount,
  String currency,
  MediaPriceSource source,
});

/// Audio Cover Image (max 5 pro Audio Asset)
class AudioCoverImage {
  final String url;          // Full-size Cover URL
  final String thumbUrl;     // Thumbnail URL
  final double aspectRatio;  // 9:16 oder 16:9
  final int index;           // Position (0-4)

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
  final String avatarId;
  final AvatarMediaType type;
  final String url;
  final String? thumbUrl;
  final int createdAt;
  final int? durationMs;
  final double?
  aspectRatio; // width / height (z.B. 9/16 für Portrait, 16/9 für Landscape)
  final List<String>? tags; // KI-generierte Tags für Bilderkennung
  final String? originalFileName; // Originaler Dateiname für Anzeige
  final bool? isFree; // true = kostenlos, false = kostenpflichtig
  final double? _individualPrice;
  final String? _individualCurrency;
  final ResolvedMediaPrice? resolvedPrice;
  double? get price => resolvedPrice?.source == MediaPriceSource.unset
      ? null
      : resolvedPrice?.amount ?? _individualPrice;
  String? get currency => resolvedPrice?.currency ?? _individualCurrency;
  final bool useGlobalPrice;
  final double? platformFeePercent; // Platform-Provision (0-100), Default: 20%
  final bool? voiceClone; // true = Voice Clone Audio für ElevenLabs
  final List<AudioCoverImage>? coverImages; // Audio Cover Images (max 5), nur für Audio

  const AvatarMedia({
    required this.id,
    required this.avatarId,
    required this.type,
    required this.url,
    this.thumbUrl,
    required this.createdAt,
    this.durationMs,
    this.aspectRatio,
    this.tags,
    this.originalFileName,
    this.isFree,
    double? price,
    this.useGlobalPrice = false,
    String? currency,
    this.resolvedPrice,
    this.platformFeePercent,
    this.voiceClone,
    this.coverImages,
  }) : _individualPrice = price,
       _individualCurrency = currency;

  bool get isPortrait => aspectRatio != null && aspectRatio! < 1.0;
  bool get isLandscape => aspectRatio != null && aspectRatio! > 1.0;

  bool isSameItem(AvatarMedia other) =>
      avatarId == other.avatarId && type == other.type && id == other.id;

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

  factory AvatarMedia.fromMap(Map<String, dynamic> map, {Map? globalPricing}) {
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
      id: (map['id'] as String?) ?? '',
      avatarId: (map['avatarId'] as String?) ?? '',
      type: mediaType,
      url: (map['url'] as String?) ?? '',
      thumbUrl: map['thumbUrl'] as String?,
      createdAt: toMillis(map['createdAt']),
      durationMs: toMillisNullable(map['durationMs']),
      aspectRatio: (map['aspectRatio'] as num?)?.toDouble(),
      tags: (map['tags'] as List<dynamic>?)?.cast<String>(),
      originalFileName: map['originalFileName'] as String?,
      isFree: isFree,
      price: price,
      useGlobalPrice: useGlobalPrice,
      currency: currency,
      platformFeePercent: (map['platformFeePercent'] as num?)?.toDouble(),
      voiceClone: map['voiceClone'] as bool?,
      coverImages: (map['coverImages'] as List<dynamic>?)
          ?.map((e) => AudioCoverImage.fromMap(e as Map<String, dynamic>))
          .toList(),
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
      'durationMs': durationMs,
      if (aspectRatio != null) 'aspectRatio': aspectRatio,
      if (tags != null) 'tags': tags,
      if (originalFileName != null) 'originalFileName': originalFileName,
      if (isFree != null) 'isFree': isFree,
      if (_individualPrice != null) 'price': _individualPrice,
      if (useGlobalPrice) 'useGlobalPrice': true,
      if (_individualCurrency != null) 'currency': _individualCurrency,
      if (platformFeePercent != null) 'platformFeePercent': platformFeePercent,
      if (voiceClone != null) 'voiceClone': voiceClone,
      if (coverImages != null && coverImages!.isNotEmpty)
        'coverImages': coverImages!.map((e) => e.toMap()).toList(),
    };
  }
}
