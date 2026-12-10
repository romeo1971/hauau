// Browser acceptance entry point for the roles and media created by
// functions/test/fan_videos.test.cjs. It only runs on loopback.
import 'dart:js_interop';
import 'dart:js_interop_unsafe';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_storage/firebase_storage.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'package:sunriza26/services/localization_service.dart';
import 'package:sunriza26/screens/circles_screen.dart';
import 'package:sunriza26/widgets/avatar_fanclub.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  const host = '127.0.0.1', project = 'demo-hauau-circles';
  if (!['localhost', host].contains(Uri.base.host))
    throw StateError('Loopback only');
  globalContext.setProperty(
    '__FIREBASE_DEFAULTS__'.toJS,
    {
      'emulatorHosts': {
        'auth': '$host:19099',
        'storage': '$host:9199',
        'firestore': '$host:8081',
        'functions': '$host:19501',
      },
    }.jsify(),
  );
  await Firebase.initializeApp(
    options: const FirebaseOptions(
      apiKey: 'demo-fanclub',
      appId: '1:123:web:local',
      messagingSenderId: '123',
      projectId: project,
      storageBucket: '$project.appspot.com',
    ),
  );
  FirebaseFirestore.instance.useFirestoreEmulator(host, 8081);
  FirebaseFunctions.instanceFor(
    region: 'us-central1',
  ).useFunctionsEmulator(host, 19501);
  await FirebaseStorage.instance.useStorageEmulator(host, 9199);
  final auth = FirebaseAuth.instance;
  await auth.useAuthEmulator(host, 19099);
  await auth.setPersistence(Persistence.NONE);
  final role = Uri.base.queryParameters['role'];
  if (['fan', 'owner', 'other'].contains(role)) {
    await auth.signInWithEmailAndPassword(
      email: '$role@fanclub.example.invalid',
      password: 'emulator-only-$role',
    );
  } else {
    await auth.signOut();
  }
  final loc = LocalizationService();
  await loc.useLanguageCode('de');
  const aid = 'browser-fanclub';
  runApp(
    ChangeNotifierProvider.value(
      value: loc,
      child: MaterialApp(
        theme: ThemeData.dark(),
        home: Scaffold(
          body: Builder(
            builder: (context) => Center(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text('Lokaler Test · ${role ?? 'Gast'}'),
                  TextButton(
                    onPressed: () => showModalBottomSheet<void>(
                      context: context,
                      isScrollControlled: true,
                      builder: (_) => const AvatarFanclubProfile(
                        name: 'Fanclub-Test',
                        avatarId: aid,
                        photo: null,
                        bio: '',
                      ),
                    ),
                    child: const Text('Fanclub'),
                  ),
                  TextButton(
                    onPressed: () => Navigator.push(
                      context,
                      MaterialPageRoute<void>(
                        builder: (_) => CirclesScreen(
                          avatarId: aid,
                          manage: role == 'owner',
                        ),
                      ),
                    ),
                    child: const Text('Circles'),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    ),
  );
}
