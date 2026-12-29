// The installed Firebase and launcher plugins expose test doubles via their platform interfaces.
// ignore_for_file: depend_on_referenced_packages

import 'dart:async';

import 'package:cloud_firestore_platform_interface/cloud_firestore_platform_interface.dart';
import 'package:cloud_functions_platform_interface/cloud_functions_platform_interface.dart';
import 'package:firebase_auth_platform_interface/firebase_auth_platform_interface.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_core_platform_interface/test.dart';
import 'package:flutter/foundation.dart' show defaultTargetPlatform;
import 'package:flutter/gestures.dart'
    show PointerDeviceKind, kDoubleTapTimeout;
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart' show RenderParagraph;
import 'package:flutter/services.dart' show LogicalKeyboardKey;
import 'package:flutter_test/flutter_test.dart';
import 'package:plugin_platform_interface/plugin_platform_interface.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:sunriza26/screens/payment_methods_screen.dart';
import 'package:sunriza26/screens/payment_overview_screen.dart';
import 'package:sunriza26/screens/transactions_screen.dart';
import 'package:sunriza26/screens/user_profile_screen.dart';
import 'package:sunriza26/services/localization_service.dart';
import 'package:sunriza26/services/user_service.dart';
import 'package:sunriza26/theme/app_theme.dart';
import 'package:sunriza26/widgets/account_session_view.dart';
import 'package:sunriza26/widgets/storage_plan_card.dart';
import 'package:url_launcher_platform_interface/link.dart' show LinkDelegate;
import 'package:url_launcher_platform_interface/url_launcher_platform_interface.dart';

class _LoginMetadata extends Fake implements UserMetadata {
  @override
  DateTime get lastSignInTime => DateTime.fromMillisecondsSinceEpoch(1000);
}

class _User extends Fake
    with MockPlatformInterfaceMixin
    implements UserPlatform {
  _User(this.uid);
  @override
  final String uid;
  @override
  String get email => '$uid@example.invalid';
  @override
  bool get isEmailVerified => true;
  @override
  UserMetadata get metadata => _LoginMetadata();
}

class _Auth extends FirebaseAuthPlatform {
  final changes = StreamController<UserPlatform?>.broadcast();
  @override
  UserPlatform? currentUser;
  void signIn(String uid) {
    currentUser = _User(uid);
    changes.add(currentUser);
  }

  @override
  FirebaseAuthPlatform delegateFor({required FirebaseApp app}) => this;
  @override
  FirebaseAuthPlatform setInitialValues({
    InternalUserDetails? currentUser,
    String? languageCode,
  }) => this;
  @override
  Stream<UserPlatform?> authStateChanges() => changes.stream;
}

class _Profiles extends FirebaseFirestorePlatform {
  final updates = <Map<Object, Object?>>[];
  final documents = <String, Map<String, dynamic>>{};
  int requests = 0;
  int documentReads = 0;
  int documentWatches = 0;
  final ownership = StreamController<String>.broadcast();
  final ledger = StreamController<QuerySnapshotPlatform>.broadcast();
  final ledgerPaths = <String>[];
  @override
  DocumentReferencePlatform doc(String path) => _Profile(this, path);
  @override
  FirebaseFirestorePlatform delegateFor({
    required FirebaseApp app,
    required String databaseId,
  }) => this;
  @override
  CollectionReferencePlatform collection(String path) {
    expect(['users', 'avatars'], contains(path));
    return _Users(this, path);
  }
}

class _Users extends CollectionReferencePlatform {
  final _Profiles profiles;
  _Users(this.profiles, String path) : super(profiles, path);
  @override
  DocumentReferencePlatform doc([String? id]) =>
      _Profile(profiles, '$path/${id ?? 'setup-${++profiles.requests}'}');
}

class _LedgerPage extends Fake
    with MockPlatformInterfaceMixin
    implements QuerySnapshotPlatform {
  _LedgerPage(this.docs);
  @override
  final List<DocumentSnapshotPlatform> docs;
  @override
  SnapshotMetadataPlatform get metadata =>
      SnapshotMetadataPlatform(false, false);
  @override
  int get size => docs.length;
}

class _Ledger extends CollectionReferencePlatform {
  _Ledger(this.store, String path) : super(store, path);
  final _Profiles store;
  @override
  Map<String, dynamic> get parameters => {
    'where': <List<dynamic>>[],
    'orderBy': <List<dynamic>>[],
  };
  @override
  QueryPlatform where(List<List<dynamic>> conditions) {
    expect(path, endsWith('/sales'));
    expect(conditions, hasLength(1));
    expect((conditions.single.first as FieldPath).components, [
      'transferStatus',
    ]);
    expect(conditions.single.last, ['pending', 'review']);
    return this;
  }

  @override
  QueryPlatform orderBy(Iterable<List<dynamic>> orders) => this;
  @override
  QueryPlatform limit(int limit) => this;
  @override
  Stream<QuerySnapshotPlatform> snapshots({
    bool includeMetadataChanges = false,
    required ListenSource listenSource,
  }) {
    if (path.endsWith('/sales')) {
      expect(includeMetadataChanges, isTrue);
      return Stream.value(_LedgerPage([]));
    }
    store.ledgerPaths.add(path);
    return store.ledger.stream.where(
      (snapshot) =>
          snapshot.docs.isEmpty ||
          snapshot.docs.first.reference.path.startsWith('$path/'),
    );
  }
}

class _Profile extends DocumentReferencePlatform {
  _Profile(super.firestore, super.path);
  @override
  CollectionReferencePlatform collection(String collectionPath) =>
      collectionPath == 'transactions' || collectionPath == 'sales'
      ? _Ledger(firestore as _Profiles, '$path/$collectionPath')
      : super.collection(collectionPath);
  @override
  Future<void> update(Map<Object, Object?> data) async {
    (firestore as _Profiles).updates.add({
      for (final entry in data.entries)
        if (entry.key case FieldPath path)
          path.components.join('.'): entry.value
        else
          entry.key: entry.value,
    });
  }

  @override
  Stream<DocumentSnapshotPlatform> snapshots({
    bool includeMetadataChanges = false,
    required ListenSource listenSource,
  }) {
    final profiles = firestore as _Profiles;
    if (path.startsWith('avatars/')) {
      return profiles.ownership.stream.map(
        (owner) => DocumentSnapshotPlatform(
          firestore,
          path,
          {'userId': owner},
          InternalSnapshotMetadata(hasPendingWrites: false, isFromCache: false),
        ),
      );
    }
    profiles.documentWatches++;
    return Stream.value(_value());
  }

  @override
  Future<DocumentSnapshotPlatform> get([
    GetOptions options = const GetOptions(),
  ]) async {
    (firestore as _Profiles).documentReads++;
    return _value();
  }

  DocumentSnapshotPlatform _value() => DocumentSnapshotPlatform(
    firestore,
    path,
    (firestore as _Profiles).documents[id] ??
        {
          'isSeller': id == 'seller',
          if (id == 'seller') 'stripeConnectAccountId': 'acct_seller',
        },
    InternalSnapshotMetadata(hasPendingWrites: false, isFromCache: false),
  );
}

class _Backend extends FirebaseFunctionsPlatform {
  bool editorPlan = false;
  _Backend() : super(null, 'us-central1');
  List<String> cards = [];
  int reads = 0;
  int receiptReads = 0;
  String action = 'unlink';
  final disconnects = <Map<String, dynamic>>[];
  bool fail = false;
  String? denial;
  Completer<dynamic>? delayedCards;
  final changes = <String>[];
  final actions = <dynamic>[];
  Completer<dynamic>? cardWrite;
  final setups = <String>[];
  final disclosures = <Map<String, dynamic>>[];
  final onboarding = <Map<String, dynamic>>[];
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
  ) => _Call(this, name, options);
  Future<dynamic> dispatch(String name, dynamic data) async {
    switch (name) {
      case 'setDefaultPaymentMethod':
      case 'deletePaymentMethod':
        changes.add(name);
        actions.add(data);
        return cardWrite!.future;
      case 'disconnectSellerAccount':
        disconnects.add(Map<String, dynamic>.from(data as Map));
        if (data['previewAccountId'] != null) return {'action': action};
        return {'ok': true};
      case 'getCreditsCheckoutDetails':
        receiptReads++;
        expect(data, {'sessionId': 'receipt-test'});
        return {'credits': 700, 'amountTotal': 700, 'currency': 'eur'};
      case 'createConnectedAccount':
        onboarding.add(Map<String, dynamic>.from(data as Map));
        return {'url': 'https://connect.example/onboarding'};
      case 'setSellerDisclosure':
        disclosures.add(Map<String, dynamic>.from(data as Map));
        return {'ok': true};
      case 'manageStorageSubscription':
        expect(data['action'], 'status');
        if (editorPlan) expect(data['expectedUserId'], 'seller');
        return {
          'status': editorPlan ? 'active' : 'none',
          if (editorPlan) ...{
            'plan': 'month',
            'orderId': 'active',
            'giftUntil': DateTime.now()
                .add(const Duration(days: 7))
                .millisecondsSinceEpoch,
          },
          'usedBytes': 0,
          'limitBytes': 1000,
          'plans': {
            for (final plan in ['month', 'year'])
              plan: {'bytes': 1000, 'cents': 100},
          },
        };
      case 'getPaymentMethods':
        reads++;
        if (denial case final code?) {
          throw FirebaseFunctionsException(code: code, message: 'fixture');
        }
        if (fail) throw StateError('Local reload failed');
        if (delayedCards case final delayed?) {
          delayedCards = null;
          return delayed.future;
        }
        return payload(cards);
      case 'createCardSetupCheckout':
        setups.add(data['requestId'] as String);
        return {'url': 'https://checkout.example/setup'};
      case 'createSellerDashboardLink':
        expect(data, {
          'expectedUserId': 'seller',
          'expectedAccountId': 'acct_seller',
        });
        return {'url': 'https://dashboard.example/authorized'};
      default:
        throw StateError('Unexpected callable');
    }
  }

  Map<String, dynamic> payload(List<String> lastDigits) => {
    'paymentMethods': [
      for (final digits in lastDigits)
        {
          'id': 'pm_$digits',
          'brand': 'visa',
          'last4': digits,
          'expMonth': 8,
          'expYear': 2030,
          'isDefault': digits == lastDigits.first,
        },
    ],
  };
}

class _Call extends HttpsCallablePlatform {
  final _Backend backend;
  final String operation;
  _Call(this.backend, this.operation, HttpsCallableOptions options)
    : super(backend, null, operation, options, null);
  @override
  Future<dynamic> call([dynamic params]) => backend.dispatch(operation, params);
}

class _Launcher extends UrlLauncherPlatform {
  Completer<bool>? available;
  @override
  LinkDelegate? get linkDelegate => null;
  final opened = <String>[];
  @override
  Future<bool> canLaunch(String url) async => available?.future ?? true;
  @override
  Future<bool> launchUrl(String url, LaunchOptions options) async {
    expect(options.mode, PreferredLaunchMode.externalApplication);
    expect(
      options.webOnlyWindowName,
      url == 'https://connect.example/onboarding' ? '_blank' : '_self',
    );
    opened.add(url);
    return true;
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setupFirebaseCoreMocks();
  final auth = _Auth(),
      backend = _Backend(),
      profiles = _Profiles(),
      launcher = _Launcher();
  setUpAll(() async {
    await Firebase.initializeApp();
    FirebaseAuthPlatform.instance = auth;
    FirebaseFirestorePlatform.instance = profiles;
    FirebaseFunctionsPlatform.instance = backend;
    UrlLauncherPlatform.instance = launcher;
  });
  setUp(() {
    backend.editorPlan = false;
    backend.cards = ['4242'];
    backend.fail = false;
    backend.denial = null;
    backend.delayedCards = null;
    backend.changes.clear();
    backend.actions.clear();
    backend.cardWrite = Completer<dynamic>();
    backend.reads = 0;
    backend.receiptReads = 0;
    backend.disconnects.clear();
    profiles.updates.clear();
    launcher.available = null;
    backend.setups.clear();
    backend.disclosures.clear();
    backend.onboarding.clear();
    profiles.documents.clear();
    launcher.opened.clear();
    auth.currentUser = _User('seller');
  });
  tearDownAll(() async {
    await auth.changes.close();
    await profiles.ownership.close();
    await profiles.ledger.close();
  });

  Future<void> show(WidgetTester tester) async {
    final loc = LocalizationService();
    await loc.useLanguageCode('de');
    await tester.pumpWidget(
      ChangeNotifierProvider.value(
        value: loc,
        child: const MaterialApp(home: PaymentMethodsScreen()),
      ),
    );
    auth.changes.add(auth.currentUser);
    await tester.pumpAndSettle();
    expect(find.text('Visa ****4242'), findsOneWidget);
    addTearDown(loc.dispose);
  }

  Future<void> checkout(WidgetTester tester) async {
    await tester.tap(find.text('Karte hinzufügen'));
    await tester.pumpAndSettle();
    expect(launcher.opened.last, 'https://checkout.example/setup');
    expect(backend.setups.last, isNotEmpty);
  }

  Future<void> resume(WidgetTester tester) async {
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pumpAndSettle();
  }

  Future<void> openSellerProfile(WidgetTester tester, String uid) async {
    auth.signIn(uid);
    final loc = LocalizationService();
    addTearDown(loc.dispose);
    await tester.runAsync(() => loc.useLanguageCode('de'));
    await tester.binding.setSurfaceSize(const Size(430, 780));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.pumpWidget(
      ChangeNotifierProvider.value(
        value: loc,
        child: MaterialApp(
          theme: ThemeData(extensions: [AppGradients.defaultDark()]),
          home: const UserProfileScreen(),
          routes: {
            '/seller-sales': (_) => Scaffold(
              appBar: AppBar(),
              body: const Text('seller-sales route'),
            ),
          },
        ),
      ),
    );
    await tester.pumpAndSettle();
    final section = find.text('Zahlungsmethoden');
    await tester.ensureVisible(section);
    expect(find.text('Stripe'), findsOneWidget);
    expect(find.byType(ExpansionTile), findsNothing);
  }

  Future<void> beginSellerSetup(WidgetTester tester) async {
    final start = find.text('Als Verkäufer verbinden');
    expect(start, findsOneWidget);
    await tester.ensureVisible(start);
    await tester.tap(start);
    await tester.pumpAndSettle();
  }

  testWidgets(
    'a disconnected seller can open the sales ledger from the payment section and return to the profile',
    (tester) async {
      profiles.documents['previous-artist'] = {
        'displayName': 'Artist',
        'stripeConnectStatus': 'disabled',
      };
      await openSellerProfile(tester, 'previous-artist');
      final link = find.text('Meine Verkäufe');
      await tester.ensureVisible(link);
      await tester.tap(link);
      await tester.pumpAndSettle();
      expect(find.text('seller-sales route'), findsOneWidget);
      await tester.pageBack();
      await tester.pumpAndSettle();
      expect(find.text('Meine Verkäufe'), findsOneWidget);
      expect(backend.onboarding, isEmpty);
    },
  );

  testWidgets(
    'mouse drag and keyboard select editable seller field contents',
    (tester) async {
      profiles.documents['field-selection'] = {
        'companyName': 'Studio Nord',
        'street': 'Musterstrasse',
        'postalCode': '1000001',
        'city': 'Bergheim',
        'businessRegister': 'Register Nord',
        'phoneNumber': '+493012345678',
      };
      await openSellerProfile(tester, 'field-selection');
      await beginSellerSetup(tester);
      for (final key in [
        'name',
        'street',
        'postalCode',
        'city',
        'register',
        'phoneNational',
      ]) {
        final field = find.byKey(ValueKey(key));
        final input = find.descendant(
          of: field,
          matching: find.byType(EditableText),
        );
        await Scrollable.ensureVisible(tester.element(input), alignment: 0.4);
        await tester.pumpAndSettle();
        final editable = tester.state<EditableTextState>(input);
        final render = editable.renderEditable;
        final controller = editable.widget.controller;
        final value = controller.text;
        expect(value.length, greaterThan(6));
        Offset point(int index) => render.localToGlobal(
          render.getLocalRectForCaret(TextPosition(offset: index)).center,
        );
        final mouse = await tester.createGesture(kind: PointerDeviceKind.mouse);
        final word = point(2);
        await mouse.addPointer(location: word);
        await mouse.down(word, timeStamp: const Duration(seconds: 1));
        await mouse.up(timeStamp: const Duration(milliseconds: 1010));
        await tester.pump(const Duration(milliseconds: 75));
        expect(
          editable.widget.focusNode.hasFocus,
          isTrue,
          reason: 'Mouse focus in $key',
        );
        await mouse.down(word, timeStamp: const Duration(milliseconds: 1085));
        await mouse.up(timeStamp: const Duration(milliseconds: 1095));
        await tester.pump();
        expect(
          controller.selection.textInside(value),
          value.split(' ').first,
          reason:
              'Double click in $key at $word (caret now ${point(2)}, selection ${controller.selection})',
        );
        await tester.pump(kDoubleTapTimeout);
        await mouse.down(point(1));
        await mouse.moveTo(point(4));
        await mouse.moveTo(point(6));
        await mouse.up();
        await mouse.removePointer();
        await tester.pump();
        expect(
          controller.selection.textInside(value),
          value.substring(1, 6),
          reason: 'Mouse selection in $key',
        );
        expect(editable.widget.focusNode.hasFocus, isTrue);
        final modifier = defaultTargetPlatform == TargetPlatform.macOS
            ? LogicalKeyboardKey.metaLeft
            : LogicalKeyboardKey.controlLeft;
        await tester.sendKeyDownEvent(modifier);
        await tester.sendKeyEvent(LogicalKeyboardKey.keyA);
        await tester.sendKeyUpEvent(modifier);
        await tester.pump();
        expect(
          controller.selection.textInside(value),
          value,
          reason: 'Keyboard selection in $key',
        );
      }
      expect(
        tester
            .widgetList<Checkbox>(find.byType(Checkbox))
            .every((box) => box.value == false),
        isTrue,
      );
    },
    variant: TargetPlatformVariant({
      TargetPlatform.linux,
      TargetPlatform.macOS,
    }),
  );

  testWidgets(
    'a new seller enters through one button, can cancel and confirms before Stripe setup',
    (tester) async {
      profiles.documents['new-artist'] = {
        'displayName': 'Privater Profilname',
        'businessEmail': 'legacy@example.invalid',
        'street': 'Weg 1',
        'city': 'Berlin',
        'postalCode': '10115',
      };
      await openSellerProfile(tester, 'new-artist');
      expect(find.text('Privater Profilname'), findsOneWidget);
      expect(find.text('Weg 1'), findsNothing);
      expect(find.text('new-artist@example.invalid'), findsNothing);
      expect(find.text('Verkäuferangaben im Angebot'), findsNothing);
      await beginSellerSetup(tester);
      final boxes = find.byType(Checkbox);
      final next = find.widgetWithText(FilledButton, 'Weiter');
      expect(tester.widgetList<Checkbox>(boxes).map((w) => w.value), [
        false,
        false,
        false,
      ]);
      expect(tester.widget<FilledButton>(next).onPressed, isNull);
      expect(
        find.textContaining('10 % der Bruttosumme der Artikel'),
        findsOneWidget,
      );
      expect(
        find.textContaining('im Verhältnis der Bruttosummen ihrer Artikel'),
        findsOneWidget,
      );
      expect(
        find.textContaining('7,7 US-Cent, aufgerundet 8 US-Cent'),
        findsOneWidget,
      );
      expect(find.textContaining('10,25 % vom Nettopreis'), findsOneWidget);
      expect(find.textContaining('getrennt auf volle Cent'), findsOneWidget);
      expect(find.textContaining('Plane 0,25 € mehr'), findsOneWidget);
      final feeConsent = find.text(
        'Ich akzeptiere die folgenden Abzüge vom Verkaufserlös.',
      );
      await Scrollable.ensureVisible(
        tester.element(feeConsent),
        alignment: 0.3,
      );
      await tester.pumpAndSettle();
      final start = tester.getTopLeft(feeConsent) + const Offset(2, 5);
      final gema = find.textContaining('10,25 % vom Nettopreis');
      final mouse = await tester.startGesture(
        start,
        kind: PointerDeviceKind.mouse,
      );
      await mouse.moveTo(start + const Offset(30, 0));
      await mouse.moveTo(tester.getTopLeft(gema) + const Offset(54, 5));
      await mouse.up();
      await tester.pumpAndSettle();
      final commission = tester.renderObject<RenderParagraph>(
        find.descendant(
          of: find.textContaining('10 % der Bruttosumme der Artikel'),
          matching: find.byType(RichText),
        ),
      );
      final commissionText = commission.text.toPlainText();
      expect(
        commission.selections.single.textInside(commissionText),
        commissionText,
      );
      expect(
        tester.widgetList<Checkbox>(boxes).every((box) => box.value == false),
        isTrue,
      );
      final details = find.text('Gebührendetails');
      final internationalRates = find.textContaining(
        'für britische Karten 2,5 %',
      );
      expect(internationalRates, findsOneWidget);
      final rateText = tester.widget<Text>(internationalRates).data!;
      expect(
        rateText,
        contains('USA und den übrigen Ländern außerhalb des EWR 3,15 %'),
      );
      expect(
        rateText,
        contains('weitere 2 %, falls Stripe die Währung umrechnet'),
      );
      expect(find.textContaining('2 × 1,19 € = 2,38 €'), findsNothing);
      await tester.ensureVisible(details);
      await tester.tap(details);
      await tester.pumpAndSettle();
      expect(internationalRates, findsOneWidget);
      expect(find.textContaining('2 × 1,19 € = 2,38 €'), findsOneWidget);
      expect(find.textContaining('0,238 € → 0,24 €'), findsOneWidget);
      expect(
        find.textContaining('0,205 € GEMA + 0,005 € hauau = 0,21 €'),
        findsOneWidget,
      );
      expect(find.textContaining('1,64'), findsOneWidget);
      expect(
        find.textContaining('Gutschrift auf dem Stripe-Konto des Verkäufers'),
        findsOneWidget,
      );
      await tester.tap(find.text('Abbrechen'));
      await tester.pumpAndSettle();
      expect(find.text('Verkäuferangaben im Angebot'), findsNothing);
      expect(backend.disclosures, isEmpty);
      await beginSellerSetup(tester);
      final company = find.byKey(const ValueKey('name'));
      expect(find.text('Firma'), findsOneWidget);
      expect(tester.widget<TextFormField>(company).controller!.text, isEmpty);
      expect(find.text('Weg 1'), findsOneWidget);
      expect(find.text('new-artist@example.invalid'), findsOneWidget);
      expect(find.text('legacy@example.invalid'), findsNothing);
      expect(
        find.descendant(
          of: find.byKey(const ValueKey('email')),
          matching: find.byWidgetPredicate(
            (w) => w is EditableText && !w.readOnly,
          ),
        ),
        findsNothing,
      );
      await tester.enterText(company, 'Studio Nord');
      Future<void> select(String key, String name) async {
        final selector = find.byKey(ValueKey(key));
        await tester.ensureVisible(selector);
        await tester.tap(selector);
        await tester.pumpAndSettle();
        final search = find.descendant(
          of: find.byType(BottomSheet),
          matching: find.byType(TextField),
        );
        await tester.enterText(search, name);
        await tester.pumpAndSettle();
        await tester.tap(find.textContaining(name).last);
        await tester.pumpAndSettle();
      }

      expect(find.text('+49'), findsOneWidget);
      await select('country', 'Austria');
      expect(find.text('+43'), findsOneWidget);
      await select('phoneCountry', 'United Kingdom');
      expect(find.text('+44'), findsOneWidget);
      await tester.enterText(
        find.byKey(const ValueKey('phoneNational')),
        '020 7946 0018',
      );
      Future<void> checkFeeFormBox(int index) async {
        final box = boxes.at(index);
        await Scrollable.ensureVisible(tester.element(box), alignment: 0.5);
        await tester.pumpAndSettle();
        await tester.tap(box);
        await tester.pumpAndSettle();
      }

      await checkFeeFormBox(0);
      final confirmations = find.byType(CheckboxListTile);
      CheckboxListTile firstRow() =>
          tester.widget<CheckboxListTile>(confirmations.first);
      expect(firstRow().selected, isTrue);
      expect(firstRow().selectedTileColor, const Color(0xFFD8EDE0));
      final selectedBackground = find.descendant(
        of: confirmations.first,
        matching: find.byWidgetPredicate(
          (w) =>
              w is Ink &&
              w.decoration is ShapeDecoration &&
              (w.decoration as ShapeDecoration).color ==
                  const Color(0xFFD8EDE0),
        ),
      );
      final formWidth = tester
          .getSize(
            find.ancestor(of: confirmations.first, matching: find.byType(Form)),
          )
          .width;
      expect(tester.getSize(selectedBackground).width, formWidth);
      expect(
        tester.widget<CheckboxListTile>(confirmations.at(1)).selected,
        isFalse,
      );
      await checkFeeFormBox(0);
      expect(firstRow().selected, isFalse);
      expect(selectedBackground, findsNothing);
      await checkFeeFormBox(0);
      expect(tester.widget<FilledButton>(next).onPressed, isNull);
      await checkFeeFormBox(1);
      expect(tester.widget<FilledButton>(next).onPressed, isNull);
      await checkFeeFormBox(2);
      await tester.tap(next);
      await tester.pumpAndSettle();
      expect(backend.disclosures, hasLength(1));
      final saved = backend.disclosures.single;
      expect(saved['publish'], true);
      expect(saved['fees']['version'], 'seller-fees-v5');
      expect(
        saved['fees']['text'],
        contains('je Verwertungsgesellschaft, Downloadart und Rechnungsland'),
      );
      expect(saved['fees']['accepted'], true);
      expect(saved['declaration']['accepted'], true);
      expect(saved['party']['name'], 'Studio Nord');
      expect(saved['party']['phone'], '+442079460018');
      expect(saved['party']['country'], 'AT');
      expect(saved['party']['email'], 'new-artist@example.invalid');
      expect(find.text('Austria'), findsNothing);
      expect(find.text('Stripe Connect einrichten'), findsOneWidget);
      expect(
        find.descendant(
          of: find.byType(BottomSheet),
          matching: find.text('new-artist@example.invalid'),
        ),
        findsOneWidget,
      );
      expect(launcher.opened, isEmpty);
      await tester.tap(find.text('Weiter zu Stripe'));
      await tester.pumpAndSettle();
      expect(backend.onboarding.single, {
        'expectedUserId': 'new-artist',
        'email': 'new-artist@example.invalid',
        'consent': 'stripe-email-v1',
      });
      expect(launcher.opened, ['https://connect.example/onboarding']);
    },
  );

  testWidgets(
    'editing a confirmed seller displays the verified account email and retains company and phone',
    (tester) async {
      profiles.documents['studio'] = {
        'displayName': 'Privater Name',
        'sellerDeclaration': {
          'version': 'seller-professional-v1',
          'feeVersion': 'seller-fees-v4',
          'at': Timestamp.fromMillisecondsSinceEpoch(1000),
        },
        'sellerDisclosure': {
          'kind': 'trader',
          'revision': 'r1',
          'name': 'Studio Nord',
          'email': 'kontakt@studio.example',
          'phone': '+44 20 7946 0018',
          'street': 'Weg 1',
          'postalCode': '10115',
          'city': 'Berlin',
          'country': 'Germany',
        },
      };
      await openSellerProfile(tester, 'studio');
      final edit = find.byTooltip('Geschäftlicher Kontakt');
      await tester.ensureVisible(edit);
      await tester.tap(edit);
      await tester.pumpAndSettle();
      final companyInput = find.descendant(
        of: find.byKey(const ValueKey('name')),
        matching: find.byType(TextField),
      );
      expect(tester.widget<TextField>(companyInput).readOnly, isTrue);
      expect(find.textContaining('10,25 % vom Nettopreis'), findsOneWidget);
      expect(find.textContaining('Plane 0,25 € mehr'), findsOneWidget);
      expect(find.text('Studio Nord'), findsOneWidget);
      expect(find.text('kontakt@studio.example'), findsNothing);
      expect(find.text('studio@example.invalid'), findsOneWidget);
      expect(
        find.byTooltip('Nur der Support kann diese E-Mail-Adresse ändern.'),
        findsOneWidget,
      );
      expect(find.text('+44'), findsOneWidget);
      await tester.enterText(find.byKey(const ValueKey('city')), 'Hamburg');
      final publishContact = find.byType(Checkbox).first;
      await tester.ensureVisible(publishContact);
      await tester.tap(publishContact);
      await tester.pump();
      await tester.tap(find.widgetWithText(FilledButton, 'Speichern'));
      await tester.pumpAndSettle();
      final saved = backend.disclosures.single;
      expect(saved['previousRevision'], 'r1');
      expect(saved.containsKey('fees'), isFalse);
      expect(saved.containsKey('declaration'), isFalse);
      expect(saved['party']['name'], 'Studio Nord');
      expect(saved['party']['city'], 'Hamburg');
      expect(saved['party']['country'], 'DE');
      expect(saved['party']['email'], 'studio@example.invalid');
      expect(saved['party']['phone'], '+44 20 7946 0018');
    },
  );

  testWidgets(
    'a legacy seller explicitly confirms the replacement before a new account is created',
    (tester) async {
      profiles.documents['legacy-artist'] = {
        'stripeConnectAccountId': 'acct_previous',
        'stripeConnectStatus': 'reconnect_required',
        'payoutsEnabled': true,
        'sellerDeclaration': {
          'version': 'seller-professional-v1',
          'feeVersion': 'seller-fees-v4',
        },
      };
      await openSellerProfile(tester, 'legacy-artist');
      await beginSellerSetup(tester);
      final notice = find.descendant(
        of: find.byType(BottomSheet),
        matching: find.textContaining('Frühere Verkäufe'),
      );
      expect(notice, findsOneWidget);
      await tester.tap(find.text('Abbrechen'));
      await tester.pumpAndSettle();
      expect(backend.onboarding, isEmpty);
      await beginSellerSetup(tester);
      await tester.tap(find.text('Weiter zu Stripe'));
      await tester.pumpAndSettle();
      expect(backend.onboarding.single, {
        'expectedUserId': 'legacy-artist',
        'email': 'legacy-artist@example.invalid',
        'consent': 'stripe-email-v1',
        'replaceAccount': 'acct_previous',
      });
    },
  );

  testWidgets(
    'a confirmed seller opens Stripe setup without a second declaration',
    (tester) async {
      profiles.documents['confirmed-artist'] = {
        'sellerDeclaration': {
          'version': 'seller-professional-v1',
          'feeVersion': 'seller-fees-v4',
          'at': Timestamp.fromMillisecondsSinceEpoch(1000),
        },
      };
      await openSellerProfile(tester, 'confirmed-artist');
      await beginSellerSetup(tester);
      expect(find.byType(AlertDialog), findsNothing);
      expect(find.text('Stripe Connect einrichten'), findsOneWidget);
      expect(
        find.descendant(
          of: find.byType(BottomSheet),
          matching: find.text('confirmed-artist@example.invalid'),
        ),
        findsOneWidget,
      );
      expect(backend.disclosures, isEmpty);
      expect(launcher.opened, isEmpty);
      expect(find.textContaining('auf meinen Rechnungen'), findsOneWidget);
      await tester.tap(find.text('Abbrechen'));
      await tester.pumpAndSettle();
      expect(backend.onboarding, isEmpty);
    },
  );

  test('only an explicitly edited birthday has a bound calendar day', () async {
    final service = UserService();
    final millis = DateTime(2000, 2, 29).millisecondsSinceEpoch;
    final utcDay = DateTime.utc(2000, 2, 29).millisecondsSinceEpoch;
    await service.updatePersonalProfileFields('seller', {'dob': millis});
    expect(profiles.updates.single['dobCalendar'], {
      'source': millis,
      'utcDay': utcDay,
    });
    await service.updatePersonalProfileFields('seller', {'firstName': 'New'});
    expect(profiles.updates.last.containsKey('dobCalendar'), isFalse);
    final source = utcDay - const Duration(hours: 9).inMilliseconds;
    final tag = {'source': source, 'utcDay': utcDay};
    expect(
      UserService.localBirthdayMillis({'dob': source, 'dobCalendar': tag}),
      millis,
    );
    expect(UserService.localBirthdayMillis({'dob': source}), source);
    expect(
      UserService.localBirthdayMillis({'dob': source + 1, 'dobCalendar': tag}),
      source + 1,
    );
    await service.updatePersonalProfileFields('seller', {'dob': null});
    expect(profiles.updates.last.containsKey('dobCalendar'), isTrue);
    expect(profiles.updates.last['dob'], isNull);
    expect(profiles.updates.last['dobCalendar'], isNot(isA<Map>()));
  });

  for (final action in ['delete', 'unlink']) {
    testWidgets('a seller confirms only the previewed action $action', (
      tester,
    ) async {
      backend.action = action;
      final uid = 'seller-$action';
      profiles.documents[uid] = {
        'stripeConnectAccountId': 'acct_$action',
        'stripeDirectChargeAccountId': 'acct_$action',
      };
      await openSellerProfile(tester, uid);
      final open = find.widgetWithText(
        OutlinedButton,
        'Verkäuferkonto trennen',
      );
      Future<void> preview() async {
        await tester.ensureVisible(open);
        await tester.tap(open);
        await tester.pumpAndSettle();
        expect(backend.disconnects.last, {
          'previewAccountId': 'acct_$action',
          'expectedUserId': uid,
        });
        expect(
          find.textContaining('endgültig löschen'),
          action == 'delete' ? findsOneWidget : findsNothing,
        );
      }

      await preview();
      await tester.tap(find.text('Abbrechen'));
      await tester.pumpAndSettle();
      expect(backend.disconnects, hasLength(1));
      await preview();
      final confirm = find.widgetWithText(
        TextButton,
        action == 'delete' ? 'Löschen' : 'Verkäuferkonto trennen',
      );
      await tester.tap(confirm);
      await tester.pumpAndSettle();
      expect(backend.disconnects.last, {
        'accountId': 'acct_$action',
        'expectedUserId': uid,
        'confirmation': action,
      });
      await preview();
      auth.currentUser = _User('another');
      await tester.tap(confirm);
      await tester.pumpAndSettle();
      expect(backend.disconnects, hasLength(4));
    });
  }

  testWidgets(
    'a seller link checked before an account change cannot launch afterwards',
    (tester) async {
      profiles.documents['late-artist'] = {
        'sellerDeclaration': {
          'version': 'seller-professional-v1',
          'feeVersion': 'seller-fees-v4',
        },
      };
      await openSellerProfile(tester, 'late-artist');
      await beginSellerSetup(tester);
      launcher.available = Completer<bool>();
      await tester.tap(find.text('Weiter zu Stripe'));
      await tester.pumpAndSettle();
      expect(backend.onboarding, hasLength(1));
      auth.currentUser = _User('another');
      launcher.available!.complete(true);
      await tester.pumpAndSettle();
      expect(launcher.opened, isEmpty);
    },
  );

  testWidgets(
    'open refund details follow the matching ledger row without another read and clear on login change',
    (tester) async {
      final loc = LocalizationService();
      addTearDown(loc.dispose);
      await tester.runAsync(() => loc.useLanguageCode('de'));
      final reads = profiles.documentReads;
      final watches = profiles.documentWatches;
      profiles.ledgerPaths.clear();
      await tester.pumpWidget(
        ChangeNotifierProvider.value(
          value: loc,
          child: const MaterialApp(home: TransactionsScreen()),
        ),
      );
      await tester.pump();
      DocumentSnapshotPlatform row(String owner, String id, String status) =>
          DocumentSnapshotPlatform(
            profiles,
            'users/$owner/transactions/$id',
            {
              'createdAt': Timestamp.fromMillisecondsSinceEpoch(1000),
              'type': 'media_purchase_refund',
              'userId': owner,
              'mediaName': '$owner-$id',
              'status': status,
              'currency': 'chf',
              'amount': 4200,
            },
            InternalSnapshotMetadata(
              hasPendingWrites: false,
              isFromCache: false,
            ),
          );
      profiles.ledger.add(
        _LedgerPage([row('seller', 'one', 'refund_pending')]),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('seller-one'));
      await tester.pumpAndSettle();
      Finder inDialog(String text) => find.descendant(
        of: find.byType(AlertDialog),
        matching: find.text(text),
      );
      expect(inDialog(loc.t('creatorAd.refundPending')), findsOneWidget);
      profiles.ledger.add(
        _LedgerPage([
          row('seller', 'other', 'refund_pending'),
          row('seller', 'one', 'refunded'),
        ]),
      );
      await tester.pumpAndSettle();
      expect(inDialog(loc.t('creatorAd.refunded')), findsOneWidget);
      expect(inDialog(loc.t('creatorAd.refundPending')), findsNothing);
      expect(inDialog('seller-other'), findsNothing);
      profiles.ledger.add(
        _LedgerPage([row('seller', 'other', 'refund_pending')]),
      );
      await tester.pumpAndSettle();
      expect(inDialog(loc.t('transactions.loadError')), findsOneWidget);
      expect(inDialog(loc.t('creatorAd.refunded')), findsNothing);
      profiles.ledger.add(_LedgerPage([row('seller', 'one', 'refunded')]));
      await tester.pumpAndSettle();
      expect(inDialog(loc.t('creatorAd.refunded')), findsOneWidget);
      expect(profiles.ledgerPaths, ['users/seller/transactions']);
      expect(profiles.documentReads, reads);
      expect(profiles.documentWatches, watches);
      auth.signIn('replacement');
      await tester.pump();
      await tester.pump();
      expect(profiles.ledgerPaths, [
        'users/seller/transactions',
        'users/replacement/transactions',
      ]);
      profiles.ledger.add(
        _LedgerPage([row('replacement', 'one', 'refund_review')]),
      );
      await tester.pumpAndSettle();
      expect(inDialog(loc.t('transactions.accountChanged')), findsOneWidget);
      expect(inDialog('replacement-one'), findsNothing);
      expect(find.text('seller-one'), findsNothing);
      await tester.tap(inDialog(loc.t('campaignShop.close')));
      await tester.pumpAndSettle();
      expect(find.text('replacement-one'), findsOneWidget);
    },
  );

  testWidgets(
    'premium editor closes its own plan and cancellation when the login changes',
    (tester) async {
      backend.editorPlan = true;
      final loc = LocalizationService();
      addTearDown(loc.dispose);
      await tester.runAsync(() => loc.useLanguageCode('de'));
      bool? opened;
      await tester.pumpWidget(
        ChangeNotifierProvider.value(
          value: loc,
          child: MaterialApp(
            home: Scaffold(
              body: Builder(
                builder: (context) => TextButton(
                  onPressed: () async {
                    opened = await showEditorPremiumPlans(context, 'seller');
                  },
                  child: const Text('Editor'),
                ),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('Editor'));
      await tester.pumpAndSettle();
      final term = find.textContaining('Geschenktes Premium bis');
      expect(term, findsOneWidget);
      auth.changes.add(auth.currentUser);
      await tester.pumpAndSettle();
      expect(term, findsOneWidget);
      await tester.tap(find.text(loc.t('shop.cancelSubscription')));
      // The covered plan keeps its progress indicator until the answer.
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 350));
      expect(find.byType(AlertDialog), findsNWidgets(2));
      auth.signIn('other');
      await tester.pumpAndSettle();
      await tester.pump();
      expect(term, findsNothing);
      expect(find.byType(AlertDialog), findsNothing);
      expect(find.text('Editor'), findsOneWidget);
      expect(opened, isFalse);
    },
  );

  testWidgets(
    'the active chat view discards its local text when the account changes',
    (tester) async {
      await tester.pumpWidget(
        const MaterialApp(
          home: Scaffold(body: AccountSessionView(child: TextField())),
        ),
      );
      await tester.enterText(find.byType(TextField), 'old conversation');
      auth.changes.add(auth.currentUser);
      await tester.pumpAndSettle();
      expect(find.text('old conversation'), findsOneWidget);
      auth.signIn('another-viewer');
      await tester.pumpAndSettle();
      expect(find.text('old conversation'), findsNothing);
    },
  );

  testWidgets(
    'private avatar tools wait for the owner and clear displayed content on revocation',
    (tester) async {
      await tester.pumpWidget(
        const MaterialApp(
          home: AccountSessionView(
            ownerAvatarId: 'private-avatar',
            child: Text('private details'),
          ),
        ),
      );
      await tester.pump();
      expect(find.text('private details'), findsNothing);
      profiles.ownership.add('seller');
      await tester.pumpAndSettle();
      expect(find.text('private details'), findsOneWidget);
      profiles.ownership.add('different-owner');
      await tester.pumpAndSettle();
      expect(find.text('private details'), findsNothing);
    },
  );

  for (final change in [false, true]) {
    testWidgets(
      'a credit receipt is bound to the initial buyer, account change $change',
      (tester) async {
        SharedPreferences.setMockInitialValues({});
        auth.signIn('buyer');
        final loc = LocalizationService();
        addTearDown(loc.dispose);
        await tester.runAsync(() => loc.useLanguageCode('de'));
        await tester.pumpWidget(
          ChangeNotifierProvider.value(
            value: loc,
            child: MaterialApp(
              onGenerateRoute: (_) => MaterialPageRoute<void>(
                settings: const RouteSettings(
                  arguments: {'sessionId': 'receipt-test'},
                ),
                builder: (_) => const PaymentOverviewScreen(),
              ),
            ),
          ),
        );
        auth.changes.add(auth.currentUser);
        await tester.pumpAndSettle();
        expect(find.text('Credits: 700'), findsOneWidget);
        if (change) {
          final context = tester.element(find.text('Credits: 700'));
          unawaited(
            showDialog<void>(
              context: context,
              builder: (_) => const AlertDialog(content: Text('other route')),
            ),
          );
          await tester.pumpAndSettle();
          auth.signIn('other');
          await tester.pumpAndSettle();
          expect(find.text('other route'), findsOneWidget);
          await tester.binding.handlePopRoute();
        } else {
          await tester.tap(find.text('OK'));
        }
        await tester.pumpAndSettle();
        expect(find.text('Credits: 700'), findsNothing);
        expect(find.byType(PaymentOverviewScreen), findsOneWidget);
        expect(backend.receiptReads, 1);
        final prefs = await SharedPreferences.getInstance();
        expect(
          prefs.getBool('stripe_return:buyer:receipt-test'),
          change ? null : true,
        );
        expect(prefs.getBool('stripe_return:other:receipt-test'), isNull);
      },
    );
  }

  testWidgets(
    'overview and repeated payment visits share one account document listener',
    (tester) async {
      auth.signIn('wallet-reader');
      final loc = LocalizationService();
      addTearDown(loc.dispose);
      await loc.useLanguageCode('de');
      await tester.pumpWidget(
        ChangeNotifierProvider.value(
          value: loc,
          child: MaterialApp(
            home: const PaymentOverviewScreen(),
            routes: {'/payment-methods': (_) => const PaymentMethodsScreen()},
          ),
        ),
      );
      auth.changes.add(auth.currentUser);
      await tester.pumpAndSettle();
      final watches = profiles.documentWatches;
      expect(watches, greaterThan(0));
      for (var visit = 0; visit < 2; visit++) {
        final open = find.text('Zahlungsmethoden');
        await tester.ensureVisible(open);
        await tester.tap(open);
        await tester.pump();
        auth.changes.add(auth.currentUser);
        await tester.pumpAndSettle();
        expect(find.text('Visa ****4242'), findsOneWidget);
        await tester.tap(find.byIcon(Icons.arrow_back));
        await tester.pumpAndSettle();
      }
      expect(profiles.documentWatches, watches);
      expect(profiles.documentReads, 0);
    },
  );

  testWidgets('empty card list follows the active language without a refetch', (
    tester,
  ) async {
    backend.cards.clear();
    final loc = LocalizationService();
    addTearDown(loc.dispose);
    await tester.runAsync(() => loc.useLanguageCode('en'));
    await tester.pumpWidget(
      ChangeNotifierProvider.value(
        value: loc,
        child: const MaterialApp(home: PaymentMethodsScreen()),
      ),
    );
    auth.changes.add(auth.currentUser);
    await tester.pumpAndSettle();
    expect(find.text('No saved cards'), findsOneWidget);
    final reads = backend.reads;
    await tester.runAsync(() => loc.useLanguageCode('de'));
    await tester.pumpAndSettle();
    expect(find.text('Keine gespeicherten Karten'), findsOneWidget);
    expect(backend.reads, reads);
  });

  for (final remove in [false, true]) {
    testWidgets(
      'card mutation locks immediately and ignores a late reply after account switch ($remove)',
      (tester) async {
        backend.cards.add('5555');
        await show(tester);
        final menu = find.byType(PopupMenuButton<String>).last;
        final select = tester.widget<PopupMenuButton<String>>(menu).onSelected!;
        final action = remove ? 'delete' : 'standard';
        select(action);
        select(action);
        await tester.pumpAndSettle();
        if (remove) {
          expect(backend.changes, isEmpty);
          expect(find.byType(AlertDialog), findsOneWidget);
          await tester.tap(find.widgetWithText(ElevatedButton, 'Löschen'));
          await tester.pumpAndSettle();
        }
        expect(backend.changes, [
          remove ? 'deletePaymentMethod' : 'setDefaultPaymentMethod',
        ]);
        expect(backend.actions.single, {
          'paymentMethodId': 'pm_5555',
          'expectedUserId': 'seller',
        });
        expect(tester.widget<PopupMenuButton<String>>(menu).enabled, isFalse);
        backend.cards = ['7777'];
        auth.signIn('second');
        await tester.pumpAndSettle();
        final reads = backend.reads;
        backend.cardWrite!.complete({'success': true});
        await tester.pumpAndSettle();
        expect(backend.reads, reads);
        expect(find.byType(SnackBar), findsNothing);
        expect(find.text('Visa ****7777'), findsOneWidget);
      },
    );
  }

  testWidgets(
    'checkout cancellation preserves the existing card and a completed setup appears only after confirmation',
    (tester) async {
      await show(tester);
      await checkout(tester);
      await resume(tester);
      expect(backend.reads, 2);
      expect(find.text('Visa ****4242'), findsOneWidget);
      expect(find.text('Visa ****5555'), findsNothing);
      await checkout(tester);
      expect(backend.setups.toSet(), hasLength(2));
      backend.cards.add('5555');
      expect(find.text('Visa ****5555'), findsNothing);
      await resume(tester);
      expect(find.text('Visa ****5555'), findsOneWidget);
      expect(find.text('Standard'), findsOneWidget);
    },
  );

  testWidgets(
    'a failed reload retains confirmed cards and the retry fetches the current list',
    (tester) async {
      await show(tester);
      await checkout(tester);
      backend.fail = true;
      await resume(tester);
      expect(find.byIcon(Icons.refresh), findsOneWidget);
      expect(find.text('Keine gespeicherten Karten'), findsNothing);
      expect(find.text('Visa ****4242'), findsOneWidget);
      backend.fail = false;
      backend.cards = ['6789'];
      await tester.tap(find.byIcon(Icons.refresh));
      await tester.pumpAndSettle();
      expect(find.text('Visa ****4242'), findsNothing);
      expect(find.text('Visa ****6789'), findsOneWidget);
      expect(find.byIcon(Icons.refresh), findsNothing);
    },
  );

  testWidgets(
    'a denied card read clears saved cards, while the confirmed seller profile stays available',
    (tester) async {
      await show(tester);
      await checkout(tester);
      backend.denial = 'permission-denied';
      await resume(tester);
      expect(find.text('Visa ****4242'), findsNothing);
      expect(find.byIcon(Icons.refresh), findsOneWidget);
      expect(find.text('Stripe Dashboard öffnen'), findsOneWidget);
      backend.denial = null;
      await tester.tap(find.byIcon(Icons.refresh));
      await tester.pumpAndSettle();
      expect(find.text('Visa ****4242'), findsOneWidget);
    },
  );

  testWidgets(
    'dashboard opens the authorized link and a late response cannot expose a previous account’s cards',
    (tester) async {
      await show(tester);
      final dashboard = find.text('Stripe Dashboard öffnen');
      await tester.ensureVisible(dashboard);
      await tester.tap(dashboard);
      await tester.pumpAndSettle();
      expect(launcher.opened, ['https://dashboard.example/authorized']);
      await tester.ensureVisible(find.text('Karte hinzufügen'));
      await checkout(tester);
      final old = Completer<dynamic>();
      backend.delayedCards = old;
      await resume(tester);
      backend.cards = ['7777'];
      auth.signIn('second');
      await tester.pumpAndSettle();
      expect(find.text('Visa ****4242'), findsNothing);
      expect(dashboard, findsNothing);
      old.complete(backend.payload(['9999']));
      await tester.pumpAndSettle();
      expect(find.text('Visa ****7777'), findsOneWidget);
      expect(find.text('Visa ****9999'), findsNothing);
    },
  );
}
