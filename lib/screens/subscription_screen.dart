import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../services/localization_service.dart';
import '../services/owner_start_session.dart';
import '../widgets/storage_plan_card.dart';

class SubscriptionScreen extends StatefulWidget {
  const SubscriptionScreen({super.key});

  @override
  State<SubscriptionScreen> createState() => _SubscriptionScreenState();
}

class _SubscriptionScreenState extends State<SubscriptionScreen> {
  late final _accounts = FirebaseAuth.instance.authStateChanges();

  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();
    return Scaffold(
      backgroundColor: Colors.black,
      appBar: AppBar(
        backgroundColor: Colors.black,
        foregroundColor: Colors.white,
        title: Text(loc.t('storage.subscription')),
        leading: IconButton(
          tooltip: MaterialLocalizations.of(context).backButtonTooltip,
          icon: const Icon(Icons.arrow_back),
          onPressed: () {
            final navigator = Navigator.of(context);
            if (navigator.canPop()) {
              navigator.pop();
            } else {
              navigator.pushReplacementNamed('/home');
            }
          },
        ),
      ),
      body: StreamBuilder<User?>(
        stream: _accounts,
        initialData: FirebaseAuth.instance.currentUser,
        builder: (context, account) {
          final user = account.data;
          if (user == null &&
              account.connectionState == ConnectionState.waiting) {
            return const Center(child: CircularProgressIndicator());
          }
          if (user == null || user.isAnonymous) {
            return Center(
              child: FilledButton(
                onPressed: () => Navigator.pushNamed(context, '/sign-in'),
                child: Text(loc.t('auth.login')),
              ),
            );
          }
          return SingleChildScrollView(
            key: ValueKey(ownerLoginFor(user)),
            padding: const EdgeInsets.all(16),
            child: StoragePlanCard(uid: user.uid),
          );
        },
      ),
    );
  }
}
