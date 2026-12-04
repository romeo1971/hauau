@TestOn('vm')
library;

import 'dart:async';
// FlutterFire's platform interface provides the wallet snapshot test double.
// ignore: depend_on_referenced_packages
import 'package:cloud_firestore_platform_interface/cloud_firestore_platform_interface.dart';
import 'package:cloud_functions_platform_interface/cloud_functions_platform_interface.dart';
import 'package:firebase_auth/firebase_auth.dart' as app_auth;
import 'package:firebase_auth_platform_interface/firebase_auth_platform_interface.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_core_platform_interface/test.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:plugin_platform_interface/plugin_platform_interface.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:sunriza26/services/localization_service.dart';
import 'package:sunriza26/services/media_purchase_service.dart';
import 'package:sunriza26/services/timeline_cart.dart';
import 'package:sunriza26/models/media_models.dart';
import 'package:sunriza26/widgets/timeline_items_sheet.dart';
import 'package:sunriza26/widgets/timeline_cart_sheet.dart';
import 'package:sunriza26/widgets/timeline_product_row.dart';

class _Buyer extends Fake
    with MockPlatformInterfaceMixin
    implements UserPlatform {
  @override
  String get uid => 'checkout-buyer';
  @override
  bool get isAnonymous => false;
  @override
  UserMetadata get metadata => _SessionMetadata();
}

class _SessionMetadata extends Fake implements UserMetadata {
  @override
  DateTime? get lastSignInTime => null;
}

class _Auth extends FirebaseAuthPlatform {
  @override
  FirebaseAuthPlatform delegateFor({required FirebaseApp app}) => this;
  @override
  FirebaseAuthPlatform setInitialValues({
    InternalUserDetails? currentUser,
    String? languageCode,
  }) => this;
  @override
  UserPlatform? currentUser;
  @override
  Stream<UserPlatform?> authStateChanges() => Stream.value(currentUser);
}

class _WalletStore extends FirebaseFirestorePlatform {
  final updates = StreamController<Map<String, dynamic>>.broadcast();
  final checkoutEvents = <String, List<Map<String, dynamic>>>{};
  @override
  FirebaseFirestorePlatform delegateFor({
    required FirebaseApp app,
    required String databaseId,
  }) => this;
  @override
  CollectionReferencePlatform collection(String path) => _Wallets(this, path);
}

class _Wallets extends CollectionReferencePlatform {
  _Wallets(super.firestore, super.path);
  @override
  DocumentReferencePlatform doc([String? id]) =>
      _Wallet(firestore, '$path/$id');
}

class _Wallet extends DocumentReferencePlatform {
  _Wallet(super.firestore, super.path);
  @override
  CollectionReferencePlatform collection(String child) =>
      _Wallets(firestore, '$path/$child');
  @override
  Stream<DocumentSnapshotPlatform> snapshots({
    bool includeMetadataChanges = false,
    required ListenSource listenSource,
  }) {
    final store = firestore as _WalletStore;
    final events = store.checkoutEvents[path];
    if (events == null) expect(path, 'users/checkout-buyer');
    final updates = events == null
        ? store.updates.stream
        : Stream.fromIterable(events);
    return updates.map(
      (data) => DocumentSnapshotPlatform(
        firestore,
        path,
        data,
        InternalSnapshotMetadata(hasPendingWrites: false, isFromCache: false),
      ),
    );
  }
}

class _Offers extends FirebaseFunctionsPlatform {
  _Offers() : super(null, 'us-central1');
  final reads = <String>[];
  final bundleReads = <String>[];
  final purchases = <String>[];
  final orders = <Map<String, dynamic>>[];
  bool declineNextBasket = false;
  @override
  FirebaseFunctionsPlatform delegateFor({
    FirebaseApp? app,
    required String region,
  }) => this;
  @override
  HttpsCallablePlatform httpsCallable(
    String? origin,
    String name,
    HttpsCallableOptions options,
  ) {
    return _TimelineCall(this, name, options);
  }
}

class _TimelineCall extends HttpsCallablePlatform {
  _TimelineCall(this.backend, String name, HttpsCallableOptions options)
    : super(backend, null, name, options, null);
  final _Offers backend;
  @override
  Future<dynamic> call([dynamic parameters]) async {
    final artist = parameters['avatarId'];
    if (name == 'campaignMediaCheckout') {
      switch (parameters['action']) {
        case 'listAvatarBundles':
          backend.bundleReads.add(artist);
          return {
            'items': [
              if (artist == 'Packages')
                {
                  'avatarId': artist,
                  'bundleId': 'album',
                  'title': 'Album Nord',
                  'revision': 2,
                  'releaseDate': '2020-03-08',
                  'cents': 300,
                  'currency': 'eur',
                  'creditPriceEurCents': 49,
                  'sellerReady': true,
                  'sellerDisclosure': {
                    'kind': 'trader',
                    'name': 'Studio Nord',
                    'revision': 'r1',
                  },
                  'items': [
                    {
                      'mediaType': 'audio',
                      'documentId': 'same-id',
                      'mediaId': 'same-id',
                      'name': 'Paket-Ton',
                      'durationMs': 123000,
                      'bundleOnly': true,
                      'explicitContent': true,
                    },
                    {
                      'mediaType': 'image',
                      'documentId': 'cover',
                      'mediaId': 'cover',
                      'name': 'Paket-Bild',
                      'bundleOnly': false,
                    },
                    {
                      'mediaType': 'document',
                      'documentId': 'guide',
                      'mediaId': 'guide',
                      'name': 'Heft',
                      'bundleOnly': false,
                    },
                  ],
                },
            ],
          };
        case 'basketQuote':
          final lines = (parameters['items'] as List);
          expect(
            lines.every((line) => !line.containsKey('deliveryConsent')),
            isTrue,
          );
          final converted = [
            for (final (index, line) in lines.indexed)
              {
                'index': index,
                'currency': line['currency'],
                'amountMinor': line['amount'],
                'chargeMinor': line['currency'] == 'usd'
                    ? (line['amount'] as int) ~/ 2
                    : line['amount'],
              },
          ];
          return {
            'quoteId': 'cart-quote',
            'chargeCurrency': 'eur',
            'items': converted,
            'expiresAt': DateTime.now()
                .add(const Duration(minutes: 10))
                .millisecondsSinceEpoch,
            'chargeTotalMinor': converted.fold<int>(
              0,
              (n, i) => n + (i['chargeMinor'] as int),
            ),
          };
        case 'basketStart':
          backend.orders.add(Map<String, dynamic>.from(parameters as Map));
          final id = 'a' * 64;
          final declined = backend.declineNextBasket;
          backend.declineNextBasket = false;
          return {
            'basket': id,
            'state': declined ? 'expired' : 'paid',
            if (declined) 'reason': 'card_authorization_declined',
            'totalGroups': 1,
            'paidItemIndexes': declined
                ? <int>[]
                : List<int>.generate(
                    (parameters['items'] as List).length,
                    (i) => i,
                  ),
            'resumePage':
                'https://example.invalid/promotion.html?basket=$id#resume=${parameters['resumeToken']}',
          };
        case 'startAvatarBundle':
        case 'startAvatarCart':
        case 'startAvatarGuest':
          backend.orders.add(Map<String, dynamic>.from(parameters as Map));
          return {
            'ok': true,
            'purchasePage':
                'https://example.invalid/promotion.html?order=fixture',
            'order': 'fixture',
            'quotedTotal': parameters['expectedTotal'],
          };
        default:
          throw StateError('Unexpected cart action');
      }
    }
    if (name == 'purchaseMediaWithCredits') {
      backend.purchases.add(artist);
      return {'ok': true, 'downloadUrl': 'fixture'};
    }
    expect(name, 'getMediaTimelineOffers');
    backend.reads.add(artist);
    if (artist == 'Paged') {
      expect(parameters['paged'], isTrue);
      final more = parameters['after'] != null;
      return {
        'next': more ? null : {'order': 7, 'playlistId': 'pl', 'itemId': '7'},
        'items': [
          for (var i = more ? 8 : 0; i < (more ? 9 : 8); i++)
            {
              'documentId': 'id$i',
              'playlistId': 'pl',
              'itemId': '$i',
              'media': {
                'avatarId': artist,
                'id': 'id$i',
                'type': 'audio',
                'url': '',
                'originalFileName': 'Track $i',
                'price': 5,
              },
            },
        ],
      };
    }
    return [
      {
        'documentId': 'same-id',
        'playlistId': 'pl',
        'itemId': 'one',
        if (artist.toString().startsWith('Label')) ...{
          'sellerKey': artist == 'LabelB' ? 'b' : 'a',
          'musicTdmReserved': artist != 'LabelB',
          'sellerDisclosure': {
            'kind': artist == 'LabelB' ? 'private' : 'trader',
            'name': artist == 'LabelB' ? 'Label B' : 'Label A',
            'revision': 'v1',
          },
        },
        if (artist == 'Packages') 'bundleOnly': true,
        'media': {
          'avatarId': artist,
          'id': 'same-id',
          'type': 'audio',
          'url': '',
          'originalFileName': artist == 'Packages'
              ? 'Paket-Ton'
              : 'Track $artist',
          if (artist == 'Packages') ...{
            'durationMs': 123000,
            'explicitContent': true,
          },
          if (artist == 'B') ...{
            'releaseDate': '2023-08-16',
            'explicitContent': true,
            'durationMs': 185000,
          },
          'currency': artist == 'LabelB' ? 'USD' : 'EUR',
          'price': artist == 'C' ? 0 : 20,
          'creditPriceEurCents': 49,
        },
        'sellerReady': artist.toString().startsWith('Label'),
        if (artist == 'B')
          'sellerDisclosure': {'kind': 'trader', 'name': 'Label B'},
      },
      if (artist == 'Packages')
        {
          'documentId': 'cover',
          'playlistId': 'pl',
          'itemId': 'cover-item',
          'media': {
            'avatarId': artist,
            'id': 'cover',
            'type': 'image',
            'url': '',
            'originalFileName': 'Paket-Bild',
            'currency': 'EUR',
            'price': 2.5,
          },
          'sellerReady': true,
          'sellerDisclosure': {
            'kind': 'trader',
            'name': 'Studio Nord',
            'revision': 'r1',
          },
        },
      if (artist == 'A')
        {
          'documentId': 'video-id',
          'playlistId': 'pl',
          'itemId': 'two',
          'media': {
            'avatarId': artist,
            'id': 'video-id',
            'type': 'video',
            'url': '',
            'originalFileName': 'Clip A',
            'currency': 'EUR',
            'price': 3,
          },
          'sellerReady': false,
        },
    ];
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setupFirebaseCoreMocks();
  final backend = _Offers();
  FirebaseFunctionsPlatform.instance = backend;
  final auth = _Auth(), wallets = _WalletStore();
  FirebaseAuthPlatform.instance = auth;
  FirebaseFirestorePlatform.instance = wallets;
  final loc = LocalizationService();
  setUpAll(() async {
    SharedPreferences.setMockInitialValues({});
    await Firebase.initializeApp();
    await loc.useLanguageCode('de');
    await (FontLoader(
      'Plus Jakarta Sans',
    )..addFont(rootBundle.load('assets/fonts/PlusJakartaSans.ttf'))).load();
    await (FontLoader(
      'MaterialIcons',
    )..addFont(rootBundle.load('fonts/MaterialIcons-Regular.otf'))).load();
  });

  test(
    'a signed card checkout resolves the verified decline without waiting for a purchased file',
    () async {
      const uid = 'checkout-buyer', session = 'cs_declined';
      const decline = {
        'stripeSessionId': session,
        'userId': uid,
        'type': 'media_payment_declined',
        'status': 'card_authorization_declined',
      };
      final path = 'users/$uid/transactions/$session';
      wallets.checkoutEvents[path] = [
        {...decline, 'userId': 'other'},
        {...decline, 'stripeSessionId': 'other'},
        {...decline, 'status': 'pending'},
        decline,
      ];
      addTearDown(() => wallets.checkoutEvents.remove(path));
      final service = MediaPurchaseService();
      expect(await service.stripeReceipts(uid, session).single, decline);
      await expectLater(
        service.stripeReceipt(uid, session),
        throwsA(
          isA<MediaCardPaymentIssue>().having(
            (error) => error.label,
            'localized decline',
            'campaignShop.cardAuthorizationDeclined',
          ),
        ),
      );
    },
  );

  for (final width in [320, 430, 768]) {
    testWidgets('opened album lays out its mixed media at width $width', (
      tester,
    ) async {
      tester.view.physicalSize = Size(
        width.toDouble(),
        width >= 700 ? 1024 : 800,
      );
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      const capture = ValueKey('album-sheet');
      await tester.pumpWidget(
        ChangeNotifierProvider.value(
          value: loc,
          child: MaterialApp(
            locale: const Locale('de'),
            supportedLocales: const [Locale('de')],
            localizationsDelegates: GlobalMaterialLocalizations.delegates,
            theme: ThemeData(
              brightness: Brightness.dark,
              fontFamily: 'Plus Jakarta Sans',
            ),
            home: Scaffold(
              body: Builder(
                builder: (context) => TextButton(
                  onPressed: () => showModalBottomSheet(
                    context: context,
                    isScrollControlled: true,
                    builder: (_) => const RepaintBoundary(
                      key: capture,
                      child: Material(
                        color: Color(0xFF1A1A1A),
                        child: TimelineItemsSheet(
                          avatarId: 'Packages',
                          avatarName: 'Studio Nord',
                        ),
                      ),
                    ),
                  ),
                  child: const Text('Angebote'),
                ),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('Angebote'));
      await tester.pumpAndSettle();
      await tester.tap(find.byTooltip(loc.t('release.list')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Album Nord'));
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      final sheet = tester.getRect(find.byKey(capture));
      final firstTitle = find.descendant(
        of: find.byType(ExpansionTile),
        matching: find.text('Paket-Ton'),
      );
      final rect = tester.getRect(firstTitle);
      expect(rect.left, greaterThanOrEqualTo(sheet.left));
      expect(rect.right, lessThanOrEqualTo(sheet.right));
      const previews = String.fromEnvironment('HAUAU_BUNDLE_PREVIEW_DIR');
      if (previews.isNotEmpty) {
        await expectLater(
          find.byKey(capture),
          matchesGoldenFile(Uri.file('$previews/album-$width.png')),
        );
      }
    });
  }

  testWidgets(
    'a mixed bundle and its exclusive track share one selection across both views',
    (tester) async {
      tester.view.physicalSize = const Size(360, 820);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final service = MediaPurchaseService();
      final offers = await service.shopOffers('Packages');
      final bundle = offers.whereType<TimelineBundleOffer>().single;
      final exclusive = offers.whereType<TimelineMediaOffer>().singleWhere(
        (o) => o.media.type == AvatarMediaType.audio,
      );
      expect(bundle.includesType(AvatarMediaType.image), isTrue);
      expect(bundle.includesType(AvatarMediaType.audio), isTrue);
      expect(bundle.includesType(AvatarMediaType.video), isFalse);
      final cart = TimelineCart.forAuth(app_auth.FirebaseAuth.instance);
      cart.select(cart.items, false);
      cart.select([
        TimelineCartItem(exclusive, avatarName: 'Studio Nord'),
      ], true);
      expect(cart.count, 0);
      await tester.pumpWidget(
        ChangeNotifierProvider.value(
          value: loc,
          child: const MaterialApp(
            home: Scaffold(
              body: TimelineItemsSheet(
                avatarId: 'Packages',
                avatarName: 'Studio Nord',
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('Album Nord'));
      await tester.pumpAndSettle();
      final cover = find.byWidgetPredicate(
        (w) =>
            w is TimelineProductRow &&
            w.item.offer.title == 'Paket-Bild' &&
            w.listPosition == 2,
      );
      final track = find.byWidgetPredicate(
        (w) =>
            w is TimelineProductRow &&
            w.item.offer.title == 'Paket-Ton' &&
            w.listPosition == 1,
      );
      expect(
        find.descendant(of: track, matching: find.text('2:03')),
        findsOneWidget,
      );
      expect(
        find.descendant(
          of: track,
          matching: find.textContaining(loc.t('release.explicit')),
        ),
        findsOneWidget,
      );
      expect(
        find.descendant(of: cover, matching: find.text('2,50 €')),
        findsOneWidget,
      );
      final singleCheckbox = find.descendant(
        of: cover,
        matching: find.byType(Checkbox),
      );
      await tester.dragUntilVisible(
        singleCheckbox.hitTestable(),
        find.byType(ListView),
        const Offset(0, -90),
      );
      await tester.pumpAndSettle();
      await tester.tap(singleCheckbox);
      await tester.pumpAndSettle();
      expect(cart.items.single.offer.title, 'Paket-Bild');
      expect(
        tester
            .widget<Checkbox>(
              find.descendant(of: track, matching: find.byType(Checkbox)),
            )
            .onChanged,
        isNull,
      );
      final booklet = find.ancestor(
        of: find.text('Heft'),
        matching: find.byType(ListTile),
      );
      expect(
        find.descendant(of: booklet, matching: find.byType(Checkbox)),
        findsNothing,
      );
      await tester.dragUntilVisible(
        find.text('Album Nord').hitTestable(),
        find.byType(ListView),
        const Offset(0, 90),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('Album Nord'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Alle'));
      await tester.pumpAndSettle();
      expect(cart.items.single.key, bundle.key);
      expect(tester.takeException(), isNull);
      await tester.tap(find.byTooltip(loc.t('release.list')));
      await tester.pumpAndSettle();
      expect(find.text('Album Nord'), findsOneWidget);
      expect(cart.items.single.key, bundle.key);
      final selected = [bundle, ...await service.timeline('B')];
      final guest = await service.startAvatarBasket(
        selected,
        null,
        await service.quoteAvatarBasket(selected),
      );
      expect(guest.page.queryParameters['basket'], 'a' * 64);
      expect(backend.orders.last['expectedTotals'], {'eur': 2300});
      final lines = backend.orders.last['items'] as List;
      expect(lines.where((i) => i['bundleId'] == 'album'), hasLength(1));
      expect(
        lines.where(
          (i) => i['avatarId'] == 'B' && i['documentId'] == 'same-id',
        ),
        hasLength(1),
      );
      cart.select(cart.items, false);
    },
  );

  test(
    'a signed-in buyer submits the central bundle quote and reuses the checkout attempt on retry',
    () async {
      auth.currentUser = _Buyer();
      addTearDown(() => auth.currentUser = null);
      final service = MediaPurchaseService();
      final bundle = (await service.shopOffers(
        'Packages',
      )).whereType<TimelineBundleOffer>().single;
      final first = await service.startBundle(
        bundle,
        'checkout-buyer',
        cash: false,
      );
      expect(first.checkout, isNull);
      expect(first.purchasePage.queryParameters['order'], first.order);
      final order = backend.orders.last;
      expect(order['amount'], 300);
      expect(order['expectedTotal'], 49);
      expect(order['revision'], 2);
      expect(order['sellerRevision'], 'r1');
      expect(order['deliveryConsent'], 'digital-media-v1');
      await service.startBundle(bundle, 'checkout-buyer', cash: false);
      expect(backend.orders.last['requestId'], order['requestId']);
    },
  );

  testWidgets(
    'one checkout includes the licensed titles and every selected seller',
    (tester) async {
      auth.currentUser = _Buyer();
      addTearDown(() => auth.currentUser = null);
      tester.view.physicalSize = const Size(430, 960);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final cart = TimelineCart()
        ..identify(app_auth.FirebaseAuth.instance.currentUser)
        ..cash = true;
      final service = MediaPurchaseService();
      for (final artist in ['LabelA1', 'LabelB', 'LabelA2']) {
        final offer = (await service.timeline(artist)).single;
        cart.select([TimelineCartItem(offer, avatarName: artist)], true);
      }
      await tester.pumpWidget(
        ChangeNotifierProvider.value(
          value: loc,
          child: MaterialApp(
            home: Scaffold(
              body: Builder(
                builder: (ctx) => TextButton(
                  onPressed: () => showTimelineCart(ctx, cart: cart),
                  child: const Text('Korb'),
                ),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('Korb'));
      await tester.pumpAndSettle();
      final consent = find.byType(CheckboxListTile);
      expect(find.textContaining('separate Zahlungen'), findsNothing);
      expect(find.textContaining('50,00'), findsOneWidget);
      await tester.dragUntilVisible(
        consent.hitTestable(),
        find.byType(ListView),
        const Offset(0, -100),
      );
      expect(consent, findsOneWidget);
      expect(tester.widget<CheckboxListTile>(consent).value, isFalse);
      await tester.tap(consent);
      await tester.pumpAndSettle();
      final pay = find.byType(FilledButton).hitTestable();
      expect(pay, findsOneWidget);
      final previous = backend.orders.length;
      backend.declineNextBasket = true;
      await tester.tap(pay);
      await tester.pumpAndSettle();
      expect(backend.orders.length, previous + 1);
      final declined = backend.orders.last;
      expect(find.textContaining('3-D Secure'), findsOneWidget);
      expect(cart.count, 3);
      expect(tester.widget<CheckboxListTile>(consent).value, isFalse);
      expect(tester.widget<FilledButton>(pay).onPressed, isNull);
      await tester.ensureVisible(consent);
      await tester.tap(consent);
      await tester.pumpAndSettle();
      await tester.tap(pay);
      await tester.pumpAndSettle();
      expect(backend.orders.length, previous + 2);
      final order = backend.orders.last;
      expect(order['requestId'], isNot(declined['requestId']));
      expect(order['action'], 'basketStart');
      expect(order['expectedTotals'], {'eur': 4000, 'usd': 2000});
      expect(order['quoteId'], 'cart-quote');
      expect((order['items'] as List).map((i) => i['deliveryConsent']), [
        'digital-media-v1',
        'digital-private-v1',
        'digital-media-v1',
      ]);
      expect(
        (order['items'] as List).map((i) => i['avatarId']),
        unorderedEquals(['LabelA1', 'LabelA2', 'LabelB']),
      );
      expect(cart.count, 0);
      expect(tester.takeException(), isNull);
    },
  );

  test('one credit payment covers the full multi-seller cart', () async {
    auth.currentUser = _Buyer();
    addTearDown(() => auth.currentUser = null);
    final service = MediaPurchaseService();
    final single = (await service.timeline('LabelB')).single;
    final bundle = (await service.shopOffers(
      'Packages',
    )).whereType<TimelineBundleOffer>().single;
    final previous = backend.orders.length;
    final page = await service.purchaseAvatarCartWithCredits([
      single,
      bundle,
    ], 'checkout-buyer');
    expect(page.queryParameters['order'], 'fixture');
    expect(backend.orders.length, previous + 1);
    final request = backend.orders.last;
    expect(request['action'], 'startAvatarCart');
    expect(request['method'], 'credits');
    expect(request['expectedTotal'], 98);
    expect((request['items'] as List).map((i) => i['avatarId']), [
      'LabelB',
      'Packages',
    ]);
  });

  testWidgets(
    'a confirmed bundle credit purchase removes the package and shows its download link',
    (tester) async {
      auth.currentUser = _Buyer();
      addTearDown(() => auth.currentUser = null);
      final service = MediaPurchaseService();
      final bundle = (await service.shopOffers(
        'Packages',
      )).whereType<TimelineBundleOffer>().single;
      final cart = TimelineCart()
        ..identify(app_auth.FirebaseAuth.instance.currentUser)
        ..select([TimelineCartItem(bundle, avatarName: 'Studio Nord')], true);
      final received = <String>[];
      await tester.pumpWidget(
        ChangeNotifierProvider.value(
          value: loc,
          child: MaterialApp(
            home: Scaffold(
              body: Builder(
                builder: (ctx) => TextButton(
                  onPressed: () => showTimelineCart(
                    ctx,
                    cart: cart,
                    onReceived: (row) => received.add(row.key),
                  ),
                  child: const Text('Korb'),
                ),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('Korb'));
      await tester.pumpAndSettle();
      wallets.updates.add({'walletVersion': 2, 'credits': 49});
      await tester.pumpAndSettle();
      expect(
        tester.widget<FilledButton>(find.byType(FilledButton)).onPressed,
        isNull,
      );
      final consent = find.byType(CheckboxListTile);
      await tester.dragUntilVisible(
        consent.hitTestable(),
        find.byType(ListView),
        const Offset(0, -100),
      );
      await tester.pumpAndSettle();
      await tester.tap(consent);
      await tester.pumpAndSettle();
      await tester.tap(find.byType(FilledButton));
      await tester.pumpAndSettle();
      expect(received, [bundle.key]);
      expect(cart.count, 0);
      expect(
        find.byTooltip(loc.t('campaignShop.purchasedFiles')),
        findsOneWidget,
      );
    },
  );

  test(
    'the chat timeline reads only scheduled files even when the seller offers a bundle',
    () async {
      backend.reads.clear();
      backend.bundleReads.clear();
      final List<TimelineMediaOffer> timeline = await MediaPurchaseService()
          .timeline('Packages');
      expect(timeline.map((row) => row.media.fileName), [
        'Paket-Ton',
        'Paket-Bild',
      ]);
      expect(timeline.map((row) => row.occurrence['itemId']), [
        'one',
        'cover-item',
      ]);
      expect(backend.reads, ['Packages']);
      expect(backend.bundleReads, isEmpty);
    },
  );

  test(
    'the €1.44 licensed single enters the guest card checkout without a credit price',
    () async {
      final page = TimelineOfferPage.decode([
        {
          'documentId': 'licensed-song',
          'playlistId': 'public',
          'itemId': 'song',
          'musicTdmReserved': true,
          'sellerReady': true,
          'sellerDisclosure': {'revision': 's1', 'kind': 'trader'},
          'media': {
            'avatarId': 'Artist',
            'id': 'licensed-song',
            'type': 'audio',
            'url': '',
            'price': 1.44,
            'currency': 'EUR',
            'creditPriceEurCents': 144,
          },
        },
      ]);
      final row = TimelineCartItem(page.items.single, avatarName: 'Artist');
      expect(row.sellerReady, isTrue);
      expect(row.cardAvailable, isTrue);
      expect(row.offer.credits, isNull);
      final cart = TimelineCart()..select([row], true);
      final service = MediaPurchaseService(),
          offers = [cart.checkedItems.single.offer];
      await service.startAvatarBasket(
        offers,
        null,
        await service.quoteAvatarBasket(offers),
      );
      expect(backend.orders.last['expectedTotals'], {'eur': 144});
      expect(backend.orders.last['quoteId'], 'cart-quote');
    },
  );

  test(
    'an obsolete currency cannot enter the basket as a free, credit or card sale',
    () {
      TimelineCartItem row(double price, String currency) => TimelineCartItem(
        TimelineMediaOffer(
          AvatarMedia(
            id: 'old',
            avatarId: 'artist',
            type: AvatarMediaType.audio,
            url: '',
            createdAt: 0,
            price: price,
            currency: currency,
            creditPriceEurCents: 20,
          ),
          {},
        ),
        avatarName: 'artist',
      );
      for (final amount in [0.0, 3.0]) {
        final old = row(amount, 'JPY'), supported = row(amount, 'USD');
        final cart = TimelineCart()..select([old], true);
        expect(old.cardAvailable, isFalse);
        expect(old.offer.credits, isNull);
        expect(cart.items, isEmpty);
        cart.select([supported], true);
        expect(cart.items, hasLength(1));
        expect(cart.reconcile('artist', [old]), isTrue);
        expect(cart.items, isEmpty);
      }
    },
  );
  test(
    'revalidating one artist retains the other artist with the same media ID',
    () {
      TimelineCartItem row(String artist, double price) => TimelineCartItem(
        TimelineMediaOffer(
          AvatarMedia(
            id: '1',
            avatarId: artist,
            type: AvatarMediaType.audio,
            url: '',
            createdAt: 0,
            price: price,
          ),
          {
            'playlistId': 'p',
            'itemId': 'i',
            'sellerReady': true,
            'sellerDisclosure': {'revision': artist, 'kind': 'private'},
          },
        ),
        avatarName: artist,
      );
      final cart = TimelineCart(), a = row('A', 20), b = row('B', 20);
      cart.select([a, b, a], true);
      expect(cart.count, 2);
      expect(cart.reconcile('A', [a]), isFalse);
      expect(cart.reconcile('A', [], complete: false), isFalse);
      expect(cart.contains(a.key), isTrue);
      expect(cart.reconcile('A', [row('A', 21)]), isTrue);
      expect(cart.reconcile('A', []), isTrue);
      expect(cart.items.single.key, b.key);
    },
  );

  testWidgets(
    'a prepared paid-only timeline paints its offer and selected tab in the first frame',
    (tester) async {
      backend.reads.clear();
      final view = AvatarTimelineView('B');
      await view.load();
      Widget sheet() => ChangeNotifierProvider.value(
        value: loc,
        child: MaterialApp(
          home: Scaffold(
            body: TimelineItemsSheet(
              avatarId: 'B',
              avatarName: 'Artist B',
              view: view,
            ),
          ),
        ),
      );
      for (var visit = 0; visit < 2; visit++) {
        await tester.pumpWidget(sheet());
        expect(find.text('Track B'), findsOneWidget);
        expect(find.byType(CircularProgressIndicator), findsNothing);
        expect(
          tester
              .widget<ChoiceChip>(
                find.widgetWithText(ChoiceChip, 'Kostenpflichtig'),
              )
              .selected,
          isTrue,
        );
        await tester.pumpWidget(const SizedBox());
      }
      expect(backend.reads, ['B']);
      await tester.pumpWidget(sheet());
      await tester.tap(find.byTooltip('Listenansicht'));
      await tester.pumpAndSettle();
      expect(find.text('1'), findsOneWidget);
      expect(find.text('3:05'), findsOneWidget);
      expect(find.textContaining('Veröffentlicht am'), findsOneWidget);
      expect(find.textContaining('Explizite Inhalte'), findsOneWidget);
      expect(find.textContaining('Label B'), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
      await tester.pumpWidget(sheet());
      expect(find.byTooltip('Detailansicht'), findsOneWidget);
      await tester.tap(find.byTooltip('Detailansicht'));
      await tester.pumpAndSettle();
      expect(find.text('3:05'), findsNothing);
      expect(find.textContaining('Explizite Inhalte'), findsOneWidget);
      expect(backend.reads, ['B']);
      await tester.pumpWidget(const SizedBox());
      view.invalidate();
      await tester.pumpWidget(sheet());
      expect(find.text('Track B'), findsNothing);
      await tester.pumpAndSettle();
      expect(find.text('Track B'), findsOneWidget);
      expect(backend.reads, ['B', 'B']);
      backend.reads.clear();
    },
  );

  testWidgets(
    'timeline → mixed-artist cart → back preserves the media filter and selection',
    (tester) async {
      tester.view.physicalSize = const Size(360, 800);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      await tester.pumpWidget(
        ChangeNotifierProvider.value(
          value: loc,
          child: MaterialApp(
            home: Scaffold(
              body: Builder(
                builder: (ctx) => Column(
                  children: [
                    for (final id in ['A', 'B', 'C'])
                      TextButton(
                        child: Text(id),
                        onPressed: () => showModalBottomSheet(
                          context: ctx,
                          isScrollControlled: true,
                          builder: (_) => TimelineItemsSheet(
                            avatarId: id,
                            avatarName: 'Artist $id',
                          ),
                        ),
                      ),
                  ],
                ),
              ),
            ),
          ),
        ),
      );
      Future<void> tap(Finder finder) async {
        await tester.tap(finder);
        await tester.pumpAndSettle();
      }

      await tap(find.text('A'));
      expect(
        tester
            .widget<ChoiceChip>(
              find.widgetWithText(ChoiceChip, 'Kostenpflichtig'),
            )
            .selected,
        isTrue,
      );
      final allBox = find.byWidgetPredicate((w) => w is Checkbox && w.tristate);
      final itemBox = find.byWidgetPredicate(
        (w) => w is Checkbox && !w.tristate,
      );
      final product = find.ancestor(
        of: find.text('Track A'),
        matching: find.byType(TimelineProductRow),
      );
      final money = find.descendant(
        of: product,
        matching: find.text('20,00 €'),
      );
      final credits = find.descendant(of: product, matching: find.text('49'));
      expect(
        tester.getTopLeft(credits).dy,
        greaterThan(tester.getBottomLeft(money).dy),
      );
      expect(
        tester.getTopRight(credits).dx,
        closeTo(tester.getTopRight(money).dx, 1),
      );
      expect(
        tester.getCenter(find.text('Alle')).dx,
        lessThan(tester.getCenter(allBox).dx),
      );
      final checkbox = find.descendant(of: product, matching: itemBox);
      final checkboxCenter = tester.getCenter(checkbox);
      final moneyRect = tester.getRect(money);
      final creditRect = tester.getRect(credits);
      await tap(checkbox);
      final trash = find.descendant(
        of: product,
        matching: find.byIcon(Icons.delete_outline),
      );
      expect(tester.getCenter(trash).dx, closeTo(checkboxCenter.dx, 0.1));
      expect(tester.getCenter(trash).dy, greaterThan(checkboxCenter.dy));
      expect(tester.getCenter(checkbox), checkboxCenter);
      expect(tester.getRect(money), moneyRect);
      expect(tester.getRect(credits), creditRect);
      expect(tester.widget<Checkbox>(allBox).value, isNull);
      await tap(find.text('Alle'));
      expect(tester.widget<Checkbox>(allBox).value, isTrue);
      expect(find.text('Warenkorb (2)'), findsOneWidget);
      expect(
        tester.getTopRight(credits).dx,
        closeTo(tester.getTopRight(money).dx, 1),
      );
      await tap(allBox);
      expect(tester.widget<Checkbox>(allBox).value, isFalse);
      await tap(find.byTooltip('Audio'));
      await tap(allBox);
      expect(find.text('Warenkorb (1)'), findsOneWidget);
      await tap(find.byTooltip('Foto'));
      expect(tester.widget<Checkbox>(allBox).onChanged, isNull);
      expect(find.text('Track A'), findsNothing);
      await tap(find.text('Warenkorb (1)'));
      await tap(find.text('Abbrechen'));
      await tap(find.text('B'));
      await tap(find.byTooltip('Audio'));
      await tap(itemBox);
      await tap(find.text('Warenkorb (2)'));
      expect(find.text('Artist A'), findsWidgets);
      expect(find.text('Artist B'), findsWidgets);
      expect(find.text('Mit Stripe bezahlen'), findsOneWidget);
      expect(
        find.textContaining('Du kannst als Gast bezahlen.'),
        findsOneWidget,
      );
      await tap(find.byTooltip('Credits'));
      expect(find.text('98 Credits'), findsOneWidget);
      final checkAll = allBox.hitTestable();
      await tap(itemBox.hitTestable().first);
      expect(tester.widget<Checkbox>(checkAll).value, isNull);
      expect(find.text('49 Credits').hitTestable(), findsNWidgets(3));
      expect(find.text('Warenkorb (2)').hitTestable(), findsOneWidget);
      final sheetTop = tester.getTopLeft(find.byType(BottomSheet).last).dy;
      await tester.tapAt(Offset(180, sheetTop / 2));
      await tester.pumpAndSettle();
      expect(find.text('Aktuelle Timeline').hitTestable(), findsOneWidget);
      expect(find.text('Track B').hitTestable(), findsOneWidget);
      await tap(find.text('Warenkorb (2)').hitTestable());
      expect(tester.widget<Checkbox>(checkAll).value, isNull);
      expect(find.text('49 Credits').hitTestable(), findsNWidgets(3));
      await tap(find.text('Alle').hitTestable());
      expect(tester.widget<Checkbox>(checkAll).value, isTrue);
      await tap(checkAll);
      expect(tester.widget<Checkbox>(checkAll).value, isFalse);
      expect(find.text('0 Credits'), findsOneWidget);
      expect(
        tester
            .widget<FilledButton>(find.byType(FilledButton).hitTestable())
            .onPressed,
        isNull,
      );
      await tap(find.byTooltip('Cash'));
      expect(find.text('0,00 €'), findsOneWidget);
      await tap(checkAll);
      final total = find.text('40,00 €');
      expect(total, findsOneWidget);
      final totalLabel = find.text('Gesamt');
      expect(
        tester.getTopRight(total).dx,
        closeTo(tester.getTopRight(totalLabel).dx, 1),
      );
      expect(
        tester.getTopLeft(total).dy,
        greaterThan(tester.getBottomLeft(totalLabel).dy),
      );
      final cancelButton = find
          .widgetWithText(TextButton, 'Abbrechen')
          .hitTestable();
      expect(
        tester.getTopLeft(cancelButton).dy - tester.getBottomLeft(total).dy,
        greaterThanOrEqualTo(16),
      );
      expect(
        800 - tester.getBottomLeft(cancelButton).dy,
        greaterThanOrEqualTo(24),
      );
      final heading = find.text('Warenkorb (2)').hitTestable();
      expect(
        tester.getCenter(find.byTooltip('Cash')).dy,
        closeTo(tester.getCenter(heading).dy, 2),
      );
      expect(
        tester.getCenter(find.text('Gesperrt').hitTestable().first).dy,
        closeTo(
          tester.getCenter(find.text('Artist A').hitTestable().first).dy,
          2,
        ),
      );
      expect(find.text('20,00 €').hitTestable(), findsNWidgets(2));
      await tap(find.byTooltip('Entfernen').hitTestable().first);
      await tap(find.text('Abbrechen').last);
      expect(find.text('Warenkorb (2)').hitTestable(), findsOneWidget);
      await tap(find.byTooltip('Entfernen').hitTestable().first);
      await tap(find.text('Entfernen'));
      expect(find.text('Warenkorb (1)').hitTestable(), findsOneWidget);
      await tap(find.byType(BackButtonIcon));
      expect(find.text('Track B'), findsOneWidget);
      expect(tester.widget<Checkbox>(itemBox).value, isTrue);
      expect(
        tester
            .widget<IconButton>(
              find.byWidgetPredicate(
                (w) => w is IconButton && w.tooltip == 'Audio',
              ),
            )
            .isSelected,
        isTrue,
      );
      expect(backend.reads, ['A', 'B']);
      await tap(find.text('Warenkorb (1)'));
      await tap(find.text('Abbrechen'));
      await tap(find.text('C'));
      expect(
        tester
            .widget<ChoiceChip>(find.widgetWithText(ChoiceChip, 'Kostenlos'))
            .selected,
        isTrue,
      );
      expect(find.text('Track C'), findsOneWidget);
      expect(find.text('Warenkorb (1)').hitTestable(), findsOneWidget);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'wallet updates in both payment modes and checkout submits only checked media',
    (tester) async {
      auth.currentUser = _Buyer();
      addTearDown(() => auth.currentUser = null);
      final cart = TimelineCart()
        ..identify(app_auth.FirebaseAuth.instance.currentUser);
      final service = MediaPurchaseService();
      for (final id in ['B', 'C']) {
        final offers = await service.timeline(id);
        cart.select([TimelineCartItem(offers.single, avatarName: id)], true);
      }
      await tester.pumpWidget(
        ChangeNotifierProvider.value(
          value: loc,
          child: MaterialApp(
            home: Scaffold(
              body: Builder(
                builder: (ctx) => TextButton(
                  onPressed: () => showTimelineCart(ctx, cart: cart),
                  child: const Text('Open'),
                ),
              ),
            ),
          ),
        ),
      );
      Future<void> tap(Finder finder) async {
        await tester.tap(finder);
        await tester.pumpAndSettle();
      }

      await tap(find.text('Open'));
      expect(find.text('Credits (—)'), findsOneWidget);
      wallets.updates.add({'walletVersion': 2, 'credits': 0});
      await tester.pumpAndSettle();
      expect(find.text('Credits (0)'), findsOneWidget);
      await tap(find.byTooltip('Cash'));
      wallets.updates.add({'walletVersion': 2, 'credits': 998});
      await tester.pumpAndSettle();
      expect(find.text('Credits (998)'), findsOneWidget);
      await tap(find.byTooltip('Credits'));
      expect(find.text('Credits (998)'), findsOneWidget);
      await tap(find.text('Track B'));
      await tap(find.byType(BackButtonIcon));
      await tap(find.text('Open'));
      expect(
        tester
            .widget<Checkbox>(
              find.byWidgetPredicate((w) => w is Checkbox && w.tristate),
            )
            .value,
        isNull,
      );
      backend.reads.clear();
      await tap(find.byType(FilledButton));
      expect(backend.reads, ['C']);
      expect(backend.purchases, ['C']);
      expect(cart.items.single.avatarName, 'B');
      expect(cart.checkedItems, isEmpty);
      expect(find.text('Warenkorb (1)'), findsOneWidget);
    },
  );

  testWidgets(
    'a short viewport requests only the first page until selecting all',
    (tester) async {
      tester.view.physicalSize = const Size(360, 600);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      backend.reads.clear();
      final view = AvatarTimelineView('Paged');
      final cart = TimelineCart.forAuth(app_auth.FirebaseAuth.instance);
      final otherItems = cart.count;
      final first = view.load();
      expect(identical(first, view.load()), isTrue);
      await tester.pumpWidget(
        ChangeNotifierProvider.value(
          value: loc,
          child: MaterialApp(
            home: Scaffold(
              body: TimelineItemsSheet(
                avatarId: 'Paged',
                avatarName: 'Artist',
                view: view,
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('Track 0'), findsOneWidget);
      expect(backend.reads, ['Paged']);
      await tester.tap(
        find.byWidgetPredicate((w) => w is Checkbox && w.tristate),
      );
      await tester.pumpAndSettle();
      expect(backend.reads, ['Paged', 'Paged']);
      expect(
        cart.items.where((item) => item.media.avatarId == 'Paged'),
        hasLength(9),
      );
      expect(find.text('Warenkorb (${otherItems + 9})'), findsOneWidget);
    },
  );
}
