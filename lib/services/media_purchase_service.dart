import 'dart:convert';
import 'dart:math';
import 'package:crypto/crypto.dart' show sha256;
import 'package:shared_preferences/shared_preferences.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart';
import 'package:cloud_functions/cloud_functions.dart';
import '../models/media_models.dart';
import 'localization_service.dart';
import 'media_checkout_return.dart';
import 'moments_service.dart';
import '../models/media_money.dart';
import '../web/web_helpers.dart' as web;

sealed class TimelineOffer {
  Map<String, dynamic> get occurrence;
  String get avatarId;
  String get title;
  double get price;
  String? get currency;
  int? get credits;
  String get key;
  bool includesType(AvatarMediaType type);
}

typedef MediaBasketStatus = ({
  String state,
  String? reason,
  String? refundStatus,
  List<int> paidItems,
});

class TimelineMediaOffer extends TimelineOffer {
  final AvatarMedia media;
  @override
  final Map<String, dynamic> occurrence;
  @override
  String get avatarId => media.avatarId;
  @override
  String get title => media.fileName;
  @override
  double get price => media.price ?? 0;
  @override
  String? get currency => media.currency;
  @override
  int? get credits =>
      requiresLicensedCardPayment(occurrence) ? null : media.priceInCredits;
  @override
  bool includesType(AvatarMediaType type) => media.type == type;
  @override
  String get key =>
      jsonEncode([media.avatarId, media.type.name, media.documentId]);
  TimelineMediaOffer(this.media, this.occurrence);
}

class TimelineBundleOffer extends TimelineOffer {
  TimelineBundleOffer(this.occurrence);
  @override
  final Map<String, dynamic> occurrence;
  String get id => occurrence['bundleId'] as String;
  int get revision => occurrence['revision'] as int;
  @override
  String get avatarId => occurrence['avatarId'] as String;
  @override
  String get title => occurrence['title'] as String;
  @override
  double get price => (occurrence['cents'] as int) / 100;
  @override
  String get currency => occurrence['currency'] as String;
  @override
  int? get credits => mediaPriceCredits(
    price,
    currency,
    readCreditPriceEurCents(occurrence['creditPriceEurCents']),
  );
  @override
  String get key => jsonEncode([avatarId, 'bundle', id]);
  List<Map<String, dynamic>> get members =>
      (occurrence['items'] as List).cast<Map<String, dynamic>>();
  @override
  bool includesType(AvatarMediaType type) =>
      members.any((m) => m['mediaType'] == type.name);
}

class TimelineOfferPage {
  const TimelineOfferPage(this.items, this.next);
  final List<TimelineOffer> items;
  final Map<String, dynamic>? next;

  factory TimelineOfferPage.decode(dynamic data) {
    final rows = (data is List ? data : data['items']) as List;
    final items = <TimelineOffer>[
      for (final row in rows)
        if (row['bundleId'] is String)
          TimelineBundleOffer(row)
        else
          TimelineMediaOffer(
            AvatarMedia.fromMap(row['media'], documentId: row['documentId']),
            row,
          ),
    ];
    return TimelineOfferPage(
      items.where((offer) => supportedMediaCurrency(offer.currency)).toList(),
      data is Map ? data['next'] as Map<String, dynamic>? : null,
    );
  }
}

Uri? mediaOrderDownloadPage(String value) {
  final link = Uri.tryParse(value);
  if (link == null || link.path != '/promotion.html') return null;
  final order = link.queryParameters['order'] ?? '';
  final file = link.queryParameters['file'] ?? '';
  if (!RegExp(r'^[a-f0-9]{64}$').hasMatch(order) ||
      !RegExp(r'^(0|[1-9][0-9]*)$').hasMatch(file)) {
    return null;
  }
  final base = kIsWeb
      ? Uri.base
      : Uri.https(
          '${FirebaseFirestore.instance.app.options.projectId}.web.app',
        );
  return base
      .resolve('/promotion.html')
      .replace(queryParameters: {'order': order, 'file': file});
}

class MediaCardPaymentIssue implements Exception {
  const MediaCardPaymentIssue._(this.label);
  const MediaCardPaymentIssue.declined()
    : label = 'campaignShop.cardAuthorizationDeclined';
  const MediaCardPaymentIssue.licenseUnavailable()
    : label = 'mediaTariff.saleUnavailable';
  final String label;
  bool get refundPending => label == 'creatorAd.refundPending';

  factory MediaCardPaymentIssue.refund(String? status) =>
      MediaCardPaymentIssue._(switch (status) {
        'succeeded' ||
        'refunded' ||
        'duplicate_refunded' => 'creatorAd.refunded',
        'requires_action' ||
        'pending' ||
        'refund_pending' ||
        'duplicate_refund_pending' => 'creatorAd.refundPending',
        _ => 'creatorAd.refundReview',
      });

  static MediaCardPaymentIssue? fromReceipt(Map<String, dynamic>? receipt) {
    if (receipt?['type'] == 'media_payment_declined' &&
        receipt?['status'] == 'card_authorization_declined') {
      return const MediaCardPaymentIssue.declined();
    }
    if (receipt?['type'] == 'media_payment_declined' &&
        receipt?['status'] == 'seller_tax_review') {
      return const MediaCardPaymentIssue.licenseUnavailable();
    }
    if (receipt?['type'] == 'media_purchase_refund' ||
        receipt?['type'] == 'media_purchase_duplicate') {
      if (receipt?['refundStatus'] == 'requires_action' &&
          const {
            'refund_review',
            'duplicate_review',
          }.contains(receipt?['status'])) {
        return MediaCardPaymentIssue.refund('requires_action');
      }
      return MediaCardPaymentIssue.refund(receipt?['status'] as String?);
    }
    return null;
  }
}

class MediaBasketQuote {
  const MediaBasketQuote._(
    this.id,
    this.currency,
    this.total,
    this.expiresAt,
    this.converted,
  );
  final String id, currency;
  final int total;
  final DateTime expiresAt;
  final Map<String, int> converted;
  bool get valid => expiresAt.isAfter(DateTime.now());

  factory MediaBasketQuote.read(Map data, List<TimelineOffer> offers) {
    final id = data['quoteId'], currency = data['chargeCurrency'];
    final total = data['chargeTotalMinor'],
        expiry = data['expiresAt'],
        rows = data['items'];
    if (id is! String ||
        id.isEmpty ||
        !const {'eur', 'usd'}.contains(currency) ||
        total is! int ||
        total <= 0 ||
        expiry is! int ||
        rows is! List ||
        rows.length != offers.length) {
      throw const FormatException('Invalid checkout quote');
    }
    final converted = <String, int>{}, seen = <int>{};
    var sum = 0;
    for (final row in rows) {
      final index = row['index'], amount = row['chargeMinor'];
      if (index is! int ||
          index < 0 ||
          index >= offers.length ||
          !seen.add(index) ||
          amount is! int ||
          amount < 0) {
        throw const FormatException('Invalid checkout item');
      }
      final offer = offers[index];
      final source = mediaPriceCents(offer.price);
      if (row['amountMinor'] != source ||
          row['currency'] != mediaCurrencyCode(offer.currency) ||
          (source == 0) != (amount == 0) ||
          row['currency'] == currency && source != amount) {
        throw const FormatException('Checkout price changed');
      }
      if (row['currency'] != currency && amount > 0) {
        converted[offer.key] = amount;
      }
      sum += amount;
    }
    if (sum != total) throw const FormatException('Checkout total changed');
    return MediaBasketQuote._(
      id,
      currency as String,
      total,
      DateTime.fromMillisecondsSinceEpoch(expiry),
      Map.unmodifiable(converted),
    );
  }
}

String mediaPurchaseError(Object error, LocalizationService localization) {
  if (error is MediaCardPaymentIssue) return localization.t(error.label);
  if (error is FirebaseFunctionsException) {
    final details = error.details;
    if (details is Map && details['reason'] == 'music_refund') {
      return localization.t(
        MediaCardPaymentIssue.refund(details['status'] as String?).label,
      );
    }
    if (details is Map && details['reason'] == 'card_authentication') {
      return localization.t('campaignShop.cardAuthorizationDeclined');
    }
    if (details is Map && details['reason'] == 'card_window') {
      return localization.t('media.cardWindow');
    }
    if (details is Map && details['reason'] == 'seller_changed') {
      return localization.t('seller.offerChanged');
    }
    if (details is Map && details['reason'] == 'credit_sale_unavailable') {
      return localization.t('campaignShop.creditsUnavailable');
    }
  }
  return error.toString();
}

/// Service für Media-Käufe (Credits oder Stripe)
class MediaPurchaseService {
  final _firestore = FirebaseFirestore.instance;
  final _functions = FirebaseFunctions.instance;
  static ({String key, String version, String url})? _lastPreview;
  static ({String key, MediaBasketQuote quote})? _lastBasketQuote;

  HttpsCallable _guestMediaRead(String name, {HttpsCallableOptions? options}) {
    const port = int.fromEnvironment('HAUAU_LOCAL_GUEST_MEDIA_PORT');
    if (kIsWeb &&
        port > 0 &&
        port <= 65535 &&
        FirebaseAuth.instance.currentUser == null &&
        const {'localhost', '127.0.0.1'}.contains(Uri.base.host)) {
      return _functions.httpsCallableFromUri(
        Uri(scheme: 'http', host: Uri.base.host, port: port, path: name),
        options: options,
      );
    }
    return _functions.httpsCallable(name, options: options);
  }

  Future<List<TimelineMediaOffer>> timeline(String avatarId) async {
    final response = await _timelineFiles(avatarId);
    final page = TimelineOfferPage.decode(
      jsonDecode(jsonEncode(response.data)),
    );
    return page.items.cast<TimelineMediaOffer>();
  }

  Future<HttpsCallableResult> _timelineFiles(
    String avatarId, {
    bool paged = false,
    Map<String, dynamic>? after,
  }) => _guestMediaRead('getMediaTimelineOffers').call({
    'avatarId': avatarId,
    if (paged) 'paged': true,
    'after': ?after,
    'utcOffsetMinutes': DateTime.now().timeZoneOffset.inMinutes,
  });

  Future<TimelineOffer> refreshAdOffer(String id) async {
    final reply = await _functions.httpsCallable('timelineAdAction').call({
      'action': 'offer',
      'id': id,
    });
    return TimelineOfferPage.decode(
      jsonDecode(jsonEncode([reply.data])),
    ).items.single;
  }

  Future<List<TimelineOffer>> shopOffers(String avatarId) async {
    final items = <TimelineOffer>[];
    Map<String, dynamic>? cursor;
    do {
      final page = await _offers(avatarId, after: cursor);
      items.addAll(page.items);
      cursor = page.next;
    } while (cursor != null);
    return items;
  }

  Future<TimelineOfferPage> timelinePage(
    String avatarId, {
    Map<String, dynamic>? after,
  }) => _offers(avatarId, paged: true, after: after);

  Future<TimelineOfferPage> _offers(
    String avatarId, {
    bool paged = false,
    Map<String, dynamic>? after,
  }) async {
    final sources = <String, Future<HttpsCallableResult>>{
      if (after == null || after['bundles'] != null)
        'bundles': _functions.httpsCallable('campaignMediaCheckout').call({
          'action': 'listAvatarBundles',
          'avatarId': avatarId,
          if (after != null) 'after': after['bundles'],
        }),
      if (after == null || after['files'] != null)
        'files': _timelineFiles(avatarId, paged: paged, after: after?['files']),
    };
    final results = await Future.wait(sources.values);
    final items = <TimelineOffer>[], next = <String, dynamic>{};
    for (final (i, source) in sources.keys.indexed) {
      final data = jsonDecode(jsonEncode(results[i].data));
      final rows = data is List ? data : data['items'] as List;
      items.addAll(TimelineOfferPage.decode(rows).items);
      if (data is Map && data['next'] != null) next[source] = data['next'];
    }
    return TimelineOfferPage(items, next.isEmpty ? null : next);
  }

  Future<String> preview(
    AvatarMedia media,
    Map<String, dynamic> occurrence,
  ) async {
    final request = _offer(media, occurrence);
    final uid = FirebaseAuth.instance.currentUser?.uid;
    final key = jsonEncode([uid, request]);
    final previous = _lastPreview;
    final cached = previous?.key == key ? previous : null;
    final options = HttpsCallableOptions(timeout: const Duration(minutes: 4));
    final callable =
        media.type == AvatarMediaType.audio &&
            request['campaignId'] == null &&
            request['playlistId'] != null &&
            request['itemId'] != null
        ? _guestMediaRead('getMediaOfferPreview', options: options)
        : _functions.httpsCallable('getMediaOfferPreview', options: options);
    final result = await callable.call({
      ...request,
      if (cached != null) 'knownVersion': cached.version,
    });
    if (uid != FirebaseAuth.instance.currentUser?.uid) {
      throw StateError('Preview session changed');
    }
    if (cached != null &&
        result.data['unchanged'] == true &&
        result.data['version'] == cached.version) {
      return cached.url;
    }
    final url = result.data['url'] as String;
    final version = result.data['version'];
    if (version is String && url.startsWith('data:')) {
      _lastPreview = (key: key, version: version, url: url);
    }
    return url;
  }

  Map<String, dynamic> _offer(
    AvatarMedia media,
    Map<String, dynamic>? occurrence,
  ) => {
    'avatarId': media.avatarId,
    'mediaType': media.type.name,
    'mediaId': media.id,
    if (media.firestoreDocumentId != null) 'documentId': media.documentId,
    'currency': mediaCurrencyCode(media.currency),
    'utcOffsetMinutes': DateTime.now().timeZoneOffset.inMinutes,
    if (occurrence != null) ...{
      if (occurrence['campaignId'] != null)
        'campaignId': occurrence['campaignId'],
      'timelineVersion': ?occurrence['timelineVersion'],
      'timelineGeneration': ?occurrence['timelineGeneration'],
      'playlistId': occurrence['playlistId'],
      'itemId': occurrence['itemId'],
    },
  };

  Map<String, dynamic> _consent(
    Map<String, dynamic>? occurrence,
    bool accepted,
  ) {
    final seller = occurrence?['sellerDisclosure'];
    if (!accepted || seller is! Map) return {};
    return {
      'sellerRevision': seller['revision'],
      'deliveryConsent': seller['kind'] == 'private'
          ? 'digital-private-v1'
          : 'digital-media-v1',
    };
  }

  Map<String, dynamic> _bundleLine(TimelineBundleOffer offer) => {
    'avatarId': offer.avatarId,
    'bundleId': offer.id,
    'revision': offer.revision,
    'amount': mediaPriceCents(offer.price),
    'currency': mediaCurrencyCode(offer.currency),
    ..._consent(offer.occurrence, offer.price > 0),
  };

  Future<({String order, Uri purchasePage, Uri? checkout})> startBundle(
    TimelineBundleOffer offer,
    String buyer, {
    required bool cash,
  }) async {
    if (FirebaseAuth.instance.currentUser?.uid != buyer) {
      throw StateError('Checkout session changed');
    }
    if (!supportedMediaCurrency(offer.currency)) {
      throw StateError('Unsupported offer currency');
    }
    final card = cash && offer.price > 0;
    final total = card ? mediaPriceCents(offer.price) : offer.credits;
    if (total == null) throw StateError('Credit price unavailable');
    final payload = {
      'action': 'startAvatarBundle',
      ..._bundleLine(offer),
      'method': card ? 'stripe' : 'credits',
      'expectedCredits': offer.credits,
      'expectedTotal': total,
      if (kIsWeb) 'origin': Uri.base.origin,
    };
    final fingerprint = sha256
        .convert(utf8.encode(jsonEncode(payload)))
        .toString();
    final key =
        'hauau.avatarBundle.${_firestore.app.options.projectId}.$buyer.$fingerprint';
    final requestId = await _requestId(key, fingerprint);
    if (FirebaseAuth.instance.currentUser?.uid != buyer) {
      throw StateError('Checkout session changed');
    }
    final result = await _startOrder(key, requestId, {
      ...payload,
      'expectedBuyer': buyer,
    });
    final data = result.data as Map;
    if (FirebaseAuth.instance.currentUser?.uid != buyer ||
        card && data['quotedTotal'] != total ||
        !card && data['ok'] != true) {
      throw StateError('Checkout not confirmed');
    }
    final page = Uri.parse(data['purchasePage'] as String);
    if (page.path != '/promotion.html' ||
        page.queryParameters['order'] != data['order'] ||
        !(page.scheme == 'https' ||
            page.scheme == 'http' &&
                const {'127.0.0.1', 'localhost'}.contains(page.host))) {
      throw const FormatException('Invalid bundle purchase page');
    }
    final checkout = data['ok'] == true
        ? null
        : Uri.parse(data['url'] as String);
    if (checkout != null &&
        (checkout.scheme != 'https' ||
            checkout.host != 'checkout.stripe.com')) {
      throw StateError('Checkout unavailable');
    }
    return (
      order: data['order'] as String,
      purchasePage: page,
      checkout: checkout,
    );
  }

  Future<Map<String, dynamic>> avatarOrderStatus(
    String order,
    String uid,
  ) async {
    if (FirebaseAuth.instance.currentUser?.uid != uid) {
      throw StateError('Checkout session changed');
    }
    final result = await _functions.httpsCallable('campaignMediaCheckout').call(
      {'action': 'avatarOrderStatus', 'order': order},
    );
    if (FirebaseAuth.instance.currentUser?.uid != uid) {
      throw StateError('Checkout session changed');
    }
    return Map<String, dynamic>.from(result.data as Map);
  }

  Map<String, int> _basketTotals(List<Map<String, dynamic>> lines) {
    final totals = <String, int>{};
    for (final line in lines) {
      final currency = line['currency'] as String,
          amount = line['amount'] as int;
      if (amount > 0) totals[currency] = (totals[currency] ?? 0) + amount;
    }
    return totals;
  }

  String basketTermsKey(List<TimelineOffer> offers) =>
      jsonEncode(offers.map(_basketLine).toList());

  Future<MediaBasketQuote> quoteAvatarBasket(
    List<TimelineOffer> offers, {
    bool refresh = false,
  }) async {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    final cacheKey = jsonEncode([
      _firestore.app.options.projectId,
      uid,
      basketTermsKey(offers),
    ]);
    final last = _lastBasketQuote;
    if (!refresh && last?.key == cacheKey && last!.quote.valid) {
      return last.quote;
    }
    final lines = offers.map(_basketLine).toList();
    for (final line in lines) {
      line.remove('deliveryConsent');
    }
    final response = await _functions
        .httpsCallable('campaignMediaCheckout')
        .call({
          'action': 'basketQuote',
          'source': 'avatars',
          'items': lines,
          'expectedTotals': _basketTotals(lines),
          if (kIsWeb) 'origin': Uri.base.origin,
        });
    final quote = MediaBasketQuote.read(response.data as Map, offers);
    if (!quote.valid || FirebaseAuth.instance.currentUser?.uid != uid) {
      throw StateError('Checkout quote expired');
    }
    _lastBasketQuote = (key: cacheKey, quote: quote);
    return quote;
  }

  Map<String, dynamic> _basketLine(TimelineOffer offer) {
    if (!supportedMediaCurrency(offer.currency)) {
      throw StateError('Unsupported offer currency');
    }
    return switch (offer) {
      TimelineBundleOffer() => _bundleLine(offer),
      TimelineMediaOffer() => {
        ..._offer(offer.media, offer.occurrence),
        ..._consent(offer.occurrence, offer.price > 0),
        'amount': mediaPriceCents(offer.price),
      },
    };
  }

  Future<Uri> purchaseAvatarCartWithCredits(
    List<TimelineOffer> offers,
    String buyer,
  ) async {
    if (FirebaseAuth.instance.currentUser?.uid != buyer) {
      throw StateError('Checkout session changed');
    }
    final lines = [
      for (final offer in offers)
        {..._basketLine(offer), 'expectedCredits': offer.credits},
    ];
    final credits = offers.fold<int>(
      0,
      (n, i) =>
          n + (i.credits ?? (throw StateError('Credit price unavailable'))),
    );
    final fingerprint = sha256
        .convert(utf8.encode(jsonEncode(lines)))
        .toString();
    final key =
        'hauau.avatarCartCredits.${_firestore.app.options.projectId}.$buyer.$fingerprint';
    final request = await _requestId(key, fingerprint);
    if (FirebaseAuth.instance.currentUser?.uid != buyer) {
      throw StateError('Checkout session changed');
    }
    final result = await _startOrder(key, request, {
      'action': 'startAvatarCart',
      'expectedBuyer': buyer,
      'method': 'credits',
      'items': lines,
      'expectedTotal': credits,
      if (kIsWeb) 'origin': Uri.base.origin,
    });
    if (FirebaseAuth.instance.currentUser?.uid != buyer) {
      throw StateError('Checkout session changed');
    }
    final data = result.data as Map;
    final page = Uri.parse(data['purchasePage'] as String);
    if (data['ok'] != true ||
        page.path != '/promotion.html' ||
        page.queryParameters['order'] != data['order'] ||
        !(page.scheme == 'https' ||
            page.scheme == 'http' &&
                const {'127.0.0.1', 'localhost', '::1'}.contains(page.host))) {
      throw StateError('Checkout unavailable');
    }
    await _forgetAttempt(key, request);
    return page;
  }

  Future<
    ({
      String id,
      String token,
      MediaBasketStatus status,
      Uri page,
      Future<void> Function() finishAttempt,
    })
  >
  startAvatarBasket(
    List<TimelineOffer> offers,
    String? buyer,
    MediaBasketQuote quote,
  ) async {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (buyer != null && uid != buyer) {
      throw StateError('Checkout session changed');
    }
    final lines = offers.map(_basketLine).toList();
    if (!quote.valid) throw StateError('Checkout quote expired');
    final fingerprint = sha256
        .convert(utf8.encode(jsonEncode(lines)))
        .toString();
    final key =
        'hauau.basket.${_firestore.app.options.projectId}.${buyer ?? 'guest'}.$fingerprint';
    final request = await _requestId(key, fingerprint);
    final token = await _requestId('$key.resume', request, bytes: 32);
    if (FirebaseAuth.instance.currentUser?.uid != uid) {
      throw StateError('Checkout session changed');
    }
    final response = await _startOrder(key, request, {
      'action': 'basketStart',
      'source': 'avatars',
      'expectedBuyer': FirebaseAuth.instance.currentUser?.isAnonymous == true
          ? null
          : uid,
      'items': lines,
      'expectedTotals': _basketTotals(lines),
      'quoteId': quote.id,
      'chargeCurrency': quote.currency,
      'resumeToken': token,
      if (kIsWeb) 'origin': Uri.base.origin,
    });
    final data = response.data as Map;
    if (FirebaseAuth.instance.currentUser?.uid != uid) {
      throw StateError('Checkout session changed');
    }
    final page = Uri.parse(data['resumePage'] as String);
    final basket = data['basket'] as String;
    if (!RegExp(r'^[0-9a-f]{64}$').hasMatch(basket) ||
        page.path != '/promotion.html' ||
        page.queryParameters['basket'] != basket ||
        page.fragment != 'resume=$token' ||
        !(page.scheme == 'https' ||
            page.scheme == 'http' &&
                const {'127.0.0.1', 'localhost', '::1'}.contains(page.host))) {
      throw const FormatException('Invalid basket page');
    }
    Future<void> finishAttempt() async {
      await _forgetAttempt(key, request);
      await _forgetAttempt('$key.resume', token);
    }

    if (data['state'] == 'paid' ||
        data['state'] == 'expired' ||
        (data['state'] == 'review' && data['refundStatus'] == 'succeeded')) {
      await finishAttempt();
    }
    return (
      id: basket,
      token: token,
      status: (
        state: data['state'] as String,
        reason: data['reason'] as String?,
        refundStatus: data['refundStatus'] as String?,
        paidItems: List<int>.from(data['paidItemIndexes'] as List),
      ),
      finishAttempt: finishAttempt,
      page: page,
    );
  }

  Future<MediaBasketStatus> avatarBasketState(
    String basket,
    String token,
  ) async {
    final response = await _functions
        .httpsCallable('campaignMediaCheckout')
        .call({'action': 'basketNext', 'basket': basket, 'resumeToken': token});
    if (response.data['basket'] != basket) {
      throw const FormatException('Invalid basket response');
    }
    return (
      state: response.data['state'] as String,
      reason: response.data['reason'] as String?,
      refundStatus: response.data['refundStatus'] as String?,
      paidItems: List<int>.from(response.data['paidItemIndexes'] as List),
    );
  }

  Future<HttpsCallableResult> _startOrder(
    String key,
    String requestId,
    Map<String, dynamic> payload,
  ) async {
    try {
      return await _functions
          .httpsCallable(
            'campaignMediaCheckout',
            options: HttpsCallableOptions(timeout: const Duration(minutes: 4)),
          )
          .call({...payload, 'requestId': requestId});
    } on FirebaseFunctionsException catch (error) {
      if (error.details is Map &&
          const {
            'checkout_expired',
            'credit_sale_unavailable',
          }.contains(error.details['reason'])) {
        await _forgetAttempt(key, requestId);
      }
      rethrow;
    }
  }

  Future<void> _forgetAttempt(String key, String requestId) async {
    if (kIsWeb) {
      if (web.getSessionStorage(key)?.split(':').last == requestId) {
        web.removeSessionStorage(key);
      }
    } else {
      final prefs = await SharedPreferences.getInstance();
      if (prefs.getStringList(key)?.lastOrNull == requestId) {
        await prefs.remove(key);
      }
    }
  }

  Future<String> _requestId(
    String key,
    String fingerprint, {
    int bytes = 18,
  }) async {
    final prefs = kIsWeb ? null : await SharedPreferences.getInstance();
    final last = kIsWeb
        ? web.getSessionStorage(key)?.split(':')
        : prefs!.getStringList(key);
    final now = DateTime.now().millisecondsSinceEpoch;
    final random = Random.secure();
    final requestId =
        last != null &&
            last.length == 3 &&
            last[0] == fingerprint &&
            now - (int.tryParse(last[1]) ?? 0) <
                const Duration(days: 1).inMilliseconds
        ? last[2]
        : List.generate(
            bytes,
            (_) => random.nextInt(256).toRadixString(16).padLeft(2, '0'),
          ).join();
    if (last == null || last.lastOrNull != requestId) {
      final pending = [fingerprint, now.toString(), requestId];
      if (kIsWeb) {
        final encoded = pending.join(':');
        web.setSessionStorage(key, encoded);
        if (web.getSessionStorage(key) != encoded) {
          throw StateError('Checkout unavailable');
        }
      } else if (!await prefs!.setStringList(key, pending)) {
        throw StateError('Checkout unavailable');
      }
    }
    return requestId;
  }

  Future<({String downloadUrl, String? transactionId})?>
  purchaseMediaWithCredits({
    bool immediateDelivery = false,
    required String userId,
    required AvatarMedia media,
    Map<String, dynamic>? occurrence,
  }) async {
    try {
      if (FirebaseAuth.instance.currentUser?.uid != userId ||
          !supportedMediaCurrency(media.currency)) {
        return null;
      }
      final result = await _functions
          .httpsCallable('purchaseMediaWithCredits')
          .call({
            'expectedBuyerId': userId,
            ..._offer(media, occurrence),
            ..._consent(occurrence, immediateDelivery),
            'price': media.price ?? 0,
            'expectedCredits': media.priceInCredits,
          });
      final row = result.data as Map;
      if (row['ok'] != true ||
          row['downloadUrl'] is! String ||
          FirebaseAuth.instance.currentUser?.uid != userId) {
        return null;
      }
      MomentsService.notifyDelivery(row, avatarId: media.avatarId);
      return (
        downloadUrl: (row['downloadPage'] ?? row['downloadUrl']) as String,
        transactionId: row['transactionId'] as String?,
      );
    } catch (error) {
      if (error is FirebaseFunctionsException &&
          error.details is Map &&
          const {
            'seller_changed',
            'credit_sale_unavailable',
          }.contains(error.details['reason'])) {
        rethrow;
      }
      debugPrint('Media purchase failed: ${error.runtimeType}');
      return null;
    }
  }

  Future<({String? url, String sessionId, String? orderKey})?>
  purchaseMediaWithStripe({
    bool immediateDelivery = false,
    required String userId,
    required AvatarMedia media,
    Map<String, dynamic>? occurrence,
  }) async {
    final cents = mediaPriceCents(media.price ?? 0);
    if (FirebaseAuth.instance.currentUser?.uid != userId ||
        occurrence?['previewOnly'] == true ||
        occurrence?['cardSellerReady'] == false ||
        !mediaCardAvailable(
          media.price ?? 0,
          media.currency,
          licensedMusic: requiresLicensedCardPayment(occurrence),
          campaign: occurrence?['campaignId'] != null,
        )) {
      return null;
    }
    final result = await _functions
        .httpsCallable('createMediaCheckoutSession')
        .call({
          'expectedBuyerId': userId,
          ..._offer(media, occurrence),
          ..._consent(occurrence, immediateDelivery),
          'amount': cents,
          if (kIsWeb) 'origin': Uri.base.origin,
        });
    if (FirebaseAuth.instance.currentUser?.uid != userId) return null;
    await MediaCheckoutReturn.bindBuyer(
      result.data['sessionId'] as String,
      userId,
    );
    if (FirebaseAuth.instance.currentUser?.uid != userId) return null;
    return (
      url: result.data['url'] as String?,
      sessionId: result.data['sessionId'] as String,
      orderKey: result.data['orderKey'] as String?,
    );
  }

  Future<bool> closeCheckoutAndCheckForReceipt(
    String orderKey,
    String sessionId,
  ) async {
    final result = await _functions.httpsCallable('cancelMediaCheckout').call({
      'orderKey': orderKey,
      'sessionId': sessionId,
    });
    if (result.data['reason'] == 'card_authorization_declined') {
      throw const MediaCardPaymentIssue.declined();
    }
    if (result.data['reason'] == 'seller_tax_review') {
      throw const MediaCardPaymentIssue.licenseUnavailable();
    }
    return result.data['paid'] == true || result.data['duplicate'] == true;
  }

  Future<Map<String, dynamic>> stripeReceipt(
    String userId,
    String sessionId,
  ) async {
    final receipt = await stripeReceipts(
      userId,
      sessionId,
      includePendingRefund: true,
    ).timeout(const Duration(seconds: 45)).first;
    final issue = MediaCardPaymentIssue.fromReceipt(receipt);
    if (issue != null) throw issue;
    return receipt;
  }

  // Interactive checkouts can report a pending refund immediately. Background
  // listeners must wait for the outcome before consuming the saved return.
  Stream<Map<String, dynamic>> stripeReceipts(
    String userId,
    String sessionId, {
    bool includePendingRefund = false,
    void Function(Map<String, dynamic>)? onPendingRefund,
  }) async* {
    final allowed = await MediaCheckoutReturn.canObserve(
      sessionId,
      userId,
      () async {
        final result = await _functions
            .httpsCallable('verifyMediaCheckoutReturn')
            .call({'sessionId': sessionId, 'expectedBuyerId': userId});
        return result.data['owned'] == true;
      },
    );
    if (!allowed || FirebaseAuth.instance.currentUser?.uid != userId) return;
    final buyer = _firestore.collection('users').doc(userId);
    yield* buyer
        .collection('transactions')
        .doc(sessionId)
        .snapshots()
        .where(
          (s) =>
              s.data()?['stripeSessionId'] == sessionId &&
              (s.data()?['userId'] == null || s.data()?['userId'] == userId) &&
              (MediaCardPaymentIssue.fromReceipt(s.data()) != null ||
                  s.data()?['type'] == 'media_purchase' &&
                      s.data()?['status'] == 'completed'),
        )
        .where((s) {
          if (MediaCardPaymentIssue.fromReceipt(s.data())?.refundPending !=
              true) {
            return true;
          }
          onPendingRefund?.call(s.data()!);
          return includePendingRefund;
        })
        .take(1)
        .asyncExpand((txn) {
          if (MediaCardPaymentIssue.fromReceipt(txn.data()) != null) {
            return Stream.value(txn.data()!);
          }
          return buyer
              .collection('moments')
              .doc(sessionId)
              .snapshots()
              .where((s) {
                final moment = s.data();
                return FirebaseAuth.instance.currentUser?.uid == userId &&
                    moment != null &&
                    moment['copyPending'] != true &&
                    (moment['userId'] == null || moment['userId'] == userId) &&
                    (moment['receiptId'] == null ||
                        txn.data()?['receiptId'] == null ||
                        moment['receiptId'] == txn.data()?['receiptId']);
              })
              .map((s) {
                MomentsService.notifyPurchase(
                  s.id,
                  avatarId: s.data()?['avatarId'] as String?,
                );
                return {
                  ...txn.data()!,
                  'downloadUrl':
                      s.data()?['downloadPage'] ??
                      s.data()?['storedUrl'] ??
                      txn.data()?['mediaUrl'],
                };
              })
              .take(1);
        });
  }
}

// Direct checkout, chat and cancellation can race HOME for the same return.
// Consume only a matching receipt. A timeout leaves the return recoverable.
extension MediaReceiptReturn on MediaPurchaseService {
  Future<Map<String, dynamic>?> claimStripeReceipt(
    String userId,
    String sessionId, {
    required bool Function() current,
  }) async {
    if (!current() ||
        !await MediaCheckoutReturn.remember(sessionId, buyer: userId) ||
        !current()) {
      return null;
    }
    late final Map<String, dynamic> receipt;
    try {
      receipt = await stripeReceipt(userId, sessionId);
    } on MediaCardPaymentIssue catch (issue) {
      if (issue.refundPending) {
        if (!current()) return null;
        rethrow;
      }
      if (!current() ||
          !await MediaCheckoutReturn.confirm(sessionId) ||
          !current()) {
        return null;
      }
      rethrow;
    }
    if (!current() ||
        !await MediaCheckoutReturn.confirm(sessionId) ||
        !current()) {
      return null;
    }
    return receipt;
  }
}
