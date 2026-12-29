import 'dart:async';

import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/widgets.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Public website entry. Account and private avatar access remain independent.
class PasswordGate extends StatefulWidget {
  final Widget child;
  const PasswordGate({super.key, required this.child});

  @override
  State<PasswordGate> createState() => _PasswordGateState();
}

class _PasswordGateState extends State<PasswordGate> {
  @override
  void initState() {
    super.initState();
    if (kIsWeb &&
        (Uri.base.host == 'hauau.de' || Uri.base.host == 'www.hauau.de')) {
      unawaited(_recordPublicEntry());
    }
  }

  // Existing browser startup code reads this site-only flag on the next visit.
  // Never wait for storage before showing the public page.
  Future<void> _recordPublicEntry() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      const key = 'web_password_verified';
      if (prefs.getBool(key) != true) await prefs.setBool(key, true);
    } catch (_) {
      // The public page is also available with browser storage disabled.
    }
  }

  @override
  Widget build(BuildContext context) => widget.child;
}
