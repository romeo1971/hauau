import 'dart:async';

import 'package:firebase_auth_platform_interface/firebase_auth_platform_interface.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_core_platform_interface/test.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:sunriza26/screens/auth_screen.dart';
import 'package:sunriza26/services/language_service.dart';
import 'package:sunriza26/services/localization_service.dart';
import 'package:sunriza26/theme/app_theme.dart';

class _ResetAuth extends FirebaseAuthPlatform {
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
  Stream<UserPlatform?> authStateChanges() => const Stream.empty();

  final requests = <Completer<void>>[];
  @override
  Future<void> sendPasswordResetEmail(
    String email, [
    ActionCodeSettings? actionCodeSettings,
  ]) {
    expect(email, 'test@example.invalid');
    final request = Completer<void>();
    requests.add(request);
    return request.future;
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setupFirebaseCoreMocks();
  final auth = _ResetAuth();
  FirebaseAuthPlatform.instance = auth;
  setUpAll(() => Firebase.initializeApp());

  testWidgets(
    'password reset serializes taps and preserves the address for retry',
    (tester) async {
      final loc = LocalizationService();
      await tester.runAsync(() => loc.useLanguageCode('de'));
      await tester.pumpWidget(
        MultiProvider(
          providers: [
            ChangeNotifierProvider.value(value: loc),
            ChangeNotifierProvider(
              create: (_) => LanguageService(
                initialLanguageCode: 'de',
                supportedLanguageCodes: {'de'},
              ),
            ),
          ],
          child: MaterialApp(
            theme: ThemeData(extensions: [AppGradients.defaultDark()]),
            home: const Scaffold(body: AuthScreen(showForm: true)),
          ),
        ),
      );
      final forgot = find.text('Passwort vergessen?');
      await tester.ensureVisible(forgot);
      await tester.tap(forgot);
      await tester.pumpAndSettle();
      final field = find.descendant(
        of: find.byType(AlertDialog),
        matching: find.byType(TextFormField),
      );
      await tester.enterText(field, 'test@example.invalid');
      await tester.pump();
      final send = find.widgetWithText(ElevatedButton, 'Zurücksetzen');
      await tester.tap(send);
      await tester.tap(send);
      await tester.pump();
      expect(auth.requests, hasLength(1));
      expect(tester.widget<ElevatedButton>(send).onPressed, isNull);
      auth.requests.single.completeError(
        FirebaseAuthException(
          code: 'network-request-failed',
          message: 'Offline',
        ),
      );
      await tester.pumpAndSettle();
      expect(find.textContaining('Offline'), findsOneWidget);
      expect(find.text('test@example.invalid'), findsOneWidget);
      await tester.tap(send);
      await tester.pump();
      expect(auth.requests, hasLength(2));
      auth.requests.last.complete();
      await tester.pumpAndSettle();
      expect(find.byType(AlertDialog), findsNothing);
      expect(find.text(loc.t('auth.passwordResetSuccess')), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
      loc.dispose();
    },
  );
}
