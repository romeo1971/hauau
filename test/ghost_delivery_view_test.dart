import 'dart:async';
import 'package:cloud_functions_platform_interface/cloud_functions_platform_interface.dart';
import 'package:firebase_auth_platform_interface/firebase_auth_platform_interface.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_core_platform_interface/test.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:plugin_platform_interface/plugin_platform_interface.dart';
import 'package:provider/provider.dart';
import 'package:sunriza26/screens/avatar_upload_memories_screen.dart';
import 'package:sunriza26/screens/ghost_labels_screen.dart';
import 'package:sunriza26/services/localization_service.dart';
import 'package:sunriza26/services/moments_service.dart';
import 'package:sunriza26/theme/app_theme.dart';
// Use the installed launcher's platform double so checkout never opens a browser.
// ignore: depend_on_referenced_packages
import 'package:url_launcher_platform_interface/link.dart' show LinkDelegate;
// ignore: depend_on_referenced_packages
import 'package:url_launcher_platform_interface/url_launcher_platform_interface.dart';

class _Checkout extends UrlLauncherPlatform {
  @override
  LinkDelegate? get linkDelegate => null;
  @override
  Future<bool> launchUrl(String url, LaunchOptions options) async {
    expect(url, 'https://checkout.invalid/');
    return true;
  }
}

class _Metadata extends Fake implements UserMetadata {
  @override
  DateTime get lastSignInTime => DateTime.utc(2026);
}

class _User extends Fake
    with MockPlatformInterfaceMixin
    implements UserPlatform {
  @override
  String uid = 'buyer';
  @override
  bool get isAnonymous => false;
  @override
  UserMetadata get metadata => _Metadata();
}

class _Auth extends FirebaseAuthPlatform {
  @override
  final _User currentUser = _User();
  @override
  Stream<UserPlatform?> authStateChanges() => Stream.value(currentUser);
  @override
  FirebaseAuthPlatform delegateFor({required FirebaseApp app}) => this;
  @override
  FirebaseAuthPlatform setInitialValues({
    InternalUserDetails? currentUser,
    String? languageCode,
  }) => this;
}

class _Labels extends FirebaseFunctionsPlatform {
  _Labels() : super(null, 'us-central1');
  final calls = <Map>[];
  late final reply = Completer<Map>();
  late final delayedList = Completer<Map>();
  int lists = 0;
  int statusCalls = 0;
  bool cash = false, paid = false;
  Map listing() => {
    'now': 0,
    'rows': [
      for (final id in cash ? ['card', 'previous'] : ['new', 'retry', 'late'])
        {
          'id': id,
          if (cash) 'cashCents': 100,
          if (cash && (paid || id == 'previous'))
            'page': '/promotion.html?order=${'a' * 64}&file=0',
          'name': id,
          'releaseAt': 100000,
          'points': 9,
          'previewAllowed': false,
          'revealed': false,
        },
    ],
  };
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
}

class _Call extends HttpsCallablePlatform {
  _Call(this.server, String name, HttpsCallableOptions options)
    : super(server, null, name, options, null);
  final _Labels server;
  @override
  Future<dynamic> call([dynamic parameters]) async {
    if (name == 'ghostLabelAction') {
      expect(parameters['action'], 'list');
      if (++server.lists == 2 && !server.cash) return server.delayedList.future;
      return server.listing();
    }
    if (name == 'ghostCashCheckout') {
      if (parameters['action'] == 'start') {
        expect(parameters['id'], 'card');
        return {'order': 'card-order', 'url': 'https://checkout.invalid/'};
      }
      expect(parameters['order'], 'card-order');
      server.statusCalls++;
      return {'state': 'pending'};
    }
    expect(name, 'purchaseMediaWithCredits');
    server.calls.add(parameters as Map);
    if (parameters['whiteLabelId'] == 'late') return server.reply.future;
    return {
      'created': parameters['whiteLabelId'] == 'new',
      'page': '/promotion.html?order=${'a' * 64}&file=0',
    };
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final loc = LocalizationService(), server = _Labels(), auth = _Auth();
  setUpAll(() async {
    setupFirebaseCoreMocks();
    await Firebase.initializeApp();
    FirebaseAuthPlatform.instance = auth;
    FirebaseFunctionsPlatform.instance = server;
    await loc.useLanguageCode('en');
  });
  tearDownAll(loc.dispose);
  Widget app(Widget child) => ChangeNotifierProvider.value(
    value: loc,
    child: MaterialApp(
      theme: ThemeData(extensions: [AppGradients.defaultDark()]),
      home: child,
    ),
  );
  testWidgets(
    'confirmed GHOST delivery and recovered reply update the open gallery and only that avatar',
    (tester) async {
      await tester.pumpWidget(
        app(
          Scaffold(
            body: Builder(
              builder: (c) => TextButton(
                onPressed: () => openGhostGallery(c, 'seller'),
                child: const Text('Open'),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('Open'));
      await tester.pumpAndSettle();
      expect(find.text(loc.t('ghost.whiteLabels')), findsOneWidget);
      final delivered = <String?>[];
      void refresh() => delivered.add(MomentsService.addedMoment);
      MomentsService.refreshTicker.addListener(refresh);
      addTearDown(() => MomentsService.refreshTicker.removeListener(refresh));
      final other = MomentsService.timelineRevision('other');
      Future<void> redeem(int n) async {
        await tester.tap(find.byType(FilledButton).at(n));
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 500));
        await tester.tap(find.text(loc.t('circles.redeem')));
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 500));
      }

      await tester.tap(find.byIcon(Icons.refresh));
      await tester.pump();
      await redeem(0);
      expect(delivered, ['ghost_new']);
      expect(server.calls.single, {
        'expectedBuyerId': 'buyer',
        'whiteLabelId': 'new',
        'expectedPoints': 9,
        'paymentMethod': 'ghost',
      });
      server.delayedList.complete(server.listing());
      await tester.pumpAndSettle();
      expect(find.text(loc.t('campaignShop.downloadFile')), findsOneWidget);
      await redeem(1);
      expect(delivered, ['ghost_new', 'ghost_retry']);
      expect(find.text(loc.t('campaignShop.downloadFile')), findsNWidgets(2));
      expect(MomentsService.timelineRevision('other'), other);
      expect(
        MomentsService.timelineRevision('seller'),
        MomentsService.refreshTicker.value,
      );
      await redeem(2);
      auth.currentUser.uid = 'different';
      server.reply.complete({
        'created': true,
        'page': '/promotion.html?order=${'b' * 64}&file=0',
      });
      await tester.pumpAndSettle();
      expect(delivered, ['ghost_new', 'ghost_retry']);
      expect(find.text(loc.t('campaignShop.downloadFile')), findsNWidgets(2));
      auth.currentUser.uid = 'buyer';
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'a manually refreshed GHOST listing confirms just the pending card delivery once',
    (tester) async {
      final previous = UrlLauncherPlatform.instance;
      UrlLauncherPlatform.instance = _Checkout();
      server.cash = true;
      final delivered = <String?>[];
      void refresh() => delivered.add(MomentsService.addedMoment);
      MomentsService.refreshTicker.addListener(refresh);
      addTearDown(() {
        UrlLauncherPlatform.instance = previous;
        server.cash = false;
        MomentsService.refreshTicker.removeListener(refresh);
      });
      await tester.pumpWidget(
        app(
          Scaffold(
            body: Builder(
              builder: (c) => TextButton(
                onPressed: () => openGhostGallery(c, 'seller'),
                child: const Text('Open'),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('Open'));
      await tester.pumpAndSettle();
      expect(delivered, isEmpty);
      await tester.tap(find.byType(OutlinedButton));
      await tester.pumpAndSettle();
      await tester.tap(find.byType(Checkbox));
      await tester.pumpAndSettle();
      await tester.tap(
        find.descendant(
          of: find.byType(AlertDialog),
          matching: find.byType(FilledButton),
        ),
      );
      await tester.pumpAndSettle();
      Future<void> resume() async {
        tester.binding.handleAppLifecycleStateChanged(
          AppLifecycleState.inactive,
        );
        tester.binding.handleAppLifecycleStateChanged(
          AppLifecycleState.resumed,
        );
        await tester.pumpAndSettle();
      }

      await resume();
      expect(server.statusCalls, 1);
      expect(delivered, isEmpty);
      server.paid = true;
      for (var i = 0; i < 2; i++) {
        await tester.tap(find.byIcon(Icons.refresh));
        await tester.pumpAndSettle();
        expect(find.text(loc.t('campaignShop.downloadFile')), findsNWidgets(2));
        expect(delivered, ['ghost_card']);
      }
      await resume();
      expect(server.statusCalls, 1);
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'localized memory form keeps free text on cancel and applies only after confirmation',
    (tester) async {
      await tester.pumpWidget(app(const AvatarUploadMemoriesScreen()));
      await tester.pumpAndSettle();
      final card = find.byIcon(Icons.edit);
      Future<void> open() async {
        await tester.ensureVisible(card);
        await tester.tap(card);
        await tester.pumpAndSettle();
      }

      await open();
      final field = find.descendant(
        of: find.byType(AlertDialog),
        matching: find.byType(EditableText),
      );
      await tester.enterText(field, 'A memory');
      await tester.tap(find.text(loc.t('buttons.cancel')));
      await tester.pumpAndSettle();
      expect(find.text('A memory'), findsNothing);
      await open();
      expect(find.text('A memory'), findsOneWidget);
      await tester.tap(find.text(loc.t('avatars.details.confirmApply')));
      await tester.pumpAndSettle();
      expect(find.byType(AlertDialog), findsNothing);
      expect(find.text('A memory'), findsOneWidget);
      expect(find.text(loc.t('texts')), findsOneWidget);
    },
  );
}
