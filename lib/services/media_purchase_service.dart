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
import '../models/media_money.dart';
import '../web/web_helpers.dart' as web;

class TimelineMediaOffer {
  final AvatarMedia media;
  final Map<String, dynamic> occurrence;
  String get key =>
      jsonEncode([media.avatarId, media.type.name, media.documentId]);
  TimelineMediaOffer(this.media, this.occurrence);
}

class TimelineOfferPage {
  const TimelineOfferPage(this.items, this.next);
  final List<TimelineMediaOffer> items;
  final Map<String, dynamic>? next;

  factory TimelineOfferPage.decode(dynamic data) {
    final rows = (data is List ? data : data['items']) as List;
    return TimelineOfferPage([
      for (final row in rows)
        TimelineMediaOffer(
          AvatarMedia.fromMap(row['media'], documentId: row['documentId']),
          row,
        ),
    ], data is Map ? data['next'] as Map<String, dynamic>? : null);
  }
}

String mediaPurchaseError(Object error, LocalizationService localization) {
  if (error is FirebaseFunctionsException) {
    final details = error.details;
    if (details is Map && details['reason'] == 'card_window') {
      return localization.t('media.cardWindow');
    }
    if (details is Map && details['reason'] == 'seller_changed') {
      return localization.t('seller.offerChanged');
    }
  }
  return error.toString();
}

/// Service für Media-Käufe (Credits oder Stripe)
class MediaPurchaseService {
  final _firestore = FirebaseFirestore.instance;
  final _functions = FirebaseFunctions.instance;
  static ({String key, String version, String url})? _lastPreview;

  Future<List<TimelineMediaOffer>> timeline(String avatarId) async =>
      (await _offers(avatarId)).items;

  Future<TimelineOfferPage> timelinePage(
    String avatarId, {
    Map<String, dynamic>? after,
  }) => _offers(avatarId, paged: true, after: after);

  Future<TimelineOfferPage> _offers(
    String avatarId, {
    bool paged = false,
    Map<String, dynamic>? after,
  }) async {
    final response = await _functions
        .httpsCallable('getMediaTimelineOffers')
        .call({
          'avatarId': avatarId,
          if (paged) 'paged': true,
          'after': ?after,
          'utcOffsetMinutes': DateTime.now().timeZoneOffset.inMinutes,
        });
    // The callable codec can return maps with Object? keys at nested levels.
    return TimelineOfferPage.decode(jsonDecode(jsonEncode(response.data)));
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
    final result = await _functions
        .httpsCallable(
          'getMediaOfferPreview',
          options: HttpsCallableOptions(timeout: const Duration(minutes: 4)),
        )
        .call({...request, if (cached != null) 'knownVersion': cached.version});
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

  Future<Uri> startAvatarGuestCheckout(List<TimelineMediaOffer> offers) async {
    final lines = [
      for (final offer in offers)
        {
          ..._offer(offer.media, offer.occurrence),
          ..._consent(offer.occurrence, (offer.media.price ?? 0) > 0),
          'amount': mediaPriceCents(offer.media.price ?? 0),
        },
    ]..sort((a, b) => jsonEncode(a).compareTo(jsonEncode(b)));
    final total = lines.fold<int>(0, (subtotal, line) {
      final cents = line['amount'] as int;
      return subtotal + (line['currency'] == 'jpy' ? cents ~/ 100 : cents);
    });
    final fingerprint = sha256
        .convert(utf8.encode(jsonEncode(lines)))
        .toString();
    final key = 'hauau.avatarGuest.${_firestore.app.options.projectId}';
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
            18,
            (_) => random.nextInt(256).toRadixString(16).padLeft(2, '0'),
          ).join();
    if (last == null || last.lastOrNull != requestId) {
      final pending = [fingerprint, now.toString(), requestId];
      if (kIsWeb) {
        web.setSessionStorage(key, pending.join(':'));
      } else if (!await prefs!.setStringList(key, pending)) {
        throw StateError('Checkout unavailable');
      }
    }
    final result = await _functions
        .httpsCallable(
          'campaignMediaCheckout',
          options: HttpsCallableOptions(timeout: const Duration(minutes: 4)),
        )
        .call({
          'action': 'startAvatarGuest',
          'method': 'stripe',
          'items': lines,
          'expectedTotal': total,
          'requestId': requestId,
          if (kIsWeb) 'origin': Uri.base.origin,
        });
    final data = result.data as Map;
    if (data['quotedTotal'] != total) {
      throw StateError('Checkout amount changed');
    }
    final paid = data['ok'] == true;
    final url = Uri.parse(
      (paid ? data['purchasePage'] : data['url']) as String,
    );
    if (!paid && (url.scheme != 'https' || url.host != 'checkout.stripe.com')) {
      throw StateError('Checkout unavailable');
    }
    if (!paid && kIsWeb) {
      final attempt = 'hauau.avatarGuest.attempt.${data['order']}';
      web.setSessionStorage(attempt, requestId);
      web.setSessionStorage(
        'hauau.cart.return.${data['order']}',
        jsonEncode({
          'attempt': attempt,
          'avatarAttempt': key,
          'guest': true,
          'ids': [],
          'media': [],
        }),
      );
    }
    if (paid) {
      if (kIsWeb) {
        web.removeSessionStorage(key);
      } else {
        await prefs!.remove(key);
      }
    }
    return url;
  }

  Future<({String downloadUrl, String? transactionId})?>
  purchaseMediaWithCredits({
    bool immediateDelivery = false,
    required String userId,
    required AvatarMedia media,
    Map<String, dynamic>? occurrence,
  }) async {
    try {
      if (FirebaseAuth.instance.currentUser?.uid != userId) return null;
      final result = await _functions
          .httpsCallable('purchaseMediaWithCredits')
          .call({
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
      return (
        downloadUrl: row['downloadUrl'] as String,
        transactionId: row['transactionId'] as String?,
      );
    } catch (error) {
      if (error is FirebaseFunctionsException &&
          error.details is Map &&
          error.details['reason'] == 'seller_changed') {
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
        !mediaCardAvailable(media.price ?? 0, media.currency)) {
      return null;
    }
    final result = await _functions
        .httpsCallable('createMediaCheckoutSession')
        .call({
          ..._offer(media, occurrence),
          ..._consent(occurrence, immediateDelivery),
          'amount': cents,
        });
    return (
      url: result.data['url'] as String?,
      sessionId: result.data['sessionId'] as String,
      orderKey: result.data['orderKey'] as String?,
    );
  }

  Future<bool> cancelCheckout(String orderKey, String sessionId) async {
    final result = await _functions.httpsCallable('cancelMediaCheckout').call({
      'orderKey': orderKey,
      'sessionId': sessionId,
    });
    return result.data['paid'] == true;
  }

  Future<Map<String, dynamic>> stripeReceipt(
    String userId,
    String sessionId,
  ) async {
    return stripeReceipts(
      userId,
      sessionId,
    ).timeout(const Duration(seconds: 45)).first;
  }

  Stream<Map<String, dynamic>> stripeReceipts(String userId, String sessionId) {
    final buyer = _firestore.collection('users').doc(userId);
    return buyer
        .collection('transactions')
        .doc(sessionId)
        .snapshots()
        .where(
          (s) =>
              s.data()?['stripeSessionId'] == sessionId &&
              (s.data()?['userId'] == null || s.data()?['userId'] == userId) &&
              s.data()?['type'] == 'media_purchase' &&
              s.data()?['status'] == 'completed',
        )
        .take(1)
        .asyncExpand(
          (txn) => buyer
              .collection('moments')
              .doc(sessionId)
              .snapshots()
              .where((s) => s.exists && s.data()?['copyPending'] != true)
              .map(
                (s) => {
                  ...txn.data()!,
                  'downloadUrl':
                      s.data()?['storedUrl'] ?? txn.data()?['mediaUrl'],
                },
              )
              .take(1),
        );
  }
}
