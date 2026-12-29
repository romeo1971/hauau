@TestOn('vm')
library;

import 'dart:async';
import 'dart:ui' as ui;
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
import 'package:sunriza26/services/moments_service.dart';
import 'package:sunriza26/services/circle_service.dart';
import 'package:sunriza26/screens/circles_screen.dart';
import 'package:sunriza26/services/timeline_cart.dart';
import 'package:sunriza26/models/media_models.dart';
import 'package:sunriza26/widgets/timeline_items_sheet.dart';
import 'package:sunriza26/widgets/avatar_timeline_player.dart';
import 'package:sunriza26/widgets/media/song_preview_button.dart';
import 'package:sunriza26/widgets/media/timeline_media_slider.dart';
import 'package:sunriza26/widgets/timeline_cart_sheet.dart';
import 'package:sunriza26/widgets/timeline_product_row.dart';
import 'package:sunriza26/widgets/timeline_ad_slot.dart';
import 'package:sunriza26/widgets/timeline_offer_dialog.dart';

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
  Stream<DocumentSnapshotPlatform>? membership;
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
    if (path.contains('/members/') && store.membership != null) {
      expect(includeMetadataChanges, isTrue);
      return store.membership!;
    }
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
  final adEvents = <String>[];
  Completer<dynamic>? preview;
  int previewReads = 0;
  bool showAd = false;
  final purchases = <String>[];
  final orders = <Map<String, dynamic>>[];
  bool declineNextBasket = false;
  Future<CircleRow> Function(Map)? circle;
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
    if (name == 'ghostCreditOverview') return {'status': 'ready'};
    if (name == 'circleAction') return backend.circle!(parameters);
    if (name == 'purchaseMediaWithCredits' &&
        parameters['paymentMethod'] == 'ghost') {
      expect(parameters['expectedBuyerId'], 'checkout-buyer');
      return {'ok': true, 'momentCreated': false, 'momentId': 'circle-moment'};
    }
    final artist = parameters['avatarId'];
    if (name == 'verifyMediaCheckoutReturn') {
      expect(parameters['expectedBuyerId'], 'checkout-buyer');
      return {'owned': parameters['sessionId'] == 'cs_declined'};
    }
    if (name == 'getMediaOfferPreview') {
      backend.previewReads++;
      if (backend.preview != null) return backend.preview!.future;
      throw StateError('Preview not configured');
    }
    if (name == 'timelineAdAction') {
      if (!backend.showAd) return {'next': null};
      backend.adEvents.add(parameters['event'] ?? parameters['action']);
      if (parameters['action'] == 'deliver') {
        return {
          'ad': {
            'id': 'fixture-ad',
            'name': 'Sponsored track',
            'artist': 'Another artist',
            'end': DateTime.now()
                .add(const Duration(days: 1))
                .millisecondsSinceEpoch,
            'visibleMs': 1000,
          },
        };
      }
      if (parameters['event'] == 'click') {
        return {
          'available': true,
          'item': {'avatarId': 'sponsor'},
          'page': 'published-owner-page',
          'version': 'pinned-track',
          'slot': 1,
          'occurrence': {
            'documentId': 'track-ad',
            'campaignId': 'sponsor-page',
            'avatarName': 'Another artist',
            'sellerReady': true,
            'media': {
              'id': 'track-ad',
              'avatarId': 'sponsor',
              'url': '',
              'type': 'audio',
              'originalFileName': 'Track des Werbenden',
              'currency': 'EUR',
              'price': 2,
            },
          },
        };
      }
      return {'available': true};
    }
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
        if (backend.showAd) ...{
          'minDropdown': 1,
          'timelineShowAsDuration': true,
          'timelineLoop': true,
        },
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
          if (artist == 'Guest')
            'thumbUrl': 'https://example.invalid/waveform.png',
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
  setUp(backend.reads.clear);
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

  testWidgets('a cached or pending membership cannot replace a live draft', (
    tester,
  ) async {
    auth.currentUser = _Buyer();
    const path = 'avatars/A/circles/first/members/checkout-buyer';
    final events = StreamController<DocumentSnapshotPlatform>();
    wallets.membership = events.stream;
    addTearDown(() {
      wallets.membership = null;
      return events.close();
    });
    void emit(String version, {bool cache = false, bool pending = false}) {
      events.add(
        DocumentSnapshotPlatform(
          wallets,
          path,
          {'revision': version},
          InternalSnapshotMetadata(
            hasPendingWrites: pending,
            isFromCache: cache,
          ),
        ),
      );
    }

    final membership = CircleService(
      'A',
    ).memberRevisions('first', 'checkout-buyer');
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: StreamBuilder<String?>(
            stream: membership,
            builder: (_, state) =>
                state.data == 'v1' ? const TextField() : const SizedBox(),
          ),
        ),
      ),
    );
    emit('v1', cache: true);
    await tester.pumpAndSettle();
    expect(find.byType(TextField), findsNothing);
    emit('v1');
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), 'draft');
    emit('v0', cache: true);
    emit('v0', pending: true);
    await tester.pumpAndSettle();
    expect(find.text('draft'), findsOneWidget);
    emit('v2');
    await tester.pumpAndSettle();
    expect(find.byType(TextField), findsNothing);
  });

  testWidgets(
    'Circle delivery and detail retries keep other timelines and the list cursor',
    (tester) async {
      auth.currentUser = _Buyer();
      final pages = <String?>[];
      var details = 0;
      final lateDetail = Completer<CircleRow>();
      const first = {
        'id': 'first',
        'title': 'First',
        'revision': 'v1',
        'total': 1,
      };
      final receipts = <String?>[];
      void receive() => receipts.add(MomentsService.addedMoment);
      MomentsService.refreshTicker.addListener(receive);
      wallets.checkoutEvents['ghostWallets/checkout-buyer/avatars/A'] = [
        {'balance': 12},
      ];
      wallets.checkoutEvents['avatars/A/circles/first/members/checkout-buyer'] =
          [
            {'revision': 'v1'},
          ];
      addTearDown(() {
        backend.circle = null;
        wallets.checkoutEvents.clear();
        MomentsService.refreshTicker.removeListener(receive);
      });
      backend.circle = (args) async {
        switch (args['action']) {
          case 'list':
            pages.add(args['after']);
            return args['after'] == null
                ? {
                    'items': [first],
                    'after': 'first',
                  }
                : {
                    'items': [
                      {...first, 'id': 'second', 'title': 'Second'},
                    ],
                  };
          case 'open':
            return {
              'index': 0,
              'next': 0,
              'total': 1,
              'position': 0,
              'type': 'document',
              'title': 'Sheet',
              'caption': '',
              'version': 'v1',
              'revision': 'v1',
              'redeemPoints': 5,
              'documentId': 'item',
              'mediaId': 'doc',
              'url': 'https://example.invalid/sheet.pdf',
              'validForMs': 90000,
            };
          case 'detail':
            expect(args['circleId'], 'first');
            expect(args['revision'], 'v1');
            switch (++details) {
              case 1:
                throw FirebaseFunctionsException(
                  code: 'unavailable',
                  message: 'offline',
                );
              case 2:
                return {...first, 'title': 'Updated'};
              case 3:
                return lateDetail.future;
              default:
                throw FirebaseFunctionsException(
                  code: 'permission-denied',
                  message: 'revoked',
                );
            }
          default:
            throw StateError('Unexpected action');
        }
      };
      final seller = AvatarTimelineView('A', now: tester.binding.clock.now);
      final other = AvatarTimelineView('Paged', now: tester.binding.clock.now);
      final before = seller.load();
      await before;
      final firstPage = other.load();
      final cursor = (await firstPage).next!;
      final secondPage = other.more(cursor);
      await secondPage;
      other.paid = seller.paid = true;
      other.type = seller.type = AvatarMediaType.audio;
      await tester.pumpWidget(
        ChangeNotifierProvider.value(
          value: loc,
          child: const MaterialApp(home: CirclesScreen(avatarId: 'A')),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('First'));
      await tester.pumpAndSettle();
      expect(find.text('1/1 · Sheet'), findsOneWidget);
      await tester.tap(find.textContaining(loc.t('circles.redeem')));
      await tester.pumpAndSettle();
      expect(receipts, ['circle-moment']);
      expect(find.text(loc.t('navigation.moments')), findsOneWidget);
      expect(other.load(), same(firstPage));
      expect(other.more(cursor), same(secondPage));
      final refreshed = seller.load();
      expect(refreshed, isNot(same(before)));
      await refreshed;
      expect(backend.reads, ['A', 'Paged', 'Paged', 'A']);
      for (final view in [seller, other]) {
        expect(view.paid, isTrue);
        expect(view.type, AvatarMediaType.audio);
      }
      await tester.pageBack();
      await tester.pumpAndSettle();
      expect(find.text('First'), findsOneWidget);
      await tester.tap(find.byIcon(Icons.refresh));
      await tester.pumpAndSettle();
      expect(pages, [null]);
      expect(find.text('Updated'), findsOneWidget);
      await tester.tap(find.byIcon(Icons.expand_more));
      await tester.pumpAndSettle();
      expect(pages, [null, 'first']);
      for (var i = 0; i < 2; i++) {
        await tester.tap(find.text('Updated'));
        await tester.pumpAndSettle();
        await tester.pageBack();
        await tester.pumpAndSettle();
      }
      lateDetail.complete({...first, 'title': 'Outdated'});
      await tester.pumpAndSettle();
      expect(details, 4);
      expect(find.text('Updated'), findsNothing);
      expect(find.text('Outdated'), findsNothing);
      expect(find.text('Second'), findsOneWidget);
      expect(pages, [null, 'first']);
    },
  );

  test(
    'many unrelated purchases leave fresh pages reusable until a global change',
    () async {
      final view = AvatarTimelineView(
        'B',
        now: () => DateTime.utc(2026, 12, 1),
      );
      final original = view.load();
      await original;
      for (var i = 0; i < 80; i++) {
        MomentsService.notifyPurchase('moment-$i', avatarId: 'other-$i');
      }
      expect(view.load(), same(original));
      MomentsService.refreshTicker.value++;
      final refreshed = view.load();
      expect(refreshed, isNot(same(original)));
      await refreshed;
      MomentsService.notifyPurchase('later', avatarId: 'A');
      expect(view.load(), same(refreshed));
      expect(backend.reads, ['B', 'B']);
    },
  );

  test('a free preview-only song cannot be selected for checkout', () {
    final media = AvatarMedia(
      id: 'sample',
      avatarId: 'artist',
      type: AvatarMediaType.audio,
      url: '',
      createdAt: 0,
      price: 0,
      currency: 'EUR',
    );
    final item = TimelineCartItem(
      TimelineMediaOffer(media, {'previewOnly': true}),
      avatarName: 'Artist',
    );
    final cart = TimelineCart()..select([item], true);
    expect(item.sellerReady, isFalse);
    expect(item.cardAvailable, isFalse);
    expect(cart.items, isEmpty);
  });

  testWidgets('a guest sees the configured moving tile at its start time', (
    tester,
  ) async {
    auth.currentUser = null;
    final view = AvatarTimelineView('Guest');
    TimelineMediaOffer? opened;
    await tester.pumpWidget(
      ChangeNotifierProvider.value(
        value: loc,
        child: MaterialApp(
          home: Scaffold(
            body: AvatarTimelinePlayer(
              view: view,
              active: true,
              onOffer: (offer) async {
                opened = offer;
              },
            ),
          ),
        ),
      ),
    );
    await tester.pump(const Duration(milliseconds: 200));
    await tester.pump(const Duration(seconds: 59));
    expect(find.byType(TimelineMediaSlider), findsNothing);
    await tester.pump(const Duration(seconds: 1));
    await tester.pump();
    final tile = find.byType(TimelineMediaSlider);
    expect(tile, findsOneWidget);
    expect(
      find.descendant(of: tile, matching: find.byType(Image)),
      findsNothing,
    );
    final icon = find.descendant(
      of: tile,
      matching: find.byIcon(Icons.music_note),
    );
    final before = tester.getCenter(icon);
    final artwork = tester.widget<Icon>(icon);
    expect(tester.binding.hasScheduledFrame, isFalse);
    await tester.pump(const Duration(seconds: 10));
    expect(tester.getCenter(icon).dy, lessThan(before.dy));
    expect(tester.widget<Icon>(icon), same(artwork));
    final visible = tester.getCenter(icon);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
    await tester.pump(const Duration(seconds: 3));
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pump();
    expect(tester.getCenter(icon), visible);
    await tester.pump(const Duration(seconds: 2));
    expect(tester.getCenter(icon).dy, lessThan(visible.dy));
    await tester.tap(icon);
    await tester.pump();
    expect(opened?.media.avatarId, 'Guest');
    await tester.pumpWidget(const SizedBox());
  });

  for (final covers in [0, 5]) {
    testWidgets('guest offer shows its hero or loops $covers covers in place', (
      tester,
    ) async {
      tester.view.physicalSize = covers == 0
          ? const Size(320, 568)
          : const Size(430, 844);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      auth.currentUser = null;
      const hero = 'https://artist.invalid/portrait';
      final pendingPreview = backend.preview = Completer<dynamic>();
      final beforeReads = backend.previewReads;
      addTearDown(() {
        backend.preview = null;
      });
      final artwork = List.generate(
        covers,
        (i) => AudioCoverImage(
          url: 'https://artist.invalid/cover-$i',
          thumbUrl: '',
          aspectRatio: 3020 / 1695,
          index: i,
        ),
      );
      final offer = TimelineMediaOffer(
        AvatarMedia(
          id: 'test-track',
          avatarId: 'test-artist',
          type: AvatarMediaType.audio,
          originalFileName: 'Lichter über der Stadt',
          url: '',
          thumbUrl: 'https://artist.invalid/waveform',
          price: 12,
          currency: 'EUR',
          creditPriceEurCents: 30,
          createdAt: 0,
          coverImages: artwork,
        ),
        {
          'avatarName': 'Nora Winter',
          'previewOnly': true,
          'sellerDisclosure': {'kind': 'trader', 'name': 'Testverlag'},
        },
      );
      // The first variant opens a cold dialog. The other starts the same
      // pending preview when the audio tile becomes visible.
      final prepared = covers == 0 ? null : TimelineSongPreview.warm(offer);
      await tester.pump();
      expect(backend.previewReads, beforeReads + (prepared == null ? 0 : 1));
      final decoded = (await tester.runAsync(() async {
        final bytes = await rootBundle.load(
          'assets/universalVideo/kling_hauau1.png',
        );
        final codec = await ui.instantiateImageCodec(
          bytes.buffer.asUint8List(),
          targetWidth: 360,
        );
        final image = (await codec.getNextFrame()).image;
        codec.dispose();
        return image;
      }))!;
      addTearDown(decoded.dispose);
      final firstUrl = covers == 0 ? hero : artwork.first.url;
      const thumbnail = 'https://artist.invalid/portrait-small';
      final firstFrame = Completer<ImageInfo>();
      for (final url in [hero, thumbnail, ...artwork.map((c) => c.url)]) {
        PaintingBinding.instance.imageCache.evict(NetworkImage(url));
        PaintingBinding.instance.imageCache.putIfAbsent(
          NetworkImage(url),
          () => OneFrameImageStreamCompleter(
            url == firstUrl
                ? firstFrame.future
                : Future.value(ImageInfo(image: decoded.clone())),
          ),
        );
      }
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
              dialogTheme: DialogThemeData(
                backgroundColor: const Color(0xff1a1a1a),
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(12),
                  side: const BorderSide(color: Color(0xffef24b4), width: 3),
                ),
              ),
            ),
            home: Scaffold(
              body: Builder(
                builder: (context) => TextButton(
                  onPressed: () => showTimelineOfferPopup(
                    context,
                    offer,
                    heroImageUrl: hero,
                    heroThumbnail: thumbnail,
                  ),
                  child: const Text('Angebot öffnen'),
                ),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('Angebot öffnen'));
      await tester.pump();
      final dialog = find.byType(TimelineOfferDialog);
      final card = find.descendant(
        of: dialog,
        matching: find.byType(SingleChildScrollView),
      );
      final play = find.widgetWithIcon(IconButton, Icons.play_arrow_rounded);
      final initialCard = tester.getRect(card);
      final initialPlay = tester.getRect(play);
      final thumb = find.image(const NetworkImage(thumbnail));
      await tester.pumpAndSettle();
      if (covers == 0) expect(thumb, findsOneWidget);
      firstFrame.complete(ImageInfo(image: decoded.clone()));
      await tester.pumpAndSettle();
      expect(thumb, findsNothing);
      expect(tester.getRect(card), initialCard);
      expect(tester.getRect(play), initialPlay);
      final picture = find.descendant(of: dialog, matching: find.byType(Image));
      String url() => (tester.widget<Image>(picture).image as NetworkImage).url;
      expect(url(), covers == 0 ? hero : artwork.first.url);
      expect(tester.widget<Image>(picture).fit, BoxFit.contain);
      expect(
        tester.getBottomLeft(picture).dy,
        lessThan(tester.getTopLeft(find.text('Nora Winter')).dy),
      );
      expect(
        tester.getBottomLeft(find.text(offer.title)).dy,
        lessThan(tester.getTopLeft(find.text('Derzeit nicht kaufbar')).dy),
      );
      expect(find.text('30'), findsOneWidget);
      expect(find.byIcon(Icons.diamond_outlined), findsOneWidget);
      expect(find.text('30 Credits'), findsNothing);
      expect(find.text('Schließen'), findsNothing);
      final close = find.widgetWithIcon(IconButton, Icons.close);
      expect(tester.widget<IconButton>(close).tooltip, 'Schließen');
      final art = tester.getRect(picture);
      final closeRect = tester.getRect(close);
      final playRect = tester.getRect(
        find.byTooltip(loc.t('avatars.details.previewListenButton')),
      );
      expect(closeRect.top, closeTo(art.top + 6, 1));
      expect(closeRect.right, closeTo(art.right - 6, 1));
      expect(playRect.center.dx, closeTo(art.center.dx, 1));
      expect(playRect.bottom, closeTo(art.bottom - 10, 1));
      final cart = tester.getRect(find.byTooltip(loc.t('campaignShop.cart')));
      final status = tester.getRect(find.text('Derzeit nicht kaufbar'));
      final seller = tester.getRect(
        find.text('Gewerblicher Verkauf · Testverlag'),
      );
      expect(status.right, lessThanOrEqualTo(cart.left));
      expect(seller.right, lessThanOrEqualTo(cart.left));
      expect(cart.center.dy, closeTo((status.top + seller.bottom) / 2, 1));
      expect(
        tester
            .widget<IconButton>(
              find.widgetWithIcon(IconButton, Icons.add_shopping_cart),
            )
            .onPressed,
        isNull,
      );
      expect(
        tester
            .widget<IconButton>(
              find.widgetWithIcon(IconButton, Icons.play_arrow_rounded),
            )
            .onPressed,
        isNotNull,
      );
      const output = String.fromEnvironment('HAUAU_OFFER_PREVIEW_DIR');
      if (output.isNotEmpty) {
        await expectLater(
          dialog,
          matchesGoldenFile(Uri.file('$output/offer-$covers.png')),
        );
      }
      for (var step = 1; step <= covers; step++) {
        await tester.pump(const Duration(seconds: 4));
        expect(url(), artwork[step % covers].url);
      }
      expect(backend.previewReads, beforeReads + 1);
      final button = find.widgetWithIcon(IconButton, Icons.play_arrow_rounded);
      final bounds = tester.getRect(button);
      final artworkBounds = tester.getRect(picture);
      expect(tester.getSize(button), const Size.square(64));
      await tester.tap(button);
      await tester.pump();
      expect(tester.getRect(picture), artworkBounds);
      expect(
        tester.getCenter(find.byType(CircularProgressIndicator)),
        bounds.center,
      );
      expect(backend.previewReads, beforeReads + 1);
      await tester.tap(close);
      await tester.pumpAndSettle();
      prepared?.discard();
      pendingPreview.complete({
        'version': 'v1',
        'url': 'data:audio/mpeg;base64,SUQz',
      });
      await tester.pump();
      expect(dialog, findsNothing);
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets(
    'a foreign ad follows the organic item, waits for visibility and opens the original offer in place',
    (tester) async {
      auth.currentUser = _Buyer();
      backend.showAd = true;
      backend.adEvents.clear();
      addTearDown(() {
        backend.showAd = false;
        auth.currentUser = null;
      });
      final view = AvatarTimelineView('B');
      await tester.pumpWidget(
        ChangeNotifierProvider.value(
          value: loc,
          child: MaterialApp(
            home: Scaffold(
              body: AvatarTimelinePlayer(
                view: view,
                active: true,
                onOffer: (_) async {},
              ),
            ),
          ),
        ),
      );
      await tester.pump(const Duration(milliseconds: 200));
      await tester.pump();
      expect(find.byType(TimelineMediaSlider), findsOneWidget);
      expect(find.text('Sponsored track'), findsNothing);
      expect(backend.adEvents, ['deliver']);
      await tester.pump(const Duration(minutes: 1));
      await tester.pump();
      expect(find.text('Sponsored track'), findsOneWidget);
      await tester.pump(const Duration(milliseconds: 600));
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
      await tester.pump(const Duration(seconds: 2));
      expect(backend.adEvents, ['deliver']);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 999));
      expect(backend.adEvents, ['deliver']);
      await tester.pump(const Duration(milliseconds: 1));
      expect(backend.adEvents, ['deliver', 'view']);
      await tester.tap(find.text('Sponsored track'));
      await tester.pumpAndSettle();
      expect(backend.adEvents, ['deliver', 'view', 'click']);
      expect(
        find.descendant(
          of: find.byType(TimelineOfferDialog),
          matching: find.text('Track des Werbenden'),
        ),
        findsOneWidget,
      );
      Navigator.of(tester.element(find.byType(TimelineOfferDialog))).pop();
      await tester.pumpAndSettle();
      expect(find.text('Sponsored track'), findsOneWidget);
      expect(backend.adEvents, ['deliver', 'view', 'click']);
      await tester.pumpWidget(const SizedBox());
    },
  );

  test(
    'a signed card checkout resolves the verified decline without waiting for a purchased file',
    () async {
      const uid = 'checkout-buyer', session = 'cs_declined';
      auth.currentUser = _Buyer();
      addTearDown(() => auth.currentUser = null);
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
      expect(await service.stripeReceipts(uid, 'cs_unrelated').isEmpty, isTrue);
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
      final pending = {
        ...decline,
        'type': 'media_purchase_duplicate',
        'status': 'duplicate_refund_pending',
      };
      for (final status in ['duplicate_refunded', 'duplicate_review']) {
        final terminal = {...pending, 'status': status};
        wallets.checkoutEvents[path] = [pending, pending, terminal];
        final observed = <Map<String, dynamic>>[];
        expect(
          await service
              .stripeReceipts(uid, session, onPendingRefund: observed.add)
              .single,
          terminal,
        );
        expect(observed, [pending, pending]);
        expect(
          await service
              .stripeReceipts(uid, session, includePendingRefund: true)
              .single,
          pending,
        );
      }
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
          matching: find.textContaining(loc.t('release.advisory')),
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

  for (final flag in ['musicTdmReserved', 'licensedDownload']) {
    test(
      'the €1.44 single with $flag enters the guest card checkout without a credit price',
      () async {
        final page = TimelineOfferPage.decode([
          {
            'documentId': 'licensed-song',
            'playlistId': 'public',
            'itemId': 'song',
            flag: true,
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
  }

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

  test(
    'a prepared offer expires at the earlier of the next minute and 30 seconds',
    () async {
      var now = DateTime.utc(2026, 12, 1, 10, 11, 59, 950);
      final view = AvatarTimelineView('B', now: () => now);
      final beforeMinute = view.load();
      await beforeMinute;
      now = now.add(const Duration(milliseconds: 49));
      expect(view.load(), same(beforeMinute));
      now = now.add(const Duration(milliseconds: 1));
      final afterMinute = view.load();
      expect(afterMinute, isNot(same(beforeMinute)));
      await afterMinute;
      now = now.add(const Duration(milliseconds: 29999));
      expect(view.load(), same(afterMinute));
      now = now.add(const Duration(milliseconds: 1));
      await view.load();
      expect(backend.reads, ['B', 'B', 'B']);
    },
  );

  testWidgets(
    'a prepared paid-only timeline paints its offer and selected tab in the first frame',
    (tester) async {
      final view = AvatarTimelineView('B', now: tester.binding.clock.now);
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
      expect(
        find.textContaining('Parental Advisory – Explicit Content'),
        findsOneWidget,
      );
      expect(find.textContaining('Label B'), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
      await tester.pumpWidget(sheet());
      expect(find.byTooltip('Detailansicht'), findsOneWidget);
      await tester.tap(find.byTooltip('Detailansicht'));
      await tester.pumpAndSettle();
      expect(find.text('3:05'), findsNothing);
      expect(
        find.textContaining('Parental Advisory – Explicit Content'),
        findsOneWidget,
      );
      expect(backend.reads, ['B']);
      await tester.pumpWidget(const SizedBox());
      view.invalidate();
      await tester.pumpWidget(sheet());
      expect(find.text('Track B'), findsNothing);
      await tester.pumpAndSettle();
      expect(find.text('Track B'), findsOneWidget);
      expect(backend.reads, ['B', 'B']);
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
      expect(find.byTooltip('Warenkorb (2)'), findsOneWidget);
      expect(find.text('(2)').hitTestable(), findsOneWidget);
      expect(
        tester.getTopRight(credits).dx,
        closeTo(tester.getTopRight(money).dx, 1),
      );
      await tap(allBox);
      expect(tester.widget<Checkbox>(allBox).value, isFalse);
      await tap(find.byTooltip('Audio'));
      await tap(allBox);
      expect(find.byTooltip('Warenkorb (1)'), findsOneWidget);
      await tap(find.byTooltip('Foto'));
      expect(tester.widget<Checkbox>(allBox).onChanged, isNull);
      expect(find.text('Track A'), findsNothing);
      await tap(find.byTooltip('Warenkorb (1)'));
      await tap(find.text('Abbrechen'));
      await tap(find.text('B'));
      await tap(find.byTooltip('Audio'));
      await tap(itemBox);
      await tap(find.byTooltip('Warenkorb (2)'));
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
      await tap(find.byTooltip('Warenkorb (2)').hitTestable());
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
      await tap(find.byTooltip('Warenkorb (1)'));
      await tap(find.text('Abbrechen'));
      await tap(find.text('C'));
      expect(
        tester
            .widget<ChoiceChip>(find.widgetWithText(ChoiceChip, 'Kostenlos'))
            .selected,
        isTrue,
      );
      expect(find.text('Track C'), findsOneWidget);
      expect(find.byTooltip('Warenkorb (1)').hitTestable(), findsOneWidget);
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
      expect(find.byTooltip('Warenkorb (${otherItems + 9})'), findsOneWidget);
    },
  );
}
