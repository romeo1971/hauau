/// Firebase Test Screen für Service-Validierung
/// Stand: 04.09.2025
library;

import '../services/admin_navigation.dart';
import '../services/auth_service.dart';
import '../services/localization_service.dart';
import '../services/owner_start_session.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_storage/firebase_storage.dart';
// RTDB wird in hauau nicht genutzt; Test entfernt, um false positives zu vermeiden.

Future<String> storageReadResult(Future<void> Function() read) async {
  try {
    await read();
    return 'storage.readOk';
  } on FirebaseException catch (error) {
    return switch (error.code.split('/').last) {
      'object-not-found' => 'storage.testMissing',
      'unauthorized' ||
      'unauthenticated' ||
      'permission-denied' => 'storage.readDenied',
      _ => 'storage.readFailed',
    };
  } catch (_) {
    return 'storage.readFailed';
  }
}

class FirebaseTestScreen extends StatefulWidget {
  const FirebaseTestScreen({super.key});

  @override
  State<FirebaseTestScreen> createState() => _FirebaseTestScreenState();
}

class _FirebaseTestScreenState extends State<FirebaseTestScreen> {
  final _owner = currentOwnerLogin();
  late final _users = FirebaseAuth.instance.userChanges();
  late final _role = serverAdminRole();

  bool get _eligible {
    final user = FirebaseAuth.instance.currentUser;
    return _owner != null &&
        currentOwnerLogin() == _owner &&
        user != null &&
        !user.isAnonymous &&
        user.emailVerified &&
        isPrincipalAdminEmail(user.email);
  }

  @override
  Widget build(BuildContext context) => StreamBuilder<User?>(
    stream: _users,
    builder: (context, _) => !_eligible
        ? const Scaffold(body: SafeArea(child: BackButton()))
        : FutureBuilder<bool>(
            future: _role,
            builder: (context, role) => role.data == true && _eligible
                ? _screen(context)
                : const Scaffold(body: SafeArea(child: BackButton())),
          ),
  );

  final List<String> _testResults = [];
  bool _isRunning = false;

  Widget _screen(BuildContext context) {
    return Scaffold(
      backgroundColor: Colors.black,
      appBar: AppBar(
        backgroundColor: Colors.black,
        title: const Text(
          'Firebase Test',
          style: TextStyle(color: Colors.white),
        ),
        leading: IconButton(
          icon: const Icon(Icons.arrow_back, color: Colors.white),
          onPressed: () => Navigator.of(context).pop(),
        ),
      ),
      body: Padding(
        padding: const EdgeInsets.all(16.0),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            ElevatedButton(
              onPressed: _isRunning ? null : _runTests,
              style: ElevatedButton.styleFrom(
                backgroundColor: const Color(0xFF00FF94),
                foregroundColor: Colors.black,
              ),
              child: Text(
                _isRunning ? 'Tests laufen...' : 'Firebase Tests starten',
              ),
            ),
            const SizedBox(height: 20),
            Expanded(
              child: ListView.builder(
                itemCount: _testResults.length,
                itemBuilder: (context, index) {
                  final result = _testResults[index];
                  final isError = result.contains(': ❌');
                  final isSuccess = result.contains(': ✅');

                  return Container(
                    margin: const EdgeInsets.only(bottom: 8),
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(
                      color: isError
                          ? Colors.red.withValues(alpha: 0.1)
                          : isSuccess
                          ? Colors.green.withValues(alpha: 0.1)
                          : Colors.grey.withValues(alpha: 0.1),
                      borderRadius: BorderRadius.circular(8),
                      border: Border.all(
                        color: isError
                            ? Colors.red
                            : isSuccess
                            ? Colors.green
                            : Colors.grey,
                      ),
                    ),
                    child: Text(
                      result,
                      style: TextStyle(
                        color: isError
                            ? Colors.red
                            : isSuccess
                            ? Colors.green
                            : Colors.white,
                        fontFamily: 'monospace',
                        fontSize: 12,
                      ),
                    ),
                  );
                },
              ),
            ),
          ],
        ),
      ),
    );
  }

  Future<void> _runTests() async {
    setState(() {
      _isRunning = true;
      _testResults.clear();
    });

    _addResult('🚀 Firebase Tests gestartet...');

    // Test 1: Firebase Auth
    await _testFirebaseAuth();

    // Test 2: Firestore
    await _testFirestore();

    // Test 3: Firebase Storage
    await _testFirebaseStorage();

    _addResult('🏁 Alle Tests abgeschlossen!');

    if (!mounted) return;
    setState(() {
      _isRunning = false;
    });
  }

  Future<void> _testFirebaseAuth() async {
    try {
      _addResult('🔐 Teste Firebase Auth...');

      final auth = FirebaseAuth.instance;
      _addResult('✅ Firebase Auth initialisiert');

      final user = auth.currentUser;
      if (user != null) {
        _addResult('✅ User eingeloggt: ${user.email}');
      } else {
        _addResult('ℹ️ Kein User eingeloggt');
      }
    } catch (e) {
      _addResult('❌ Firebase Auth Fehler: $e');
    }
  }

  Future<void> _testFirestore() async {
    try {
      _addResult('📊 Teste Firestore...');

      final firestore = FirebaseFirestore.instance;
      _addResult('✅ Firestore initialisiert');

      // Lese eine Avatar-Collection des eingeloggten Nutzers (gemäß Rules erlaubt)
      final uid = FirebaseAuth.instance.currentUser?.uid;
      if (uid == null) {
        _addResult('ℹ️ Kein User eingeloggt – überspringe Avatar-Check');
      } else {
        final query = await firestore
            .collection('avatars')
            .where('userId', isEqualTo: uid)
            .limit(1)
            .get();
        _addResult(
          '✅ Firestore Query erlaubt (avatars, docs=${query.docs.length})',
        );
      }
    } catch (e) {
      _addResult('❌ Firestore Fehler: $e');
    }
  }

  Future<void> _testFirebaseStorage() async {
    if (!mounted || !_eligible) return;
    final labels = context.read<LocalizationService>();
    _addResult('💾 ${labels.t("storage.checkingRead")}');
    final result = await storageReadResult(() async {
      await FirebaseStorage.instance
          .ref()
          .child('test/connection.txt')
          .getMetadata();
    });
    if (!mounted || !_eligible) return;
    _addResult('${result == "storage.readOk" ? "✅" : "❌"} ${labels.t(result)}');
  }

  void _addResult(String result) {
    if (!mounted || !_eligible) return;
    setState(() {
      _testResults.add(
        '${DateTime.now().toIso8601String().substring(11, 19)}: $result',
      );
    });
  }
}
