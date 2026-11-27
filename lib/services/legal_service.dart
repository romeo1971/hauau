import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart' show rootBundle;
import '../models/legal_page.dart';
import '../models/hauau_legal_text.dart';

class LegalService {
  final FirebaseFirestore _firestore = FirebaseFirestore.instance;
  final FirebaseAuth _auth = FirebaseAuth.instance;

  // Legal Pages aus Firestore laden
  Future<LegalPage?> getLegalPage(String type) async {
    try {
      final doc = await _firestore.collection('legal_pages').doc(type).get();

      if (doc.exists && doc.data() != null) {
        return LegalPage.fromMap(doc.data()!);
      }
      // Fallback: lokale Assets (assets/legal/<type>.html)
      try {
        final assetPath = 'assets/legal/$type.html';
        final content = await rootBundle.loadString(assetPath);
        final now = DateTime.now().millisecondsSinceEpoch;
        return LegalPage(
          id: type,
          type: type,
          title: _getDefaultTitle(type),
          content: content,
          isHtml: true,
          createdAt: now,
          updatedAt: now,
        );
      } catch (_) {
        // kein Asset vorhanden
      }
      return null;
    } catch (e) {
      debugPrint('Error loading legal page: $e');
      return null;
    }
  }

  // Legal Page speichern (nur für Admins)
  Future<bool> saveLegalPage(LegalPage page) async {
    try {
      final user = _auth.currentUser;
      if (user == null) return false;

      final updatedPage = page.copyWith(
        updatedAt: DateTime.now().millisecondsSinceEpoch,
        createdBy: user.uid,
      );

      await _firestore
          .collection('legal_pages')
          .doc(page.type)
          .set(updatedPage.toMap(), SetOptions(merge: true));

      return true;
    } catch (e) {
      debugPrint('Error saving legal page: $e');
      return false;
    }
  }

  // Prüfen ob User Admin ist (vereinfacht)
  Future<bool> isAdmin() async {
    try {
      final user = _auth.currentUser;
      if (user == null) return false;

      final token = await user.getIdTokenResult();
      return token.claims?['isAdmin'] == true;
    } catch (e) {
      debugPrint('Error checking admin status: $e');
      return false;
    }
  }

  // Default Legal Pages erstellen falls nicht vorhanden
  Future<void> createDefaultLegalPages() async {
    try {
      final types = ['terms', 'imprint', 'privacy'];
      final now = DateTime.now().millisecondsSinceEpoch;

      for (String type in types) {
        final existing = await getLegalPage(type);
        if (existing == null) {
          final defaultPage = LegalPage(
            id: type,
            type: type,
            title: _getDefaultTitle(type),
            content: _getDefaultContent(type),
            isHtml: false,
            createdAt: now,
            updatedAt: now,
            createdBy: _auth.currentUser?.uid,
          );

          await saveLegalPage(defaultPage);
        }
      }
    } catch (e) {
      debugPrint('Error creating default legal pages: $e');
    }
  }

  String _getDefaultTitle(String type) {
    switch (type) {
      case 'terms':
        return 'Allgemeine Geschäftsbedingungen';
      case 'imprint':
        return 'Impressum';
      case 'privacy':
        return 'Datenschutzerklärung';
      default:
        return 'Rechtliche Informationen';
    }
  }

  String _getDefaultContent(String type) {
    switch (type) {
      case 'terms':
        return HauauLegalText.terms;
      case 'imprint':
        return HauauLegalText.imprint;
      case 'privacy':
        return HauauLegalText.privacy;
      default:
        return 'Hier können rechtliche Informationen eingefügt werden.';
    }
  }
}
