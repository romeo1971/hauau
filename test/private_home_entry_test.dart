import 'dart:async';

import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:sunriza26/screens/home_navigation_screen.dart';
import 'package:sunriza26/services/language_service.dart';
import 'package:sunriza26/services/localization_service.dart';
import 'package:sunriza26/widgets/first_avatar_intro.dart';
import 'package:sunriza26/widgets/password_gate.dart';

class _SignedOutAuth extends Fake implements FirebaseAuth {
  final changes = StreamController<User?>.broadcast();

  @override
  User? get currentUser => null;

  @override
  Stream<User?> authStateChanges() => changes.stream;
}

class _AdminApp extends Fake implements FirebaseApp {
  @override
  FirebaseOptions get options => const FirebaseOptions(
    apiKey: 'test',
    appId: 'test',
    messagingSenderId: 'test',
    projectId: 'demo-hauau',
  );
}

class _LoginMetadata extends Fake implements UserMetadata {
  @override
  DateTime? get lastSignInTime => null;
}

class _NewAdmin extends Fake implements User {
  @override
  String get uid => 'test-admin';
  @override
  String get email => 'struppilog@gmail.com';
  @override
  UserMetadata get metadata => _LoginMetadata();
}

class _AdminAuth extends _SignedOutAuth {
  @override
  final User currentUser = _NewAdmin();
  @override
  FirebaseApp get app => _AdminApp();
}

class _SelectedLanguage extends ChangeNotifier implements LanguageService {
  @override
  bool get isReady => true;
  @override
  String get languageCode => 'de';
  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _DelayedTranslations extends LocalizationService {
  bool _ready = false;

  @override
  bool hasLoaded(String? code) => _ready && code == 'de';

  void complete() {
    _ready = true;
    notifyListeners();
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  testWidgets('new main admin goes to the backend before avatar onboarding', (
    tester,
  ) async {
    final auth = _AdminAuth();
    addTearDown(auth.changes.close);
    await tester.pumpWidget(
      ChangeNotifierProvider<LocalizationService>(
        create: (_) => LocalizationService(),
        child: MaterialApp(home: HomeNavigationScreen(auth: auth)),
      ),
    );
    auth.changes.add(auth.currentUser);
    await tester.pumpAndSettle();
    expect(find.byIcon(Icons.admin_panel_settings), findsOneWidget);
    expect(find.byType(FirstAvatarIntro), findsNothing);
  });
  testWidgets('first-avatar handoff waits for its button to be painted', (
    tester,
  ) async {
    final strings = _DelayedTranslations();
    var handoff = false;
    await tester.pumpWidget(
      MultiProvider(
        providers: [
          ChangeNotifierProvider<LanguageService>(
            create: (_) => _SelectedLanguage(),
          ),
          ChangeNotifierProvider<LocalizationService>.value(value: strings),
        ],
        child: MaterialApp(
          home: Scaffold(
            body: FirstAvatarIntro(
              onCreate: () {},
              onReady: () {
                expect(find.byType(FirstAvatarButton), findsOneWidget);
                handoff = true;
              },
            ),
          ),
        ),
      ),
    );
    expect(handoff, isFalse);
    expect(find.byType(CircularProgressIndicator), findsOneWidget);
    strings.complete();
    await tester.pump();
    expect(handoff, isTrue);
  });

  for (final entry in ['/avatar-list', '/home']) {
    testWidgets('signed-out direct entry $entry returns to the root gate', (
      tester,
    ) async {
      final auth = _SignedOutAuth();
      addTearDown(auth.changes.close);
      await tester.pumpWidget(
        MaterialApp(
          initialRoute: entry,
          routes: {
            '/': (_) =>
                const PasswordGate(child: Scaffold(body: Text('Test login'))),
            '/home': (_) => HomeNavigationScreen(auth: auth),
            '/avatar-list': (_) =>
                HomeNavigationScreen(initialIndex: 1, auth: auth),
          },
        ),
      );
      await tester.pump();
      expect(find.byType(HomeNavigationScreen), findsOneWidget);
      expect(find.text('Test login'), findsNothing);
      expect(find.byType(CircularProgressIndicator), findsOneWidget);
      auth.changes.add(null);
      await tester.pump();
      await tester.pumpAndSettle();
      expect(find.byType(PasswordGate), findsOneWidget);
      expect(find.text('Test login'), findsOneWidget);
      expect(find.byType(HomeNavigationScreen), findsNothing);
    });
  }
}
