import 'dart:convert';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'avatar_training_service.dart';
import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

/// Modal.com Dynamics Service
/// GPU-basierte LivePortrait Avatar-Animation
class DynamicsServiceModal {
  // Modal.com Backend URL (deployed)
  static const String BACKEND_URL =
      'https://romeo1971--sunriza-dynamics-api-generate-dynamics.modal.run';

  /// Generiert Dynamics-Video für einen Avatar
  ///
  /// [avatarId] - Firestore Avatar Document ID
  /// [dynamicsId] - Name der Dynamics (z.B. 'basic', 'lachen', 'sprechen')
  /// [parameters] - Optional: Custom Parameter für LivePortrait
  ///
  /// Returns: Video URL in Firebase Storage
  ///
  /// Throws: Exception bei Fehler
  static Future<String> generateDynamics({
    required String avatarId,
    String dynamicsId = 'basic',
    Map<String, dynamic>? parameters,
    int maxCredits = 0,
  }) async {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) throw StateError('Sign in first');
    final until = DateTime.now().add(const Duration(minutes: 10));
    do {
      final state = await AvatarTrainingService.generate(
        uid: uid,
        avatarId: avatarId,
        service: 'dynamics',
        dynamicsId: dynamicsId,
        maxCredits: maxCredits,
        parameters: parameters,
      );
      if (state['status'] == 'ready') {
        final avatar = await FirebaseFirestore.instance
            .collection('avatars')
            .doc(avatarId)
            .get();
        final ready = avatar.data()?['dynamics']?[dynamicsId];
        return ready['idleVideoUrl'] as String;
      }
      if (state['status'] == 'refunded') {
        throw StateError('Dynamics generation failed');
      }
      await Future<void>.delayed(const Duration(seconds: 5));
    } while (DateTime.now().isBefore(until));
    throw StateError('Dynamics generation pending');
  }

  /// Health Check - prüft ob Backend erreichbar ist
  static Future<bool> healthCheck() async {
    try {
      final healthUrl = BACKEND_URL.replaceAll(
        'api-generate-dynamics',
        'health',
      );

      final response = await http
          .get(Uri.parse(healthUrl))
          .timeout(const Duration(seconds: 5));

      if (response.statusCode == 200) {
        final data = jsonDecode(response.body);
        return data['status'] == 'healthy';
      }
      return false;
    } catch (e) {
      debugPrint('⚠️ Health Check fehlgeschlagen: $e');
      return false;
    }
  }

  /// Geschätzte Generierungszeit in Sekunden
  /// Mit GPU: ~30-60 Sekunden
  static int estimatedDuration({int sourceMaxDim = 1600}) {
    // GPU: Sehr schnell!
    if (sourceMaxDim <= 512) return 20;
    if (sourceMaxDim <= 1024) return 30;
    if (sourceMaxDim <= 1600) return 45;
    return 60; // 2048+
  }
}
