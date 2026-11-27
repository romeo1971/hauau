import 'dart:async';
import 'package:cloud_functions_platform_interface/cloud_functions_platform_interface.dart';
import 'package:firebase_auth_platform_interface/firebase_auth_platform_interface.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_core_platform_interface/test.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:plugin_platform_interface/plugin_platform_interface.dart';
import 'package:provider/provider.dart';
import 'package:sunriza26/screens/credits_shop_screen.dart';
import 'package:sunriza26/services/localization_service.dart';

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
  UserPlatform? currentUser = _User('shop-test');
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

class _Shop extends FirebaseFunctionsPlatform {
  _Shop() : super(null, 'us-central1');
  final result = Completer<dynamic>();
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
    expect(name, 'manageCreditSubscription');
    return _Call(this, options);
  }
}

class _Call extends HttpsCallablePlatform {
  final _Shop backend;
  _Call(this.backend, HttpsCallableOptions options)
    : super(backend, null, 'manageCreditSubscription', options, null);
  @override
  Future<dynamic> call([dynamic params]) {
    expect(params['action'], 'status');
    return backend.result.future;
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setupFirebaseCoreMocks();
  setUpAll(() => Firebase.initializeApp());
  testWidgets(
    'shop displays the actual euro renewal rates and never restores a signed-out subscription',
    (tester) async {
      final auth = _Auth(), backend = _Shop();
      FirebaseAuthPlatform.instance = auth;
      FirebaseFunctionsPlatform.instance = backend;
      final loc = LocalizationService();
      await loc.useLanguageCode('de');
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = const Size(375, 812);
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      await tester.pumpWidget(
        ChangeNotifierProvider.value(
          value: loc,
          child: const MaterialApp(home: CreditsShopScreen()),
        ),
      );
      auth.changes.add(auth.currentUser);
      await tester.pump();
      expect(find.text('Jahresabo'), findsOneWidget);
      expect(find.text('108 €'), findsOneWidget);
      expect(find.text('1200 Credits'), findsOneWidget);
      expect(find.text('Monatsabo'), findsOneWidget);
      expect(find.text('10 €'), findsOneWidget);
      expect(find.text('100 Credits'), findsWidgets);
      auth.currentUser = null;
      auth.changes.add(null);
      await tester.pump();
      backend.result.complete({
        'plan': 'month',
        'status': 'active',
        'orderId': 'old-account',
      });
      await tester.pump();
      expect(find.text('Zum Laufzeitende kündigen'), findsNothing);
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox());
      unawaited(auth.changes.close());
      loc.dispose();
    },
  );
}
