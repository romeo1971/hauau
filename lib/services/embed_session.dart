import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:flutter/foundation.dart' show kIsWeb;

/// null is a normal launch. An invalid embed stays in the unavailable state.
String? avatarEmbedId(Uri location) {
  final path = location.pathSegments;
  final target = path.firstOrNull == 'embed'
      ? location
      : Uri.tryParse(location.fragment);
  if (target == null || target.pathSegments.firstOrNull != 'embed') {
    return null;
  }
  final query =
      target.queryParametersAll['avatarId'] ??
      location.queryParametersAll['avatarId'];
  final id = switch (target.pathSegments) {
    ['embed', final id] => id,
    ['embed'] => query?.length == 1 ? query!.single : '',
    _ => '',
  };
  return id.length > 1500 || id.contains('/') ? '' : id.trim();
}

/// Keep guest calls, checkout and Auth listeners separate from the user's
/// hauau tab, including when both frames share the same origin and storage.
abstract final class EmbedSession {
  static final avatarId = kIsWeb ? avatarEmbedId(Uri.base) : null;
  static bool get active => avatarId != null;
  static const _name = 'hauau-embed-guest';

  static Future<void> initialize(FirebaseOptions options) async {
    if (!active) return;
    await Firebase.initializeApp(name: _name, options: options);
  }

  static FirebaseAuth get auth => active
      ? FirebaseAuth.instanceFor(app: Firebase.app(_name))
      : FirebaseAuth.instance;

  static FirebaseFunctions get functions => active
      ? FirebaseFunctions.instanceFor(app: Firebase.app(_name))
      : FirebaseFunctions.instance;

  static FirebaseFirestore get firestore => active
      ? FirebaseFirestore.instanceFor(app: Firebase.app(_name))
      : FirebaseFirestore.instance;
}
