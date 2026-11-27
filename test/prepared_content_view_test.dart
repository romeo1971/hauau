library;

// Firestore's installed platform interface supplies the test double.
// ignore: depend_on_referenced_packages
import 'package:cloud_firestore_platform_interface/cloud_firestore_platform_interface.dart';
import 'package:cloud_functions_platform_interface/cloud_functions_platform_interface.dart';
import 'package:firebase_auth_platform_interface/firebase_auth_platform_interface.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_core_platform_interface/firebase_core_platform_interface.dart';
import 'package:firebase_core_platform_interface/test.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:plugin_platform_interface/plugin_platform_interface.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:sunriza26/services/localization_service.dart';
import 'package:sunriza26/theme/app_theme.dart';
import 'package:sunriza26/widgets/expansion_tiles/greeting_text_expansion_tile.dart';
import 'package:sunriza26/widgets/prepared_answers.dart';
import 'package:sunriza26/widgets/prepared_voice_button.dart';

class _User extends Fake
    with MockPlatformInterfaceMixin
    implements UserPlatform {
  @override
  String get uid => 'fixture';
}

class _Auth extends FirebaseAuthPlatform {
  @override
  UserPlatform? get currentUser => _User();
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

class _Store extends FirebaseFirestorePlatform {
  int balance = 1;
  @override
  FirebaseFirestorePlatform delegateFor({
    required FirebaseApp app,
    required String databaseId,
  }) => this;
  @override
  CollectionReferencePlatform collection(String path) =>
      _Collection(this, path);
}

class _Collection extends CollectionReferencePlatform {
  _Collection(super.firestore, super.path);
  @override
  DocumentReferencePlatform doc([String? id]) =>
      _Doc(firestore, '$path/${id ?? 'new-order'}');
}

class _Doc extends DocumentReferencePlatform {
  _Doc(super.firestore, super.path);
  @override
  Future<DocumentSnapshotPlatform> get([
    GetOptions options = const GetOptions(),
  ]) async {
    expect(path, 'users/fixture');
    expect(options.source, Source.server);
    return DocumentSnapshotPlatform(
      firestore,
      path,
      {'credits': (firestore as _Store).balance},
      InternalSnapshotMetadata(hasPendingWrites: false, isFromCache: false),
    );
  }
}

class _Backend extends FirebaseFunctionsPlatform {
  _Backend() : super(null, 'us-central1');
  final actions = <String>[];
  bool audio = true;
  bool guideRecording = false;
  bool allowCreation = false;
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
    expect(
      name,
      isIn([
        'avatarPreparedContent',
        if (allowCreation) 'generateAvatarTraining',
      ]),
      reason: 'Reading a question or pressing play must never generate audio',
    );
    return _Call(this, options, name);
  }
}

class _Call extends HttpsCallablePlatform {
  _Call(this.service, HttpsCallableOptions options, this.functionName)
    : super(service, null, functionName, options, null);
  final String functionName;
  final _Backend service;
  @override
  Future<dynamic> call([dynamic data]) async {
    if (functionName == 'generateAvatarTraining') {
      expect(data['maxCredits'], 1);
      expect(data['parameters']['text'], 'Welcome');
      service.actions.add('generate');
      service.audio = true;
      return {'status': 'ready'};
    }
    final action = data['action'] as String;
    service.actions.add(action);
    if (action == 'legacy' && service.guideRecording) {
      expect(data['metadataOnly'], true);
      return {'available': true};
    }
    if (action == 'list') {
      return {
        'items': [
          {
            'question': 'Where was this filmed?',
            'answer': 'Berlin',
            'id': 'q',
            'revision': 1,
            'attachment': {'name': 'Behind the scenes.mp4'},
            'audio': false,
          },
        ],
      };
    }
    if (action == 'audio') {
      service.audio = false; // A concurrent edit invalidated the saved version.
    }
    return {
      'available': action == 'legacy' ? false : service.audio,
      'text': 'Welcome',
      'credits': 1,
      'voice': 'fixture',
    };
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  FirebasePlatform.instance = MethodChannelFirebase();
  setupFirebaseCoreMocks();
  final backend = _Backend();
  final store = _Store();
  FirebaseFirestorePlatform.instance = store;
  SharedPreferences.setMockInitialValues({});
  FirebaseAuthPlatform.instance = _Auth();
  FirebaseFunctionsPlatform.instance = backend;
  setUpAll(() => Firebase.initializeApp());
  Widget app(Widget child) => ChangeNotifierProvider(
    create: (_) => LocalizationService(),
    child: MaterialApp(
      theme: ThemeData(extensions: [AppGradients.defaultDark()]),
      home: Scaffold(body: SingleChildScrollView(child: child)),
    ),
  );
  testWidgets(
    'greeting playback lives inside the expanded field and cannot implicitly regenerate',
    (tester) async {
      final input = TextEditingController(text: 'Welcome');
      await tester.pumpWidget(
        app(
          GreetingTextExpansionTile(
            greetingController: input,
            audioControl: const PreparedVoiceButton(
              owner: true,
              avatarId: 'a',
              text: 'Welcome',
            ),
            onSaveGreeting: () {},
            showSaveButton: false,
            onChanged: () {},
            roleDropdown: const SizedBox.shrink(),
          ),
        ),
      );
      expect(find.byIcon(Icons.volume_up_rounded), findsNothing);
      await tester.tap(find.text('greetingText'));
      await tester.pumpAndSettle();
      expect(
        find.descendant(
          of: find.byType(InputDecorator),
          matching: find.byIcon(Icons.volume_up_rounded),
        ),
        findsOneWidget,
      );
      await tester.tap(find.byIcon(Icons.volume_up_rounded));
      await tester.pumpAndSettle();
      expect(
        backend.actions,
        containsAllInOrder(['status', 'audio', 'status']),
      );
      expect(find.byType(AlertDialog), findsNothing);
      await tester.tap(find.byIcon(Icons.audio_file_outlined));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));
      expect(find.byType(AlertDialog), findsOneWidget);
      await tester.tap(find.text('buttons.cancel'));
      await tester.pumpAndSettle();
      await tester.pumpWidget(const SizedBox());
      input.dispose();
    },
  );
  testWidgets(
    'opening a chat requests saved greeting audio once and never creates it',
    (tester) async {
      backend.actions.clear();
      backend.audio = true;
      var pending = true;
      Widget greeting() => app(
        PreparedVoiceButton(
          avatarId: 'a',
          text: 'Welcome',
          takeAutoplay: () {
            final next = pending;
            pending = false;
            return next;
          },
        ),
      );
      await tester.pumpWidget(greeting());
      await tester.pumpAndSettle();
      await tester.pumpWidget(greeting());
      await tester.pumpAndSettle();
      expect(
        backend.actions.where((action) => action == 'audio'),
        hasLength(1),
      );
      expect(backend.actions, isNot(contains('generate')));
      await tester.pumpWidget(const SizedBox());
      backend.actions.clear();
      backend.audio = false;
      pending = true;
      await tester.pumpWidget(greeting());
      await tester.pumpAndSettle();
      expect(backend.actions, ['status']);
      expect(find.byIcon(Icons.volume_up_rounded), findsNothing);
    },
  );
  testWidgets(
    'an existing Guide MP3 shows speaker and creation inside the expanded greeting',
    (tester) async {
      backend.actions.clear();
      backend.audio = false;
      backend.guideRecording = true;
      final input = TextEditingController(text: 'Welcome');
      await tester.pumpWidget(
        app(
          GreetingTextExpansionTile(
            greetingController: input,
            audioControl: const PreparedVoiceButton(
              owner: true,
              avatarId: 'a',
              text: 'Welcome',
            ),
            onSaveGreeting: () {},
            showSaveButton: false,
            onChanged: () {},
            roleDropdown: const SizedBox.shrink(),
          ),
        ),
      );
      for (final _ in [0, 1]) {
        expect(find.byIcon(Icons.volume_up_rounded), findsNothing);
        await tester.tap(find.text('greetingText'));
        await tester.pumpAndSettle();
        for (final icon in [
          Icons.volume_up_rounded,
          Icons.audio_file_outlined,
        ]) {
          expect(
            find.descendant(
              of: find.byType(InputDecorator),
              matching: find.byIcon(icon),
            ),
            findsOneWidget,
          );
        }
        await tester.tap(find.text('greetingText'));
        await tester.pumpAndSettle();
      }
      expect(backend.actions, ['status', 'legacy', 'status', 'legacy']);
      backend.guideRecording = false;
      await tester.pumpWidget(const SizedBox());
      input.dispose();
    },
  );
  testWidgets(
    'a paid greeting explains missing credit and switches to playback after a confirmed creation',
    (tester) async {
      backend.actions.clear();
      backend.audio = false;
      backend.allowCreation = true;
      store.balance = 0;
      await tester.pumpWidget(
        app(
          const PreparedVoiceButton(
            owner: true,
            avatarId: 'a',
            text: 'Welcome',
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byIcon(Icons.audio_file_outlined));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));
      expect(find.textContaining('training.insufficient'), findsOneWidget);
      expect(find.byType(FilledButton), findsNothing);
      await tester.tap(find.text('avatars.setup.back'));
      await tester.pumpAndSettle();
      expect(backend.actions, isNot(contains('generate')));
      store.balance = 1;
      await tester.tap(find.byIcon(Icons.audio_file_outlined));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));
      await tester.tap(find.widgetWithText(FilledButton, 'qa.record'));
      await tester.pumpAndSettle();
      expect(
        backend.actions.where((action) => action == 'generate'),
        hasLength(1),
      );
      expect(find.byIcon(Icons.volume_up_rounded), findsOneWidget);
      backend.allowCreation = false;
    },
  );
  testWidgets(
    'opening a product question shows the authored answer and linked video',
    (tester) async {
      backend.actions.clear();
      await tester.pumpWidget(
        app(
          const FanQuestions(
            avatarId: 'a',
            scope: {'mediaId': 'm', 'documentId': 'd', 'mediaType': 'video'},
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('Where was this filmed?'));
      await tester.pumpAndSettle();
      expect(find.text('Berlin'), findsOneWidget);
      expect(find.text('Behind the scenes.mp4'), findsOneWidget);
      expect(backend.actions, ['list', 'list']);
    },
  );
}
