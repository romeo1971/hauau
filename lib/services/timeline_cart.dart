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

  final TimelineMediaOffer offer;
  final String avatarName;
  final String? avatarPhoto;
  AvatarMedia get media => offer.media;
  String get key => offer.key;
  bool get free => (media.price ?? 0) <= 0;
  bool get cardAvailable =>
      free || mediaCardAvailable(media.price ?? 0, media.currency);
  bool get sellerReady =>
      free ||
      (offer.occurrence['sellerReady'] == true && seller?['revision'] != null);
  Map? get seller => offer.occurrence['sellerDisclosure'] as Map?;

  bool sameTerms(TimelineCartItem other) =>
      media.price == other.media.price &&
      mediaCurrencyCode(media.currency) ==
          mediaCurrencyCode(other.media.currency) &&
      media.priceInCredits == other.media.priceInCredits &&
      sellerReady == other.sellerReady &&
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
      if (entry.value.media.avatarId != avatarId) continue;
      final fresh = latest[entry.key];
      if (fresh == null && !complete) continue;
      if ((reviewing == null || reviewing.contains(entry.key)) &&
          (fresh == null || !entry.value.sameTerms(fresh))) {
        termsChanged = true;
      }
      if (fresh == null) {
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
