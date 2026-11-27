import 'package:firebase_auth/firebase_auth.dart';

Future<Map<String, String>> firebaseJsonHeaders() async {
  final token = await FirebaseAuth.instance.currentUser?.getIdToken();
  if (token == null || token.isEmpty)
    throw StateError('Firebase sign-in required');
  return {'Content-Type': 'application/json', 'Authorization': 'Bearer $token'};
}
