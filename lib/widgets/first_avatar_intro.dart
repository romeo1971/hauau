import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../services/language_service.dart';
import '../services/localization_service.dart';
import '../theme/app_theme.dart';

class FirstAvatarIntro extends StatelessWidget {
  const FirstAvatarIntro({super.key, required this.onCreate, this.onReady});

  final VoidCallback onCreate;
  final VoidCallback? onReady;

  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();
    final language = context.watch<LanguageService>();
    if (!language.isReady || !loc.canDisplay(language.languageCode)) {
      return const Center(child: CircularProgressIndicator());
    }
    final ready = onReady;
    if (ready != null) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (context.mounted && ModalRoute.isCurrentOf(context) == true) ready();
      });
    }
    return ColoredBox(
      color: Colors.black,
      child: SafeArea(
        child: Align(
          alignment: Alignment.topCenter,
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(32),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Image.asset(
                  'assets/logo/logo_hauau.png',
                  width: 240,
                  height: 240,
                  fit: BoxFit.contain,
                ),
                const SizedBox(height: 32),
                Text(
                  loc.t('avatars.introTitle'),
                  textAlign: TextAlign.center,
                  style: const TextStyle(
                    color: Colors.white,
                    fontSize: 24,
                    fontWeight: FontWeight.bold,
                  ),
                ),
                const SizedBox(height: 16),
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 16),
                  child: Text(
                    loc.t('avatars.introHint'),
                    textAlign: TextAlign.center,
                    style: const TextStyle(
                      color: Colors.white60,
                      fontSize: 16,
                      height: 1.5,
                    ),
                  ),
                ),
                const SizedBox(height: 88),
                FirstAvatarButton(onPressed: onCreate),
                const SizedBox(height: 24),
                Text(
                  loc.t('avatars.emptySubtitle'),
                  textAlign: TextAlign.center,
                  style: const TextStyle(color: Colors.white54, fontSize: 16),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class FirstAvatarButton extends StatelessWidget {
  const FirstAvatarButton({super.key, required this.onPressed});

  final VoidCallback onPressed;

  @override
  Widget build(BuildContext context) {
    return DecoratedBox(
      decoration: const BoxDecoration(
        shape: BoxShape.circle,
        gradient: LinearGradient(
          colors: [Color(0xFFE91E63), AppColors.lightBlue, Color(0xFF00E5FF)],
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
        ),
      ),
      child: IconButton(
        onPressed: onPressed,
        tooltip: context.watch<LocalizationService>().t('avatars.emptyCta'),
        constraints: const BoxConstraints.tightFor(width: 120, height: 120),
        iconSize: 60,
        color: Colors.white,
        icon: const Icon(Icons.person_add),
      ),
    );
  }
}
