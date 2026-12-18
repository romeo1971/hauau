import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../services/localization_service.dart';

/// Shown after the directory has confirmed that there are no public profiles.
class HomeDirectoryIntro extends StatelessWidget {
  const HomeDirectoryIntro({
    super.key,
    this.confirmedEmpty = false,
    this.showSignIn = false,
  });
  final bool confirmedEmpty, showSignIn;

  @override
  Widget build(BuildContext context) => Scaffold(
    backgroundColor: Colors.black,
    body: Center(
      child: Column(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          Image.asset(
            'assets/logo/logo_hauau.png',
            width: 240,
            height: 240,
            fit: BoxFit.contain,
          ),
          const SizedBox(height: 32),
          Text(
            context.watch<LocalizationService>().t('avatars.introTitle'),
            style: TextStyle(
              color: Colors.white.withValues(alpha: 0.9),
              fontSize: 24,
              fontWeight: FontWeight.bold,
            ),
            textAlign: TextAlign.center,
          ),
          const SizedBox(height: 16),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 48),
            child: Text(
              context.watch<LocalizationService>().t('avatars.introHint'),
              style: TextStyle(
                color: Colors.white.withValues(alpha: 0.6),
                fontSize: 16,
                height: 1.5,
              ),
              textAlign: TextAlign.center,
            ),
          ),
          const SizedBox(height: 24),
          if (showSignIn)
            IconButton(
              icon: const Icon(Icons.login),
              tooltip: context.watch<LocalizationService>().t(
                'campaignShop.signIn',
              ),
              onPressed: () => Navigator.pushNamed(context, '/sign-in'),
            ),
          Visibility(
            visible: confirmedEmpty,
            maintainState: true,
            maintainSize: true,
            maintainAnimation: true,
            child: Text(
              context.watch<LocalizationService>().t('avatars.publicEmpty'),
              style: TextStyle(
                color: Colors.white.withValues(alpha: 0.4),
                fontSize: 14,
                fontStyle: FontStyle.italic,
              ),
              textAlign: TextAlign.center,
            ),
          ),
        ],
      ),
    ),
  );
}
