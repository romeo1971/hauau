library;

import 'dart:convert';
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
import 'package:sunriza26/models/media_models.dart';
import 'package:sunriza26/theme/app_theme.dart';
import 'package:sunriza26/widgets/expansion_tiles/greeting_text_expansion_tile.dart';
import 'package:sunriza26/widgets/prepared_answers.dart';
import 'package:sunriza26/widgets/prepared_voice_button.dart';

class _LoginMetadata extends Fake implements UserMetadata {
  @override
  DateTime get lastSignInTime => DateTime.fromMillisecondsSinceEpoch(1000);
}

class _User extends Fake
    with MockPlatformInterfaceMixin
    implements UserPlatform {
  @override
  String get uid => 'fixture';
  @override
  UserMetadata get metadata => _LoginMetadata();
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
  int balance = 2;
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
  bool canRegenerate = false;
  bool needsPremium = false;
  List<Map<String, dynamic>>? editorAnswers;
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
        'manageStorageSubscription',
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
    if (functionName == 'manageStorageSubscription') {
      expect(data['action'], 'status');
      return {
        'status': 'none',
        'usedBytes': 0,
        'limitBytes': 250000000,
        'plans': {
          'month': {'cents': 199, 'bytes': 5000000000},
          'year': {'cents': 2388, 'bytes': 10000000000},
        },
      };
    }
    if (functionName == 'generateAvatarTraining') {
      expect(data['maxCredits'], 2);
      expect(data['parameters']['text'], 'Welcome');
      if (service.canRegenerate) {
        expect(data['parameters']['replaceVersion'], 'old-mp3');
        service.canRegenerate = false;
      }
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
    if (service.editorAnswers != null) {
      expect(data['scope'], {
        'mediaId': 'media-id',
        'documentId': 'stored-id',
        'mediaType': 'video',
      });
      expect(data.containsKey('attachment'), false);
    }
    if (action == 'save' && service.editorAnswers != null) {
      service.editorAnswers!.add({
        'id': data['answerId'],
        'question': data['question'],
        'answer': data['answer'],
        'revision': 1,
      });
      return {'revision': 1};
    }
    if (action == 'list' && service.editorAnswers != null) {
      return {'hasOwnVoice': false, 'items': service.editorAnswers};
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
      'text': data['answerId'] == 'long-answer'
          ? data['defaultGreeting']
          : 'Welcome',
      'credits': service.audio
          ? 0
          : (data['answerId'] == 'long-answer' ? 4 : 2),
      if (service.needsPremium) 'needsPremium': true,
      if (data['audition'] == true) 'audition': true,
      if (service.canRegenerate) ...{
        'canRegenerate': true,
        'regenerationCredits': 2,
        'version': 'old-mp3',
      },
      'renderKey': 'settings',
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
  Widget app(Widget child, {Map<String, WidgetBuilder> routes = const {}}) =>
      ChangeNotifierProvider(
        create: (_) => LocalizationService(),
        child: MaterialApp(
          routes: routes,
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
    'a Guide MP3 is checked before opening and keeps only playback after reopening',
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
      await tester.pumpAndSettle();
      expect(backend.actions, ['status', 'legacy']);
      for (final _ in [0, 1]) {
        final audioControl = find.byType(
          PreparedVoiceButton,
          skipOffstage: false,
        );
        expect(
          TickerMode.valuesOf(tester.element(audioControl)).enabled,
          isFalse,
        );
        expect(find.byIcon(Icons.volume_up_rounded), findsNothing);
        await tester.tap(find.text('greetingText'));
        await tester.pumpAndSettle();
        expect(
          TickerMode.valuesOf(tester.element(audioControl)).enabled,
          isTrue,
        );
        expect(find.byIcon(Icons.volume_up_rounded), findsOneWidget);
        expect(find.byIcon(Icons.audio_file_outlined), findsNothing);
        await tester.tap(find.text('greetingText'));
        await tester.pumpAndSettle();
      }
      expect(backend.actions, ['status', 'legacy']);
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
      store.balance = 2;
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
    'FAQ voice dialogs explain the rate before setup and quote the answer total before purchase',
    (tester) async {
      backend.actions.clear();
      backend.audio = false;
      backend.needsPremium = true;
      store.balance = 4;
      addTearDown(() {
        backend.needsPremium = false;
        store.balance = 2;
      });
      await tester.pumpWidget(
        app(
          PreparedVoiceButton(
            owner: true,
            avatarId: 'a',
            answerId: 'long-answer',
            text: 'a' * 1001,
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byIcon(Icons.audio_file_outlined));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));
      expect(find.text('qa.answerVoicePrice'), findsOneWidget);
      await tester.tap(find.widgetWithText(FilledButton, 'Premium'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));
      await tester.pump();
      expect(find.text('storage.monthly'), findsOneWidget);
      expect(find.text('storage.yearly'), findsOneWidget);
      expect(find.text('storage.year'), findsNothing);
      expect(find.text('storage.cancel'), findsNothing);
      expect(find.text('creatorAd.pay'), findsNothing);
      await tester.tap(find.text('storage.yearly'));
      // The voice action behind the modal is busy until the dialog closes.
      await tester.pump();
      expect(find.text('creatorAd.pay'), findsOneWidget);
      expect(find.text('storage.yearTerms'), findsOneWidget);
      await tester.tap(find.text('avatars.setup.back'));
      await tester.pumpAndSettle();
      backend.needsPremium = false;
      await tester.tap(find.byIcon(Icons.audio_file_outlined));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));
      expect(
        find.textContaining('campaignShop.total · 4 campaignShop.creditUnit'),
        findsOneWidget,
      );
      expect(find.widgetWithText(FilledButton, 'qa.record'), findsOneWidget);
      await tester.tap(find.text('buttons.cancel'));
      await tester.pumpAndSettle();
      expect(backend.actions, isNot(contains('generate')));
    },
  );
  testWidgets(
    'audition discloses the cost and cancellation leaves the greeting alone',
    (tester) async {
      backend.audio = false;
      backend.actions.clear();
      await tester.pumpWidget(
        app(
          const PreparedVoiceButton(
            owner: true,
            audition: true,
            avatarId: 'a',
            text: 'Welcome',
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byIcon(Icons.headphones));
      await tester.pumpAndSettle();
      expect(find.textContaining('2 campaignShop.creditUnit'), findsWidgets);
      await tester.tap(find.text('buttons.cancel'));
      await tester.pumpAndSettle();
      expect(backend.actions, ['status', 'status']);
      await tester.pumpWidget(const SizedBox());
    },
  );
  testWidgets(
    'the owner explicitly replaces a saved greeting with changed settings',
    (tester) async {
      backend.audio = true;
      backend.canRegenerate = true;
      backend.allowCreation = true;
      backend.actions.clear();
      await tester.pumpWidget(
        app(
          const Column(
            children: [
              PreparedVoiceButton(owner: true, avatarId: 'a', text: 'Welcome'),
              PreparedVoiceButton(
                owner: true,
                avatarId: 'a',
                text: 'Welcome',
                greetingSettings: true,
              ),
            ],
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.byIcon(Icons.volume_up_rounded), findsOneWidget);
      expect(find.byType(IconButton), findsOneWidget);
      await tester.tap(
        find.widgetWithText(TextButton, 'greetingText · qa.regenerate'),
      );
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));
      expect(find.textContaining('2 campaignShop.creditUnit'), findsOneWidget);
      await tester.tap(find.widgetWithText(FilledButton, 'qa.regenerate'));
      await tester.pumpAndSettle();
      expect(
        backend.actions.where((action) => action == 'generate'),
        hasLength(1),
      );
      expect(find.byIcon(Icons.volume_up_rounded), findsOneWidget);
      expect(
        find.widgetWithText(TextButton, 'greetingText · qa.regenerate'),
        findsNothing,
      );
      backend.allowCreation = false;
      await tester.pumpWidget(const SizedBox());
    },
  );
  testWidgets(
    'the FAQ header shows supplied artwork and a distinct placeholder for each file type',
    (tester) async {
      final photo = MemoryImage(
        base64Decode(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jB2kAAAAASUVORK5CYII=',
        ),
      );
      for (final item in {
        AvatarMediaType.image: Icons.image_outlined,
        AvatarMediaType.video: Icons.play_circle_outline,
        AvatarMediaType.audio: Icons.graphic_eq,
        AvatarMediaType.document: Icons.description_outlined,
      }.entries) {
        await tester.pumpWidget(
          app(
            Builder(
              builder: (context) => TextButton(
                onPressed: () => showFileFaqEditor(
                  context,
                  avatarId: 'a',
                  scope: {
                    'mediaId': 'm',
                    'documentId': 'd',
                    'mediaType': item.key.name,
                  },
                  fileName: 'Selected file',
                  preview: item.key == AvatarMediaType.image ? photo : null,
                ),
                child: const Text('Open file'),
              ),
            ),
          ),
        );
        await tester.tap(find.text('Open file'));
        await tester.pumpAndSettle();
        expect(find.text('Selected file'), findsOneWidget);
        expect(find.byIcon(item.value), findsOneWidget);
        if (item.key == AvatarMediaType.image) {
          expect(find.image(photo), findsOneWidget);
        }
        await tester.tap(find.byType(CloseButton));
        await tester.pumpAndSettle();
      }
    },
  );
  testWidgets(
    'the first answer offers voice before saving and preserves the draft on return',
    (tester) async {
      tester.view.physicalSize = const Size(1000, 1200);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      backend.editorAnswers = [];
      backend.actions.clear();
      addTearDown(() {
        backend.editorAnswers = null;
      });
      await tester.pumpWidget(
        app(
          const PreparedAnswersEditor(
            media: AvatarMedia(
              avatarId: 'a',
              id: 'media-id',
              firestoreDocumentId: 'stored-id',
              type: AvatarMediaType.video,
              originalFileName: 'Clip.mp4',
              url: 'local/video.mp4',
              createdAt: 1,
            ),
          ),
          routes: {
            '/avatar-details': (context) =>
                Scaffold(appBar: AppBar(), body: const Text('Voice settings')),
          },
        ),
      );
      await tester.tap(find.text('qa.fileShort'));
      await tester.pumpAndSettle();
      expect(find.text('Clip.mp4'), findsOneWidget);
      expect(find.text('qa.attachment'), findsNothing);
      final offer = find.text('training.offerVoice');
      expect(offer, findsOneWidget);
      final fields = find.byType(EditableText);
      await tester.enterText(fields.at(0), 'My first question');
      await tester.enterText(fields.at(1), 'My first answer');
      await tester.pump();
      await tester.ensureVisible(offer);
      await tester.tap(offer);
      await tester.pumpAndSettle();
      expect(find.textContaining('qa.answerVoicePrice'), findsOneWidget);
      expect(find.textContaining('shop.yearly'), findsOneWidget);
      expect(find.textContaining('storage.year ·'), findsNothing);
      expect(
        find.textContaining('avatars.details.cloneVoiceButton'),
        findsNothing,
      );
      await tester.tap(find.text('Premium'));
      await tester.pumpAndSettle();
      expect(find.text('storage.monthly'), findsOneWidget);
      expect(find.text('storage.yearly'), findsOneWidget);
      expect(find.text('storage.year'), findsNothing);
      await tester.tap(find.text('avatars.setup.back'));
      await tester.pumpAndSettle();
      expect(find.text('Clip.mp4'), findsOneWidget);
      expect(find.text('My first question'), findsOneWidget);
      expect(find.text('My first answer'), findsOneWidget);
      await tester.tap(offer);
      await tester.pumpAndSettle();
      await tester.tap(find.text('voiceSelection'));
      await tester.pumpAndSettle();
      expect(find.text('Voice settings'), findsOneWidget);
      await tester.pageBack();
      await tester.pumpAndSettle();
      expect(find.text('My first question'), findsOneWidget);
      expect(find.text('My first answer'), findsOneWidget);
      expect(backend.editorAnswers, isEmpty);
      final save = find.text('avatars.details.saveTooltip');
      await tester.ensureVisible(save);
      await tester.tap(save);
      await tester.pumpAndSettle();
      expect(backend.editorAnswers!.single['answer'], 'My first answer');
      expect(offer, findsOneWidget);
      expect(backend.actions, isNot(contains('generate')));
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
