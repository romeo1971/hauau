import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart';
import '../models/media_models.dart';
import '../models/media_money.dart';
import 'media_purchase_service.dart';

class TimelineCartItem {
  const TimelineCartItem(
    this.offer, {
    required this.avatarName,
    this.avatarPhoto,
  });

  final TimelineOffer offer;
  final String avatarName;
  final String? avatarPhoto;
  AvatarMedia get media => (offer as TimelineMediaOffer).media;
  String get key => offer.key;
  bool get bundleOnly =>
      offer is TimelineMediaOffer &&
      (offer.occurrence['bundleOnly'] == true ||
          offer.occurrence['media']?['bundleOnly'] == true);
  Iterable<(String, String, String)> get files => switch (offer) {
    TimelineBundleOffer(:final avatarId, :final members) => members.map(
      (m) => (avatarId, m['mediaType'] as String, m['documentId'] as String),
    ),
    TimelineMediaOffer(:final media) => [
      (media.avatarId, media.type.name, media.documentId),
    ],
  };
  bool get free => offer.price <= 0;
  bool get previewOnly => offer.occurrence['previewOnly'] == true;
  bool get selectable => !bundleOnly && !previewOnly;
  bool get cardAvailable =>
      !previewOnly &&
      supportedMediaCurrency(offer.currency) &&
      (free ||
          offer.occurrence['cardSellerReady'] != false &&
              mediaPriceCents(offer.price) >= 1);
  bool get sellerReady =>
      !previewOnly &&
      (free ||
          (offer.occurrence['sellerReady'] == true &&
              seller?['revision'] != null));
  Map? get seller => offer.occurrence['sellerDisclosure'] as Map?;
  String get sellerKey =>
      offer.occurrence['sellerKey'] as String? ?? offer.avatarId;

  bool sameTerms(TimelineCartItem other) =>
      offer.price == other.offer.price &&
      mediaCurrencyCode(offer.currency) ==
          mediaCurrencyCode(other.offer.currency) &&
      offer.credits == other.offer.credits &&
      bundleOnly == other.bundleOnly &&
      sellerKey == other.sellerKey &&
      offer.occurrence['revision'] == other.offer.occurrence['revision'] &&
      offer.occurrence['timelineVersion'] ==
          other.offer.occurrence['timelineVersion'] &&
      sellerReady == other.sellerReady &&
      cardAvailable == other.cardAvailable &&
      seller?['revision'] == other.seller?['revision'] &&
      offer.occurrence['playlistId'] == other.offer.occurrence['playlistId'] &&
      offer.occurrence['itemId'] == other.offer.occurrence['itemId'];
}

/// One basket for all media entry points during the current app session.
class TimelineCart extends ChangeNotifier {
  final Map<String, TimelineCartItem> _items = {};
  final Set<String> _unchecked = {};
  String? _buyer;
  bool cash = true;
  int _scope = 0;
  int get scope => _scope;
  String? get buyer => _buyer;
  List<TimelineCartItem> get items => _items.values.toList(growable: false);
  int get count => _items.length;
  bool contains(String key) => _items.containsKey(key);
  bool coveredByBundle(TimelineCartItem item) {
    final files = item.files.toSet();
    return _items.values.any(
      (row) =>
          row.key != item.key &&
          row.offer is TimelineBundleOffer &&
          row.files.any(files.contains),
    );
  }

  bool isChecked(String key) => contains(key) && !_unchecked.contains(key);
  List<TimelineCartItem> get checkedItems => _items.values
      .where((item) => isChecked(item.key))
      .toList(growable: false);

  static final Map<FirebaseAuth, TimelineCart> _sessions = {};
  static TimelineCart forAuth(FirebaseAuth auth) {
    final cart = _sessions.putIfAbsent(auth, () {
      final cart = TimelineCart();
      auth.authStateChanges().listen((_) => cart.identify(auth.currentUser));
      return cart;
    });
    cart.identify(auth.currentUser);
    return cart;
  }

  void identify(User? user) {
    final uid = user == null || user.isAnonymous ? null : user.uid;
    if (uid == _buyer) return;
    if (_buyer != null) {
      _items.clear();
      _unchecked.clear();
    }
    _buyer = uid;
    cash = uid == null;
    _scope++;
    notifyListeners();
  }

  void select(Iterable<TimelineCartItem> items, bool selected) {
    for (final item in items) {
      if (selected) {
        if (!supportedMediaCurrency(item.offer.currency) ||
            !item.selectable ||
            coveredByBundle(item)) {
          continue;
        }
        if (item.offer is TimelineBundleOffer) {
          final files = item.files.toSet();
          for (final single
              in _items.values
                  .where(
                    (row) =>
                        row.offer is TimelineMediaOffer &&
                        row.files.any(files.contains),
                  )
                  .toList()) {
            _items.remove(single.key);
            _unchecked.remove(single.key);
          }
        }
        _items[item.key] = item;
      } else {
        _items.remove(item.key);
        _unchecked.remove(item.key);
      }
    }
    notifyListeners();
  }

  void chooseCash(bool value) {
    if (cash == value) return;
    cash = value;
    notifyListeners();
  }

  void setChecked(Iterable<TimelineCartItem> items, bool checked) {
    final keys = items.map((item) => item.key).where(contains);
    if (checked) {
      _unchecked.removeAll(keys);
    } else {
      _unchecked.addAll(keys);
    }
    notifyListeners();
  }

  /// Replace selected offers only from the avatar whose timeline was refreshed.
  bool reconcile(
    String avatarId,
    Iterable<TimelineCartItem> offers, {
    Set<String>? reviewing,
    bool complete = true,
  }) {
    final latest = {for (final item in offers) item.key: item};
    var termsChanged = false;
    for (final entry in _items.entries.toList()) {
      if (entry.value.offer.avatarId != avatarId) continue;
      if (entry.value.offer.occurrence['timelineAdId'] != null &&
          reviewing?.contains(entry.key) != true)
        continue;
      final fresh = latest[entry.key];
      if (fresh == null && !complete) continue;
      if ((reviewing == null || reviewing.contains(entry.key)) &&
          (fresh == null || !entry.value.sameTerms(fresh))) {
        termsChanged = true;
      }
      if (fresh == null ||
          !fresh.selectable ||
          !supportedMediaCurrency(fresh.offer.currency)) {
        _items.remove(entry.key);
        _unchecked.remove(entry.key);
      } else {
        _items[entry.key] = fresh;
      }
    }
    notifyListeners();
    return termsChanged;
  }
}
