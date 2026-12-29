// Installed Firebase and launcher plugins provide their platform test doubles.
// ignore_for_file: depend_on_referenced_packages

import 'dart:async';
import 'package:cloud_firestore_platform_interface/cloud_firestore_platform_interface.dart';
import 'package:cloud_functions_platform_interface/cloud_functions_platform_interface.dart';
import 'package:firebase_auth_platform_interface/firebase_auth_platform_interface.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_core_platform_interface/test.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:plugin_platform_interface/plugin_platform_interface.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:sunriza26/models/media_models.dart';
import 'package:sunriza26/services/localization_service.dart';
import 'package:sunriza26/services/media_checkout_return.dart';
import 'package:sunriza26/services/media_purchase_service.dart';
import 'package:sunriza26/services/owner_start_session.dart';
import 'package:sunriza26/widgets/media_purchase_dialog.dart';
import 'package:sunriza26/widgets/purchase_success_dialog.dart';
import 'package:url_launcher_platform_interface/link.dart' show LinkDelegate;
import 'package:url_launcher_platform_interface/url_launcher_platform_interface.dart';

class _Buyer extends Fake
    with MockPlatformInterfaceMixin
    implements UserPlatform {
  _Buyer(this.uid, int login) : metadata = _Login(login);
  @override
  final String uid;
  @override
  final UserMetadata metadata;
}

class _Login extends Fake implements UserMetadata {
  _Login(int login)
    : lastSignInTime = DateTime.fromMillisecondsSinceEpoch(login);
  @override
  final DateTime lastSignInTime;
}

class _Auth extends FirebaseAuthPlatform {
  final changes = StreamController<UserPlatform?>.broadcast();
  @override
  Stream<UserPlatform?> authStateChanges() => changes.stream;
  @override
  FirebaseAuthPlatform delegateFor({required FirebaseApp app}) => this;
  @override
  FirebaseAuthPlatform setInitialValues({
    InternalUserDetails? currentUser,
    String? languageCode,
  }) => this;
  @override
  UserPlatform? currentUser;
}

class _Download extends UrlLauncherPlatform {
  @override
  LinkDelegate? get linkDelegate => null;
  final pending = Completer<bool>();
  int attempts = 0;
  final opened = <String>[];
  @override
  Future<bool> canLaunch(String url) {
    attempts++;
    return pending.future;
  }

  @override
  Future<bool> launchUrl(String url, LaunchOptions options) async {
    opened.add(url);
    return true;
  }
}

class _Profiles extends FirebaseFirestorePlatform {
  int reads = 0;
  @override
  FirebaseFirestorePlatform delegateFor({
    required FirebaseApp app,
    required String databaseId,
  }) => this;
  @override
  CollectionReferencePlatform collection(String path) => _Users(this, path);
}

class _Users extends CollectionReferencePlatform {
  _Users(super.firestore, super.path);
  @override
  DocumentReferencePlatform doc([String? id]) =>
      _Profile(firestore, '$path/$id');
}

class _Profile extends DocumentReferencePlatform {
  _Profile(super.firestore, super.path);
  @override
  Future<DocumentSnapshotPlatform> get([
    GetOptions options = const GetOptions(),
  ]) async {
    expect(path, 'users/buyer');
    final reads = ++(firestore as _Profiles).reads;
    return DocumentSnapshotPlatform(
      firestore,
      path,
      reads == 1 ? null : {'credits': 10, 'walletVersion': 2},
      InternalSnapshotMetadata(hasPendingWrites: false, isFromCache: false),
    );
  }
}

class _CreditCheckout extends FirebaseFunctionsPlatform {
  _CreditCheckout() : super(null, 'us-central1');
  int calls = 0;
  late Completer<Map<String, dynamic>> pending;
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
    expect(name, 'purchaseMediaWithCredits');
    return _CreditCall(this, origin, name, options, null);
  }
}

class _CreditCall extends HttpsCallablePlatform {
  _CreditCall(
    super.functions,
    super.origin,
    super.name,
    super.options,
    super.uri,
  );
  @override
  Future<dynamic> call([dynamic params]) {
    expect(params['expectedBuyerId'], 'buyer');
    final checkout = functions as _CreditCheckout;
    checkout.calls++;
    return checkout.pending.future;
  }
}

class _PaidCheckout extends Fake implements MediaPurchaseService {
  _PaidCheckout(this.id);
  final String id;
  final receiptRequested = Completer<void>();
  final receipt = Completer<Map<String, dynamic>>();

  @override
  Future<({String? url, String sessionId, String? orderKey})?>
  purchaseMediaWithStripe({
    bool immediateDelivery = false,
    required String userId,
    required AvatarMedia media,
    Map<String, dynamic>? occurrence,
  }) async => (url: null, sessionId: id, orderKey: null);

  @override
  Future<Map<String, dynamic>> stripeReceipt(String userId, String sessionId) {
    expect(sessionId, id);
    expect(userId, 'buyer');
    if (!receiptRequested.isCompleted) receiptRequested.complete();
    return receipt.future;
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setupFirebaseCoreMocks();
  final auth = _Auth();
  FirebaseAuthPlatform.instance = auth;
  final checkout = _CreditCheckout();
  FirebaseFunctionsPlatform.instance = checkout;
  final profiles = _Profiles();
  FirebaseFirestorePlatform.instance = profiles;
  setUpAll(() => Firebase.initializeApp());
  tearDownAll(auth.changes.close);

  test(
    'an unbound legacy receipt can only be adopted by a proven buyer with a current login',
    () async {
      SharedPreferences.setMockInitialValues({});
      const id = 'cs_legacy_adopt';
      await MediaCheckoutReturn.remember(id);
      auth.currentUser = _Buyer('other', 1);
      expect(
        await MediaCheckoutReturn.canObserve(id, 'other', () async => false),
        isFalse,
      );
      auth.currentUser = _Buyer('buyer', 2);
      expect(
        await MediaCheckoutReturn.canObserve(id, 'buyer', () async {
          auth.currentUser = _Buyer('other', 3);
          return true;
        }),
        isFalse,
      );
      auth.currentUser = _Buyer('buyer', 4);
      expect(
        await MediaCheckoutReturn.canObserve(id, 'buyer', () async => true),
        isTrue,
      );
      auth.currentUser = _Buyer('other', 5);
      expect(await MediaCheckoutReturn.pending(), isNot(contains(id)));
      auth.currentUser = _Buyer('buyer', 6);
      expect(await MediaCheckoutReturn.pending(), contains(id));
      await MediaCheckoutReturn.confirm(id);
      auth.currentUser = null;
    },
  );

  test(
    'pending checkout is visible only to the initial buyer after an account switch',
    () async {
      SharedPreferences.setMockInitialValues({});
      auth.currentUser = _Buyer('first', 1);
      await MediaCheckoutReturn.bindBuyer('cs_scoped', 'first');
      await MediaCheckoutReturn.remember('cs_scoped');
      auth.currentUser = _Buyer('second', 2);
      expect(await MediaCheckoutReturn.pending(), isNot(contains('cs_scoped')));
      auth.currentUser = _Buyer('first', 3);
      expect(await MediaCheckoutReturn.pending(), contains('cs_scoped'));
      await MediaCheckoutReturn.confirm('cs_scoped');
    },
  );

  testWidgets('a missing profile ends checkout loading and can be reloaded', (
    tester,
  ) async {
    profiles.reads = 0;
    auth.currentUser = _Buyer('buyer', 1);
    final loc = LocalizationService();
    await tester.runAsync(() => loc.useLanguageCode('de'));
    await tester.pumpWidget(
      ChangeNotifierProvider.value(
        value: loc,
        child: MaterialApp(
          home: Scaffold(
            body: MediaPurchaseDialog(
              buyer: currentOwnerLogin()!,
              media: AvatarMedia(
                id: 'media',
                avatarId: 'avatar',
                type: AvatarMediaType.image,
                url: '',
                createdAt: 0,
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(profiles.reads, 1);
    expect(find.byType(CircularProgressIndicator), findsNothing);
    expect(find.text('Zahlung derzeit nicht verfügbar.'), findsOneWidget);
    expect(find.text('Mit Credits zahlen'), findsNothing);
    await tester.tap(find.text('Erneut laden'));
    await tester.pumpAndSettle();
    expect(profiles.reads, 2);
    expect(find.text('10 Credits'), findsOneWidget);
    expect(find.text('Mit Credits zahlen'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
    loc.dispose();
  });

  testWidgets(
    'price and credits follow the language without reloading the offer',
    (tester) async {
      profiles.reads = 1;
      auth.currentUser = _Buyer('buyer', 1);
      final loc = LocalizationService();
      addTearDown(loc.dispose);
      await tester.runAsync(() => loc.useLanguageCode('en'));
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = const Size(360, 780);
      addTearDown(tester.view.resetDevicePixelRatio);
      addTearDown(tester.view.resetPhysicalSize);
      await tester.pumpWidget(
        ChangeNotifierProvider.value(
          value: loc,
          child: MaterialApp(
            home: Scaffold(
              body: MediaPurchaseDialog(
                buyer: currentOwnerLogin()!,
                media: AvatarMedia(
                  id: 'media',
                  avatarId: 'avatar',
                  type: AvatarMediaType.image,
                  url: '',
                  createdAt: 0,
                  price: 1.25,
                  currency: 'EUR',
                ),
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      for (final label in [
        'Price:',
        '1.25 €',
        'Required:',
        '125 credits',
        'Available:',
        '10 credits',
        'Not enough credits. You need 115 more.',
        'You can only pay with credits for purchases under €2.',
      ]) {
        expect(find.text(label), findsOneWidget);
      }
      await tester.runAsync(() => loc.useLanguageCode('de'));
      await tester.pumpAndSettle();
      for (final label in [
        'Preis:',
        '1.25 €',
        'Benötigt:',
        '125 Credits',
        'Verfügbar:',
        '10 Credits',
        'Nicht genug Credits! Du brauchst noch 115 Credits.',
        'Zahlungen unter 2€ sind nur mit Credits möglich.',
      ]) {
        expect(find.text(label), findsOneWidget);
      }
      await tester.runAsync(() => loc.useLanguageCode('vi'));
      await tester.pumpAndSettle();
      expect(find.text('125 điểm tín dụng'), findsOneWidget);
      tester.view.physicalSize = const Size(1024, 780);
      await tester.pumpAndSettle();
      expect(find.text('125 điểm tín dụng'), findsOneWidget);
      expect(profiles.reads, 2);
    },
  );

  for (final outcome in ['confirmed', 'failed', 'account changed']) {
    testWidgets('a pending purchase blocks dismissal until $outcome', (
      tester,
    ) async {
      checkout.calls = 0;
      checkout.pending = Completer<Map<String, dynamic>>();
      profiles.reads = 1;
      auth.currentUser = _Buyer('buyer', 1);
      final loc = LocalizationService();
      addTearDown(loc.dispose);
      await tester.runAsync(() => loc.useLanguageCode('en'));
      await tester.pumpWidget(
        ChangeNotifierProvider.value(
          value: loc,
          child: const MaterialApp(home: Scaffold(body: Text('home'))),
        ),
      );
      final context = tester.element(find.text('home'));
      unawaited(
        showDialog<void>(
          context: context,
          builder: (_) => MediaPurchaseDialog(
            buyer: currentOwnerLogin()!,
            media: AvatarMedia(
              id: 'media',
              avatarId: 'avatar',
              type: AvatarMediaType.image,
              url: '',
              createdAt: 0,
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      final pay = find.text('Pay with credits');
      final cancel = find.widgetWithText(TextButton, 'Cancel');
      final earlyCancel = tester.widget<TextButton>(cancel).onPressed!;
      await tester.tap(pay);
      await tester.tap(pay);
      earlyCancel();
      await tester.binding.handlePopRoute();
      await tester.pump();
      expect(tester.widget<TextButton>(cancel).onPressed, isNull);
      await tester.binding.handlePopRoute();
      await tester.tapAt(const Offset(2, 2));
      await tester.pump(const Duration(milliseconds: 400));
      expect(find.text('Purchasing…'), findsOneWidget);
      expect(checkout.calls, 1);
      if (outcome == 'account changed') {
        auth.currentUser = _Buyer('other', 2);
        auth.changes.add(auth.currentUser);
        await tester.pumpAndSettle();
        expect(find.byType(MediaPurchaseDialog), findsNothing);
      }
      checkout.pending.complete({
        'ok': outcome != 'failed',
        'downloadUrl': 'https://example.invalid/media',
      });
      await tester.pumpAndSettle();
      if (outcome == 'failed') {
        expect(find.text('❌ Purchase failed'), findsOneWidget);
        expect(pay, findsOneWidget);
        expect(tester.widget<TextButton>(cancel).onPressed, isNotNull);
        await tester.tapAt(const Offset(2, 2));
        await tester.pumpAndSettle();
      }
      expect(find.byType(MediaPurchaseDialog), findsNothing);
      expect(
        find.text('Annahme bestätigt'),
        outcome == 'confirmed' ? findsOneWidget : findsNothing,
      );
      if (outcome == 'confirmed') {
        await tester.tap(find.text('Schließen'));
        await tester.pumpAndSettle();
      }
      await tester.runAsync(() => Future<void>.delayed(Duration.zero));
      await tester.pump();
      expect(auth.changes.hasListener, isFalse);
      expect(find.text('home'), findsOneWidget);
    });
  }

  for (final change in ['logout', 'other buyer', 'new login', 'same session']) {
    testWidgets('receipt and delayed download after $change', (tester) async {
      final download = _Download();
      final original = UrlLauncherPlatform.instance;
      UrlLauncherPlatform.instance = download;
      addTearDown(() => UrlLauncherPlatform.instance = original);
      auth.currentUser = _Buyer('buyer', 1);
      final buyer = currentOwnerLogin()!;
      await tester.pumpWidget(
        const MaterialApp(home: Scaffold(body: Text('home'))),
      );
      final context = tester.element(find.text('home'));
      const data = PurchaseSuccessData(
        mediaName: 'Private media',
        avatarName: 'Avatar',
        source: 'home',
        variant: 'cash',
        transactionId: 'transaction',
        downloadUrl: 'https://example.invalid/media',
      );
      var closed = false;
      unawaited(
        showPurchaseSuccessDialog(
          context: context,
          buyer: buyer,
          data: data,
        ).then((_) => closed = true),
      );
      await tester.pumpAndSettle();
      expect(find.text('PDF'), findsOneWidget);
      await tester.tap(find.text('Download'));
      expect(download.attempts, 1);
      auth.currentUser = switch (change) {
        'logout' => null,
        'other buyer' => _Buyer('other', 1),
        'new login' => _Buyer('buyer', 2),
        _ => _Buyer('buyer', 1),
      };
      // The launcher may respond before the auth stream announces a change.
      download.pending.complete(true);
      await tester.pump();
      if (change == 'same session') {
        expect(download.opened, [data.downloadUrl]);
      } else {
        expect(download.opened, isEmpty);
        auth.changes.add(auth.currentUser);
      }
      await tester.pumpAndSettle();
      expect(find.textContaining('Private media'), findsNothing);
      expect(find.text('PDF'), findsNothing);
      expect(find.text('Download'), findsNothing);
      expect(find.text('home'), findsOneWidget);
      // The platform stream is created outside the widget test's fake clock.
      await tester.runAsync(() => Future<void>.delayed(Duration.zero));
      await tester.pump();
      expect(closed, isTrue);
      expect(auth.changes.hasListener, isFalse);
      if (change != 'same session') {
        unawaited(
          showPurchaseSuccessDialog(context: context, buyer: buyer, data: data),
        );
        await tester.pumpAndSettle();
        expect(find.byType(AlertDialog), findsNothing);
      }
    });
  }

  testWidgets(
    'a paid session without a URL consumes only its own return once',
    (tester) async {
      SharedPreferences.setMockInitialValues({});
      auth.currentUser = _Buyer('buyer', 1);
      addTearDown(() => auth.currentUser = null);
      await tester.pumpWidget(const SizedBox());
      final context = tester.element(find.byType(SizedBox));
      final media = AvatarMedia(
        id: 'media',
        avatarId: 'avatar',
        type: AvatarMediaType.image,
        url: '',
        createdAt: 0,
      );
      final paid = _PaidCheckout('cs_paid');
      await MediaCheckoutReturn.remember(paid.id);
      await MediaCheckoutReturn.remember('cs_other');
      Future<Object?> buy() => completeMediaCardPayment(
        context: context,
        service: paid,
        userId: 'buyer',
        media: media,
        occurrence: null,
        accepted: true,
      );
      final stale = buy();
      await paid.receiptRequested.future;
      auth.currentUser = _Buyer('buyer', 2);
      paid.receipt.complete({
        'stripeSessionId': paid.id,
        'userId': 'buyer',
        'type': 'media_purchase',
        'status': 'completed',
        'downloadUrl': 'fixture',
      });
      expect(await stale, isNull);
      expect(await MediaCheckoutReturn.pending(), contains(paid.id));
      final concurrent = await Future.wait([buy(), buy()]);
      expect(concurrent.whereType<Object>(), hasLength(1));
      expect(await MediaCheckoutReturn.confirm(paid.id), isFalse);
      expect(await MediaCheckoutReturn.pending(), ['cs_other']);
      expect(await buy(), isNull);
      await MediaCheckoutReturn.confirm('cs_other');
    },
  );

  test(
    'reads the old hash route and the newer outer query without accepting cancelled returns',
    () {
      String? session(String url) =>
          MediaCheckoutReturn.mediaSessionId(Uri.parse(url));
      expect(
        session(
          'https://example.test/#/media/checkout?success=true&type=media&session_id=cs_hash',
        ),
        'cs_hash',
      );
      expect(
        session('https://example.test/?session_id=cs_outer#/media/checkout'),
        'cs_outer',
      );
      expect(
        session(
          'https://example.test/#/media/checkout?cancelled=true&session_id=cs_cancel',
        ),
        isNull,
      );
      expect(
        session(
          'https://example.test/?success=true&session_id=cs_credits#/payment-overview',
        ),
        isNull,
      );
    },
  );

  test(
    'legacy chat returns route once per purchase and keep the exact receipt pending',
    () async {
      SharedPreferences.setMockInitialValues({});
      Uri link(
        String session, {
        String type = 'media',
        String success = 'true',
      }) => Uri(
        path: '/chat',
        queryParameters: {
          'session_id': session,
          'success': success,
          'type': type,
          'avatarId': 'same-avatar',
          'mediaName': 'duplicate-name',
        },
      );
      expect(
        await MediaCheckoutReturn.rememberLegacyMediaReturn(
          link('cs_wrong', type: 'credits'),
        ),
        isFalse,
      );
      expect(
        await MediaCheckoutReturn.rememberLegacyMediaReturn(
          link('cs_wrong', success: 'false'),
        ),
        isFalse,
      );
      expect(
        await MediaCheckoutReturn.rememberLegacyMediaReturn(
          link('other/owner'),
        ),
        isFalse,
      );
      expect(await MediaCheckoutReturn.pending(), isEmpty);
      expect(
        await MediaCheckoutReturn.rememberLegacyMediaReturn(link('cs_first')),
        isTrue,
      );
      expect(
        await MediaCheckoutReturn.rememberLegacyMediaReturn(link('cs_first')),
        isFalse,
      );
      expect(
        await MediaCheckoutReturn.rememberLegacyMediaReturn(link('cs_second')),
        isTrue,
      );
      expect(
        await MediaCheckoutReturn.rememberLegacyMediaReturn(link('cs_first')),
        isFalse,
      );
      expect(
        await MediaCheckoutReturn.pending(),
        unorderedEquals(['cs_first', 'cs_second']),
      );
      expect(await MediaCheckoutReturn.confirm('cs_first'), isTrue);
      expect(
        await MediaCheckoutReturn.rememberLegacyMediaReturn(link('cs_first')),
        isFalse,
      );
      expect(await MediaCheckoutReturn.pending(), ['cs_second']);
    },
  );
}
