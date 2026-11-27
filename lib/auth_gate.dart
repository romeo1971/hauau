/// Auth Gate - Route Protection
/// Stand: 04.09.2025 - Basierend auf struppi-Implementation
library;

import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'screens/auth_screen.dart';
import 'screens/home_navigation_screen.dart';

class AuthGate extends StatefulWidget {
  const AuthGate({super.key});

  @override
  State<AuthGate> createState() => _AuthGateState();
}

class _AuthGateState extends State<AuthGate> {
  late final _auth = FirebaseAuth.instance;
  late final _changes = _auth.authStateChanges();

  @override
  Widget build(BuildContext context) {
    return StreamBuilder<User?>(
      stream: _changes,
      initialData: _auth.currentUser,
      builder: (context, snapshot) {
        if (!snapshot.hasData &&
            snapshot.connectionState == ConnectionState.waiting) {
          // Zeigt einen Ladeindikator, während der Auth-Status geprüft wird
          return Container(
            decoration: const BoxDecoration(
              gradient: LinearGradient(
                begin: Alignment.topCenter,
                end: Alignment.bottomCenter,
                colors: [Color(0xFF000000), Color(0xFF111111)],
              ),
            ),
            child: const Scaffold(
              backgroundColor: Colors.transparent,
              body: Center(
                child: CircularProgressIndicator(
                  valueColor: AlwaysStoppedAnimation<Color>(Color(0xFF00FF94)),
                ),
              ),
            ),
          );
        }

        final user = snapshot.data;
        if (user == null) {
          return const AuthScreen();
        }

        // User ist eingeloggt → direkt zur App navigieren
        return const HomeNavigationScreen();

        /* if (user == null || !user.emailVerified) {
          // Wenn User eingeloggt, aber nicht verifiziert, sofort ausloggen
          if (user != null && !user.emailVerified) {
            FirebaseAuth.instance.signOut();
          }
          // Nicht eingeloggt ODER E-Mail nicht bestätigt: AuthScreen anzeigen
          return const AuthScreen();
        }

        // Nur wenn eingeloggt UND E-Mail bestätigt: WelcomeScreen anzeigen
        return const MainNavigationScreen(); */
      },
    );
  }
}
