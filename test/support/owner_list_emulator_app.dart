// Normal app routes with an isolated Firebase project and a loopback test login.
import 'dart:js_interop';
import 'dart:js_interop_unsafe';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:flutter/widgets.dart';
import 'package:sunriza26/main.dart' show HauauApp;
import 'package:sunriza26/web/web_helpers.dart' as web;

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  const host = '127.0.0.1';
  // This HTTP/1 emulator also serves long-lived startup worker listeners on
  // 127.0.0.1. Give the app its own connection pool to the same emulator.
  const firestoreHost = 'localhost';
  if (Uri.base.host != host) throw StateError('Loopback only');
  final email = Uri.base.queryParameters['user'];
  final guest = email == 'guest';
  if (email == null ||
      (!guest &&
          !RegExp(
            r'^owner-list-[a-z0-9]+@example\.invalid$',
          ).hasMatch(email))) {
    throw StateError('An isolated test login is required');
  }
  globalContext.setProperty(
    '__FIREBASE_DEFAULTS__'.toJS,
    {
      'emulatorHosts': {
        'auth': '$host:19102',
        'firestore': '$firestoreHost:18102',
        'functions': '$host:18111',
      },
    }.jsify(),
  );
  await Firebase.initializeApp(
    options: const FirebaseOptions(
      apiKey: 'demo-media',
      appId: '1:123:web:demo',
      messagingSenderId: '123',
      projectId: 'demo-hauau-media',
    ),
  );
  await FirebaseAuth.instance.useAuthEmulator(host, 19102);
  FirebaseFirestore.instance.useFirestoreEmulator(firestoreHost, 18102);
  FirebaseFunctions.instance.useFunctionsEmulator(host, 18111);
  final auth = FirebaseAuth.instance;
  final previous = await auth.authStateChanges().first;
  if (guest) {
    if (previous != null) await auth.signOut();
  } else if (previous?.email != email) {
    await auth.signInWithEmailAndPassword(
      email: email,
      password: 'local-owner-list',
    );
  }
  web.recordStartupFirebaseApp();
  runApp(const HauauApp());
}
