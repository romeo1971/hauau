// Standalone browser fixture for the profile media controls, using loopback emulators.
import 'dart:js_interop';
import 'dart:js_interop_unsafe';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_storage/firebase_storage.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'package:sunriza26/models/avatar_data.dart';
import 'package:sunriza26/main.dart' show bootstrapHauauApp;
import 'package:sunriza26/screens/avatar_details_screen.dart';
import 'package:sunriza26/services/avatar_section_session.dart';
import 'package:sunriza26/services/localization_service.dart';
import 'package:sunriza26/theme/app_theme.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  if (!['localhost', '127.0.0.1'].contains(Uri.base.host)) {
    throw StateError('Loopback only');
  }
  const host = '127.0.0.1';
  // Resolve a persisted web session against the emulator during SDK initialization.
  globalContext.setProperty(
    '__FIREBASE_DEFAULTS__'.toJS,
    {
      'emulatorHosts': {
        'auth': '$host:19102',
        'firestore': '$host:18102',
        'storage': '$host:19192',
      },
    }.jsify(),
  );
  if (const String.fromEnvironment('CLOUDFUNCTIONS_BASE_URL') !=
      'http://127.0.0.1:18111') {
    throw StateError('Local trim endpoint required');
  }
  const project = 'demo-hauau-media';
  await Firebase.initializeApp(
    options: const FirebaseOptions(
      apiKey: 'demo-media',
      appId: '1:123:web:demo',
      messagingSenderId: '123',
      projectId: project,
      storageBucket: 'demo-hauau-media.appspot.com',
    ),
  );
  FirebaseFirestore.instance.useFirestoreEmulator(host, 18102);
  await FirebaseStorage.instance.useStorageEmulator(host, 19192);
  await FirebaseAuth.instance.useAuthEmulator(host, 19102);
  final auth = FirebaseAuth.instance;
  await auth.setPersistence(Persistence.NONE);
  final audioGuide = Uri.base.queryParameters.containsKey('audioGuide');
  final testEmail = audioGuide
      ? 'guide-audio@example.invalid'
      : 'profile-media@example.invalid';
  const testPassword = 'local-emulator-fixture';
  UserCredential credentials;
  try {
    credentials = await auth.signInWithEmailAndPassword(
      email: testEmail,
      password: testPassword,
    );
  } on FirebaseAuthException catch (error) {
    if (!{
      'invalid-credential',
      'user-not-found',
      'invalid-login-credentials',
    }.contains(error.code)) {
      rethrow;
    }
    credentials = await auth.createUserWithEmailAndPassword(
      email: testEmail,
      password: testPassword,
    );
  }
  final user = credentials.user!;
  final id = 'profile-${user.uid}';
  final doc = FirebaseFirestore.instance.collection('avatars').doc(id);
  // Missing documents are unreadable under the owner's normal Firestore rules.
  Future<void> createFixture() => doc.set({
    'id': id,
    'userId': user.uid,
    'firstName': 'Prüfprofil',
    'imageUrls': audioGuide
        ? [Uri.base.resolve('icons/Icon-192.png').toString()]
        : <String>[],
    if (audioGuide)
      'audioUrls': [Uri.base.resolve('guide-audio.wav').toString()],
    'videoUrls': <String>[],
    'isPublic': false,
    'createdAt': DateTime.now().millisecondsSinceEpoch,
    'updatedAt': DateTime.now().millisecondsSinceEpoch,
    'training': {
      'voice': {'useOwnVoice': true},
    },
  });
  try {
    if (!(await doc.get()).exists) await createFixture();
  } on FirebaseException catch (error) {
    if (error.code != 'permission-denied') rethrow;
    await createFixture();
  }
  final localization = LocalizationService();
  if (Uri.base.queryParameters.containsKey('chat')) {
    FirebaseFunctions.instanceFor(
      region: 'us-central1',
    ).useFunctionsEmulator(host, 18111);
    await bootstrapHauauApp(firebaseOptions: Firebase.app().options);
    return;
  }
  await localization.useLanguageCode('de');
  if (Uri.base.queryParameters.containsKey('voiceTab')) {
    AvatarSectionSession.open(AvatarData.fromMap((await doc.get()).data()!));
    await AvatarSectionSession.lookup(id)!.value<List<Map<String, dynamic>>?>(
      'voices',
      () async => [
        {'voice_id': 'fixture-a', 'name': 'Teststimme A'},
        {'voice_id': 'fixture-b', 'name': 'Teststimme B'},
      ],
    );
  }
  if (audioGuide) {
    await FirebaseFirestore.instance.collection('users').doc(user.uid).set({
      'activeAvatarGuideId': id,
    }, SetOptions(merge: true));
  }
  final guide = audioGuide || Uri.base.queryParameters.containsKey('guide')
      ? AvatarData.fromMap((await doc.get()).data()!)
      : null;
  runApp(
    ChangeNotifierProvider.value(
      value: localization,
      child: MaterialApp(
        theme: ThemeData.dark().copyWith(
          colorScheme: const ColorScheme.dark(
            primary: AppColors.black,
            secondary: AppColors.black,
          ),
          scaffoldBackgroundColor: AppColors.black,
          extensions: [AppGradients.defaultDark()],
        ),
        onGenerateRoute: (_) => MaterialPageRoute(
          settings: RouteSettings(name: '/avatar-details', arguments: id),
          builder: (_) => Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 430),
              child: AvatarDetailsScreen(guideAvatar: guide),
            ),
          ),
        ),
      ),
    ),
  );
}
