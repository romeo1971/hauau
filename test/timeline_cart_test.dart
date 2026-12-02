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
import 'package:flutter_test/flutter_test.dart';
import 'package:plugin_platform_interface/plugin_platform_interface.dart';
import 'package:provider/provider.dart';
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
  Stream<DocumentSnapshotPlatform> snapshots({
    bool includeMetadataChanges = false,
    required ListenSource listenSource,
  }) {
    expect(path, 'users/checkout-buyer');
    return (firestore as _WalletStore).updates.stream.map(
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
  final purchases = <String>[];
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
        'media': {
          'avatarId': artist,
          'id': 'same-id',
          'type': 'audio',
          'url': '',
          'originalFileName': 'Track $artist',
          'currency': 'EUR',
          'price': artist == 'C' ? 0 : 20,
          'creditPriceEurCents': 49,
        },
        'sellerReady': false,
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
    await Firebase.initializeApp();
    await loc.useLanguageCode('de');
  });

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
