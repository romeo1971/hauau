// The installed Firebase and launcher plugins expose test doubles via their platform interfaces.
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
import 'package:sunriza26/screens/payment_methods_screen.dart';
import 'package:sunriza26/services/localization_service.dart';
import 'package:url_launcher_platform_interface/link.dart' show LinkDelegate;
import 'package:url_launcher_platform_interface/url_launcher_platform_interface.dart';

class _User extends Fake
    with MockPlatformInterfaceMixin
    implements UserPlatform {
  _User(this.uid);
  @override
  final String uid;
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
  int requests = 0;
  @override
  FirebaseFirestorePlatform delegateFor({
    required FirebaseApp app,
    required String databaseId,
  }) => this;
  @override
  CollectionReferencePlatform collection(String path) {
    expect(path, 'users');
    return _Users(this, path);
  }
}

class _Users extends CollectionReferencePlatform {
  final _Profiles profiles;
  _Users(this.profiles, String path) : super(profiles, path);
  @override
  DocumentReferencePlatform doc([String? id]) =>
      _Profile(profiles, 'users/${id ?? 'setup-${++profiles.requests}'}');
}

class _Profile extends DocumentReferencePlatform {
  _Profile(super.firestore, super.path);
  @override
  Stream<DocumentSnapshotPlatform> snapshots({
    bool includeMetadataChanges = false,
    required ListenSource listenSource,
  }) => Stream.fromFuture(get());

  @override
  Future<DocumentSnapshotPlatform> get([
    GetOptions options = const GetOptions(),
  ]) async => DocumentSnapshotPlatform(
    firestore,
    path,
    {'isSeller': id == 'seller'},
    InternalSnapshotMetadata(hasPendingWrites: false, isFromCache: false),
  );
}

class _Backend extends FirebaseFunctionsPlatform {
  _Backend() : super(null, 'us-central1');
  List<String> cards = [];
  int reads = 0;
  bool fail = false;
  Completer<dynamic>? delayedCards;
  final setups = <String>[];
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
      case 'getPaymentMethods':
        reads++;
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
  @override
  LinkDelegate? get linkDelegate => null;
  final opened = <String>[];
  @override
  Future<bool> launchUrl(String url, LaunchOptions options) async {
    expect(options.mode, PreferredLaunchMode.externalApplication);
    expect(options.webOnlyWindowName, '_self');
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
    backend.cards = ['4242'];
    backend.fail = false;
    backend.delayedCards = null;
    backend.reads = 0;
    backend.setups.clear();
    launcher.opened.clear();
    auth.currentUser = _User('seller');
  });
  tearDownAll(() async {
    await auth.changes.close();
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
