// Loopback-only UI for the public/private fixtures in comment_heart_rules.test.cjs.
// Run with demo-hauau-feed Auth + Firestore only. A successful save here
// cannot come from the fallback callable because there is no Functions server.
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_storage/firebase_storage.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'package:sunriza26/services/localization_service.dart';
import 'package:sunriza26/widgets/avatar_bookmark.dart';
import 'package:sunriza26/widgets/avatar_community.dart';
import 'package:sunriza26/screens/avatar_details_screen.dart';
import 'package:sunriza26/theme/app_theme.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  const host = '127.0.0.1';
  if (Uri.base.host != host) throw StateError('Loopback only');
  await Firebase.initializeApp(
    options: const FirebaseOptions(
      apiKey: 'demo-hearts',
      appId: '1:123:web:local',
      messagingSenderId: '123',
      projectId: 'demo-hauau-feed',
      storageBucket: 'demo-hauau-feed.appspot.com',
    ),
  );
  FirebaseFirestore.instance.useFirestoreEmulator(host, 8081);
  FirebaseFunctions.instance.useFunctionsEmulator(host, 19501);
  await FirebaseStorage.instance.useStorageEmulator(host, 19192);
  final auth = FirebaseAuth.instance;
  await auth.useAuthEmulator(host, 19099);
  await auth.setPersistence(Persistence.NONE);
  final role = Uri.base.queryParameters['role'] ?? 'guest';
  final private = Uri.base.queryParameters['private'] == '1';
  final id = private ? 'heart-private' : 'heart-public';
  if (['owner', 'visitor', 'blocked'].contains(role)) {
    await auth.signInWithEmailAndPassword(
      email: 'heart-$role@example.invalid',
      password: 'local-heart-$role',
    );
  } else {
    await auth.signOut();
  }
  final loc = LocalizationService();
  await loc.useLanguageCode('de');
  final details =
      role == 'owner' && Uri.base.queryParameters.containsKey('details');
  runApp(
    ChangeNotifierProvider.value(
      value: loc,
      child: MaterialApp(
        theme: ThemeData.dark().copyWith(
          extensions: [AppGradients.defaultDark()],
        ),
        onGenerateRoute: (_) => MaterialPageRoute(
          settings: RouteSettings(
            name: details ? '/avatar-details' : '/home',
            arguments: id,
          ),
          builder: (_) => details
              ? const Center(
                  child: SizedBox(width: 430, child: AvatarDetailsScreen()),
                )
              : Scaffold(
                  body: CommunityActions(
                    avatarId: id,
                    heading: '$role · $id',
                    bio: '',
                    privateVisitor: private && role != 'owner',
                    privateChat: false,
                    onPanel: (_) {},
                    onComposerReturn: null,
                    timeline: null,
                    socialButton: null,
                    fanclubButton: null,
                    openTimeline: null,
                    openFanclub: null,
                    favorite: AvatarFavoriteButton(
                      id: id,
                      favorites: AvatarFavorites(),
                      onPressed: () async {},
                      signedIn: auth.currentUser != null,
                    ),
                  ),
                ),
        ),
      ),
    ),
  );
}
