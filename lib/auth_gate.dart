/// Auth Gate - Route Protection
/// Stand: 04.09.2025 - Basierend auf struppi-Implementation
library;

import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'screens/auth_screen.dart';
import 'services/auth_service.dart';
import 'services/owner_start_session.dart';
import 'screens/home_navigation_screen.dart';
import 'web/web_helpers.dart' as web;

class FeedSignInScreen extends StatefulWidget {
  const FeedSignInScreen({
    super.key,
    this.auth,
    this.checkAdminRole,
    this.returnToAvatar = false,
  });
  final FirebaseAuth? auth;
  final Future<bool> Function()? checkAdminRole;
  final bool returnToAvatar;
  @override
  State<FeedSignInScreen> createState() => _FeedSignInState();
}

class _FeedSignInState extends State<FeedSignInScreen> {
  late final _auth = widget.auth ?? FirebaseAuth.instance;
  late final _changes = _auth.authStateChanges().asyncMap((user) async {
    if (user == null || user.isAnonymous) return null;
    try {
      await AuthService.pendingSignIn;
    } catch (_) {
      return null;
    }
    return ownerLoginFor(_auth.currentUser, _auth) == ownerLoginFor(user, _auth)
        ? user
        : null;
  });
  @override
  Widget build(BuildContext context) => StreamBuilder<User?>(
    stream: _changes,
    builder: (context, state) {
      final entry = ModalRoute.settingsOf(context)?.arguments;
      if (state.data == null || state.data!.isAnonymous) {
        return AuthScreen(
          fromFeed: true,
          showForm: true,
          fromGuestLike: entry == AuthScreen.votePrompt,
        );
      }
      final owner = ownerLoginFor(state.data, _auth);
      if (widget.returnToAvatar) {
        // Complete the action that asked for login on the same live avatar.
        if (ModalRoute.isCurrentOf(context) == true) {
          WidgetsBinding.instance.addPostFrameCallback((_) {
            if (context.mounted &&
                ModalRoute.isCurrentOf(context) == true &&
                owner == ownerLoginFor(_auth.currentUser, _auth) &&
                Navigator.canPop(context)) {
              Navigator.pop(context);
            }
          });
        }
        return const SizedBox.shrink();
      }
      if (entry == AuthScreen.discoverySignIn ||
          !Navigator.of(context).canPop()) {
        return HomeNavigationScreen(
          auth: _auth,
          checkAdminRole: widget.checkAdminRole,
          writeMemberAddress: true,
        );
      }
      return HomeNavigationScreen(
        auth: _auth,
        checkAdminRole: widget.checkAdminRole,
        memberDestination: Builder(
          builder: (context) {
            if (ModalRoute.isCurrentOf(context) == true) {
              WidgetsBinding.instance.addPostFrameCallback((_) {
                if (!context.mounted ||
                    ModalRoute.isCurrentOf(context) != true ||
                    owner != ownerLoginFor(_auth.currentUser, _auth)) {
                  return;
                }
                final nav = Navigator.of(context);
                if (nav.canPop()) {
                  nav.pop();
                } else {
                  nav.pushReplacementNamed('/home');
                }
              });
            }
            return const Scaffold(
              body: Center(child: CircularProgressIndicator()),
            );
          },
        ),
      );
    },
  );
}

class AuthGate extends StatefulWidget {
  const AuthGate({
    super.key,
    this.initialTab = 0,
    this.publicLanding = false,
    this.prepareAvatarReturn = false,
    this.publicFeed,
    this.auth,
    this.checkAdminRole,
  });
  final FirebaseAuth? auth;
  final Future<bool> Function()? checkAdminRole;
  final Widget? publicFeed;
  final bool publicLanding;
  final bool prepareAvatarReturn;
  final int initialTab;

  @override
  State<AuthGate> createState() => _AuthGateState();
}

class _AuthGateState extends State<AuthGate> {
  late final _auth = widget.auth ?? FirebaseAuth.instance;
  late final _changes = _auth.authStateChanges();
  OwnerLogin? _homeOwner;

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
        // Signed-in readers can open Favorites before creating their first avatar.
        if (widget.prepareAvatarReturn &&
            ModalRoute.isCurrentOf(context) == false &&
            (user == null || user.isAnonymous)) {
          return const SizedBox.shrink();
        }
        if (user == null || user.isAnonymous) {
          _homeOwner = null;
          if (widget.publicFeed case final feed?) return feed;
          if (web.homeStartLogin != null) web.finishHomeStart();
          return AuthScreen(
            fromFeed: widget.publicLanding || user?.isAnonymous == true,
          );
        }

        if (widget.publicLanding) web.dismissLandingStart();
        if (widget.publicFeed != null ||
            widget.publicLanding && !widget.prepareAvatarReturn) {
          final owner = ownerLoginFor(user, _auth);
          if (owner != _homeOwner) {
            if (ModalRoute.isCurrentOf(context) != true) {
              return const SizedBox.shrink();
            }
            _homeOwner = owner;
          }
        }
        // User ist eingeloggt → direkt zur App navigieren
        return HomeNavigationScreen(
          auth: _auth,
          checkAdminRole: widget.checkAdminRole,
          initialIndex: widget.initialTab,
          prepareAvatarReturn: widget.prepareAvatarReturn,
          writeMemberAddress: widget.publicFeed != null,
        );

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
