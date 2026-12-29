/// Auth Screen für Login/Registration
/// Stand: 04.09.2025 - Basierend auf struppi-Implementation
library;

import 'dart:async';

import 'package:flutter/material.dart';
import '../web/web_helpers.dart'
    show BrowserTextSelection, GuestLanding, homeLoginForm;
import 'package:flutter/foundation.dart'
    show kIsWeb, defaultTargetPlatform, TargetPlatform;
import 'package:firebase_auth/firebase_auth.dart' hide EmailAuthProvider;
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../widgets/custom_text_field.dart';
import '../models/avatar_data.dart';
import '../widgets/guest_avatar_discovery.dart';
import '../theme/app_theme.dart';
import '../theme/app_layout.dart';
import '../services/auth_service.dart';
import '../services/language_service.dart';
import '../services/localization_service.dart';
import 'language_screen.dart';

class AuthScreen extends StatefulWidget {
  const AuthScreen({
    super.key,
    this.fromFeed = false,
    this.fromGuestLike = false,
    this.showForm = false,
    this.onClose,
  });
  final bool fromFeed;
  final bool fromGuestLike;
  final bool showForm;
  final VoidCallback? onClose;
  static const votePrompt = 'feed.signInToLike';
  static const avatarMenuEntry = 'avatar-menu';
  static const discoverySignIn = 'explore-menu';

  static Future<void> showAvatarSignIn(
    BuildContext context, {
    bool forHeart = false,
  }) async {
    if (ModalRoute.isCurrentOf(context) != true) return;
    await Navigator.of(
      context,
    ).pushNamed('/sign-in', arguments: forHeart ? votePrompt : avatarMenuEntry);
  }

  @override
  State<AuthScreen> createState() => _AuthScreenState();
}

class _AuthScreenState extends State<AuthScreen> {
  final _emailController = TextEditingController();
  final _passwordController = TextEditingController();
  final _introSelection = BrowserTextSelection();
  final _submitting = ValueNotifier<bool>(false);
  final _sendingReset = ValueNotifier<bool>(false);
  bool get _isLoading => _submitting.value;
  String? _formError;
  ModalRoute<void>? _authDialog;
  var _isAuthenticating = false; // Flag: Verhindert Dialog nach Login
  bool _pwaHintScheduled = false;

  // GoogleSignIn wird über AuthService genutzt
  final AuthService _authService = AuthService();
  StreamSubscription<User?>? _authSubscription;
  GuestAvatarDiscovery? _discovery;
  StreamSubscription<List<AvatarData>?>? _discoveryUpdates;
  Completer<void>? _firstDiscoveryPage;
  bool _inDiscovery = false;

  Future<void> _openDiscovery() async {
    if (_inDiscovery || ModalRoute.isCurrentOf(context) != true) return;
    _inDiscovery = true;
    try {
      final visit = _discovery;
      final firstPage = _firstDiscoveryPage;
      // Keep the landing visible on an early tap. Its existing subscription
      // supplies the cards, an empty page or an error for Explore to show.
      if (kIsWeb &&
          firstPage != null &&
          !firstPage.isCompleted &&
          visit?.pages.initialData == null) {
        await firstPage.future;
        if (!mounted ||
            !identical(visit, _discovery) ||
            ModalRoute.isCurrentOf(context) != true ||
            FirebaseAuth.instance.currentUser?.isAnonymous == false) {
          return;
        }
      }
      await Navigator.pushNamed(context, '/explore', arguments: visit);
    } finally {
      _inDiscovery = false;
    }
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (widget.showForm ||
        ModalRoute.isCurrentOf(context) != true ||
        FirebaseAuth.instance.currentUser?.isAnonymous == false ||
        _discovery != null) {
      return;
    }
    final visit = _discovery = GuestAvatarDiscovery();
    final firstPage = _firstDiscoveryPage = Completer<void>();
    _discoveryUpdates = visit.pages.results.listen(
      (cards) {
        if (mounted && identical(visit, _discovery)) {
          if (cards != null && !firstPage.isCompleted) firstPage.complete();
          visit.prepare(context, cards);
        }
      },
      onError: (Object _) {
        if (mounted && identical(visit, _discovery)) {
          if (!firstPage.isCompleted) firstPage.complete();
          visit.prepare(context, null);
        }
      },
    );
  }

  void _releaseDiscovery() {
    final firstPage = _firstDiscoveryPage;
    _firstDiscoveryPage = null;
    if (firstPage != null && !firstPage.isCompleted) firstPage.complete();
    _discoveryUpdates?.cancel();
    _discoveryUpdates = null;
    _discovery?.dispose();
    _discovery = null;
  }

  @override
  void initState() {
    super.initState();
    if (widget.showForm) homeLoginForm(opened: true);
    if (widget.onClose == null) _initializeLanguage();
    // Schließt jedes offene Auth-Dialog-Fenster sofort, sobald ein User eingeloggt ist
    _authSubscription = FirebaseAuth.instance.authStateChanges().listen((
      User? user,
    ) {
      if (user != null && !user.isAnonymous) _releaseDiscovery();
      if (!mounted || (widget.fromFeed && AuthService.pendingSignIn != null)) {
        return;
      }
      if (user != null && (!widget.fromFeed || !user.isAnonymous)) {
        if (!_isLoading && ModalRoute.isCurrentOf(context) != true) return;
        // Alle offenen Dialoge schließen und Auth-UI blockieren
        _closeAuthDialogs();
        setState(() => _isAuthenticating = true);
      }
    });
    if (!widget.showForm) _maybeShowPwaHint();
  }

  void _closeAuthDialogs() {
    widget.onClose?.call();
    final dialog = _authDialog;
    if (dialog != null && dialog.isActive) {
      dialog.navigator!.removeRoute(dialog);
    }
  }

  // An embedded landing page uses its own selected locale. Opening the form
  // must not change the app-wide language preference.
  String? get _registrationLanguage => widget.onClose == null
      ? context.read<LanguageService>().languageCode
      : context.read<LocalizationService>().activeCode;

  // Device-Locale als Startsprache setzen (falls noch keine gesetzt)
  void _initializeLanguage() {
    final languageService = context.read<LanguageService>();
    if (languageService.languageCode == null ||
        languageService.languageCode!.isEmpty) {
      // Device-Locale auslesen
      final deviceLocale = WidgetsBinding.instance.platformDispatcher.locale;
      final languageCode = deviceLocale.languageCode; // z.B. "de", "en", "fr"

      // Unterstützte Sprachen prüfen und setzen
      const supportedLanguages = [
        'ar',
        'bn',
        'cs',
        'da',
        'de',
        'el',
        'en',
        'es',
        'fa',
        'fi',
        'fr',
        'hi',
        'hu',
        'id',
        'it',
        'he',
        'ja',
        'ko',
        'mr',
        'ms',
        'nl',
        'no',
        'pa',
        'pl',
        'pt',
        'ro',
        'ru',
        'sv',
        'te',
        'th',
        'tr',
        'uk',
        'ur',
        'vi',
        'zh',
      ];

      if (supportedLanguages.contains(languageCode)) {
        languageService.setLanguage(languageCode);
      } else {
        languageService.setLanguage('en'); // Fallback: Englisch
      }
    }
  }

  Future<void> _maybeShowPwaHint() async {
    if (_pwaHintScheduled || !kIsWeb) return;
    // Fokus: iOS Safari / Mobile-Browser
    if (defaultTargetPlatform != TargetPlatform.iOS) return;
    _pwaHintScheduled = true;
    try {
      final prefs = await SharedPreferences.getInstance();
      final dismissed = prefs.getBool('pwa_hint_dismissed') ?? false;
      if (dismissed || !mounted) return;
      // Kleiner Delay, damit der Screen steht
      await Future.delayed(const Duration(milliseconds: 800));
      if (!mounted) return;
      await showDialog<void>(
        context: context,
        barrierDismissible: true,
        builder: (ctx) {
          return Dialog(
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(20),
            ),
            insetPadding: const EdgeInsets.symmetric(
              horizontal: 32,
              vertical: 24,
            ),
            child: Padding(
              padding: const EdgeInsets.all(20),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text(
                    'Besser als im Browser',
                    style: TextStyle(fontSize: 18, fontWeight: FontWeight.w600),
                  ),
                  const SizedBox(height: 8),
                  const Text(
                    'Füge hauau einmal deinem Homescreen hinzu, dann läuft die App ohne Safari-Leiste im Vollbild.',
                    style: TextStyle(fontSize: 14, height: 1.4),
                  ),
                  const SizedBox(height: 12),
                  const Text(
                    '1. Tippe unten auf das Teilen-Symbol.\n'
                    '2. Wähle „Zum Home-Bildschirm“ (nur einmal nötig).\n'
                    '3. Öffne hauau danach immer über das Icon.',
                    style: TextStyle(fontSize: 13, height: 1.5),
                  ),
                  const SizedBox(height: 18),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.end,
                    children: [
                      TextButton(
                        onPressed: () {
                          Navigator.of(ctx).pop();
                        },
                        child: const Text('Später'),
                      ),
                      const SizedBox(width: 8),
                      ElevatedButton(
                        onPressed: () {
                          Navigator.of(ctx).pop();
                        },
                        style: ElevatedButton.styleFrom(
                          backgroundColor: AppColors.accentGreenDark,
                          foregroundColor: Colors.black,
                        ),
                        child: const Text('Verstanden'),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          );
        },
      );
      await prefs.setBool('pwa_hint_dismissed', true);
    } catch (_) {
      // Bei Fehlern einfach keine Hint anzeigen
    }
  }

  @override
  void dispose() {
    if (widget.showForm) _endHomeLoginForm();
    _introSelection.update(null);
    _releaseDiscovery();
    _authSubscription?.cancel();
    // Firebase may replace the landing screen before the popup future settles.
    final dialog = _authDialog;
    if (dialog != null && dialog.isActive) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (dialog.isActive) dialog.navigator!.removeRoute(dialog);
      });
    }
    _submitting.dispose();
    _sendingReset.dispose();
    _emailController.dispose();
    _passwordController.dispose();
    super.dispose();
  }

  // Flag-Emoji für Sprachcode
  String _getFlagEmoji(String? languageCode) {
    const Map<String, String> flags = {
      'ar': '🇸🇦', // Arabisch → Saudi-Arabien
      'bn': '🇧🇩', // Bangla → Bangladesch
      'cs': '🇨🇿', // Tschechisch → Tschechien
      'da': '🇩🇰', // Dänisch → Dänemark
      'de': '🇩🇪', // Deutsch → Deutschland
      'el': '🇬🇷', // Griechisch → Griechenland
      'en': '🇬🇧', // Englisch → UK
      'es': '🇪🇸', // Spanisch → Spanien
      'fa': '🇮🇷', // Persisch → Iran
      'fi': '🇫🇮', // Finnisch → Finnland
      'fr': '🇫🇷', // Französisch → Frankreich
      'hi': '🇮🇳', // Hindi → Indien
      'hu': '🇭🇺', // Ungarisch → Ungarn
      'id': '🇮🇩', // Indonesisch → Indonesien
      'it': '🇮🇹', // Italienisch → Italien
      'he': '🇮🇱', // Hebräisch → Israel
      'ja': '🇯🇵', // Japanisch → Japan
      'ko': '🇰🇷', // Koreanisch → Südkorea
      'mr': '🇮🇳', // Marathi → Indien
      'ms': '🇲🇾', // Malaiisch → Malaysia
      'nl': '🇳🇱', // Niederländisch → Niederlande
      'no': '🇳🇴', // Norwegisch → Norwegen
      'pa': '🇮🇳', // Punjabi → Indien
      'pl': '🇵🇱', // Polnisch → Polen
      'pt': '🇵🇹', // Portugiesisch → Portugal
      'ro': '🇷🇴', // Rumänisch → Rumänien
      'ru': '🇷🇺', // Russisch → Russland
      'sv': '🇸🇪', // Schwedisch → Schweden
      'te': '🇮🇳', // Telugu → Indien
      'th': '🇹🇭', // Thai → Thailand
      'tl': '🇵🇭',
      'tr': '🇹🇷', // Türkisch → Türkei
      'uk': '🇺🇦', // Ukrainisch → Ukraine
      'ur': '🇵🇰', // Urdu → Pakistan
      'vi': '🇻🇳', // Vietnamesisch → Vietnam
      'zh': '🇨🇳', // Chinesisch → China
      'zh-Hans': '🇨🇳',
      'zh-Hant': '🇹🇼',
    };
    return flags[languageCode] ?? '🇬🇧'; // Default: UK
  }

  // Auth-Dialog (Login/Registrierung in einem)
  Future<void> _showAuthDialog({bool isLogin = true}) async {
    // NICHT öffnen wenn bereits eingeloggt!
    final user = FirebaseAuth.instance.currentUser;
    if (_isAuthenticating ||
        (user != null && (!widget.fromFeed || !user.isAnonymous))) {
      return;
    }

    if (_authDialog?.isActive == true || _isLoading) return;
    _formError = null;
    final buildForm = _authForm(isLogin: isLogin);
    homeLoginForm(opened: true);
    try {
      await showDialog<void>(
        context: context,
        useSafeArea: false,
        builder: (dialogContext) {
          _authDialog = ModalRoute.of<void>(dialogContext);
          return buildForm(dialogContext);
        },
      );
    } finally {
      _endHomeLoginForm();
    }
  }

  void _endHomeLoginForm() => homeLoginForm(
    opened: false,
    signedIn: FirebaseAuth.instance.currentUser?.isAnonymous == false,
  );

  late final _routeForm = _authForm(isLogin: true);

  WidgetBuilder _authForm({required bool isLogin}) {
    final gradients = Theme.of(context).extension<AppGradients>()!;
    final loc = Provider.of<LocalizationService>(context, listen: false);
    final formKey = GlobalKey<FormState>();
    bool currentIsLogin = isLogin;

    _emailController.clear();
    _passwordController.clear();
    bool isEmailValid = false;
    bool isPasswordValid = false;
    Widget buildForm(BuildContext context) => StatefulBuilder(
      builder: (dialogContext, setDialogState) {
        // Language Keys
        final loginText = loc.t('auth.login');
        final registerText = loc.t('auth.register');
        final emailText = loc.t('auth.email');
        final passwordText = loc.t('auth.password');
        final emailErrorText = loc.t('auth.emailValidError');
        final passwordErrorText = loc.t('auth.passwordLengthError');
        final orText = loc.t('auth.or');
        final googleSignInText = loc.t('auth.googleSignIn');
        final passwordForgotText = loc.t('auth.passwordForgot');
        final noAccountText = loc.t('auth.noAccount');
        final hasAccountText = loc.t('auth.hasAccount');

        return Dialog(
          backgroundColor: const Color(0xFF111111),
          insetPadding: EdgeInsets.zero,
          shape: const RoundedRectangleBorder(borderRadius: BorderRadius.zero),
          child: SizedBox(
            width: MediaQuery.of(dialogContext).size.width,
            height: MediaQuery.of(dialogContext).size.height,
            child: Stack(
              children: [
                // Scrollbarer Inhalt mit Content Wrapper
                Center(
                  child: ConstrainedBox(
                    constraints: BoxConstraints(
                      minWidth: 300,
                      maxWidth: AppLayout.maxContentWidth,
                    ),
                    child: SingleChildScrollView(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 24,
                        vertical: 60,
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          // Title
                          Center(
                            child: ShaderMask(
                              shaderCallback: (bounds) =>
                                  gradients.magentaBlue.createShader(bounds),
                              child: Text(
                                currentIsLogin ? loginText : registerText,
                                style: const TextStyle(
                                  color: Colors.white,
                                  fontWeight: FontWeight.w700,
                                  fontSize: 32,
                                ),
                              ),
                            ),
                          ),
                          if (widget.fromGuestLike) ...[
                            const SizedBox(height: 12),
                            Text(
                              loc.t(AuthScreen.votePrompt),
                              textAlign: TextAlign.center,
                              style: Theme.of(
                                dialogContext,
                              ).textTheme.titleMedium,
                            ),
                          ],
                          const SizedBox(height: 40),
                          // Form Content
                          Form(
                            key: formKey,
                            child: Column(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                // Email TextField
                                CustomTextField(
                                  label: emailText,
                                  controller: _emailController,
                                  keyboardType: TextInputType.emailAddress,
                                  validator: (value) {
                                    if (value == null ||
                                        value.trim().isEmpty ||
                                        !value.contains('@')) {
                                      return emailErrorText;
                                    }
                                    return null;
                                  },
                                  onChanged: (value) {
                                    setDialogState(() {
                                      isEmailValid =
                                          value.contains('@') &&
                                          value.trim().isNotEmpty;
                                    });
                                  },
                                ),
                                const SizedBox(height: 16),

                                // Password TextField
                                CustomTextField(
                                  label: passwordText,
                                  controller: _passwordController,
                                  obscureText: true,
                                  validator: (value) {
                                    if (value == null ||
                                        value.trim().length < 6) {
                                      return passwordErrorText;
                                    }
                                    return null;
                                  },
                                  onChanged: (value) {
                                    setDialogState(() {
                                      isPasswordValid =
                                          value.trim().length >= 6;
                                    });
                                  },
                                ),
                                const SizedBox(height: 24),

                                if (_formError != null)
                                  Padding(
                                    padding: const EdgeInsets.only(bottom: 12),
                                    child: Text(
                                      _formError!,
                                      style: TextStyle(
                                        color: Theme.of(
                                          dialogContext,
                                        ).colorScheme.error,
                                      ),
                                    ),
                                  ),

                                // Loading Indicator
                                if (_isLoading)
                                  ShaderMask(
                                    shaderCallback: (bounds) => gradients
                                        .magentaBlue
                                        .createShader(bounds),
                                    child: const CircularProgressIndicator(
                                      valueColor: AlwaysStoppedAnimation<Color>(
                                        Colors.white,
                                      ),
                                    ),
                                  ),

                                // Submit Button
                                if (!_isLoading)
                                  Container(
                                    width: double.infinity,
                                    height: 52,
                                    decoration: BoxDecoration(
                                      color: (isEmailValid && isPasswordValid)
                                          ? Colors.white
                                          : Colors.white.withValues(alpha: 0.2),
                                      borderRadius: BorderRadius.circular(12),
                                      border: Border.all(
                                        color: Colors.white.withValues(
                                          alpha: 0.3,
                                        ),
                                        width: 1,
                                      ),
                                    ),
                                    child: ElevatedButton(
                                      onPressed:
                                          (isEmailValid && isPasswordValid)
                                          ? () {
                                              if (formKey.currentState!
                                                  .validate()) {
                                                if (currentIsLogin) {
                                                  _submitLogin();
                                                } else {
                                                  _submitRegistration();
                                                }
                                              }
                                            }
                                          : null,
                                      style: ElevatedButton.styleFrom(
                                        backgroundColor: Colors.transparent,
                                        shadowColor: Colors.transparent,
                                        shape: RoundedRectangleBorder(
                                          borderRadius: BorderRadius.circular(
                                            12,
                                          ),
                                        ),
                                      ),
                                      child: (isEmailValid && isPasswordValid)
                                          ? ShaderMask(
                                              shaderCallback: (bounds) =>
                                                  gradients.magentaBlue
                                                      .createShader(bounds),
                                              child: Text(
                                                currentIsLogin
                                                    ? loginText
                                                    : registerText,
                                                style: const TextStyle(
                                                  color: Colors.white,
                                                  fontSize: 16,
                                                  fontWeight: FontWeight.w700,
                                                ),
                                              ),
                                            )
                                          : Text(
                                              currentIsLogin
                                                  ? loginText
                                                  : registerText,
                                              style: TextStyle(
                                                color: Colors.white.withValues(
                                                  alpha: 0.5,
                                                ),
                                                fontSize: 16,
                                                fontWeight: FontWeight.w700,
                                              ),
                                            ),
                                    ),
                                  ),

                                const SizedBox(height: 16),

                                // Toggle zwischen Login/Registrierung
                                if (!_isLoading)
                                  TextButton(
                                    onPressed: () {
                                      setDialogState(() {
                                        currentIsLogin = !currentIsLogin;
                                      });
                                    },
                                    style: TextButton.styleFrom(
                                      overlayColor: Colors.transparent,
                                    ),
                                    child: ShaderMask(
                                      shaderCallback: (bounds) => gradients
                                          .magentaBlue
                                          .createShader(bounds),
                                      child: Text(
                                        currentIsLogin
                                            ? noAccountText
                                            : hasAccountText,
                                        style: const TextStyle(
                                          color: Colors.white,
                                          fontWeight: FontWeight.w600,
                                          height: 1.4,
                                        ),
                                      ),
                                    ),
                                  ),

                                const SizedBox(height: 16),

                                // Divider
                                Row(
                                  children: [
                                    const Expanded(
                                      child: Divider(
                                        color: Color(0xFF333333),
                                        thickness: 1,
                                      ),
                                    ),
                                    Padding(
                                      padding: const EdgeInsets.symmetric(
                                        horizontal: 12.0,
                                      ),
                                      child: Text(
                                        orText,
                                        style: const TextStyle(
                                          color: Color(0xFFAAAAAA),
                                          fontWeight: FontWeight.w700,
                                          fontSize: 12,
                                        ),
                                      ),
                                    ),
                                    const Expanded(
                                      child: Divider(
                                        color: Color(0xFF333333),
                                        thickness: 1,
                                      ),
                                    ),
                                  ],
                                ),

                                const SizedBox(height: 16),

                                // Google Sign-In Button
                                if (!_isLoading)
                                  Container(
                                    width: double.infinity,
                                    height: 52,
                                    decoration: BoxDecoration(
                                      gradient: gradients.magentaBlue,
                                      borderRadius: BorderRadius.circular(12),
                                    ),
                                    child: Container(
                                      margin: const EdgeInsets.all(2),
                                      decoration: BoxDecoration(
                                        color: const Color(0xFF111111),
                                        borderRadius: BorderRadius.circular(10),
                                      ),
                                      child: ElevatedButton.icon(
                                        icon: const Icon(
                                          Icons.login,
                                          color: Colors.white,
                                        ),
                                        label: Text(
                                          googleSignInText,
                                          style: const TextStyle(
                                            color: Colors.white,
                                            fontSize: 16,
                                            fontWeight: FontWeight.w600,
                                          ),
                                        ),
                                        onPressed: _isLoading
                                            ? null
                                            : _handleGoogleSignIn,
                                        style: ElevatedButton.styleFrom(
                                          backgroundColor: Colors.transparent,
                                          shadowColor: Colors.transparent,
                                          shape: RoundedRectangleBorder(
                                            borderRadius: BorderRadius.circular(
                                              10,
                                            ),
                                          ),
                                        ),
                                      ),
                                    ),
                                  ),

                                const SizedBox(height: 16),

                                // Password Reset Button (nur bei Login) oder Platzhalter
                                TextButton(
                                  onPressed:
                                      currentIsLogin &&
                                          !_isLoading &&
                                          !_sendingReset.value
                                      ? () {
                                          final route = ModalRoute.of(
                                            dialogContext,
                                          );
                                          if (route?.isCurrent != true ||
                                              _sendingReset.value) {
                                            return;
                                          }
                                          if (!widget.showForm) {
                                            Navigator.of(dialogContext).pop();
                                          }
                                          _showPasswordResetDialog();
                                        }
                                      : null,
                                  style: TextButton.styleFrom(
                                    overlayColor: Colors.transparent,
                                  ),
                                  child: Text(
                                    currentIsLogin ? passwordForgotText : '',
                                    style: TextStyle(
                                      color: currentIsLogin
                                          ? const Color(0xFF888888)
                                          : Colors.transparent,
                                      fontWeight: FontWeight.w500,
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
                // Close Button oben rechts
                Positioned(
                  top: 0,
                  right: 0,
                  child: SafeArea(
                    child: Padding(
                      padding: const EdgeInsets.all(16.0),
                      child: IconButton(
                        tooltip: MaterialLocalizations.of(
                          dialogContext,
                        ).closeButtonLabel,
                        onPressed: widget.onClose != null && _isLoading
                            ? null
                            : widget.onClose ??
                                  () {
                                    final navigator = Navigator.of(
                                      dialogContext,
                                    );
                                    if (navigator.canPop()) {
                                      navigator.pop();
                                    } else {
                                      navigator.pushReplacementNamed('/');
                                    }
                                  },
                        style: IconButton.styleFrom(
                          fixedSize: const Size.square(48),
                          backgroundColor: Colors.black.withValues(alpha: 0.5),
                          foregroundColor: Colors.white,
                        ),
                        icon: const Icon(Icons.close, size: 28),
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
        );
      },
    );
    return (context) => ListenableBuilder(
      listenable: Listenable.merge([_submitting, _sendingReset]),
      builder: (context, _) => buildForm(context),
    );
  }

  void _submitLogin() async {
    if (_isLoading) return;
    _formError = null;
    _submitting.value = true;

    try {
      await _authService.signInWithEmailAndPassword(
        email: _emailController.text.trim(),
        password: _passwordController.text,
      );

      // Dialog schließen nach erfolgreichem Login
      if (mounted) {
        // Schließe ALLE offenen Dialoge
        _closeAuthDialogs();
        setState(() => _isAuthenticating = true);
      }
    } on FirebaseAuthException catch (error) {
      if (mounted) {
        final loc = Provider.of<LocalizationService>(context, listen: false);

        String errorMessage;
        switch (error.code) {
          case 'email-not-verified':
            errorMessage = loc.t('seller.verifyAccountEmail');
            break;
          case 'invalid-email':
            errorMessage = loc.t('auth.errorInvalidEmail');
            break;
          case 'user-disabled':
            errorMessage = loc.t('auth.errorUserDisabled');
            break;
          case 'user-not-found':
            errorMessage = loc.t('auth.errorUserNotFound');
            break;
          case 'wrong-password':
            errorMessage = loc.t('auth.errorWrongPassword');
            break;
          case 'invalid-credential':
            errorMessage = loc.t('auth.errorInvalidCredential');
            break;
          case 'too-many-requests':
            errorMessage = loc.t('auth.errorTooManyRequests');
            break;
          case 'network-request-failed':
            errorMessage = loc.t('auth.errorNetworkFailed');
            break;
          default:
            errorMessage = loc.t('auth.errorDefault');
        }

        _formError = errorMessage;
      }
    } catch (_) {
      if (mounted) {
        _formError = context.read<LocalizationService>().t('auth.errorDefault');
      }
    } finally {
      if (mounted) _submitting.value = false;
    }
  }

  void _submitRegistration() async {
    if (_isLoading) return;
    _formError = null;
    _submitting.value = true;

    try {
      await _authService.createUserWithEmailAndPassword(
        email: _emailController.text.trim(),
        password: _passwordController.text,
        registrationLanguage: _registrationLanguage,
      );

      if (mounted) {
        final loc = Provider.of<LocalizationService>(context, listen: false);
        // Schließe ALLE offenen Dialoge
        _closeAuthDialogs();
        setState(() => _isAuthenticating = true); // Flag NACH Dialog schließen
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(loc.t('auth.registerSuccess')),
            backgroundColor: const Color(0xFF00FF94),
          ),
        );
        setState(() {
          _emailController.clear();
          _passwordController.clear();
        });
        // User bleibt eingeloggt → AuthGate leitet zu Home/Explorer weiter
        return;
      }
    } on FirebaseAuthException catch (error) {
      if (mounted) {
        final loc = Provider.of<LocalizationService>(context, listen: false);

        String errorMessage;
        switch (error.code) {
          case 'invalid-email':
            errorMessage = loc.t('auth.errorInvalidEmail');
            break;
          case 'user-disabled':
            errorMessage = loc.t('auth.errorUserDisabled');
            break;
          case 'user-not-found':
            errorMessage = loc.t('auth.errorUserNotFound');
            break;
          case 'wrong-password':
            errorMessage = loc.t('auth.errorWrongPassword');
            break;
          case 'email-already-in-use':
            errorMessage = loc.t('auth.errorEmailInUse');
            break;
          case 'weak-password':
            errorMessage = loc.t('auth.errorWeakPassword');
            break;
          case 'missing-email':
            errorMessage = loc.t('auth.errorMissingEmail');
            break;
          case 'invalid-credential':
            errorMessage = loc.t('auth.errorInvalidCredential');
            break;
          case 'too-many-requests':
            errorMessage = loc.t('auth.errorTooManyRequests');
            break;
          case 'network-request-failed':
            errorMessage = loc.t('auth.errorNetworkFailed');
            break;
          default:
            errorMessage = loc.t('auth.errorDefault');
        }

        _formError = errorMessage;
      }
    } catch (_) {
      if (mounted) {
        _formError = context.read<LocalizationService>().t('auth.errorDefault');
      }
    } finally {
      if (mounted) _submitting.value = false;
    }
  }

  void _handleGoogleSignIn() async {
    final registrationLanguage = _registrationLanguage;
    if (_isLoading) return;
    _formError = null;
    _submitting.value = true;

    try {
      await _authService.signInWithGoogle(
        registrationLanguage: registrationLanguage,
      );

      if (mounted) {
        final loc = Provider.of<LocalizationService>(context, listen: false);
        // Schließe ALLE offenen Dialoge
        _closeAuthDialogs();
        setState(() => _isAuthenticating = true); // Flag NACH Dialog schließen
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(loc.t('auth.googleSignInSuccess')),
            backgroundColor: const Color(0xFF00FF94),
          ),
        );
      }
    } on FirebaseAuthException catch (error) {
      if (mounted) {
        final loc = Provider.of<LocalizationService>(context, listen: false);
        String errorMessage;
        switch (error.code) {
          case 'popup-closed-by-user':
            return; // Keine Meldung wenn User abbricht
          case 'cancelled-popup-request':
            return; // Keine Meldung wenn User abbricht
          case 'operation-not-allowed':
            errorMessage = loc.t('auth.errorOperationNotAllowed');
            break;
          case 'unauthorized-domain':
            errorMessage = loc.t('auth.errorUnauthorizedDomain');
            break;
          case 'invalid-credential':
            errorMessage = loc.t('auth.errorInvalidCredential');
            break;
          default:
            errorMessage =
                error.message ?? loc.t('auth.errorGoogleSignInFailed');
        }
        _formError = errorMessage;
      }
    } catch (e) {
      // GoogleSignInException wenn User abbricht - KEINE Meldung
      if (e.toString().contains('canceled') ||
          e.toString().contains('cancelled')) {
        return;
      }
      if (mounted) {
        final loc = Provider.of<LocalizationService>(context, listen: false);
        _formError = loc.t('auth.errorGoogleSignInFailed');
      }
    } finally {
      if (mounted) _submitting.value = false;
    }
  }

  @override
  Widget build(BuildContext context) {
    if (widget.showForm) return _routeForm(context);
    final gradients = Theme.of(context).extension<AppGradients>()!;
    final languageService = context.watch<LanguageService>();
    final loc = context.watch<LocalizationService>();
    final currentFlag = _getFlagEmoji(languageService.languageCode);

    // Wenn gerade eingeloggt wird, zeige Loading
    if (_isAuthenticating) {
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

    if (kIsWeb) {
      final width = MediaQuery.sizeOf(context).width;
      return Scaffold(
        backgroundColor: Colors.transparent,
        body: SizedBox.expand(
          child: OverflowBox(
            minWidth: width,
            maxWidth: width,
            child: GuestLanding(
              active: ModalRoute.isCurrentOf(context) ?? true,
              locale: languageService.isReady
                  ? languageService.languageCode
                  : null,
              onAction: _handleLandingAction,
            ),
          ),
        ),
      );
    }

    final mainContent = Column(
      children: [
        // Top Navigation - Sprache + Login/Register
        SafeArea(
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.end,
              children: [
                // Landesflagge (aktuelle Sprache) - größerer Touch-Bereich
                InkWell(
                  onTap: () {
                    Navigator.of(context).push(
                      MaterialPageRoute(
                        builder: (context) => const LanguageScreen(),
                      ),
                    );
                  },
                  child: Padding(
                    padding: const EdgeInsets.all(8.0),
                    child: Text(
                      currentFlag,
                      style: const TextStyle(fontSize: 28),
                    ),
                  ),
                ),
                const SizedBox(width: 12),
                // Textlinks für Login/Register - größere Touch-Bereiche
                TextButton(
                  onPressed: _isAuthenticating
                      ? null
                      : () => _showAuthDialog(isLogin: true),
                  style: TextButton.styleFrom(
                    overlayColor: Colors.transparent,
                    padding: const EdgeInsets.symmetric(
                      horizontal: 12,
                      vertical: 8,
                    ),
                    minimumSize: const Size(80, 44),
                  ),
                  child: Text(
                    loc.t('auth.login'),
                    style: const TextStyle(
                      color: Colors.white,
                      fontWeight: FontWeight.w600,
                      fontSize: 16,
                    ),
                  ),
                ),
                const Text(
                  '/',
                  style: TextStyle(color: Color(0xFF444444), fontSize: 16),
                ),
                TextButton(
                  onPressed: _isAuthenticating
                      ? null
                      : () => _showAuthDialog(isLogin: false),
                  style: TextButton.styleFrom(
                    overlayColor: Colors.transparent,
                    padding: const EdgeInsets.symmetric(
                      horizontal: 12,
                      vertical: 8,
                    ),
                    minimumSize: const Size(100, 44),
                  ),
                  child: Text(
                    loc.t('auth.register'),
                    style: const TextStyle(
                      color: Colors.white,
                      fontWeight: FontWeight.w600,
                      fontSize: 16,
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
        // Main Content - scrollable
        Expanded(
          child: Center(
            child: SingleChildScrollView(
              padding: const EdgeInsets.symmetric(horizontal: 24.0),
              child: Column(
                mainAxisAlignment: MainAxisAlignment.start,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: <Widget>[
                  const SizedBox(height: 20),
                  Center(
                    child: SizedBox(
                      width: MediaQuery.sizeOf(context).width * 0.7,
                      child: AspectRatio(
                        aspectRatio: 1077 / 339,
                        child: Image.asset(
                          'assets/logo/logo_hauau.png',
                          fit: BoxFit.contain,
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(height: 20),
                  FilledButton.icon(
                    style: FilledButton.styleFrom(
                      minimumSize: const Size.fromHeight(52),
                      backgroundColor: AppColors.lightBlue,
                      foregroundColor: Colors.black,
                    ),
                    onPressed: _openDiscovery,
                    icon: const Icon(Icons.explore_outlined),
                    label: Text(
                      context.watch<LocalizationService>().t(
                        'navigation.discoverAvatars',
                      ),
                    ),
                  ),
                  const SizedBox(height: 24),

                  Focus(
                    canRequestFocus: false,
                    onFocusChange: (focused) {
                      if (!focused) _introSelection.update(null);
                    },
                    child: SelectionArea(
                      onSelectionChanged: (selection) =>
                          _introSelection.update(selection?.plainText),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          // Claim 1 - Hauptslogan (70vw, auto-resize)
                          Center(
                            child: SizedBox(
                              width: MediaQuery.of(context).size.width * 0.7,
                              child: FittedBox(
                                fit: BoxFit.scaleDown,
                                child: Text(
                                  "${loc.t('avatars.introTitle').toUpperCase()} LIVE",
                                  textAlign: TextAlign.center,
                                  style: const TextStyle(
                                    color: Colors.white,
                                    fontWeight: FontWeight.w300,
                                    fontSize: 24,
                                    height: 1,
                                    fontFamily: 'Roboto',
                                    letterSpacing: 0.5,
                                  ),
                                ),
                              ),
                            ),
                          ),
                          const SizedBox(height: 8),

                          // Sub-Text unter Claim 1
                          Center(
                            child: SizedBox(
                              width: MediaQuery.of(context).size.width * 0.7,
                              child: FittedBox(
                                fit: BoxFit.scaleDown,
                                child: Text(
                                  context.watch<LocalizationService>().t(
                                    'avatars.introHint',
                                  ),
                                  textAlign: TextAlign.center,
                                  style: const TextStyle(
                                    color: Color(0xFFBBBBBB),
                                    fontWeight: FontWeight.w300,
                                    fontSize: 18,
                                    height: 1,
                                    fontFamily: 'Roboto',
                                    letterSpacing: 0.3,
                                  ),
                                ),
                              ),
                            ),
                          ),
                          const SizedBox(height: 32),

                          // Claim 2 - Beschreibung (responsive fontSize, center)
                          Center(
                            child: SizedBox(
                              width: MediaQuery.of(context).size.width * 0.7,
                              child: LayoutBuilder(
                                builder: (context, constraints) {
                                  final double responsiveFontSize =
                                      constraints.maxWidth > 300 ? 15 : 13;
                                  return Text(
                                    loc.t('avatars.privateChatIntro'),
                                    textAlign: TextAlign.center,
                                    style: TextStyle(
                                      color: const Color(0xFFBBBBBB),
                                      fontSize: responsiveFontSize,
                                      fontWeight: FontWeight.w300,
                                      height: 1.4,
                                      fontFamily: 'Roboto',
                                      letterSpacing: 0.2,
                                    ),
                                  );
                                },
                              ),
                            ),
                          ),
                          const SizedBox(height: 32),

                          // Claim 3 - Use Cases
                          Center(
                            child: SizedBox(
                              width: MediaQuery.of(context).size.width * 0.7,
                              child: Column(
                                children: [
                                  ShaderMask(
                                    shaderCallback: (bounds) => gradients
                                        .magentaBlue
                                        .createShader(bounds),
                                    child: Text(
                                      loc.t('avatars.audienceTitle'),
                                      textAlign: TextAlign.center,
                                      style: const TextStyle(
                                        color: Colors.white,
                                        fontSize: 16,
                                        fontWeight: FontWeight.w700,
                                        fontFamily: 'Roboto',
                                      ),
                                    ),
                                  ),
                                  const SizedBox(height: 8),
                                  Text(
                                    loc.t('avatars.audience'),
                                    textAlign: TextAlign.center,
                                    style: const TextStyle(
                                      color: Colors.white,
                                      fontSize: 14,
                                      fontWeight: FontWeight.w400,
                                      height: 1.5,
                                      fontFamily: 'Roboto',
                                    ),
                                  ),
                                  const SizedBox(height: 12),
                                  Text(
                                    loc.t('avatars.availability'),
                                    textAlign: TextAlign.center,
                                    style: const TextStyle(
                                      color: Colors.white,
                                      fontSize: 14,
                                      fontWeight: FontWeight.w400,
                                      height: 1.5,
                                      fontFamily: 'Roboto',
                                    ),
                                  ),
                                  const SizedBox(height: 16),
                                  Text(
                                    loc.t('avatars.memories'),
                                    textAlign: TextAlign.center,
                                    style: const TextStyle(
                                      color: Colors.white70,
                                      fontSize: 13,
                                      fontWeight: FontWeight.w300,
                                      height: 1.6,
                                      fontFamily: 'Roboto',
                                      fontStyle: FontStyle.italic,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                  const SizedBox(height: 20),
                ],
              ),
            ),
          ),
        ),
        SafeArea(
          top: false,
          child: Wrap(
            alignment: WrapAlignment.center,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              for (final page in const ['imprint', 'terms', 'privacy']) ...[
                if (page != 'imprint')
                  const ExcludeSemantics(
                    child: Text(
                      '|',
                      style: TextStyle(
                        color: Colors.white,
                        fontSize: 12,
                        fontWeight: FontWeight.normal,
                      ),
                    ),
                  ),
                TextButton(
                  onPressed: () => Navigator.pushNamed(context, '/legal-$page'),
                  style: TextButton.styleFrom(
                    foregroundColor: Colors.white,
                    textStyle: const TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.normal,
                      fontStyle: FontStyle.normal,
                    ),
                  ),
                  child: Text(loc.t(page)),
                ),
              ],
            ],
          ),
        ),
      ],
    );

    return Scaffold(
      backgroundColor: const Color(0xFF000000),
      body: Stack(
        fit: StackFit.expand,
        children: [
          // Mobile Native: Poster als Fallback-Hintergrund (Landscape zentriert + cover)
          Positioned.fill(
            child: Image.asset(
              'assets/universalVideo/kling_hauau1.png',
              fit: BoxFit.cover,
              alignment: Alignment.center,
            ),
          ),
          // Optional leichtes Abdunkeln für Lesbarkeit
          const Positioned.fill(
            child: DecoratedBox(
              decoration: BoxDecoration(
                gradient: LinearGradient(
                  begin: Alignment.topCenter,
                  end: Alignment.bottomCenter,
                  colors: [Color(0xAA000000), Color(0xCC111111)],
                ),
              ),
            ),
          ),
          mainContent,
        ],
      ),
    );
  }

  void _handleLandingAction(String action) {
    if (!mounted ||
        _isAuthenticating ||
        ModalRoute.isCurrentOf(context) != true) {
      return;
    }
    switch (action) {
      case 'login':
        _showAuthDialog(isLogin: true);
      case 'register':
        _showAuthDialog(isLogin: false);
      case 'language':
        Navigator.of(
          context,
        ).push(MaterialPageRoute(builder: (_) => const LanguageScreen()));
      case 'discover':
        _openDiscovery();
    }
  }

  void _showPasswordResetDialog() {
    final formKey = GlobalKey<FormState>();
    var email = '';
    String? error;
    final gradients = Theme.of(context).extension<AppGradients>()!;
    final loc = Provider.of<LocalizationService>(context, listen: false);

    Future<void> send(BuildContext dialogContext, StateSetter update) async {
      if (!mounted ||
          _sendingReset.value ||
          ModalRoute.isCurrentOf(dialogContext) != true ||
          !formKey.currentState!.validate()) {
        return;
      }
      update(() {
        _sendingReset.value = true;
        error = null;
      });
      try {
        await _authService.sendPasswordResetEmail(email);
      } catch (e) {
        if (dialogContext.mounted) {
          update(() {
            error = e is FirebaseAuthException
                ? loc.t('auth.errorGeneric', params: {'msg': e.message ?? ''})
                : loc.t('auth.errorDefault');
          });
        }
        return;
      } finally {
        if (mounted) _sendingReset.value = false;
      }
      if (!mounted ||
          !dialogContext.mounted ||
          ModalRoute.isCurrentOf(dialogContext) != true) {
        return;
      }
      final messenger = ScaffoldMessenger.of(dialogContext);
      Navigator.of(dialogContext).pop();
      messenger.showSnackBar(
        SnackBar(
          content: Text(
            loc.t('auth.passwordResetSuccess'),
            style: const TextStyle(color: Colors.white),
          ),
          backgroundColor: AppColors.primaryGreen,
        ),
      );
    }

    showDialog(
      context: context,
      builder: (dialogContext) => StatefulBuilder(
        builder: (dialogContext, setState) => AlertDialog(
          backgroundColor: const Color(0xFF111111),
          title: ShaderMask(
            shaderCallback: (bounds) =>
                gradients.magentaBlue.createShader(bounds),
            child: Text(
              loc.t('auth.passwordResetTitle'),
              style: const TextStyle(
                color: Colors.white,
                fontWeight: FontWeight.w700,
              ),
            ),
          ),
          content: Form(
            key: formKey,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                CustomTextField(
                  label: loc.t('auth.email'),
                  enabled: !_sendingReset.value,
                  keyboardType: TextInputType.emailAddress,
                  validator: (value) {
                    if (value == null ||
                        value.trim().isEmpty ||
                        !value.contains('@')) {
                      return loc.t('auth.emailValidError');
                    }
                    return null;
                  },
                  onChanged: (value) {
                    setState(() {
                      email = value.trim();
                      error = null;
                    });
                  },
                ),
                if (error != null)
                  Text(error!, style: const TextStyle(color: Colors.red)),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.of(dialogContext).pop(),
              style: TextButton.styleFrom(overlayColor: Colors.transparent),
              child: Text(
                loc.t('buttons.cancel'),
                style: const TextStyle(
                  color: Color(0xFF888888),
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
            Container(
              height: 40,
              decoration: BoxDecoration(
                gradient: email.contains('@') && !_sendingReset.value
                    ? gradients.magentaBlue
                    : null,
                color: Colors.grey.shade800,
                borderRadius: BorderRadius.circular(8),
              ),
              child: ElevatedButton(
                onPressed: email.contains('@') && !_sendingReset.value
                    ? () => send(dialogContext, setState)
                    : null,
                style: ElevatedButton.styleFrom(
                  backgroundColor: Colors.transparent,
                  shadowColor: Colors.transparent,
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(8),
                  ),
                ),
                child: Text(
                  loc.t('auth.passwordResetButton'),
                  style: const TextStyle(
                    color: Colors.white,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
