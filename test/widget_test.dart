@TestOn('vm')
library;

import 'package:firebase_auth_platform_interface/firebase_auth_platform_interface.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_core_platform_interface/test.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:sunriza26/main.dart';
import 'package:sunriza26/widgets/legal/imprint.dart';
import 'package:sunriza26/widgets/legal/privacy.dart';
import 'package:sunriza26/widgets/legal/terms.dart';
import 'package:sunriza26/widgets/password_gate.dart';

class _SignedOutAuth extends FirebaseAuthPlatform {
  @override
  FirebaseAuthPlatform delegateFor({required FirebaseApp app}) => this;

  @override
  FirebaseAuthPlatform setInitialValues({
    InternalUserDetails? currentUser,
    String? languageCode,
  }) => this;

  @override
  UserPlatform? get currentUser => null;

  @override
  Stream<UserPlatform?> authStateChanges() => Stream.value(null);
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setupFirebaseCoreMocks();
  FirebaseAuthPlatform.instance = _SignedOutAuth();
  SharedPreferences.setMockInitialValues({});
  setUpAll(() => Firebase.initializeApp());

  for (final (route, widgetType, title) in [
    ('/legal-imprint', ImprintWidget, ImprintWidget.title),
    ('/legal-terms', TermsWidget, TermsWidget.title),
    ('/legal-privacy', PrivacyWidget, PrivacyWidget.title),
  ]) {
    testWidgets('opens $route for a guest without mounting the hidden home', (
      tester,
    ) async {
      tester.platformDispatcher.defaultRouteNameTestValue = route;
      addTearDown(tester.platformDispatcher.clearDefaultRouteNameTestValue);

      await tester.pumpWidget(const HauauApp());
      await tester.pump();

      expect(
        tester.widget<MaterialApp>(find.byType(MaterialApp)).title,
        'hauau - HOW•ARE•U',
      );
      expect(find.byType(widgetType), findsOneWidget);
      expect(find.text(title), findsOneWidget);
      expect(find.byType(PasswordGate, skipOffstage: false), findsNothing);
    });
  }
}
