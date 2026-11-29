import 'dart:async';

import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';

import '../services/avatar_section_session.dart';

import '../services/owner_start_session.dart';

/// Keeps a route's local fields and players tied to the login that opened it.
class AccountSessionView extends StatefulWidget {
  const AccountSessionView({
    super.key,
    required this.child,
    this.ownerAvatarId,
  });

  final String? ownerAvatarId;

  final Widget child;

  @override
  State<AccountSessionView> createState() => _AccountSessionViewState();
}

class _AccountSessionViewState extends State<AccountSessionView> {
  late final _sessions = FirebaseAuth.instance
      .authStateChanges()
      .map((user) => ownerLoginFor(user))
      .distinct();

  @override
  Widget build(BuildContext context) => StreamBuilder<OwnerLogin?>(
    stream: _sessions,
    initialData: currentOwnerLogin(),
    builder: (context, snapshot) => KeyedSubtree(
      key: ValueKey(snapshot.data),
      child: widget.ownerAvatarId == null || widget.ownerAvatarId!.isEmpty
          ? widget.child
          : _OwnedAvatar(
              key: ValueKey(widget.ownerAvatarId),
              id: widget.ownerAvatarId!,
              child: widget.child,
            ),
    ),
  );
}

class _OwnedAvatar extends StatefulWidget {
  const _OwnedAvatar({super.key, required this.id, required this.child});
  final String id;
  final Widget child;
  @override
  State<_OwnedAvatar> createState() => _OwnedAvatarState();
}

class _OwnedAvatarState extends State<_OwnedAvatar> {
  late final _visit = AvatarSectionSession.forCurrentOwner(widget.id);
  StreamSubscription<void>? _closed;
  bool? _allowed;
  @override
  void initState() {
    super.initState();
    final visit = _visit;
    if (visit == null) {
      _allowed = false;
      return;
    }
    _closed = visit.closed.listen((_) {
      if (mounted) setState(() => _allowed = false);
    });
    if (visit.hasLiveOwner) {
      _allowed = true;
      return;
    }
    AvatarSectionSession.avatar(widget.id).then(
      (_) {
        if (mounted) setState(() => _allowed = visit.hasLiveOwner);
      },
      onError: (Object _) {
        if (mounted) setState(() => _allowed = false);
      },
    );
  }

  @override
  void dispose() {
    _closed?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (_allowed == true) return widget.child;
    return Scaffold(
      appBar: AppBar(),
      body: Center(
        child: _allowed == null
            ? const CircularProgressIndicator()
            : const Icon(Icons.lock_outline),
      ),
    );
  }
}
